import type { DetailedReviewItem, QuestionItem } from './types.js';

const T_MAX = 9_999_999;
const TTS_PREFIX = 'tts1_';
const TTS_KEY = [0x53, 0x70, 0x65, 0x61, 0x6b, 0x52, 0x32, 0x36];

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64Url: string): Uint8Array {
  const padded =
    b64Url.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (b64Url.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

/** Obfuscates TTS spoken text so raw answer strings are not exposed in DevTools Network JSON. */
export function encodeTtsText(plain: string): string {
  const clean = String(plain ?? '').trim();
  if (!clean) return '';
  const utf8 = new TextEncoder().encode(clean);
  const masked = new Uint8Array(utf8.length);
  for (let i = 0; i < utf8.length; i++) {
    masked[i] = utf8[i] ^ TTS_KEY[i % TTS_KEY.length];
  }
  return `${TTS_PREFIX}${bytesToBase64Url(masked)}`;
}

/** Decodes an obfuscated TTS token back into text for Web Speech synthesis. */
export function decodeTtsText(token?: string | null): string {
  const clean = String(token ?? '').trim();
  if (!clean) return '';
  if (!clean.startsWith(TTS_PREFIX)) return clean;
  try {
    const masked = base64UrlToBytes(clean.slice(TTS_PREFIX.length));
    const utf8 = new Uint8Array(masked.length);
    for (let i = 0; i < masked.length; i++) {
      utf8[i] = masked[i] ^ TTS_KEY[i % TTS_KEY.length];
    }
    return new TextDecoder().decode(utf8);
  } catch {
    return '';
  }
}

export function computeCompositeLeaderboardScore(
  totalScore: number,
  totalTimeMs: number
): number {
  const totalSeconds = Math.min(T_MAX, Math.floor(totalTimeMs / 1000));
  return totalScore * 10_000_000 + (T_MAX - totalSeconds);
}

/** Calculates total maximum points across a day's questions. */
export function calcChallengeMaxPoints(
  questions?: Array<{ points?: number | null }>
): number {
  if (!Array.isArray(questions) || questions.length === 0) return 0;
  return questions.reduce(
    (sum, q) => sum + (Number(q?.points) > 0 ? Number(q.points) : 10),
    0
  );
}

/** Normalizes fill-in-the-blank answer text (case-insensitive, trims extra punctuation/spaces). */
export function normalizeFillInBlankText(val: unknown): string {
  return String(val ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/['’`´]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/[.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Returns canonical display answer for a fill-in-the-blank question. */
export function getFillInBlankAnswerText(q: {
  targetWord?: string | null;
  correctOptionId?: string | null;
}): string {
  const target = String(q?.targetWord ?? '').trim();
  if (target) return target;
  return String(q?.correctOptionId ?? '').trim();
}

/** Compares a user's fill-in-the-blank response against accepted answers. */
export function isFillInBlankCorrect(
  userAnswer: unknown,
  q: { targetWord?: string | null; correctOptionId?: string | null }
): boolean {
  const userNorm = normalizeFillInBlankText(userAnswer);
  if (!userNorm) return false;

  const candidates = [q?.targetWord, q?.correctOptionId]
    .map((c) => String(c ?? '').trim())
    .filter(Boolean)
    .flatMap((c) => c.split('/').map((part) => normalizeFillInBlankText(part)))
    .filter(Boolean);

  for (const expectedNorm of candidates) {
    if (userNorm === expectedNorm) return true;
    const userCompact = userNorm.replace(/[.\s-]/g, '');
    const expectedCompact = expectedNorm.replace(/[.\s-]/g, '');
    if (expectedCompact.length >= 2 && userCompact === expectedCompact) {
      return true;
    }
  }
  return false;
}

/** Grades quiz questions against submitted answers and produces detailed review items. */
export function gradeQuestionsForReview(
  questions: QuestionItem[],
  answers: Record<string, unknown> | undefined
): {
  score: number;
  totalPoints: number;
  correctCount: number;
  wrongCount: number;
  detailedReview: DetailedReviewItem[];
} {
  let score = 0;
  let totalPoints = 0;
  let correctCount = 0;
  let wrongCount = 0;

  const detailedReview: DetailedReviewItem[] = questions.map((q) => {
    const qPoints = Number(q.points) > 0 ? Number(q.points) : 10;
    totalPoints += qPoints;

    const rawAns = answers?.[q.id];
    const selectedOptionId =
      rawAns !== undefined && rawAns !== null ? String(rawAns) : null;
    let isCorrect = false;

    if (q.questionType === 'FILL_IN_THE_BLANK') {
      isCorrect = isFillInBlankCorrect(rawAns, q);
    } else {
      isCorrect =
        String(selectedOptionId || '').trim().toUpperCase() ===
        String(q.correctOptionId || '').trim().toUpperCase();
    }

    if (isCorrect) {
      score += qPoints;
      correctCount += 1;
    } else {
      wrongCount += 1;
    }

    const correctOption = q.options?.find((o) => o.id === q.correctOptionId);
    const selectedOption = q.options?.find((o) => o.id === selectedOptionId);
    const fillTargetText = getFillInBlankAnswerText(q);

    return {
      questionId: q.id,
      orderIndex: q.orderIndex,
      questionType: q.questionType,
      promptText: q.promptText,
      statementText: q.statementText,
      targetWord: q.questionType === 'FILL_IN_THE_BLANK' ? fillTargetText : q.targetWord,
      promptAudioUrl: q.promptAudioUrl,
      promptVideoUrl: q.promptVideoUrl,
      options: q.options || [],
      selectedOptionId,
      selectedOptionText:
        q.questionType === 'FILL_IN_THE_BLANK'
          ? String(rawAns || '').trim() || 'Chưa điền'
          : selectedOption?.text || 'Chưa chọn',
      correctOptionId: q.correctOptionId,
      correctOptionText:
        q.questionType === 'FILL_IN_THE_BLANK' ? fillTargetText : correctOption?.text || '',
      isCorrect,
      explanation: q.explanation,
    };
  });

  return { score, totalPoints, correctCount, wrongCount, detailedReview };
}
