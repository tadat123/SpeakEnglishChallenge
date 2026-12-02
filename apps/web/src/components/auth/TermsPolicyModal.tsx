import React, { useEffect } from 'react';
import { CheckCircle2, FileText, ShieldCheck, X } from 'lucide-react';
import type { Lang } from '../../utils/i18n';

export interface TermsSection {
  title: string;
  body: string[];
}

export interface TermsContent {
  modalTitle: string;
  draftNotice: string;
  updatedAt: string;
  sections: TermsSection[];
  closeBtn: string;
  agreeBtn: string;
}

/**
 * Nội dung mẫu Chính sách & Điều khoản sử dụng.
 * Có thể thay thế trực tiếp nội dung từng mục trong hằng số này khi có văn bản chính thức.
 */
export const TERMS_AND_POLICY_CONTENT: Record<Lang, TermsContent> = {
  vi: {
    modalTitle: 'Chính Sách Bảo Mật & Điều Khoản Sử Dụng',
    draftNotice:
      'Bản mẫu tạm thời — Ban tổ chức sẽ cập nhật nội dung Chính sách & Điều khoản chính thức sau.',
    updatedAt: 'Phiên bản mẫu • 2026',
    sections: [
      {
        title: '1. Phạm vi & Đối tượng áp dụng',
        body: [
          'Nền tảng Speak Right Daily Challenge 2026 được xây dựng phục vụ chương trình rèn luyện phát âm tiếng Anh nội bộ cho cán bộ nhân viên.',
          'Bằng việc tạo tài khoản và tham gia chương trình, bạn xác nhận đã đọc, hiểu và đồng ý tuân thủ các quy định dưới đây.',
        ],
      },
      {
        title: '2. Thông tin đăng ký & Quyền riêng tư',
        body: [
          'Hệ thống chỉ thu thập các thông tin cần thiết để định danh tài khoản tham gia gồm: Số GEN (8 chữ số), Họ và tên, và địa chỉ Email cá nhân (không sử dụng email công ty).',
          'Thông tin cá nhân của bạn chỉ được sử dụng cho mục đích ghi nhận kết quả, xếp hạng nội bộ, gửi thông báo nhắc học và khôi phục mật khẩu.',
        ],
      },
      {
        title: '3. Dữ liệu làm bài & Bản thu âm luyện phát âm',
        body: [
          'Kết quả các bài kiểm tra hàng ngày và bản thu âm tự luyện phát âm (Câu 11) được lưu trữ an toàn trên hệ thống nhằm giúp bạn nghe lại, tự đánh giá tiến độ và phục vụ công tác tổ chức chương trình.',
          'Bản thu âm của người dùng chỉ phục vụ mục đích học tập nội bộ và không chia sẻ ra bên ngoài.',
        ],
      },
      {
        title: '4. Quy tắc công bằng & Trung thực',
        body: [
          'Mỗi nhân viên chỉ sử dụng một tài khoản tương ứng với Số GEN chính chủ.',
          'Nghiêm cấm các hành vi gian lận kỹ thuật, chia sẻ đáp án trong thời gian thử thách đang diễn ra hoặc can thiệp bất hợp pháp vào hệ thống.',
        ],
      },
      {
        title: '5. Thay đổi & Liên hệ hỗ trợ',
        body: [
          'Ban tổ chức có quyền cập nhật nội dung Chính sách & Điều khoản khi cần thiết và sẽ thông báo tới người tham gia.',
          'Mọi thắc mắc hoặc yêu cầu hỗ trợ về tài khoản và dữ liệu cá nhân, vui lòng liên hệ trực tiếp Ban tổ chức chương trình.',
        ],
      },
    ],
    closeBtn: 'Đóng',
    agreeBtn: 'Tôi đã đọc & Đồng ý',
  },
  en: {
    modalTitle: 'Privacy Policy & Terms of Use',
    draftNotice:
      'Sample placeholder — Official Policy & Terms content will be updated by the organizers.',
    updatedAt: 'Sample Version • 2026',
    sections: [
      {
        title: '1. Scope & Eligibility',
        body: [
          'Speak Right Daily Challenge 2026 is an internal English pronunciation training platform for employees.',
          'By creating an account and participating, you confirm that you have read, understood, and agreed to these terms.',
        ],
      },
      {
        title: '2. Registration Information & Privacy',
        body: [
          'We only collect essential account details: 8-digit GEN ID, Full Name, and personal Email address (company email addresses are not used).',
          'Your information is strictly used for progress tracking, internal leaderboards, study reminders, and password recovery.',
        ],
      },
      {
        title: '3. Quiz Results & Pronunciation Recordings',
        body: [
          'Daily quiz attempts and optional Question 11 voice recordings are stored securely so you can replay your voice and review your learning progress.',
          'Voice recordings are used strictly for internal learning purposes and are never shared externally.',
        ],
      },
      {
        title: '4. Fair Play & Integrity',
        body: [
          'Each participant must use one account registered with their own GEN ID.',
          'Sharing answers during active challenges, cheating, or attempting to tamper with the platform is strictly prohibited.',
        ],
      },
      {
        title: '5. Updates & Support',
        body: [
          'The organizers reserve the right to update these terms as needed and notify participants accordingly.',
          'For account or data inquiries, please contact the program organizers directly.',
        ],
      },
    ],
    closeBtn: 'Close',
    agreeBtn: 'I Have Read & Agree',
  },
  ko: {
    modalTitle: '개인정보 처리방침 및 이용약관',
    draftNotice:
      '임시 샘플 내용입니다 — 운영진의 공식 약관 문서로 추후 업데이트될 예정입니다.',
    updatedAt: '샘플 버전 • 2026',
    sections: [
      {
        title: '1. 적용 범위 및 대상',
        body: [
          'Speak Right Daily Challenge 2026은 사내 임직원의 영어 발음 향상을 위한 내부 학습 플랫폼입니다.',
          '계정을 생성하고 참여함으로써 아래 약관 및 방침을 읽고 동의한 것으로 간주됩니다.',
        ],
      },
      {
        title: '2. 수집하는 정보 및 개인정보 보호',
        body: [
          '본 시스템은 사번(8자리 GEN ID), 성명, 개인 이메일(사내 이메일 제외) 등 필수 정보만 수집합니다.',
          '수집된 정보는 학습 기록 관리, 사내 랭킹 집계, 알림 발송 및 비밀번호 복구 목적으로만 사용됩니다.',
        ],
      },
      {
        title: '3. 학습 결과 및 발음 녹음 데이터',
        body: [
          '일일 퀴즈 결과 및 문항 11 자율 발음 녹음 파일은 본인이 다시 듣고 복습할 수 있도록 안전하게 저장됩니다.',
          '녹음 데이터는 내부 학습 용도로만 사용되며 외부에 공유되지 않습니다.',
        ],
      },
      {
        title: '4. 공정한 참여 규칙',
        body: [
          '각 참여자는 본인 명의의 사번으로 1개의 계정만 사용해야 합니다.',
          '진행 중인 챌린지의 정답 유출, 부정행위 또는 시스템 비정상 접근은 금지됩니다.',
        ],
      },
      {
        title: '5. 약관 변경 및 문의',
        body: [
          '운영진은 필요 시 약관을 업데이트할 수 있으며 변경 사항은 참여자에게 안내됩니다.',
          '계정 및 개인정보 관련 문의는 프로그램 운영진에게 연락해 주세요.',
        ],
      },
    ],
    closeBtn: '닫기',
    agreeBtn: '확인 및 동의',
  },
};

interface TermsPolicyModalProps {
  show: boolean;
  lang: Lang;
  darkMode: boolean;
  onClose: () => void;
  onAgree: () => void;
}

export const TermsPolicyModal: React.FC<TermsPolicyModalProps> = ({
  show,
  lang,
  darkMode,
  onClose,
  onAgree,
}) => {
  useEffect(() => {
    if (!show) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [show, onClose]);

  if (!show) return null;

  const content = TERMS_AND_POLICY_CONTENT[lang] || TERMS_AND_POLICY_CONTENT.vi;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-policy-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[88vh] ${
          darkMode
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
            darkMode
              ? 'border-slate-800 bg-slate-900/95'
              : 'border-slate-100 bg-gradient-to-r from-blue-50/80 to-indigo-50/70'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="terms-policy-modal-title"
                className="text-sm sm:text-base font-black truncate"
              >
                {content.modalTitle}
              </h2>
              <p className={`text-[11px] font-semibold ${darkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                {content.updatedAt}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-full transition shrink-0 ${
              darkMode
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'bg-white text-slate-500 hover:bg-slate-100 border border-slate-200'
            }`}
            aria-label={content.closeBtn}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm leading-relaxed">
          <div
            className={`p-3 rounded-2xl border flex items-start gap-2 text-xs font-bold ${
              darkMode
                ? 'bg-amber-950/40 border-amber-800/70 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{content.draftNotice}</span>
          </div>

          <div className="space-y-4">
            {content.sections.map((section, idx) => (
              <div
                key={idx}
                className={`p-3.5 rounded-2xl border space-y-1.5 ${
                  darkMode
                    ? 'bg-slate-800/55 border-slate-700/80'
                    : 'bg-slate-50/80 border-slate-200/80'
                }`}
              >
                <h3 className="text-xs sm:text-sm font-black text-blue-600 dark:text-blue-400">
                  {section.title}
                </h3>
                {section.body.map((paragraph, pIdx) => (
                  <p
                    key={pIdx}
                    className={`text-xs leading-relaxed ${
                      darkMode ? 'text-slate-300' : 'text-slate-700'
                    }`}
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div
          className={`px-5 py-3.5 border-t flex flex-wrap items-center justify-end gap-2 ${
            darkMode ? 'border-slate-800 bg-slate-900/95' : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold border transition ${
              darkMode
                ? 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            {content.closeBtn}
          </button>
          <button
            type="button"
            onClick={onAgree}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-xs sm:text-sm font-extrabold shadow-md shadow-blue-600/25 flex items-center gap-1.5 transition"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{content.agreeBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
