import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { QuestionItem, WorkplaceWordItem } from '@speak-right/shared';
import { store, BulkImportQuestionRow } from '../services/store.js';
import { pushService } from '../services/pushNotification.js';
import {
  adminQuestionSchema,
  adminStartScheduleSchema,
  adminUnlockDaySchema,
} from '../utils/validators.js';

const ALLOWED_MEDIA_EXTS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.mp4',
  '.webm',
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.avif',
]);

export function registerAdminChallengeRoutes(app: FastifyInstance, uploadsDir: string) {
  app.get<{ Params: { dayNumber: string } }>(
    '/api/admin/challenges/:dayNumber',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const challenge = store.getChallengeByDay(dayNumber);
      if (!challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }

      const sessions = await store.getActiveSessionsForDay(dayNumber);
      const activePlayers = sessions.map((s) => ({
        userId: s.userId,
        employeeId: s.employeeId,
        fullName: s.fullName,
        startedAt: new Date(s.startedAt).toISOString(),
        elapsedSeconds: Math.floor(((s.q10FinishedAt || Date.now()) - s.startedAt) / 1000),
        isAtQ11: Boolean(s.q10FinishedAt),
      }));

      return {
        ...challenge,
        isUnlocked: store.isDayUnlocked(challenge),
        isEnded: store.isDayPassedDeadline(challenge),
        resultsRevealed: store.isResultsRevealed(challenge),
        activePlayers,
      };
    }
  );

  app.put<{ Params: { dayNumber: string } }>(
    '/api/admin/challenges/:dayNumber/unlock',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const parsed = adminUnlockDaySchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' });
      }
      const body = parsed.data;

      const result = await store.updateChallengeDay(dayNumber, body);
      if (!result.challenge) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }

      let pushCampaign = null;
      let msg = `Đã cập nhật ${result.challenge.title} (${result.challenge.dateLabel})`;
      if (body.unlockNow === false) {
        msg =
          result.lockModeUsed === 'FORCE'
            ? `🔒 Đã KHÓA CƯỠNG CHẾ ${result.challenge.title} (Đã dừng ${result.activePlayersAffected} phiên đang làm dở).`
            : `🛡️ Đã KHÓA MỀM ${result.challenge.title}: Chặn người mới vào, nhưng vẫn cho phép ${result.activePlayersAffected} người đang làm dở được nộp bài nốt!`;
      } else if (body.unlockNow === true) {
        const qStatus = pushService.getQueueStatus();
        if (!qStatus.sentToday.morningNewDay) {
          pushCampaign = await pushService.enqueueNewDayUnlocked(result.challenge);
          msg = `🔓 Đã MỞ KHÓA ${result.challenge.title} & gửi thông báo bài mới (1 lần/ngày) chia đều tới ${pushCampaign.totalTargets} thiết bị PWA!`;
        } else {
          msg = `🔓 Đã MỞ KHÓA ${result.challenge.title} (Đã chặn gửi lặp thông báo vì hôm nay đã thông báo bài mới buổi sáng rồi!).`;
        }
      }

      return {
        message: msg,
        challenge: result.challenge,
        isUnlocked: result.isUnlocked,
        resultsRevealed: result.resultsRevealed,
        activePlayersAffected: result.activePlayersAffected,
        pushCampaign,
      };
    }
  );

  app.put<{ Params: { dayNumber: string }; Body: { forceRevealed?: boolean } }>(
    '/api/admin/challenges/:dayNumber/reveal',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const body = request.body || {};
      const existing = store.getChallengeByDay(dayNumber);
      if (!existing) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }
      if (!store.isDayUnlocked(existing) && !store.isDayPassedDeadline(existing)) {
        return reply.status(400).send({
          message: `Day ${dayNumber} chưa mở khóa hoặc sự kiện chưa bắt đầu, chưa thể công bố hay ẩn đáp án.`,
        });
      }
      const updated = await store.toggleRevealResults(dayNumber, body.forceRevealed);
      if (!updated) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }
      const isRevealed = store.isResultsRevealed(updated);
      return {
        message: isRevealed
          ? `📢 Đã CÔNG BỐ toàn bộ đáp án và điểm số Day ${dayNumber} cho toàn thể nhân viên!`
          : `🔒 Đã ẨN đáp án Day ${dayNumber} (Trở về chế độ chờ 00:00).`,
        challenge: updated,
        resultsRevealed: isRevealed,
      };
    }
  );

  const handleConfigureTotalDays = async (
    request: FastifyRequest,
    reply: FastifyReply
  ) => {
    const body = (request.body || {}) as { totalDays?: unknown };
    const totalDaysRaw = Number(body.totalDays);
    if (!Number.isFinite(totalDaysRaw) || totalDaysRaw < 1 || totalDaysRaw > 90) {
      return reply.status(400).send({
        message: 'Tổng số ngày thử thách phải nằm trong khoảng từ 1 đến 90 ngày.',
      });
    }
    const res = await store.configureChallengeDays(totalDaysRaw);
    const eventState = store.getChallengeEventState();
    return {
      ok: true,
      totalDays: res.totalDays,
      previousTotalDays: res.previousTotalDays,
      eventState,
      message: `✅ Đã cập nhật tổng lịch trình thành ${res.totalDays} ngày thử thách!`,
    };
  };

  app.put('/api/admin/challenges/total-days', { preHandler: [app.requireAdmin] }, handleConfigureTotalDays);
  app.post('/api/admin/challenges/total-days', { preHandler: [app.requireAdmin] }, handleConfigureTotalDays);

  app.post(
    '/api/admin/challenges/start-schedule',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const parsed = adminStartScheduleSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Dữ liệu lịch trình không hợp lệ.' });
      }
      const body = parsed.data;
      const res = await store.startChallengeSchedule(body);
      const eventState = store.getChallengeEventState();
      const totalDays = res.totalDays || store.getChallenges().length;
      if (body.lockAllUntilStart) {
        return {
          ok: true,
          message: `🔒 Đã khóa toàn bộ ${totalDays} ngày thử thách! Khi nào sẵn sàng, hãy chọn ngày bắt đầu và bấm "🚀 Start Challenge".`,
          eventState,
          ...res,
        };
      }
      if (res.unlockedDays.length === 0) {
        return {
          ok: true,
          message: `⏳ Đã hẹn lịch sự kiện (${totalDays} ngày) bắt đầu từ Day ${res.startFromDayNumber} (00:00 ngày ${res.startDateLabel})! Giao diện người dùng đang hiển thị đếm ngược chờ tới ngày khai mạc.`,
          eventState,
          ...res,
        };
      }
      return {
        ok: true,
        message: `🚀 Đã bắt đầu hành trình ${totalDays} ngày tính từ Day ${res.startFromDayNumber} (${res.startDateLabel})! Các ngày sau Day ${res.startFromDayNumber} đã được khóa và sẽ tự động mở lần lượt vào 00:00 mỗi ngày tiếp theo.`,
        eventState,
        ...res,
      };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/admin/challenges/:dayNumber/questions',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const parsed = adminQuestionSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Vui lòng nhập nội dung câu hỏi (promptText).' });
      }

      const body = parsed.data;
      const qType = body.questionType;
      const fillAnswer =
        qType === 'FILL_IN_THE_BLANK'
          ? String(body.targetWord || body.correctOptionId || '').trim()
          : String(body.targetWord || '').trim();

      const created = await store.addQuestionToDay(dayNumber, {
        questionType: qType,
        categoryLabel: body.categoryLabel || 'Câu hỏi tùy chỉnh',
        promptText: body.promptText.trim(),
        statementText: body.statementText?.trim() || undefined,
        targetWord: fillAnswer,
        hasPromptAudio: Boolean(body.hasPromptAudio),
        audioNote: body.audioNote || '',
        promptAudioUrl: body.promptAudioUrl?.trim() || undefined,
        promptVideoUrl: body.promptVideoUrl?.trim() || undefined,
        options: qType === 'FILL_IN_THE_BLANK' ? [] : Array.isArray(body.options) ? (body.options as QuestionItem['options']) : [],
        correctOptionId:
          qType === 'FILL_IN_THE_BLANK' ? fillAnswer.toLowerCase() : body.correctOptionId || 'A',
        explanation: body.explanation?.trim() || '',
        points: Number(body.points) || 10,
      });

      if (!created) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }

      return {
        message: `Đã thêm Câu ${created.orderIndex} vào Day ${dayNumber} thành công!`,
        question: created,
      };
    }
  );

  app.put<{ Params: { dayNumber: string; questionId: string } }>(
    '/api/admin/challenges/:dayNumber/questions/:questionId',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const questionId = request.params.questionId;
      const parsed = adminQuestionSchema.partial().safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ message: parsed.error.issues[0]?.message || 'Dữ liệu câu hỏi không hợp lệ.' });
      }
      const body = parsed.data;
      const isFill = body.questionType === 'FILL_IN_THE_BLANK';
      const fillAnswer = isFill
        ? String(body.targetWord || body.correctOptionId || '').trim()
        : body.targetWord?.trim();

      const updated = await store.updateQuestionInDay(dayNumber, questionId, {
        questionType: body.questionType,
        categoryLabel: body.categoryLabel,
        promptText: body.promptText,
        statementText: body.statementText,
        targetWord: fillAnswer,
        hasPromptAudio: body.hasPromptAudio,
        audioNote: body.audioNote,
        promptAudioUrl: body.promptAudioUrl,
        promptVideoUrl: body.promptVideoUrl,
        options: isFill ? [] : (body.options as QuestionItem['options'] | undefined),
        correctOptionId: isFill ? (fillAnswer || '').toLowerCase() : body.correctOptionId,
        explanation: body.explanation,
        points: Number(body.points) || 10,
      });

      if (!updated) {
        return reply.status(404).send({ message: 'Không tìm thấy câu hỏi cần sửa.' });
      }

      return {
        message: `Đã lưu thay đổi cho Câu ${updated.orderIndex} (Day ${dayNumber})!`,
        question: updated,
      };
    }
  );

  app.delete<{ Params: { dayNumber: string; questionId: string } }>(
    '/api/admin/challenges/:dayNumber/questions/:questionId',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const ok = await store.deleteQuestionFromDay(dayNumber, request.params.questionId);
      if (!ok) {
        return reply.status(404).send({ message: 'Không tìm thấy câu hỏi cần xóa.' });
      }
      return {
        message: `Đã xóa câu hỏi và cập nhật lại thứ tự câu trong Day ${dayNumber}.`,
      };
    }
  );

  app.post<{ Params: { dayNumber: string } }>(
    '/api/admin/challenges/:dayNumber/clone-to-all',
    { preHandler: [app.requireAdmin] },
    async (request) => {
      const dayNumber = Number(request.params.dayNumber);
      const count = await store.copyQuestionsToAllDays(dayNumber);
      return {
        message: `Đã đồng bộ bộ câu hỏi của Day ${dayNumber} sang ${count} ngày còn lại!`,
      };
    }
  );

  app.put<{
    Params: { dayNumber: string };
    Body: { q11Words?: WorkplaceWordItem[]; cloneToAllDays?: boolean };
  }>(
    '/api/challenges/:dayNumber/q11-words',
    { preHandler: [app.requireAdmin], bodyLimit: 15 * 1024 * 1024 },
    async (request, reply) => {
      const dayNumber = Number(request.params.dayNumber);
      const { q11Words, cloneToAllDays } = request.body || {};
      if (!Array.isArray(q11Words)) {
        return reply.status(400).send({ message: 'Danh sách từ vựng Câu 11 không hợp lệ.' });
      }
      const updated = await store.updateDayQ11Words(dayNumber, q11Words, Boolean(cloneToAllDays));
      if (!updated) {
        return reply.status(404).send({ message: 'Không tìm thấy ngày thử thách.' });
      }
      const totalDays = store.getChallenges().length;
      return {
        message: cloneToAllDays
          ? `Đã cập nhật bộ 5 từ vựng Câu 11 cho toàn bộ ${totalDays} ngày thử thách!`
          : `Đã cập nhật bộ 5 từ vựng Câu 11 cho Day ${dayNumber}!`,
        challenge: updated,
      };
    }
  );

  app.post<{
    Body: {
      questions?: BulkImportQuestionRow[];
      mode?: 'overwrite' | 'append';
      targetDayNumber?: number;
    };
  }>(
    '/api/admin/challenges/bulk-import',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const { questions, mode, targetDayNumber } = request.body || {};
      if (!Array.isArray(questions) || questions.length === 0) {
        return reply
          .status(400)
          .send({ message: 'Danh sách câu hỏi cần nhập không hợp lệ hoặc đang rỗng.' });
      }

      const result = await store.bulkImportQuestions(questions, {
        mode: mode === 'append' ? 'append' : 'overwrite',
        targetDayNumber: targetDayNumber ? Number(targetDayNumber) : undefined,
      });

      return {
        message: `Đã nhập thành công ${result.totalImported} câu hỏi cho ${result.daysAffected.length} ngày (${result.daysAffected.map((d) => `Day ${d}`).join(', ')})!`,
        ...result,
      };
    }
  );

  app.post(
    '/api/admin/upload-media',
    { bodyLimit: 35 * 1024 * 1024, preHandler: [app.requireAdmin] },
    async (request, reply) => {
      // 1. Streaming multipart upload (recommended)
      if (typeof (request as any).isMultipart === 'function' && (request as any).isMultipart()) {
        const part = await (request as any).file();
        if (!part) {
          return reply.status(400).send({ message: 'Thiếu dữ liệu file tải lên.' });
        }
        const ext = path.extname(part.filename || '').toLowerCase();
        if (!ALLOWED_MEDIA_EXTS.has(ext)) {
          part.file.resume();
          return reply.status(400).send({
            message: `Định dạng file "${ext || 'không xác định'}" không được phép! Chỉ hỗ trợ MP3, WAV, OGG, M4A, MP4, WEBM, JPG, PNG, GIF, WEBP, AVIF.`,
          });
        }
        const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
        const destPath = path.join(uploadsDir, safeName);
        await pipeline(part.file, fs.createWriteStream(destPath));
        return {
          message: 'Tải file media lên thành công!',
          url: `/api/uploads/${safeName}`,
        };
      }

      // 2. JSON Base64 fallback (backward-compatible)
      const { filename, base64Data } = (request.body || {}) as {
        filename?: string;
        base64Data?: string;
      };
      if (!filename || !base64Data) {
        return reply.status(400).send({ message: 'Thiếu dữ liệu file tải lên.' });
      }

      const ext = path.extname(filename).toLowerCase();
      if (!ALLOWED_MEDIA_EXTS.has(ext)) {
        return reply.status(400).send({
          message: `Định dạng file "${ext || 'không xác định'}" không được phép! Chỉ hỗ trợ MP3, WAV, OGG, M4A, MP4, WEBM, JPG, PNG, GIF, WEBP, AVIF.`,
        });
      }

      const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      await fs.promises.writeFile(
        path.join(uploadsDir, safeName),
        Buffer.from(cleanBase64, 'base64')
      );

      return {
        message: 'Tải file media lên thành công!',
        url: `/api/uploads/${safeName}`,
      };
    }
  );
}
