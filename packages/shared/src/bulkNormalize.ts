import type { QuestionType } from './types.js';

export type BulkQuestionType = QuestionType;

/** Normalizes a question type string or numeric alias from Excel/CSV input. */
export function normalizeBulkQuestionType(raw: string): BulkQuestionType {
  const s = String(raw || '')
    .trim()
    .toUpperCase();
  if (!s) return 'LISTEN_AND_CHOOSE';

  if (
    s === '1' ||
    s.includes('CHOOSE_AUDIO') ||
    s.includes('CHON_AUDIO') ||
    s.includes('CHỌN AUDIO') ||
    s === 'AUDIO'
  ) {
    return 'CHOOSE_AUDIO';
  }
  if (
    s === '2' ||
    s.includes('TRUE_FALSE') ||
    s.includes('TRUE/FALSE') ||
    s === 'TF' ||
    s.includes('TRUE') ||
    s.includes('ĐÚNG/SAI') ||
    s.includes('DUNG/SAI') ||
    s.includes('ĐÚNG SAI')
  ) {
    return 'TRUE_FALSE';
  }
  if (
    s === '4' ||
    s.includes('VOCAB') ||
    s.includes('MEANING') ||
    s.includes('NGHĨA') ||
    s.includes('NGHIA') ||
    s.includes('VIẾT TẮT')
  ) {
    return 'VOCAB_MEANING';
  }
  if (
    s === '5' ||
    s.includes('FILL') ||
    s.includes('BLANK') ||
    s.includes('ĐIỀN TỪ') ||
    s.includes('DIEN TU') ||
    s.includes('ĐIỀN')
  ) {
    return 'FILL_IN_THE_BLANK';
  }
  return 'LISTEN_AND_CHOOSE';
}

/** Normalizes the correct option value (A/B/C/D, True/False, or fill-in word) across bulk imports. */
export function normalizeBulkCorrectOption(
  questionType: BulkQuestionType,
  rawCorrect: string,
  targetWord: string,
  options: { optionA?: string; optionB?: string; optionC?: string; optionD?: string }
): { correctOptionId: string; targetWord: string } {
  const cleanCorr = String(rawCorrect || '').trim();
  const cleanTarget = String(targetWord || '').trim();

  if (questionType === 'FILL_IN_THE_BLANK') {
    const fillWord =
      cleanTarget ||
      (!['A', 'B', 'C', 'D'].includes(cleanCorr.toUpperCase()) ? cleanCorr : '') ||
      cleanCorr;
    return {
      targetWord: fillWord,
      correctOptionId: fillWord.toLowerCase(),
    };
  }

  if (questionType === 'TRUE_FALSE') {
    const upper = cleanCorr.toUpperCase();
    const isFalse =
      upper === 'B' ||
      upper === '2' ||
      upper === '0' ||
      upper.includes('FALSE') ||
      upper.includes('SAI') ||
      upper === 'F' ||
      upper === 'NO';
    return {
      targetWord: cleanTarget,
      correctOptionId: isFalse ? 'B' : 'A',
    };
  }

  const upper = cleanCorr
    .toUpperCase()
    .replace(/^(OPTION|ĐÁP ÁN|DAP AN|CÂU|CAU)\s+/i, '')
    .trim();

  if (['A', 'B', 'C', 'D'].includes(upper)) {
    return { targetWord: cleanTarget, correctOptionId: upper };
  }
  if (upper === '1') return { targetWord: cleanTarget, correctOptionId: 'A' };
  if (upper === '2') return { targetWord: cleanTarget, correctOptionId: 'B' };
  if (upper === '3') return { targetWord: cleanTarget, correctOptionId: 'C' };
  if (upper === '4') return { targetWord: cleanTarget, correctOptionId: 'D' };

  const lowerCorr = cleanCorr.toLowerCase();
  if (lowerCorr) {
    if (options.optionA && options.optionA.trim().toLowerCase() === lowerCorr) {
      return { targetWord: cleanTarget, correctOptionId: 'A' };
    }
    if (options.optionB && options.optionB.trim().toLowerCase() === lowerCorr) {
      return { targetWord: cleanTarget, correctOptionId: 'B' };
    }
    if (options.optionC && options.optionC.trim().toLowerCase() === lowerCorr) {
      return { targetWord: cleanTarget, correctOptionId: 'C' };
    }
    if (options.optionD && options.optionD.trim().toLowerCase() === lowerCorr) {
      return { targetWord: cleanTarget, correctOptionId: 'D' };
    }
  }

  return { targetWord: cleanTarget, correctOptionId: 'A' };
}
