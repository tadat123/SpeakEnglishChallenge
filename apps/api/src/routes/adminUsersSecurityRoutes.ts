import { FastifyInstance } from 'fastify';
import { store } from '../services/store.js';
import { pushService } from '../services/pushNotification.js';
import { redisService } from '../services/redisClient.js';
import { ipThreatManager } from '../middlewares/ddosProtection.js';
import { adminSendNotificationSchema } from '../utils/validators.js';

export function registerAdminUsersSecurityRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { day?: string } }>(
    '/api/admin/dashboard/stats',
    { preHandler: [app.requireAdmin] },
    async (request) => {
      const day = request.query?.day ? parseInt(request.query.day, 10) : undefined;
      return await store.getDashboardStats(day);
    }
  );

  app.get<{ Querystring: { search?: string; page?: string; limit?: string } }>(
    '/api/admin/users',
    { preHandler: [app.requireAdmin] },
    async (request) => {
      const search = request.query?.search || '';
      const page = request.query?.page ? parseInt(request.query.page, 10) : 1;
      const limit = request.query?.limit ? parseInt(request.query.limit, 10) : 200;
      return await store.getAdminUsers(search, page, limit);
    }
  );

  app.get<{ Params: { userId: string } }>(
    '/api/admin/users/:userId/details',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const details = await store.getAdminUserDetails(request.params.userId);
      if (!details) {
        return reply.status(404).send({ message: 'Không tìm thấy người dùng' });
      }
      return details;
    }
  );

  app.delete<{ Params: { userId: string } }>(
    '/api/admin/users/:userId',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const ok = await store.deleteUser(request.params.userId);
      if (!ok) {
        return reply.status(404).send({ message: 'Không tìm thấy người dùng cần xóa.' });
      }
      return { message: 'Đã xóa tài khoản người dùng thành công!' };
    }
  );

  app.post<{ Params: { userId: string }; Body: { newPassword?: string } }>(
    '/api/admin/users/:userId/reset-password',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const { newPassword } = request.body || {};
      if (!newPassword || newPassword.length < 6) {
        return reply.status(400).send({ message: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
      }
      const ok = await store.adminResetUserPassword(request.params.userId, newPassword);
      if (!ok) {
        return reply.status(404).send({ message: 'Không tìm thấy người dùng cần đổi mật khẩu.' });
      }
      return { message: 'Đã đặt lại mật khẩu thành công cho người dùng!' };
    }
  );

  app.post<{ Params: { userId: string } }>(
    '/api/admin/users/:userId/reset-progress',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const ok = await store.adminResetUserProgress(request.params.userId);
      if (!ok) {
        return reply.status(404).send({ message: 'Không tìm thấy người dùng cần reset tiến độ.' });
      }
      return { message: 'Đã xóa lịch sử bài thi và reset điểm của người dùng về 0!' };
    }
  );

  app.post(
    '/api/admin/notifications/send',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const parsed = adminSendNotificationSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          message: parsed.error.issues[0]?.message || 'Dữ liệu thông báo không hợp lệ',
        });
      }
      const { targetType, targetValue, notifType, title, body, targetUrl } = parsed.data;
      if (targetType === 'user' && !targetValue) {
        return reply
          .status(400)
          .send({ success: false, message: 'Vui lòng chọn nhân viên nhận thông báo' });
      }

      const result = await pushService.enqueuePersonalizedNotification({
        targetType,
        targetValue,
        notifType,
        title,
        body,
        targetUrl: targetUrl?.trim() || '#challenges',
      });

      if (!result.success) {
        return reply.status(400).send(result);
      }
      return result;
    }
  );

  app.get(
    '/api/admin/security/stats',
    { preHandler: [app.requireAdmin] },
    async () => {
      const [threatStats, redisStatus] = await Promise.all([
        ipThreatManager.getStats(),
        redisService.pingRedis(),
      ]);
      return {
        timestamp: new Date().toISOString(),
        threatStats,
        redisStatus,
        burstLimitPerSec: ipThreatManager.BURST_MAX_REQUESTS,
        serverSecurity: {
          sqlInjectionProtection:
            'ACTIVE (Parameterized Prisma SQL + WAF Query/Params/URL Scanner)',
          antiCheatProtection:
            'ACTIVE (Server Answer Stripping + Server Timer Floor + Quiz DevTools/Copy Lock)',
          ddosDefense: `ACTIVE (${redisStatus === 'connected' ? 'Redis Shared IP Jail & Rate-Limit' : 'In-Memory IP Jail'}, ${ipThreatManager.BURST_MAX_REQUESTS} req/s Burst Limiter, Slowloris Timeouts)`,
          securityHeaders: 'ACTIVE (Helmet HSTS, NoSniff, X-Frame DENY, Upload CSP Sandbox)',
        },
      };
    }
  );

  app.post<{ Body: { ip?: string } }>(
    '/api/admin/security/unban',
    { preHandler: [app.requireAdmin] },
    async (request, reply) => {
      const { ip } = request.body || {};
      if (!ip) {
        return reply.status(400).send({ message: 'Vui lòng cung cấp địa chỉ IP cần gỡ cấm.' });
      }
      await ipThreatManager.unbanIp(ip);
      return { message: `Đã mở khóa IP ${ip} thành công!` };
    }
  );
}
