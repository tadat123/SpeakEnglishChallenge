# 🛠️ HƯỚNG DẪN CÀI ĐẶT & TRIỂN KHAI BACKEND API (SPEAK RIGHT 2026)

Tài liệu chi tiết hướng dẫn thiết lập Backend API cho cuộc thi **Speak Right Daily Challenge 2026** từ môi trường phát triển (Local) đến môi trường sản xuất (Docker / Cloud / VPS) phục vụ từ quy mô thử nghiệm đến **20.000+ nhân viên**.

---

## 📋 Mục Lục
1. [Thông tin Tài khoản Quản trị viên (Admin) Mặc định](#1-thông-tin-tài-khoản-quản-trị-viên-admin-mặc-định)
2. [Cách 1: Chạy Local Nhanh (Node.js / TypeScript - 0đ)](#2-cách-1-chạy-local-nhanh-nodejs--typescript---0đ)
3. [Cách 2: Triển khai Cụm Docker Chịu Tải Cao (Postgres + PgBouncer + Redis + Nginx)](#3-cách-2-triển-khai-cụm-docker-chịu-tải-cao-postgres--pgbouncer--redis--nginx)
4. [Cách 3: Triển khai Đám Mây Miễn Phí (Render.com + Supabase + Upstash)](#4-cách-3-triển-khai-đám-mây-miễn-phí-rendercom--supabase--upstash)
5. [Cấu hình Gửi Email Khôi Phục Mật Khẩu (Gmail SMTP)](#5-cấu-hình-gửi-email-khôi-phục-mật-khẩu-gmail-smtp)
6. [Cấu hình Biến Môi Trường (.env)](#6-cấu-hình-biến-môi-trường-env)
7. [Danh sách API Endpoints Chính](#7-danh-sách-api-endpoints-chính)

---

## 1. Thông tin Tài khoản Quản trị viên (Admin) Mặc định

Toàn bộ dữ liệu giả lập (mock data) của nhân viên đã được dọn sạch hoàn toàn. Hệ thống chỉ giữ lại duy nhất 1 tài khoản Ban Tổ Chức (Admin) với điểm khởi tạo bằng **0**:

| Thông tin | Giá trị |
| :--- | :--- |
| **Số GEN (8 số)** | `88888888` |
| **Mật khẩu** | `Admin@2026` |
| **Email** | `admin.speakright@gmail.com` |
| **Vai trò** | `ADMIN` (Truy cập Admin CMS Portal tại `#admin`) |

> 💡 **Nhân viên thật tham gia cuộc thi:** Bấm tab **"Đăng ký"** trên giao diện, nhập Số GEN 8 chữ số, Họ tên, Gmail cá nhân (hệ thống chặn email nội bộ `@samsung.com` theo đúng yêu cầu bảo mật), và Mật khẩu chuẩn (hoa, thường, số, ký tự đặc biệt).

---

## 2. Cách 1: Chạy Local Nhanh (Node.js / TypeScript)

Ở môi trường Local, Backend API tự động dùng In-Memory Store khi chưa gắn `DATABASE_URL` / `REDIS_URL`, hoặc kết nối trực tiếp tới PostgreSQL + Redis cục bộ khi đã điền cấu hình trong `apps/api/.env` (hệ thống **không** lưu dữ liệu qua file `db.json`).

### Các bước thực hiện:

```bash
# 1. Di chuyển vào thư mục dự án
cd e:/Speak

# 2. Cài đặt toàn bộ dependencies (Workspaces Monorepo) & build gói dùng chung
npm install
npm run build:shared

# 3. Tạo file cấu hình môi trường cho Backend
cp apps/api/.env.example apps/api/.env

# 4. Khởi động Backend API (Cổng 4000)
npm run dev:api

# 5. Mở một Terminal khác và khởi động Frontend Web (Cổng 5173)
npm run dev:web
```

- **Backend API URL:** `http://localhost:4000`
- **Frontend Web URL:** `http://localhost:5173`
- **Kiểm tra sức khỏe Backend:** Truy cập `http://localhost:4000/api/health` trả về `{"status":"ok"}`.

---

## 3. Cách 2: Triển khai Cụm Docker Chịu Tải Cao (Postgres + PgBouncer + Redis + Nginx)

Dành cho môi trường sản xuất phục vụ **30.000+ nhân viên** (2.500+ người dùng đồng thời):

Cụm Docker bao gồm các dịch vụ được cấu hình sẵn trong `docker-compose.yml`:
1. **nginx:** Reverse proxy, cân bằng tải Least-Connections, phục vụ trực tiếp file tĩnh Frontend PWA & `/api/uploads/`, chống DDoS & Rate Limiting.
2. **api-1, api-2, api-3:** 3 instances Backend stateless chạy song song không điểm nghẽn.
3. **pgbouncer:** Connection pooler duy trì tối đa 5.000 kết nối đồng thời tới PostgreSQL.
4. **postgres:** Cơ sở dữ liệu quan hệ PostgreSQL 16 Alpine (Single Source of Truth).
5. **redis:** Lưu phiên làm bài thi (`ActiveQuizSession`), Leaderboard cache, Shared IP Jail, Cron Leader Election & Pub/Sub đồng bộ cache giữa 3 container.

### Các lệnh khởi chạy:

```bash
# Khởi động toàn bộ cụm container ở chế độ background
docker compose up -d --build

# Kiểm tra trạng thái các container
docker compose ps

# Xem log thời gian thực của cụm API
docker compose logs -f api-1

# Nạp dữ liệu gốc 30 ngày vào PostgreSQL container (chỉ chạy 1 lần đầu)
docker compose exec api-1 npm run db:push
docker compose exec api-1 npm run db:seed

# Tắt cụm khi cần bảo trì
docker compose down
```

---

## 4. Triển khai Đám Mây (Vercel Frontend + Cloud/VM Backend)

Bạn có thể deploy Frontend trên **Vercel** (`apps/web`, cấu hình biến `VITE_API_URL` trỏ về URL Backend HTTPS qua Cloudflare Tunnel) hoặc phục vụ chung qua **Nginx** ngay trên VM.

1. Tạo PostgreSQL (Supabase / Neon / VM Postgres) và Redis (Upstash / VM Redis).
2. Điền đầy đủ biến môi trường trong `.env`: `JWT_SECRET`, `ADMIN_DEFAULT_PASSWORD`, `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SMTP_USER`, `SMTP_PASS`, `FRONTEND_URL`.

---

## 5. Cấu hình Gửi Email Khôi Phục Mật Khẩu (Gmail SMTP)

Backend sử dụng `nodemailer` hỗ trợ gửi mã OTP 6 chữ số và Magic Link đặt lại mật khẩu trực tiếp về hòm thư Gmail của nhân viên:

1. Truy cập trang Quản lý Tài khoản Google: **https://myaccount.google.com/security**
2. Bật **Xác minh 2 bước (2-Step Verification)** (nếu chưa bật).
3. Tìm kiếm **"Mật khẩu ứng dụng" (App Passwords)**.
4. Đặt tên ứng dụng là `SpeakRight` $\rightarrow$ bấm **Tạo**.
5. Google sẽ cấp một mật khẩu gồm **16 ký tự** (dạng `abcd efgh ijkl mnop`).
6. Dán vào file `.env`:
   ```env
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=ten_email_cua_ban@gmail.com
   SMTP_PASS=abcdefghijklmnop
   SMTP_FROM="Speak Right Challenge 2026 <no-reply@speakright2026.com>"
   ```

*(Lưu ý: Nếu không cấu hình SMTP_USER và SMTP_PASS, Backend sẽ tự động chuyển sang chế độ **Demo Preview**, trả về mã OTP trực tiếp trên giao diện để thuận tiện test thử nghiệm).*

---

## 6. Cấu hình Biến Môi Trường (.env)

Tạo file `apps/api/.env` dựa trên bảng mẫu sau:

```env
# ==================== CẤU HÌNH SERVER ====================
PORT=4000
NODE_ENV=production
JWT_SECRET=speak-right-2026-super-secret-jwt-key
FRONTEND_URL=https://tadat123.github.io/SpeakEnglishChallenge

# ==================== CƠ SỞ DỮ LIỆU POSTGRESQL ====================
# Khuyến nghị trỏ DATABASE_URL qua PgBouncer trên production và DIRECT_URL trực tiếp về PostgreSQL
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/speakright"
DIRECT_URL="postgresql://postgres:postgres@localhost:5432/speakright"

# ==================== REDIS (SESSIONS, CACHE, IP JAIL, CRON LOCK) ====================
# Để trống nếu chạy dev đơn node (tự động fallback về In-Memory)
REDIS_URL=""

# ==================== VAPID WEB PUSH KEYS ====================
VAPID_PUBLIC_KEY=""
VAPID_PRIVATE_KEY=""
VAPID_SUBJECT="mailto:admin.speakright@gmail.com"

# ==================== GMAIL SMTP GỬI MAIL THẬT ====================
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=""
SMTP_PASS=""
SMTP_FROM="Speak Right Challenge 2026 <no-reply@speakright2026.com>"
```

---

## 7. Danh sách API Endpoints Chính

| Method | Endpoint | Quyền | Mô tả |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Kiểm tra trạng thái máy chủ |
| `POST` | `/api/auth/register` | Public | Đăng ký tài khoản (chặn `@samsung.com`) |
| `POST` | `/api/auth/login` | Public | Đăng nhập bằng GEN (8 số) hoặc Gmail |
| `POST` | `/api/auth/forgot-password` | Public | Gửi mã OTP khôi phục mật khẩu |
| `POST` | `/api/auth/reset-password` | Public | Xác thực OTP & đổi mật khẩu mới |
| `GET` | `/api/challenges` | User / Admin | Lấy danh sách 30 ngày thử thách |
| `POST` | `/api/challenges/:day/start` | User / Admin | Bắt đầu làm bài thi (Tạo đề thi Snapshot) |
| `GET` | `/api/challenges/:day/session-status` | User / Admin | Kiểm tra khóa khẩn cấp thời gian thực |
| `POST` | `/api/challenges/:day/submit` | User / Admin | Nộp bài thi & Server chấm điểm |
| `GET` | `/api/leaderboard` | User / Admin | Bảng xếp hạng Top 50 toàn công ty / phòng ban |
| `GET` | `/api/profile/me` | User / Admin | Thông tin cá nhân & lịch sử các ngày thi |
| `GET` | `/api/admin/challenges/:day` | **Admin only** | Chi tiết ngày thi kèm đáp án & người thi trực tuyến |
| `PUT` | `/api/admin/challenges/:day/unlock` | **Admin only** | Mở/Khóa ngày thi (Hỗ trợ Soft Lock & Force Lock) |
| `POST` | `/api/admin/challenges/:day/questions`| **Admin only** | Thêm câu hỏi (Chữ, Âm thanh, Video) |
| `PUT` | `/api/admin/challenges/:day/questions/:id`| **Admin only** | Sửa nội dung/đáp án câu hỏi |
| `DELETE`| `/api/admin/challenges/:day/questions/:id`| **Admin only** | Xóa câu hỏi |
| `POST` | `/api/admin/challenges/:day/clone-to-all` | **Admin only** | Đồng bộ đề của 1 ngày sang cả 30 ngày |
| `POST` | `/api/admin/upload-media` | **Admin only** | Tải lên file Audio/Video/Ảnh (Multipart hoặc Base64) |
