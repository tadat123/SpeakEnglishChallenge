export type Lang = 'vi' | 'en' | 'ko';

export type QuestionType =
  | 'CHOOSE_AUDIO'
  | 'TRUE_FALSE'
  | 'LISTEN_AND_CHOOSE'
  | 'VOCAB_MEANING'
  | 'FILL_IN_THE_BLANK';

export interface QuestionOption {
  id: 'A' | 'B' | 'C' | 'D';
  text: string;
  spokenText?: string;
  hasOptionAudio?: boolean;
  audioUrl?: string;
}

export interface SanitizedQuestionOption {
  id: 'A' | 'B' | 'C' | 'D';
  text: string;
  hasOptionAudio?: boolean;
  audioUrl?: string;
  optionTtsToken?: string;
}

export interface QuestionItem {
  id: string;
  challengeId: number;
  orderIndex: number;
  questionType: QuestionType;
  categoryLabel: string;
  promptText: string;
  statementText?: string;
  targetWord: string;
  hasPromptAudio: boolean;
  audioNote: string;
  promptAudioUrl?: string;
  promptVideoUrl?: string;
  options: QuestionOption[];
  correctOptionId: 'A' | 'B' | 'C' | 'D' | string;
  explanation: string;
  points: number;
}

export interface SanitizedQuestionItem {
  id: string;
  orderIndex: number;
  questionType: QuestionType;
  categoryLabel: string;
  promptText: string;
  statementText?: string;
  hasPromptAudio: boolean;
  promptAudioUrl?: string;
  promptVideoUrl?: string;
  promptTtsToken?: string;
  options: SanitizedQuestionOption[];
  points: number;
}

export interface WorkplaceWordItem {
  id: number;
  word: string;
  spokenText: string;
  ipa: string;
  syllables?: string;
  meaningVi: string;
  meaningEn: string;
  meaningKo: string;
  tipVi: string;
  tipEn: string;
  tipKo: string;
  tip?: string;
  imageUrl?: string;
  audioUrl?: string;
}

export interface Q11WordRecordingResult {
  wordId?: number;
  word: string;
  ipa: string;
  syllables?: string;
  imageUrl?: string;
  audioUrl?: string;
  recordedAudioUrl?: string;
  recordedDurationSec?: number;
  recordedAt?: string;
  matched: boolean;
  score: number;
  tip: string;
}

export interface Q11SubmissionData {
  submitted: boolean;
  recordedDurationSec: number;
  recognizedTranscript: string;
  overallAccuracy: number;
  wordResults: Q11WordRecordingResult[];
  aiSummaryFeedback: string;
  submittedAt: string;
}

export interface DailyChallengeItem {
  id: number;
  dayNumber: number;
  title: string;
  dateLabel: string;
  unlockDate: string;
  isPublished: boolean;
  questions: QuestionItem[];
  q11Words?: WorkplaceWordItem[];
  forceLockedAt?: number | null;
  forceRevealed?: boolean;
}

export type ChallengeEventStatus = 'NOT_STARTED' | 'COUNTDOWN' | 'ACTIVE';

export interface ChallengeEventState {
  eventStatus: ChallengeEventStatus;
  eventStartAt: string | null;
  startDateLabel: string | null;
  startFromDayNumber: number | null;
  totalDays: number;
  unlockedDaysCount: number;
}

export type PushNotificationType =
  | 'NEW_DAY_UNLOCKED'
  | 'NEW_TOP_1'
  | 'UNSTUDIED_REMINDER';

export interface EventPopupItem {
  id: string;
  orderIndex: number;
  num: string;
  titleA: string;
  titleB?: string;
  titleC: string;
  desc: string;
  img: string;
  iconName?: string;
  chips: string[];
  note?: string;
  more?: string[];
  themeColor: 'amber' | 'blue' | 'purple' | 'emerald' | 'rose' | 'indigo';
  actionType: 'expand' | 'daily' | 'link';
  actionUrl?: string;
  isVisible: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BulkImportQuestionRow {
  dayNumber?: number | string;
  orderIndex?: number | string;
  questionType?: string;
  categoryLabel?: string;
  promptText: string;
  statementText?: string;
  targetWord?: string;
  optionA?: string;
  optionB?: string;
  optionC?: string;
  optionD?: string;
  correctOptionId?: string;
  explanation?: string;
  points?: number | string;
  promptAudioUrl?: string;
  promptVideoUrl?: string;
}

export interface DetailedReviewItem {
  questionId: string;
  orderIndex: number;
  questionType: QuestionType;
  promptText: string;
  statementText?: string;
  targetWord: string;
  promptAudioUrl?: string;
  promptVideoUrl?: string;
  options: QuestionOption[];
  selectedOptionId: string | null;
  selectedOptionText: string;
  correctOptionId: string;
  correctOptionText: string;
  isCorrect: boolean;
  explanation: string;
}
