import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import helmet from '@fastify/helmet';
import { store } from './services/store.js';
import { pushService } from './services/pushNotification.js';
import { redisService } from './services/redisClient.js';
import {
  ddosAndBotProtection,
  resolveClientIp,
  sanitizePrototypePollution,
} from './middlewares/ddosProtection.js';
import { sqlInjectionGuard } from './middlewares/sqlInjectionGuard.js';
import { registerAuthRoutes } from './routes/authRoutes.js';
import { registerChallengeRoutes } from './routes/challengeRoutes.js';
import { registerAdminUsersSecurityRoutes } from './routes/adminUsersSecurityRoutes.js';
import { registerAdminChallengeRoutes } from './routes/adminChallengeRoutes.js';
import { registerPushAndEventRoutes } from './routes/pushAndEventRoutes.js';

const DEFAULT_DEV_JWT_SECRET = 'speak-right-2026-super-secret-jwt-key';
const resolvedJwtSecret = process.env.JWT_SECRET || DEFAULT_DEV_JWT_SECRET;
if (
  process.env.NODE_ENV === 'production' &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEFAULT_DEV_JWT_SECRET)
) {
  console.warn(
    '[SECURITY WARNING] JWT_SECRET đang dùng khóa mặc định trên Production! Hãy cấu hình JWT_SECRET riêng trong .env.'
  );
}

const resolveUploadsDir = () => {
  if (process.env.UPLOADS_DIR) {
    return path.resolve(process.env.UPLOADS_DIR);
  }
  const fromRepoRoot = path.resolve(process.cwd(), 'apps', 'api', 'data', 'uploads');
  if (fs.existsSync(path.resolve(process.cwd(), 'apps', 'api'))) {
    return fromRepoRoot;
  }
  return path.resolve(process.cwd(), 'data', 'uploads');
};

const UPLOADS_DIR = resolveUploadsDir();
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = Fastify({
  logger: true,
  trustProxy: true,
  bodyLimit: 1024 * 1024,
  connectionTimeout: 10000,
  keepAliveTimeout: 5000,
});
app.server.headersTimeout = 6000;

app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
  try {
    const str = (body as string)?.trim();
    const json = str ? JSON.parse(str) : {};
    done(null, sanitizePrototypePollution(json));
  } catch (err: any) {
    err.statusCode = 400;
    done(err, undefined);
  }
});

await app.register(helmet, {
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  frameguard: { action: 'deny' },
  noSniff: true,
  xssFilter: true,
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
});

await app.register(cors, {
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'X-LoadTest-IP',
    'X-LoadTest-Secret',
  ],
  maxAge: 86400,
});

await app.register(multipart, {
  limits: {
    fileSize: 35 * 1024 * 1024,
    files: 1,
  },
});

await app.register(jwt, {
  secret: resolvedJwtSecret,
});

await app.register(rateLimit, {
  global: true,
  max: 1500,
  timeWindow: '1 minute',
  redis: redisService.getRawClient() || undefined,
  keyGenerator: (request) => resolveClientIp(request),
  errorResponseBuilder: (_request, context) => ({
    statusCode: 429,
    error: 'TOO_MANY_REQUESTS',
    message: `Quá giới hạn tần suất yêu cầu (${context.max} lượt / ${context.after}). Vui lòng chậm lại!`,
    retryAfter: context.ttl,
  }),
});

app.addHook('onRequest', ddosAndBotProtection);
app.addHook('preHandler', sqlInjectionGuard);

app.decorate('authenticate', async (request, reply) => {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ message: 'Phiên đăng nhập hết hạn hoặc không hợp lệ.' });
  }
});

app.decorate('requireAdmin', async (request, reply) => {
  try {
    await request.jwtVerify();
    if (request.user?.role !== 'ADMIN') {
      return reply
        .status(403)
        .send({ message: 'Chỉ Quản trị viên (Admin) mới có quyền thực hiện thao tác này.' });
    }
  } catch {
    return reply.status(401).send({ message: 'Vui lòng đăng nhập quyền Admin.' });
  }
});

function sendMediaFileWithRange(
  request: { headers: Record<string, unknown> },
  reply: any,
  filePath: string,
  contentType: string
) {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : '';

  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Type', contentType);
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header(
    'Content-Security-Policy',
    "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'none'; script-src 'none'; sandbox"
  );
  reply.header('Cache-Control', 'public, max-age=86400');

  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
    const start = rawStart ? parseInt(rawStart, 10) : 0;
    const end = rawEnd ? parseInt(rawEnd, 10) : fileSize - 1;
    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start < 0 ||
      start >= fileSize ||
      end < start
    ) {
      reply.header('Content-Range', `bytes */${fileSize}`);
      return reply.status(416).send();
    }
    const clampedEnd = Math.min(end, fileSize - 1);
    const chunkSize = clampedEnd - start + 1;
    reply.status(206);
    reply.header('Content-Range', `bytes ${start}-${clampedEnd}/${fileSize}`);
    reply.header('Content-Length', chunkSize);
    return reply.send(fs.createReadStream(filePath, { start, end: clampedEnd }));
  }

  reply.header('Content-Length', fileSize);
  return reply.send(fs.createReadStream(filePath));
}

app.get<{ Params: { filename: string } }>('/api/uploads/:filename', async (request, reply) => {
  const filename = path.basename(request.params.filename);
  const filePath = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return reply.status(404).send({ message: 'Không tìm thấy file media.' });
  }
  const ext = path.extname(filename).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
  };
  return sendMediaFileWithRange(request, reply, filePath, mimeMap[ext] || 'application/octet-stream');
});

app.get<{ Params: { dayDir: string; filename: string } }>(
  '/api/uploads/q11-recordings/:dayDir/:filename',
  async (request, reply) => {
    const dayDir = path.basename(request.params.dayDir || '');
    const filename = path.basename(request.params.filename || '');
    if (!/^day-\d{1,3}$/.test(dayDir) || !filename) {
      return reply.status(400).send({ message: 'Đường dẫn bản thu âm không hợp lệ.' });
    }
    const ext = path.extname(filename).toLowerCase();
    const audioMimeMap: Record<string, string> = {
      '.webm': 'audio/webm',
      '.mp4': 'audio/mp4',
      '.m4a': 'audio/mp4',
      '.ogg': 'audio/ogg',
      '.wav': 'audio/wav',
      '.mp3': 'audio/mpeg',
    };
    const contentType = audioMimeMap[ext];
    if (!contentType) {
      return reply.status(400).send({ message: 'Định dạng file âm thanh không được hỗ trợ.' });
    }
    const filePath = path.join(UPLOADS_DIR, 'q11-recordings', dayDir, filename);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return reply.status(404).send({ message: 'Không tìm thấy bản thu âm.' });
    }
    return sendMediaFileWithRange(request, reply, filePath, contentType);
  }
);

const API_VERSION = '2.0.0';

app.get('/api/health', async () => ({
  status: 'ok',
  version: API_VERSION,
  apiVersion: API_VERSION,
  service: 'Speak Right Daily Challenge 2026 API',
  instance: process.env.INSTANCE_ID || 'local-node-1',
  stateVersion: store.getStateVersion(),
  redis: await redisService.pingRedis(),
  timestamp: new Date().toISOString(),
}));

registerAuthRoutes(app);
registerChallengeRoutes(app, UPLOADS_DIR);
registerAdminUsersSecurityRoutes(app);
registerAdminChallengeRoutes(app, UPLOADS_DIR);
registerPushAndEventRoutes(app, API_VERSION);

if (process.env.IS_CRON_LEADER !== 'false' || redisService.isEnabled()) {
  console.log(
    `[Push Scheduler] Khởi động bộ lập lịch thông báo (${process.env.INSTANCE_ID || 'standalone'}, Redis lock=${redisService.isEnabled()})`
  );
  pushService.startAutoScheduler();
}

let shuttingDown = false;
async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Shutdown] Nhận tín hiệu ${signal}, đang đóng kết nối an toàn...`);
  pushService.stopAutoScheduler();
  try {
    await app.close();
  } catch {
    // ignore
  }
  await store.close();
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

const port = Number(process.env.PORT || 4000);
app.listen({ port, host: '0.0.0.0' }, (err, address) => {
  if (err) {
    app.log.error(err);
    process.exit(1);
  }
  console.log(`🚀 Speak Right 2026 Backend API đang chạy tại: ${address}`);
});
