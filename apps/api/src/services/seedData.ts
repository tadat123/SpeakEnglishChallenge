import type {
  DailyChallengeItem,
  QuestionItem,
} from '@speak-right/shared';

export const OFFICIAL_10_QUESTIONS: Omit<QuestionItem, 'id' | 'challengeId' | 'orderIndex'>[] = [
  // CÂU 1 (Multiple Choice 3 options)
  {
    questionType: 'CHOOSE_AUDIO',
    categoryLabel: 'Multiple Choice – Chọn audio phát âm đúng',
    promptText: 'Từ “Approval” được phát âm như thế nào? Nghe các phương án audio và chọn cách phát âm đúng.',
    targetWord: 'Approval',
    hasPromptAudio: false,
    audioNote: '1 bản phát âm chuẩn của “Approval” (/əˈpruːvəl/) và 2 bản có lỗi phát âm.',
    options: [
      {
        id: 'A',
        text: 'Audio A',
        spokenText: 'approval',
        hasOptionAudio: true,
      },
      {
        id: 'B',
        text: 'Audio B',
        spokenText: 'ap prooval',
        hasOptionAudio: true,
      },
      {
        id: 'C',
        text: 'Audio C',
        spokenText: 'uh proval',
        hasOptionAudio: true,
      },
    ],
    correctOptionId: 'A',
    explanation:
      'Đáp án: A (Audio A). Từ “Approval” được phát âm chuẩn là /əˈpruːvəl/ (trọng âm rơi vào âm tiết thứ 2, âm đầu là schwa /ə/).',
    points: 10,
  },

  // CÂU 2 (True / False 2 options)
  {
    questionType: 'TRUE_FALSE',
    categoryLabel: 'True / False – Nghe và xác định nhận định',
    promptText: 'Nghe đoạn âm thanh và xác định nhận định bên dưới là Đúng (True) hay Sai (False):',
    statementText: 'Nhận định: “Audio vừa nghe là DOE.”',
    targetWord: 'M. E. G.',
    hasPromptAudio: true,
    audioNote: 'Audio cần chèn: đọc tên các chữ cái M – E – G rõ ràng.',
    options: [
      { id: 'A', text: 'True – Đúng', hasOptionAudio: false },
      { id: 'B', text: 'False – Sai', hasOptionAudio: false },
    ],
    correctOptionId: 'B',
    explanation:
      'Đáp án: B. False – Sai. Audio phát lần lượt tên các chữ cái “M – E – G”, trong khi nhận định đưa ra là “DOE”.',
    points: 10,
  },

  // CÂU 3 (Listen and Choose 3 options)
  {
    questionType: 'LISTEN_AND_CHOOSE',
    categoryLabel: 'Nghe audio – Chọn từ đúng',
    promptText: 'Bạn nghe thấy từ nào trong đoạn âm thanh?',
    targetWord: 'Yield rate',
    hasPromptAudio: true,
    audioNote: 'Audio cần chèn: đọc từ “Yield rate”.',
    options: [
      { id: 'A', text: 'Yield rate', spokenText: 'Yield rate', hasOptionAudio: false },
      { id: 'B', text: 'Development', spokenText: 'Development', hasOptionAudio: false },
      { id: 'C', text: 'Measurement', spokenText: 'Measurement', hasOptionAudio: false },
    ],
    correctOptionId: 'A',
    explanation: 'Đáp án: A. Yield rate (Audio đọc từ “Yield rate” /jiːld reɪt/ - Tỷ lệ đạt yêu cầu).',
    points: 10,
  },

  // CÂU 4 (Vocab Meaning 3 options)
  {
    questionType: 'VOCAB_MEANING',
    categoryLabel: 'Nghĩa của từ viết tắt',
    promptText: 'Trong môi trường công việc, “DOE” thường có thể là viết tắt của cụm từ nào?',
    targetWord: 'D. O. E.',
    hasPromptAudio: false,
    audioNote: 'Không bắt buộc có audio.',
    options: [
      { id: 'A', text: 'Design of Equipment', hasOptionAudio: false },
      { id: 'B', text: 'Design of Experiments', hasOptionAudio: false },
      { id: 'C', text: 'Department of Engineering', hasOptionAudio: false },
    ],
    correctOptionId: 'B',
    explanation:
      'Đáp án dự kiến: B. Design of Experiments (Thiết kế thực nghiệm).',
    points: 10,
  },

  // CÂU 5 (Choose Audio 3 options)
  {
    questionType: 'CHOOSE_AUDIO',
    categoryLabel: 'Multiple Choice – Chọn audio phát âm đúng',
    promptText: 'Từ “Equipment” được phát âm như thế nào? Nghe các phương án audio và chọn cách phát âm đúng.',
    targetWord: 'Equipment',
    hasPromptAudio: false,
    audioNote: '1 bản phát âm chuẩn của “Equipment” (/ɪˈkwɪpmənt/) và 2 bản có lỗi phát âm.',
    options: [
      {
        id: 'A',
        text: 'Audio A',
        spokenText: 'equipment',
        hasOptionAudio: true,
      },
      {
        id: 'B',
        text: 'Audio B',
        spokenText: 'eck wipment',
        hasOptionAudio: true,
      },
      {
        id: 'C',
        text: 'Audio C',
        spokenText: 'equibment',
        hasOptionAudio: true,
      },
    ],
    correctOptionId: 'A',
    explanation:
      'Đáp án: A (Audio A). Từ “Equipment” được phát âm chuẩn là /ɪˈkwɪpmənt/ (trọng âm rơi vào âm tiết thứ 2).',
    points: 10,
  },

  // CÂU 6 (True / False 2 options)
  {
    questionType: 'TRUE_FALSE',
    categoryLabel: 'True / False – Nghe và xác định nhận định',
    promptText: 'Nghe đoạn âm thanh và xác định nhận định bên dưới là Đúng (True) hay Sai (False):',
    statementText: 'Nhận định: “Audio vừa nghe là từ Tall.”',
    targetWord: 'Tool',
    hasPromptAudio: true,
    audioNote: 'Audio cần chèn: đọc từ “Tool” theo cách phát âm chuẩn.',
    options: [
      { id: 'A', text: 'True – Đúng', hasOptionAudio: false },
      { id: 'B', text: 'False – Sai', hasOptionAudio: false },
    ],
    correctOptionId: 'B',
    explanation:
      'Đáp án: B. False – Sai. Audio đọc từ “Tool” (/tuːl/), trong khi nhận định ghi là từ “Tall” (/tɔːl/).',
    points: 10,
  },

  // CÂU 7 (Listen and Choose 3 options)
  {
    questionType: 'LISTEN_AND_CHOOSE',
    categoryLabel: 'Nghe audio – Chọn từ đúng',
    promptText: 'Bạn nghe thấy từ nào trong đoạn âm thanh?',
    targetWord: 'Measurement',
    hasPromptAudio: true,
    audioNote: 'Audio cần chèn: đọc từ “Measurement”.',
    options: [
      { id: 'A', text: 'Metal', spokenText: 'Metal', hasOptionAudio: false },
      { id: 'B', text: 'Measurement', spokenText: 'Measurement', hasOptionAudio: false },
      { id: 'C', text: 'Model', spokenText: 'Model', hasOptionAudio: false },
    ],
    correctOptionId: 'B',
    explanation: 'Đáp án: B. Measurement (Audio đọc từ “Measurement” /ˈmeʒərmənt/ - Đo lường).',
    points: 10,
  },

  // CÂU 8 (Vocab Meaning 3 options)
  {
    questionType: 'VOCAB_MEANING',
    categoryLabel: 'Nghĩa của từ',
    promptText: '“Metal” có nghĩa là gì?',
    targetWord: 'Metal',
    hasPromptAudio: false,
    audioNote: 'Không bắt buộc có audio.',
    options: [
      { id: 'A', text: 'Mẫu sản phẩm', hasOptionAudio: false },
      { id: 'B', text: 'Kim loại', hasOptionAudio: false },
      { id: 'C', text: 'Dụng cụ', hasOptionAudio: false },
    ],
    correctOptionId: 'B',
    explanation: 'Đáp án: B. Kim loại (“Metal” /ˈmetl/ có nghĩa là kim loại).',
    points: 10,
  },

  // CÂU 9 (Listen and Choose 3 options)
  {
    questionType: 'LISTEN_AND_CHOOSE',
    categoryLabel: 'Nghe audio – Chọn từ đúng',
    promptText: 'Bạn nghe thấy từ nào trong đoạn âm thanh?',
    targetWord: 'Development',
    hasPromptAudio: true,
    audioNote: 'Audio cần chèn: đọc từ “Development”.',
    options: [
      { id: 'A', text: 'Approval', spokenText: 'Approval', hasOptionAudio: false },
      { id: 'B', text: 'Equipment', spokenText: 'Equipment', hasOptionAudio: false },
      { id: 'C', text: 'Development', spokenText: 'Development', hasOptionAudio: false },
    ],
    correctOptionId: 'C',
    explanation: 'Đáp án: C. Development (Audio đọc từ “Development” /dɪˈveləpmənt/ - Sự phát triển).',
    points: 10,
  },

  // CÂU 10 (Dạng điền từ theo phiên âm & nghĩa)
  {
    questionType: 'FILL_IN_THE_BLANK',
    categoryLabel: 'Điền từ vựng – Nhập từ theo phiên âm & nghĩa',
    promptText: 'Hãy điền Từ vựng có phiên âm và nghĩa như sau:',
    statementText: '/ˌredʒɪˈstreɪʃn/ - Đăng ký',
    targetWord: 'registration',
    hasPromptAudio: true,
    audioNote: 'Phát âm chuẩn của registration (/ˌredʒɪˈstreɪʃn/)',
    options: [],
    correctOptionId: 'registration',
    explanation: 'Đáp án: registration (Phiên âm: /ˌredʒɪˈstreɪʃn/ - Nghĩa: Đăng ký).',
    points: 10,
  },
];

export function generateChallengeDays(totalDays = 21): DailyChallengeItem[] {
  const days: DailyChallengeItem[] = [];
  const totalCount = Math.min(90, Math.max(1, Math.round(Number(totalDays) || 21)));
  const farFutureIso = new Date(Date.now() + 86400000 * 365).toISOString();

  for (let day = 1; day <= totalCount; day++) {
    const questions: QuestionItem[] = [];
    days.push({
      id: day,
      dayNumber: day,
      title: `Day ${day}`,
      dateLabel: '',
      unlockDate: farFutureIso,
      isPublished: false,
      forceLockedAt: null,
      forceRevealed: false,
      questions,
      q11Words: [],
    });
  }

  return days;
}
