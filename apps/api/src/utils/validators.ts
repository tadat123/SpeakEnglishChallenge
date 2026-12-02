import { z } from 'zod';

const genIdSchema = z
  .string()
  .trim()
  .regex(/^\d{8}$/, 'Số GEN phải gồm đúng 8 chữ số');

const strongPasswordSchema = z
  .string()
  .min(8, 'Mật khẩu phải từ 8 ký tự trở lên')
  .regex(/[A-Z]/, 'Mật khẩu cần có chữ HOA (A-Z)')
  .regex(/[a-z]/, 'Mật khẩu cần có chữ thường (a-z)')
  .regex(/\d/, 'Mật khẩu cần có chữ số (0-9)')
  .regex(/[^A-Za-z0-9]/, 'Mật khẩu cần có ký tự đặc biệt');

const personalEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Địa chỉ email không hợp lệ')
  .refine(
    (email) => {
      const domain = email.split('@')[1] || '';
      return domain !== 'samsung.com' && !domain.endsWith('.samsung.com');
    },
    {
      message: 'Không được sử dụng email @samsung.com. Vui lòng nhập Gmail cá nhân!',
    }
  );

export const registerSchema = z.object({
  employeeId: genIdSchema,
  fullName: z.string().trim().min(2, 'Vui lòng nhập họ và tên'),
  email: personalEmailSchema,
  phone: z.string().trim().optional().default(''),
  password: strongPasswordSchema,
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Vui lòng nhập Số GEN hoặc Gmail'),
  password: z.string().min(1, 'Vui lòng nhập mật khẩu'),
});

export const forgotPasswordSchema = z.object({
  email: personalEmailSchema,
  employeeId: genIdSchema.optional(),
  theme: z.enum(['light', 'dark']).optional(),
});

export const verifyOtpSchema = z.object({
  email: z.string().trim().min(1, 'Vui lòng nhập đầy đủ Gmail và mã xác thực OTP 6 số!'),
  otpOrToken: z.string().trim().min(1, 'Vui lòng nhập đầy đủ Gmail và mã xác thực OTP 6 số!'),
});

export const resetPasswordSchema = z.object({
  email: personalEmailSchema,
  otpOrToken: z.string().trim().min(6, 'Mã xác thực không hợp lệ'),
  newPassword: strongPasswordSchema,
  confirmPassword: z.string().optional(),
});

export const submitQuizSchema = z.object({
  answers: z.record(z.string(), z.string()).optional().default({}),
  clientTimeMs: z.number().finite().nonnegative().optional(),
  guestSubmissionToken: z.string().trim().optional(),
  q11Pronunciation: z.any().optional().nullable(),
});

export const submitGuestQuizSchema = z.object({
  guestId: z.string().trim().min(1, 'Thiếu mã phiên khách'),
  answers: z.record(z.string(), z.string()).optional().default({}),
  clientTimeMs: z.number().finite().nonnegative().optional(),
  q11Pronunciation: z.any().optional().nullable(),
});

export const syncQuizProgressSchema = z.object({
  currentIndex: z.number().int().min(0).optional(),
  answers: z.record(z.string(), z.string()).optional(),
  elapsedSeconds: z.number().finite().min(0).optional(),
  q10ElapsedSeconds: z.number().finite().min(0).optional(),
});

export const adminUnlockDaySchema = z.object({
  title: z.string().optional(),
  dateLabel: z.string().optional(),
  unlockNow: z.boolean().optional(),
  lockMode: z.enum(['GRACEFUL', 'FORCE']).optional(),
  forceRevealed: z.boolean().optional(),
});

export const adminStartScheduleSchema = z.object({
  totalDays: z.number().int().min(1).max(90).optional(),
  startFromDayNumber: z.number().int().min(1).max(90).optional(),
  startDateStr: z.string().optional(),
  lockPreviousDays: z.boolean().optional(),
  lockAllUntilStart: z.boolean().optional(),
});

export const adminQuestionSchema = z.object({
  questionType: z
    .enum(['CHOOSE_AUDIO', 'TRUE_FALSE', 'LISTEN_AND_CHOOSE', 'VOCAB_MEANING', 'FILL_IN_THE_BLANK'])
    .optional()
    .default('LISTEN_AND_CHOOSE'),
  categoryLabel: z.string().optional(),
  promptText: z.string().trim().min(1, 'Vui lòng nhập nội dung câu hỏi (promptText).'),
  statementText: z.string().optional(),
  targetWord: z.string().optional(),
  hasPromptAudio: z.boolean().optional(),
  audioNote: z.string().optional(),
  promptAudioUrl: z.string().optional(),
  promptVideoUrl: z.string().optional(),
  options: z.array(z.any()).optional(),
  correctOptionId: z.string().optional(),
  explanation: z.string().optional(),
  points: z.union([z.number(), z.string()]).optional(),
});

export const adminSendNotificationSchema = z.object({
  targetType: z.enum(['all', 'user']).optional().default('all'),
  targetValue: z.string().optional(),
  notifType: z.enum(['NEW_DAY_UNLOCKED', 'NEW_TOP_1', 'UNSTUDIED_REMINDER']).optional(),
  title: z.string().trim().min(1, 'Tiêu đề và nội dung thông báo là bắt buộc'),
  body: z.string().trim().min(1, 'Tiêu đề và nội dung thông báo là bắt buộc'),
  targetUrl: z.string().optional(),
});

export const pushSubscribeSchema = z.object({
  subscription: z
    .object({
      endpoint: z.string().optional(),
      keys: z
        .object({
          p256dh: z.string().optional(),
          auth: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  deviceId: z.string().nullable().optional(),
  employeeId: z.string().nullable().optional(),
  fullName: z.string().nullable().optional(),
  isPwaInstalled: z.boolean().optional(),
  userAgent: z.string().optional(),
});
