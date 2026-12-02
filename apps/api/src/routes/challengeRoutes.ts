import fs from 'fs';
import path from 'path';
import { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import {
  calcChallengeMaxPoints,
  encodeTtsText,
  gradeQuestionsForReview,
  type Q11SubmissionData,
  type Q11WordRecordingResult,
  type QuestionItem,
  type SanitizedQuestionItem,
} from '@speak-right/shared';
import { store } from '../services/store.js';
import { redisService } from '../services/redisClient.js';
import {
  submitGuestQuizSchema,
  submitQuizSchema,
  syncQuizProgressSchema,
} from '../utils/validators.js';

const ALLOWED_Q11_AUDIO_EXTS = new Set(['.webm', '.mp4', '.m4a', '.ogg', '.wav', '.mp3']);
const MAX_Q11_AUDIO_BYTES = 2 * 1024 * 1024; // 2 MB max per word (~24kbps 20s is ~60KB)

function sanitizeQ11Submission(raw: unknown): Q11SubmissionData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawWords = Array.isArray(obj.wordResults) ? obj.wordResults.slice(0, 10) : [];

  const wordResults: Q11WordRecordingResult[] = rawWords
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
    .map((w, idx) => {
      const recUrl = typeof w.recordedAudioUrl === 'string' ? w.recordedAudioUrl.trim() : '';
      const safeRecUrl = /^\/api\/uploads\/q11-recordings\/day-\d{1,3}\/[a-zA-Z0-9._-]+$/.test(
        recUrl
      )
        ? recUrl
        : undefined;
      const refUrl = typeof w.audioUrl === 'string' ? w.audioUrl.trim() : '';
      const safeRefUrl =
        /^(https?:\/\/|\/api\/uploads\/|\/uploads\/)/i.test(refUrl) ? refUrl : undefined;
      const imgUrl = typeof w.imageUrl === 'string' ? w.imageUrl.trim() : '';
      const safeImgUrl =
        /^(https?:\/\/|\/api\/uploads\/|\/uploads\/)/i.test(imgUrl) ? imgUrl : undefined;

      return {
        wordId: Number.isFinite(Number(w.wordId)) ? Number(w.wordId) : idx + 1,
        word: String(w.word || '').slice(0, 120),
        ipa: String(w.ipa || '').slice(0, 120),
        syllables: typeof w.syllables === 'string' ? w.syllables.slice(0, 160) : undefined,
        imageUrl: safeImgUrl,
        audioUrl: safeRefUrl,
        recordedAudioUrl: safeRecUrl,
        recordedDurationSec: Number.isFinite(Number(w.recordedDurationSec))
          ? Math.max(0, Math.min(120, Math.round(Number(w.recordedDurationSec))))
          : undefined,
        recordedAt: typeof w.recordedAt === 'string' ? w.recordedAt.slice(0, 40) : undefined,
        matched: Boolean(w.matched ?? true),
        score: Number.isFinite(Number(w.score)) ? Number(w.score) : 100,
        tip: String(w.tip || '').slice(0, 400),
      };
    });

  const hasAnyRecording = wordResults.some((w) => Boolean(w.recordedAudioUrl));
  if (!obj.submitted && !hasAnyRecording) return null;

  return {
    submitted: Boolean(obj.submitted || hasAnyRecording),
    recordedDurationSec: Number.isFinite(Number(obj.recordedDurationSec))
      ? Math.max(0, Math.min(600, Math.round(Number(obj.recordedDurationSec))))
      : wordResults.reduce((acc, w) => acc + (w.recordedDurationSec || 0), 0),
    recognizedTranscript: String(obj.recognizedTranscript || '').slice(0, 400),
    overallAccuracy: Number.isFinite(Number(obj.overallAccuracy))
      ? Number(obj.overallAccuracy)
      : 100,
    wordResults,
    aiSummaryFeedback: String(obj.aiSummaryFeedback || '').slice(0, 600),
    submittedAt:
      typeof obj.submittedAt === 'string'
        ? obj.submittedAt.slice(0, 40)
        : new Date().toISOString(),
  };
}

/** Strips all answer keys, explanations, and raw target/spoken strings before sending questions to client. */
function sanitizeQuizQuestions(questions: QuestionItem[]): SanitizedQuestionItem[] {
  return questions.map((q) => ({
    id: q.id,
    orderIndex: q.orderIndex,
    questionType: q.questionType,
    categoryLabel: q.categoryLabel,
    promptText: q.promptText,
    statementText: q.statementText,
    hasPromptAudio: q.hasPromptAudio,
    promptAudioUrl: q.promptAudioUrl,
    promptVideoUrl: q.promptVideoUrl,
    promptTtsToken:
      !q.promptAudioUrl && q.hasPromptAudio && q.targetWord
        ? encodeTtsText(q.targetWord)
        : undefined,
    options: (q.options || []).map((opt) => ({
      id: opt.id,
      text: opt.text,
      hasOptionAudio: opt.hasOptionAudio,
      audioUrl: opt.audioUrl,
      optionTtsToken:
        !opt.audioUrl && opt.hasOptionAudio
          ? encodeTtsText(opt.spokenText || q.targetWord || opt.text)
          : undefined,
    })),
    points: q.points,
  }));
}

export function registerChallengeRoutes(app: FastifyInstance, uploadsDir: string) {
  app.get('/api/event-status', async () => store.getChallengeEventState());

  app.get('/api/public/today', async () => {
    const eventState = store.getChallengeEventState();
    const c = store.getTodayChallenge();
    if (!c) return { challenge: null, ...eventState };
    return {
      challenge: {
        id: c.id,
        dayNumber: c.dayNumber,
        title: c.title,
        dateLabel: c.dateLabel,
        unlockDate: c.unlockDate,
        endsAt: store.getDayEndDate(c),
        resultsRevealed: store.isResultsRevealed(c),
        questionCount: c.questions.length,
        totalPoints: calcChallengeMaxPoints(c.questions),
        status: 'OPEN',
        isCompletedByMe: false,
        stars: 0,
        score: null,
        timeSpentMs: null,
      },
      ...eventState,
    };
  });

  app.post<{ Params: { dayNumber: string }; Body: { guestId?: string } }>(
    '/api/public/challenges/:dayNumber/start',
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge || !store.isDayUnlocked(challenge)) {
        return reply.status(403).send({
          code: 'DAY_LOCKED',
          message: 'Bài học hôm nay chưa được mở hoặc đang bị khóa bởi Ban tổ chức.',
        });
      }

      if (!challenge.questions || challenge.questions.length === 0) {
        return reply.status(400).send({
          code: 'NO_QUESTIONS',
          message: `${challenge.title} hiện chưa có câu hỏi nào. Vui lòng chờ Ban tổ chức cập nhật đề thi!`,
        });
      }

      const today = store.getTodayChallenge();
      if (!today || today.dayNumber !== dayNumber) {
        return reply.status(403).send({
          code: 'LOGIN_REQUIRED',
          message: 'Khách chỉ được làm bài của ngày hôm nay. Vui lòng đăng nhập để làm các bài khác.',
        });
      }

      const guestId = String(request.body?.guestId || crypto.randomUUID());
      const snapshot = store.buildGuestQuestions(dayNumber, guestId);
      const startedAt = Date.now();
      await redisService.setGuestQuizSession({
        guestId,
        dayNumber,
        startedAt,
        questionsSnapshot: snapshot,
      });

      return {
        dayNumber: today.dayNumber,
        title: today.title,
        dateLabel: today.dateLabel,
        guestId,
        startedAt,
        isGuest: true,
        questions: sanitizeQuizQuestions(snapshot),
        q11Words: Array.isArray(challenge.q11Words) ? challenge.q11Words : [],
      };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/public/challenges/:dayNumber/submit-guest',
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const parsed = submitGuestQuizSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' });
      }

      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge || !store.isDayUnlocked(challenge)) {
        return reply.status(403).send({
          code: 'DAY_LOCKED',
          message: 'Bài thi hôm nay đang bị khóa.',
        });
      }

      const { guestId, answers } = parsed.data;
      const guestSession = await redisService.getGuestQuizSession(guestId, dayNumber);
      const questionsToGrade = guestSession?.questionsSnapshot || challenge.questions;
      const serverElapsedMs = guestSession
        ? Math.max(2000, Date.now() - guestSession.startedAt)
        : Math.max(2000, Math.round(parsed.data.clientTimeMs || 60000));

      const { score, totalPoints, correctCount, wrongCount, detailedReview } =
        gradeQuestionsForReview(questionsToGrade, answers);

      const resultsRevealed = store.isResultsRevealed(challenge);
      const endsAt = store.getDayEndDate(challenge);
      const startedAt = guestSession?.startedAt || Date.now() - serverElapsedMs;

      const guestSubmissionToken = app.jwt.sign(
        {
          sub: `guest:${guestId}`,
          employeeId: 'GUEST',
          role: 'USER',
          typ: 'guest_sub',
          dayNumber,
          answers,
          timeSpentMs: serverElapsedMs,
          startedAt,
        },
        { expiresIn: '24h' }
      );

      await redisService.deleteGuestQuizSession(guestId, dayNumber);

      return {
        dayNumber,
        score: resultsRevealed ? score : null,
        totalPoints,
        correctCount: resultsRevealed ? correctCount : null,
        wrongCount: resultsRevealed ? wrongCount : null,
        timeSpentMs: serverElapsedMs,
        isGuest: true,
        resultsRevealed,
        endsAt,
        detailedReview: resultsRevealed ? detailedReview : null,
        guestSubmissionToken,
      };
    }
  );

  app.get('/api/public/leaderboard', async () => {
    const list = await store.getLeaderboard();
    return {
      topList: list.slice(0, 50),
      myRank: null,
    };
  });

  app.get('/api/challenges', { preHandler: [app.authenticate] }, async (request) => {
    const userId = request.user.sub;
    const challenges = store.getChallenges();
    const [attempts, activeCounts] = await Promise.all([
      store.getUserAttempts(userId),
      store.getAllActiveSessionCounts(),
    ]);
    const today = store.getTodayChallenge();

    const attemptByDay = new Map(attempts.map((a) => [a.dayNumber, a]));

    return Promise.all(
      challenges.map(async (c) => {
        const attempt = attemptByDay.get(c.dayNumber);
        const activeSession = attempt ? undefined : await store.getActiveSession(userId, c.dayNumber);
        const isUnlocked = store.isDayUnlocked(c);
        const isToday = today?.dayNumber === c.dayNumber;
        const isPassedDeadline = store.isDayPassedDeadline(c);
        const resultsRevealed = store.isResultsRevealed(c);
        const endsAt = store.getDayEndDate(c);

        const maxPoints = calcChallengeMaxPoints(c.questions);
        let stars = 0;
        if (attempt && resultsRevealed) {
          const displayScore = attempt.practiceScore ?? attempt.score;
          const ratio = maxPoints > 0 ? displayScore / maxPoints : 0;
          if (ratio >= 0.9) stars = 3;
          else if (ratio >= 0.6) stars = 2;
          else stars = 1;
        }

        let status: 'COMPLETED' | 'EXPIRED' | 'IN_PROGRESS' | 'OPEN' | 'LOCKED' = 'LOCKED';
        if (attempt) status = 'COMPLETED';
        else if (activeSession) status = 'IN_PROGRESS';
        else if (!isToday && isPassedDeadline && isUnlocked) status = 'EXPIRED';
        else if (isUnlocked) status = 'OPEN';

        return {
          id: c.id,
          dayNumber: c.dayNumber,
          title: c.title,
          dateLabel: c.dateLabel,
          unlockDate: c.unlockDate,
          endsAt,
          isToday,
          resultsRevealed,
          isPublished: c.isPublished,
          questionCount: c.questions.length,
          totalPoints: maxPoints,
          activePlayersCount: activeCounts[c.dayNumber] || 0,
          status,
          isCompletedByMe: Boolean(attempt),
          isExpired: Boolean(
            attempt?.isExpired || (!attempt && !isToday && isPassedDeadline && isUnlocked)
          ),
          stars,
          score: attempt ? (resultsRevealed ? attempt.score : null) : null,
          practiceScore: attempt
            ? resultsRevealed
              ? attempt.practiceScore ?? attempt.score
              : null
            : null,
          timeSpentMs: attempt?.timeSpentMs ?? null,
        };
      })
    );
  });

  app.post<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/start',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const userId = request.user.sub;
      const challenge = store.getChallengeByDay(dayNumber);

      if (!challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách này.' });
      }
      if (!store.isDayUnlocked(challenge)) {
        return reply.status(403).send({
          code: 'DAY_LOCKED',
          message: `${challenge.title} hiện đang khóa hoặc chưa được mở! Vui lòng quay lại sau khi Ban tổ chức mở khóa.`,
        });
      }

      if (!challenge.questions || challenge.questions.length === 0) {
        return reply.status(400).send({
          code: 'NO_QUESTIONS',
          message: `${challenge.title} hiện chưa có câu hỏi nào. Vui lòng quay lại sau khi Ban tổ chức cập nhật đề.`,
        });
      }

      const session = await store.startQuizSession(userId, dayNumber);
      if (!session) {
        return reply.status(400).send({ message: 'Không thể khởi tạo phiên làm bài.' });
      }

      const sanitizedQuestions = sanitizeQuizQuestions(session.questionsSnapshot);
      const isToday = store.getTodayChallenge()?.dayNumber === challenge.dayNumber;
      const isExpired = !isToday && store.isDayPassedDeadline(challenge);
      const hasProgress =
        (session.elapsedSeconds && session.elapsedSeconds > 0) ||
        (session.currentIndex && session.currentIndex > 0) ||
        (session.answers && Object.keys(session.answers).length > 0);

      return {
        dayNumber: challenge.dayNumber,
        title: challenge.title,
        dateLabel: challenge.dateLabel,
        startedAt: session.startedAt,
        currentIndex: session.currentIndex ?? 0,
        answers: session.answers ?? {},
        elapsedSeconds: session.elapsedSeconds ?? 0,
        q10ElapsedSeconds: session.q10ElapsedSeconds,
        resumed: Boolean(hasProgress),
        isExpired,
        questions: sanitizedQuestions,
        q11Words: Array.isArray(challenge.q11Words) ? challenge.q11Words : [],
      };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/sync-progress',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const parsed = syncQuizProgressSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ ok: false, message: 'Dữ liệu đồng bộ không hợp lệ.' });
      }
      const session = await store.syncQuizSessionProgress(
        request.user.sub,
        dayNumber,
        parsed.data
      );
      if (!session) {
        return reply.status(404).send({ ok: false, message: 'Không tìm thấy phiên làm bài.' });
      }
      return {
        ok: true,
        currentIndex: session.currentIndex ?? 0,
        elapsedSeconds: session.elapsedSeconds ?? 0,
        q10ElapsedSeconds: session.q10ElapsedSeconds,
      };
    }
  );

  app.get<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/session-status',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const userId = request.user.sub;
      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge) return reply.status(404).send({ status: 'NOT_FOUND' });

      const session = await store.getActiveSession(userId, dayNumber);
      const isUnlocked = store.isDayUnlocked(challenge);

      if (store.isSessionForceLocked(dayNumber, session?.startedAt)) {
        return {
          status: 'FORCE_LOCKED',
          message:
            '🔒 Ban tổ chức vừa khóa khẩn cấp thử thách này để cập nhật nội dung. Lượt làm hiện tại chưa bị tính, bạn có thể làm lại sau khi mở khóa!',
        };
      }
      if (!isUnlocked && session) {
        return {
          status: 'GRACE_PERIOD',
          message:
            '⚠️ Ban tổ chức vừa đóng cổng nhận người mới cho ngày này. Vì bạn đã vào thi trước khi khóa, bạn vẫn được phép hoàn thành và nộp bài bình thường!',
        };
      }
      if (!isUnlocked && !session) {
        return { status: 'FORCE_LOCKED', message: '🔒 Ngày thử thách này hiện đã bị khóa.' };
      }
      return { status: 'ACTIVE', message: null };
    }
  );

  app.post<{ Params: { dayNumber: string }; Body: { elapsedSeconds?: number } }>(
    '/api/challenges/:dayNumber/finish-q10',
    { preHandler: [app.authenticate] },
    async (request) => {
      const dayNumber = Number(request.params.dayNumber);
      const elapsedMs = await store.markSessionQ10Finished(
        request.user.sub,
        dayNumber,
        request.body?.elapsedSeconds
      );
      return { ok: true, elapsedMs };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/resume-quiz',
    { preHandler: [app.authenticate] },
    async (request) => {
      await store.clearSessionQ10Finished(request.user.sub, Number(request.params.dayNumber));
      return { ok: true };
    }
  );

  app.post<{
    Params: { dayNumber: string };
    Querystring: { wordId?: string };
    Body: { wordId?: number; filename?: string; base64Data?: string };
  }>(
    '/api/challenges/:dayNumber/q11-recording',
    { preHandler: [app.authenticate], bodyLimit: 3 * 1024 * 1024 },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 90) {
        return reply.status(400).send({ message: 'Số ngày thử thách không hợp lệ.' });
      }
      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }

      const safeUserKey = String(request.user.employeeId || request.user.sub || 'user')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 32) || 'user';

      let wordId = Number(request.query?.wordId || 0);
      let fileBuffer: Buffer | null = null;
      let ext = '.webm';

      if (request.isMultipart()) {
        const part = await request.file();
        if (!part) {
          return reply.status(400).send({ message: 'Không tìm thấy file âm thanh tải lên.' });
        }
        const fieldWordId = (part.fields?.wordId as { value?: string } | undefined)?.value;
        if (!wordId && fieldWordId) {
          wordId = Number(fieldWordId);
        }
        const origExt = path.extname(part.filename || '').toLowerCase();
        if (ALLOWED_Q11_AUDIO_EXTS.has(origExt)) {
          ext = origExt;
        } else if (part.mimetype?.includes('mp4') || part.mimetype?.includes('aac')) {
          ext = '.m4a';
        } else if (part.mimetype?.includes('ogg')) {
          ext = '.ogg';
        } else if (part.mimetype?.includes('wav')) {
          ext = '.wav';
        } else if (part.mimetype?.includes('mpeg')) {
          ext = '.mp3';
        }
        fileBuffer = await part.toBuffer();
      } else {
        const body = request.body || {};
        if (!wordId && body.wordId) wordId = Number(body.wordId);
        if (!body.base64Data) {
          return reply.status(400).send({ message: 'Thiếu dữ liệu âm thanh.' });
        }
        const origExt = path.extname(body.filename || 'recording.webm').toLowerCase();
        if (!ALLOWED_Q11_AUDIO_EXTS.has(origExt)) {
          return reply.status(400).send({ message: 'Định dạng file âm thanh không hỗ trợ.' });
        }
        ext = origExt;
        const cleanB64 = String(body.base64Data).includes(',')
          ? String(body.base64Data).split(',')[1]
          : String(body.base64Data);
        fileBuffer = Buffer.from(cleanB64, 'base64');
      }

      if (!Number.isInteger(wordId) || wordId < 1 || wordId > 10) {
        wordId = 1;
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        return reply.status(400).send({ message: 'Bản thu âm trống, vui lòng thu lại.' });
      }
      if (fileBuffer.length > MAX_Q11_AUDIO_BYTES) {
        return reply
          .status(413)
          .send({ message: 'File thu âm quá lớn (tối đa 2MB mỗi từ). Vui lòng thu ngắn gọn hơn.' });
      }

      const dayDirName = `day-${dayNumber}`;
      const targetDir = path.join(uploadsDir, 'q11-recordings', dayDirName);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      // Xóa file thu âm cũ của cùng user + cùng từ + cùng ngày để tiết kiệm dung lượng ổ cứng VM
      const prefix = `u-${safeUserKey}-w${wordId}-`;
      try {
        const existingFiles = fs.readdirSync(targetDir);
        for (const f of existingFiles) {
          if (f.startsWith(prefix)) {
            fs.unlinkSync(path.join(targetDir, f));
          }
        }
      } catch {
        // Ignore cleanup errors
      }

      const safeFilename = `${prefix}${Date.now()}${ext}`;
      const fullPath = path.join(targetDir, safeFilename);
      fs.writeFileSync(fullPath, fileBuffer);

      return {
        ok: true,
        wordId,
        audioUrl: `/api/uploads/q11-recordings/${dayDirName}/${safeFilename}`,
        size: fileBuffer.length,
      };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/submit',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const userId = request.user.sub;
      const parsed = submitQuizSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Dữ liệu nộp bài không hợp lệ.' });
      }

      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy thử thách.' });
      }

      const session = await store.getActiveSession(userId, dayNumber);
      const isUnlocked = store.isDayUnlocked(challenge);

      if (store.isSessionForceLocked(dayNumber, session?.startedAt)) {
        return reply.status(423).send({
          code: 'FORCE_LOCKED',
          message:
            '🔒 Ban tổ chức vừa khóa khẩn cấp ngày thi này để cập nhật đề. Lượt làm của bạn chưa bị tính, vui lòng quay lại sau!',
        });
      }
      if (!isUnlocked && !session) {
        return reply.status(403).send({
          code: 'DAY_LOCKED',
          message: 'Thử thách này đã đóng trước khi bạn bắt đầu làm bài.',
        });
      }

      let resolvedAnswers: Record<string, string> = parsed.data.answers || {};
      let serverElapsedMs: number;
      let startedAtMs = session?.startedAt || Date.now() - 60000;

      if (parsed.data.guestSubmissionToken) {
        try {
          const decoded = app.jwt.verify<{
            typ?: string;
            dayNumber?: number;
            answers?: Record<string, string>;
            timeSpentMs?: number;
            startedAt?: number;
          }>(parsed.data.guestSubmissionToken);
          if (decoded?.typ === 'guest_sub' && decoded.dayNumber === dayNumber) {
            resolvedAnswers = decoded.answers || resolvedAnswers;
            serverElapsedMs = Math.max(2000, Math.round(decoded.timeSpentMs || 60000));
            startedAtMs = decoded.startedAt || Date.now() - serverElapsedMs;
          } else {
            return reply.status(400).send({ message: 'Token bài làm khách không hợp lệ.' });
          }
        } catch {
          return reply.status(400).send({ message: 'Token bài làm khách đã hết hạn hoặc không hợp lệ.' });
        }
      } else if (session) {
        const wallClockMs = Math.max(
          2000,
          (session.q10FinishedAt || Date.now()) - session.startedAt
        );
        const syncedMinMs = (session.q10ElapsedSeconds || session.elapsedSeconds || 0) * 1000;
        serverElapsedMs = Math.max(2000, wallClockMs, syncedMinMs);
      } else {
        serverElapsedMs = 60000;
      }

      const questionsToGrade = session?.questionsSnapshot || challenge.questions;
      const { score: rawScore, totalPoints, correctCount, wrongCount, detailedReview } =
        gradeQuestionsForReview(questionsToGrade, resolvedAnswers);

      const endsAt = store.getDayEndDate(challenge);
      const isToday = store.getTodayChallenge()?.dayNumber === challenge.dayNumber;
      const isExpired = !isToday && store.isDayPassedDeadline(challenge);
      const officialScore = isExpired ? 0 : rawScore;
      const q11Pronunciation = sanitizeQ11Submission(parsed.data.q11Pronunciation);

      const { isFirstOfficialAttempt, climbedToTop1 } = await store.recordAttempt({
        id: crypto.randomUUID(),
        userId,
        challengeId: challenge.id,
        dayNumber,
        score: officialScore,
        practiceScore: rawScore,
        isExpired,
        correctCount,
        wrongCount,
        timeSpentMs: serverElapsedMs,
        answersDetail: {
          ...resolvedAnswers,
          _meta: { isExpired, rawScore },
          ...(q11Pronunciation ? { _q11: q11Pronunciation } : {}),
        },
        startedAt: new Date(startedAtMs).toISOString(),
        completedAt: new Date().toISOString(),
      });

      await store.completeActiveSession(userId, dayNumber);
      const resultsRevealed = isExpired ? true : store.isResultsRevealed(challenge);
      const isAdmin = request.user.role === 'ADMIN';

      return {
        dayNumber,
        score: resultsRevealed ? officialScore : null,
        practiceScore: resultsRevealed ? rawScore : null,
        isExpired,
        totalPoints,
        correctCount: resultsRevealed ? correctCount : null,
        wrongCount: resultsRevealed ? wrongCount : null,
        timeSpentMs: serverElapsedMs,
        isFirstOfficialAttempt,
        climbedToTop1,
        top1PushCampaign: null,
        submittedDuringGracePeriod: !isUnlocked && Boolean(session),
        endsAt,
        resultsRevealed,
        detailedReview: resultsRevealed ? detailedReview : null,
        q11Pronunciation,
        ...(isAdmin && !resultsRevealed
          ? {
              adminPreview: {
                score: officialScore,
                practiceScore: rawScore,
                correctCount,
                wrongCount,
                detailedReview,
              },
            }
          : {}),
        notice: isExpired
          ? 'Chế độ luyện tập. Bạn đã hoàn thành bài để luyện tập và xem đáp án, nhưng không được tính điểm vào Bảng Xếp Hạng.'
          : undefined,
      };
    }
  );

  app.get<{ Params: { dayNumber: string } }>(
    '/api/challenges/:dayNumber/result',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const userId = request.user.sub;
      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }

      const attempt = await store.getAttempt(userId, dayNumber);
      if (!attempt) {
        return reply.status(404).send({ message: 'Bạn chưa hoàn thành thử thách này.' });
      }

      const isToday = store.getTodayChallenge()?.dayNumber === challenge.dayNumber;
      const isExpired = Boolean(
        attempt.isExpired || (!isToday && store.isDayPassedDeadline(challenge))
      );
      const resultsRevealed = isExpired ? true : store.isResultsRevealed(challenge);
      const endsAt = store.getDayEndDate(challenge);
      const isAdmin = request.user.role === 'ADMIN';
      const q11Pronunciation = (attempt.answersDetail as Record<string, any>)?._q11 || null;

      if (!resultsRevealed) {
        const preview = isAdmin
          ? gradeQuestionsForReview(challenge.questions, attempt.answersDetail)
          : null;
        return {
          dayNumber,
          completed: true,
          resultsRevealed: false,
          isExpired,
          endsAt,
          score: null,
          practiceScore: null,
          totalPoints: calcChallengeMaxPoints(challenge.questions),
          correctCount: null,
          wrongCount: null,
          timeSpentMs: attempt.timeSpentMs,
          completedAt: attempt.completedAt,
          detailedReview: null,
          q11Pronunciation,
          ...(preview
            ? {
                adminPreview: {
                  score: attempt.score,
                  practiceScore: attempt.practiceScore ?? attempt.score,
                  correctCount: attempt.correctCount,
                  wrongCount: attempt.wrongCount,
                  detailedReview: preview.detailedReview,
                },
              }
            : {}),
          message:
            'Bài thi đã được ghi nhận thành công! Điểm và đáp án chi tiết sẽ được công bố vào lúc 00:00.',
        };
      }

      const { totalPoints, detailedReview } = gradeQuestionsForReview(
        challenge.questions,
        attempt.answersDetail
      );

      return {
        dayNumber,
        score: attempt.score,
        practiceScore: attempt.practiceScore ?? attempt.score,
        isExpired,
        totalPoints,
        correctCount: attempt.correctCount,
        wrongCount: attempt.wrongCount,
        timeSpentMs: attempt.timeSpentMs,
        resultsRevealed,
        endsAt,
        detailedReview,
        q11Pronunciation,
      };
    }
  );

  app.get('/api/leaderboard', { preHandler: [app.authenticate] }, async (request) => {
    const userId = request.user.sub;
    const list = await store.getLeaderboard();

    return {
      topList: list.slice(0, 50),
      myRank: list.find((item) => item.id === userId) || null,
    };
  });

  app.get('/api/profile/me', { preHandler: [app.authenticate] }, async (request, reply) => {
    const userId = request.user.sub;
    const user = await store.findUserById(userId);
    if (!user) {
      return reply.status(404).send({ message: 'Không tìm thấy thông tin nhân viên.' });
    }

    const [allRankings, attempts] = await Promise.all([
      store.getLeaderboard(),
      store.getUserAttempts(userId),
    ]);
    const myRankItem = allRankings.find((r) => r.id === userId);
    const isAdmin = user.role === 'ADMIN';
    const myRank = isAdmin ? null : myRankItem?.rank || allRankings.length;

    const safeAttempts = attempts.map((a) => {
      const c = store.getChallengeByDay(a.dayNumber);
      const isRevealed = c ? store.isResultsRevealed(c) : true;
      if (!isRevealed) {
        return {
          ...a,
          score: null,
          correctCount: null,
          wrongCount: null,
          answersDetail: {},
          resultsRevealed: false,
        };
      }
      return { ...a, resultsRevealed: true };
    });

    const revealedAttempts = safeAttempts.filter((a) => a.resultsRevealed);
    const resolvedTotalScore = isAdmin
      ? revealedAttempts.reduce((sum, a) => sum + (a.score || 0), 0)
      : myRankItem?.totalScore ?? user.totalScore;
    const resolvedTotalTimeMs = isAdmin
      ? revealedAttempts.reduce((sum, a) => sum + (a.timeSpentMs || 0), 0)
      : myRankItem?.totalTimeMs ?? user.totalTimeMs;
    const resolvedCompletedDays = isAdmin
      ? revealedAttempts.length
      : myRankItem?.completedDays ?? user.completedDays;

    return {
      user: {
        id: user.id,
        employeeId: user.employeeId,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        role: user.role,
        totalScore: resolvedTotalScore,
        totalTimeMs: resolvedTotalTimeMs,
        completedDays: resolvedCompletedDays,
        rank: myRank,
      },
      attempts: safeAttempts,
    };
  });

  app.get('/api/profile/devices', { preHandler: [app.authenticate] }, async (request) => {
    const currentUa = (request.headers['user-agent'] as string) || '';
    return { devices: store.getUserDevices(request.user.sub, currentUa) };
  });

  app.delete<{ Params: { deviceId: string } }>(
    '/api/profile/devices/:deviceId',
    { preHandler: [app.authenticate] },
    async (request) => {
      return { success: store.removeUserDevice(request.user.sub, request.params.deviceId) };
    }
  );
}
