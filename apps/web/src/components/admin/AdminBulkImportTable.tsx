import React from 'react';
import { Eye, Trash2 } from 'lucide-react';
import {
  BulkParsedQuestionRow,
  BulkQuestionType,
  QUESTION_TYPE_OPTIONS,
} from './bulkImportHelpers';

interface AdminBulkImportTableProps {
  rows: BulkParsedQuestionRow[];
  bulkTargetMode: 'auto' | 'current';
  selectedDay: number;
  effectiveMaxDays: number;
  previewIndex: number;
  showLivePreview: boolean;
  darkMode: boolean;
  inputBg: string;
  onUpdateRow: (index: number, patch: Partial<BulkParsedQuestionRow>) => void;
  onRemoveRow: (index: number) => void;
  onSelectPreview: (index: number) => void;
}

export const AdminBulkImportTable: React.FC<AdminBulkImportTableProps> = ({
  rows,
  bulkTargetMode,
  selectedDay,
  effectiveMaxDays,
  previewIndex,
  showLivePreview,
  darkMode,
  inputBg,
  onUpdateRow,
  onRemoveRow,
  onSelectPreview,
}) => {
  return (
    <div className="border rounded-2xl overflow-hidden max-h-80 overflow-y-auto shadow-inner">
      <table className="w-full text-left text-xs">
        <thead
          className={`sticky top-0 z-10 text-[10px] uppercase font-black tracking-wider border-b ${
            darkMode
              ? 'bg-slate-800 text-slate-300 border-slate-700'
              : 'bg-slate-100 text-slate-600 border-slate-200'
          }`}
        >
          <tr>
            <th className="p-2 text-center w-24">Day (Chọn)</th>
            <th className="p-2 text-center w-12">#</th>
            <th className="p-2 w-48">Dạng câu (Dropdown)</th>
            <th className="p-2">Nội dung câu hỏi (Prompt)</th>
            <th className="p-2">Phương án A / B / C / D hoặc Từ điền</th>
            <th className="p-2 text-center w-36">Đ/Án Đúng (Chọn)</th>
            <th className="p-2 text-center w-16">Điểm</th>
            <th className="p-2 text-center w-20">Thao tác</th>
          </tr>
        </thead>
        <tbody
          className={`divide-y ${
            darkMode ? 'divide-slate-800 text-slate-200' : 'divide-slate-100 text-slate-700'
          }`}
        >
          {rows.map((q, idx) => (
            <tr
              key={idx}
              className={`transition ${
                previewIndex === idx && showLivePreview
                  ? darkMode
                    ? 'bg-indigo-950/45 ring-1 ring-inset ring-indigo-500/60'
                    : 'bg-indigo-50/80 ring-1 ring-inset ring-indigo-300'
                  : 'hover:bg-blue-50/50 dark:hover:bg-slate-800/50'
              }`}
            >
              <td className="p-1.5 text-center">
                {bulkTargetMode === 'current' ? (
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    Day {selectedDay}
                  </span>
                ) : (
                  <select
                    value={q.dayNumber}
                    onChange={(e) =>
                      onUpdateRow(idx, { dayNumber: Number(e.target.value) || 1 })
                    }
                    className={`px-2 py-1 rounded-lg border text-[11px] font-bold outline-none ${inputBg}`}
                  >
                    {Array.from({ length: effectiveMaxDays }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        Day {d}
                      </option>
                    ))}
                  </select>
                )}
              </td>

              <td className="p-1.5 text-center font-bold text-slate-400">
                {q.orderIndex}
              </td>

              <td className="p-1.5">
                <select
                  value={q.questionType}
                  onChange={(e) =>
                    onUpdateRow(idx, {
                      questionType: e.target.value as BulkQuestionType,
                    })
                  }
                  className={`w-full px-2 py-1.5 rounded-lg border text-[11px] font-extrabold outline-none ${
                    darkMode
                      ? 'bg-slate-900 border-blue-500/60 text-blue-300'
                      : 'bg-blue-50/70 border-blue-300 text-blue-900'
                  }`}
                >
                  {QUESTION_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </td>

              <td className="p-1.5 min-w-[180px]">
                <input
                  type="text"
                  value={q.promptText}
                  onChange={(e) => onUpdateRow(idx, { promptText: e.target.value })}
                  placeholder="Nhập nội dung câu hỏi..."
                  className={`w-full px-2 py-1 rounded-lg border text-xs font-semibold outline-none ${inputBg}`}
                />
              </td>

              <td className="p-1.5 max-w-xs text-[11px]">
                {q.questionType === 'FILL_IN_THE_BLANK' ? (
                  <input
                    type="text"
                    value={q.targetWord}
                    onChange={(e) => onUpdateRow(idx, { targetWord: e.target.value })}
                    placeholder="Nhập từ tiếng Anh cần điền (VD: Feedback)..."
                    className={`w-full px-2 py-1 rounded-lg border text-xs font-black border-purple-400 outline-none ${inputBg}`}
                  />
                ) : q.questionType === 'TRUE_FALSE' ? (
                  <span className="text-slate-500 font-semibold">
                    A: {q.optionA || 'True – Đúng'} | B: {q.optionB || 'False – Sai'}
                  </span>
                ) : (
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="text"
                      value={q.optionA}
                      onChange={(e) => onUpdateRow(idx, { optionA: e.target.value })}
                      placeholder="Đáp án A"
                      className={`px-1.5 py-0.5 rounded border text-[11px] outline-none ${inputBg}`}
                    />
                    <input
                      type="text"
                      value={q.optionB}
                      onChange={(e) => onUpdateRow(idx, { optionB: e.target.value })}
                      placeholder="Đáp án B"
                      className={`px-1.5 py-0.5 rounded border text-[11px] outline-none ${inputBg}`}
                    />
                    <input
                      type="text"
                      value={q.optionC}
                      onChange={(e) => onUpdateRow(idx, { optionC: e.target.value })}
                      placeholder="Đáp án C"
                      className={`px-1.5 py-0.5 rounded border text-[11px] outline-none ${inputBg}`}
                    />
                    <input
                      type="text"
                      value={q.optionD}
                      onChange={(e) => onUpdateRow(idx, { optionD: e.target.value })}
                      placeholder="Đáp án D (tùy chọn)"
                      className={`px-1.5 py-0.5 rounded border text-[11px] outline-none ${inputBg}`}
                    />
                  </div>
                )}
              </td>

              <td className="p-1.5 text-center">
                {q.questionType === 'FILL_IN_THE_BLANK' ? (
                  <span
                    className="px-2 py-1 rounded-lg bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 font-black text-[11px] inline-block truncate max-w-[130px]"
                    title="Không phân biệt chữ HOA / chữ thường"
                  >
                    {q.targetWord || q.correctOptionId || 'Chưa nhập'}
                  </span>
                ) : q.questionType === 'TRUE_FALSE' ? (
                  <select
                    value={q.correctOptionId === 'B' ? 'B' : 'A'}
                    onChange={(e) =>
                      onUpdateRow(idx, { correctOptionId: e.target.value })
                    }
                    className={`w-full px-2 py-1.5 rounded-lg border text-[11px] font-black outline-none ${
                      darkMode
                        ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-400 text-emerald-900'
                    }`}
                  >
                    <option value="A">A — True (Đúng)</option>
                    <option value="B">B — False (Sai)</option>
                  </select>
                ) : (
                  <select
                    value={
                      ['A', 'B', 'C', 'D'].includes(q.correctOptionId)
                        ? q.correctOptionId
                        : 'A'
                    }
                    onChange={(e) =>
                      onUpdateRow(idx, { correctOptionId: e.target.value })
                    }
                    className={`w-full px-2 py-1.5 rounded-lg border text-[11px] font-black outline-none ${
                      darkMode
                        ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-400 text-emerald-900'
                    }`}
                  >
                    <option value="A">Đáp án A</option>
                    <option value="B">Đáp án B</option>
                    <option value="C">Đáp án C</option>
                    {(q.optionD?.trim() || q.correctOptionId === 'D') && (
                      <option value="D">Đáp án D</option>
                    )}
                  </select>
                )}
              </td>

              <td className="p-1.5 text-center">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={q.points}
                  onChange={(e) =>
                    onUpdateRow(idx, {
                      points: Math.max(1, parseInt(e.target.value, 10) || 10),
                    })
                  }
                  className={`w-14 px-1.5 py-1 rounded-lg border text-center font-mono font-bold text-xs outline-none ${inputBg}`}
                />
              </td>

              <td className="p-1.5 text-center">
                <div className="flex items-center justify-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectPreview(idx)}
                    className={`p-1 rounded-lg transition ${
                      previewIndex === idx && showLivePreview
                        ? 'bg-indigo-600 text-white'
                        : 'text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                    }`}
                    title="Xem trước giao diện câu hỏi này khi lên bài thi"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveRow(idx)}
                    className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                    title="Xóa dòng câu hỏi này"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
