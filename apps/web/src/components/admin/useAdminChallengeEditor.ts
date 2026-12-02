import React, { useState } from 'react';
import type { Lang, WorkplaceWordItem } from '@speak-right/shared';
import { apiFetch, uploadMediaFile } from '../../utils/apiClient';
import { appDialog } from '../AppDialogProvider';
import { analyzeWordPronunciation } from '../q11/q11Analyzer';
import { ADMIN_I18N } from './adminTypes';

interface UseAdminChallengeEditorParams {
  token: string;
  selectedDay: number;
  dayDetail: any | null;
  setDayDetail: React.Dispatch<React.SetStateAction<any | null>>;
  at: (typeof ADMIN_I18N)[Lang];
  fetchDayDetail: (dayNum: number) => Promise<void>;
  onRefreshGlobal: () => void;
  showMessage: (msg: string, isErr?: boolean) => void;
}

const createEmptyQ11Word = (id: number): WorkplaceWordItem => ({
  id,
  word: '',
  spokenText: '',
  ipa: '',
  meaningVi: '',
  meaningEn: '',
  meaningKo: '',
  tip: '',
  tipVi: '',
  tipEn: '',
  tipKo: '',
});

export function useAdminChallengeEditor({
  token,
  selectedDay,
  dayDetail,
  setDayDetail,
  at,
  fetchDayDetail,
  onRefreshGlobal,
  showMessage,
}: UseAdminChallengeEditorParams) {
  const [editingQuestion, setEditingQuestion] = useState<any | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);

  const [showQ11Modal, setShowQ11Modal] = useState<boolean>(false);
  const [editingQ11Words, setEditingQ11Words] = useState<WorkplaceWordItem[]>([]);
  const [cloneQ11ToAllDays, setCloneQ11ToAllDays] = useState<boolean>(false);

  const handleUploadFile = async (
    file: File,
    onUploadedUrl: (url: string) => void,
    fieldKey: string,
  ) => {
    setUploadingField(fieldKey);
    try {
      const data = await uploadMediaFile(file, file.name, token);
      onUploadedUrl(data.url);
      showMessage(`Uploaded "${file.name}"!`);
    } catch (err: any) {
      showMessage(err?.message || 'Upload error', true);
    } finally {
      setUploadingField(null);
    }
  };

  const openCreateQuestionModal = () => {
    setIsCreatingNew(true);
    setEditingQuestion({
      questionType: 'LISTEN_AND_CHOOSE',
      categoryLabel: at.types[2].label.split(' (')[0],
      promptText: '',
      statementText: '',
      targetWord: '',
      hasPromptAudio: true,
      promptAudioUrl: '',
      promptVideoUrl: '',
      audioNote: '',
      correctOptionId: 'A',
      explanation: '',
      points: 10,
      options: [
        { id: 'A', text: '', spokenText: '', hasOptionAudio: false, audioUrl: '' },
        { id: 'B', text: '', spokenText: '', hasOptionAudio: false, audioUrl: '' },
        { id: 'C', text: '', spokenText: '', hasOptionAudio: false, audioUrl: '' },
      ],
    });
  };

  const openEditQuestionModal = (q: any) => {
    setIsCreatingNew(false);
    const cloned = JSON.parse(JSON.stringify(q));
    if (
      cloned.questionType === 'FILL_IN_THE_BLANK' &&
      !cloned.targetWord?.trim() &&
      cloned.correctOptionId
    ) {
      cloned.targetWord = cloned.correctOptionId;
    }
    setEditingQuestion(cloned);
  };

  const handleQuestionTypeChange = (newType: string) => {
    if (!editingQuestion) return;
    const foundType = at.types.find((t) => t.value === newType);
    let updatedOptions = [...(editingQuestion.options || [])];

    if (newType === 'TRUE_FALSE') {
      updatedOptions = [
        { id: 'A', text: 'True – Đúng', hasOptionAudio: false },
        { id: 'B', text: 'False – Sai', hasOptionAudio: false },
      ];
    } else if (newType === 'FILL_IN_THE_BLANK') {
      updatedOptions = [];
    } else {
      if (updatedOptions.length !== 3) {
        updatedOptions = [
          {
            id: 'A',
            text: newType === 'CHOOSE_AUDIO' ? 'Audio A' : '',
            spokenText: '',
            hasOptionAudio: newType === 'CHOOSE_AUDIO',
            audioUrl: '',
          },
          {
            id: 'B',
            text: newType === 'CHOOSE_AUDIO' ? 'Audio B' : '',
            spokenText: '',
            hasOptionAudio: newType === 'CHOOSE_AUDIO',
            audioUrl: '',
          },
          {
            id: 'C',
            text: newType === 'CHOOSE_AUDIO' ? 'Audio C' : '',
            spokenText: '',
            hasOptionAudio: newType === 'CHOOSE_AUDIO',
            audioUrl: '',
          },
        ];
      } else if (newType === 'CHOOSE_AUDIO') {
        updatedOptions = updatedOptions.map((o) => ({ ...o, hasOptionAudio: true }));
      }
    }

    setEditingQuestion({
      ...editingQuestion,
      questionType: newType,
      categoryLabel: foundType?.label.split(' (')[0] || editingQuestion.categoryLabel,
      hasPromptAudio:
        newType === 'TRUE_FALSE' ||
        newType === 'LISTEN_AND_CHOOSE' ||
        newType === 'FILL_IN_THE_BLANK',
      options: updatedOptions,
    });
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQuestion?.promptText?.trim()) {
      showMessage('Vui lòng nhập nội dung câu hỏi!', true);
      return;
    }

    const resolvedFillWord =
      editingQuestion.questionType === 'FILL_IN_THE_BLANK'
        ? (editingQuestion.targetWord || editingQuestion.correctOptionId || '').trim()
        : (editingQuestion.targetWord || '').trim();

    if (editingQuestion.questionType === 'FILL_IN_THE_BLANK' && !resolvedFillWord) {
      showMessage('Vui lòng nhập Từ vựng cần điền (Đáp án đúng)!', true);
      return;
    }

    const payload = {
      ...editingQuestion,
      targetWord: resolvedFillWord,
      options:
        editingQuestion.questionType === 'FILL_IN_THE_BLANK' ? [] : editingQuestion.options,
      correctOptionId:
        editingQuestion.questionType === 'FILL_IN_THE_BLANK'
          ? resolvedFillWord.toLowerCase()
          : editingQuestion.correctOptionId,
    };

    const url = isCreatingNew
      ? `/api/admin/challenges/${selectedDay}/questions`
      : `/api/admin/challenges/${selectedDay}/questions/${editingQuestion.id}`;
    const method = isCreatingNew ? 'POST' : 'PUT';

    try {
      const res = await apiFetch(url, {
        method,
        token,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showMessage(data.message || 'Lỗi khi lưu câu hỏi', true);
        return;
      }

      showMessage(data.message || 'Đã lưu câu hỏi thành công!');
      const savedQuestion = data.question;
      if (savedQuestion) {
        setDayDetail((prev: any) => {
          if (!prev) return prev;
          const currentList = prev.questions || [];
          const exists = currentList.some(
            (q: any) => q.id === savedQuestion.id || q.orderIndex === savedQuestion.orderIndex,
          );
          const updatedQuestions = exists
            ? currentList.map((q: any) =>
                q.id === savedQuestion.id || q.orderIndex === savedQuestion.orderIndex
                  ? savedQuestion
                  : q,
              )
            : [...currentList, savedQuestion];
          return { ...prev, questions: updatedQuestions };
        });
      } else {
        fetchDayDetail(selectedDay);
      }
      setEditingQuestion(null);
      onRefreshGlobal();
    } catch (err: any) {
      showMessage(err?.message || 'Lỗi mạng khi lưu câu hỏi', true);
    }
  };

  const handleDeleteQuestion = async (questionId: string, orderIndex: number) => {
    const confirmed = await appDialog.confirm({
      title: 'Xóa câu hỏi',
      message: `Bạn có chắc chắn muốn xóa Câu ${orderIndex} khỏi Day ${selectedDay} không?`,
      confirmText: 'Xóa câu hỏi',
      variant: 'danger',
    });
    if (!confirmed) return;
    try {
      const res = await apiFetch(`/api/admin/challenges/${selectedDay}/questions/${questionId}`, {
        method: 'DELETE',
        token,
      });
      const data = await res.json();
      if (res.ok) {
        showMessage(data.message || 'Đã xóa câu hỏi thành công!');
        setDayDetail((prev: any) => {
          if (!prev) return prev;
          return {
            ...prev,
            questions: (prev.questions || []).filter(
              (q: any) => q.id !== questionId && q.orderIndex !== orderIndex,
            ),
          };
        });
        fetchDayDetail(selectedDay);
        onRefreshGlobal();
      } else {
        showMessage(data.message || 'Lỗi khi xóa câu hỏi', true);
      }
    } catch (err: any) {
      showMessage(err?.message || 'Lỗi mạng khi xóa câu hỏi', true);
    }
  };

  const currentQ11Words: WorkplaceWordItem[] = Array.isArray(dayDetail?.q11Words)
    ? dayDetail.q11Words
    : [];

  const openEditQ11Modal = () => {
    const existing: WorkplaceWordItem[] = JSON.parse(JSON.stringify(currentQ11Words));
    while (existing.length < 5) {
      existing.push(createEmptyQ11Word(existing.length + 1));
    }
    setEditingQ11Words(existing.slice(0, 5));
    setCloneQ11ToAllDays(false);
    setShowQ11Modal(true);
  };

  const handleClearQ11Words = async () => {
    const confirmed = await appDialog.confirm({
      title: 'Xóa bộ từ vựng Câu 11',
      message: `Bạn có chắc chắn muốn xóa bộ từ vựng Câu 11 của Day ${selectedDay} để tự tạo mới sau không?`,
      confirmText: 'Xóa bộ từ',
      cancelText: 'Hủy',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      const res = await apiFetch(`/api/challenges/${selectedDay}/q11-words`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ q11Words: [], cloneToAllDays: false }),
      });
      const data = await res.json();
      if (res.ok) {
        showMessage(`Đã xóa bộ từ vựng Câu 11 của Day ${selectedDay}.`);
        fetchDayDetail(selectedDay);
        onRefreshGlobal();
      } else {
        showMessage(data.message || 'Lỗi khi xóa bộ từ vựng Câu 11', true);
      }
    } catch (err: any) {
      showMessage(err?.message || 'Lỗi mạng khi xóa bộ từ vựng Câu 11', true);
    }
  };

  const handleSaveQ11Words = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const enrichedWords = editingQ11Words.map((w, idx) => {
        const analysis = analyzeWordPronunciation({
          ...w,
          syllables: '',
        });
        const tipVal = (w.tip || w.tipVi || '').trim();
        return {
          ...w,
          id: idx + 1,
          spokenText: w.word.trim(),
          syllables: analysis.readableGuide,
          tip: tipVal,
          tipVi: tipVal,
        };
      });

      const res = await apiFetch(`/api/challenges/${selectedDay}/q11-words`, {
        method: 'PUT',
        token,
        body: JSON.stringify({
          q11Words: enrichedWords,
          cloneToAllDays: cloneQ11ToAllDays,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showMessage(data.message || 'Đã cập nhật 5 từ vựng Câu 11 thành công!');
        setShowQ11Modal(false);
        fetchDayDetail(selectedDay);
        onRefreshGlobal();
      } else {
        showMessage(data.message || 'Lỗi khi lưu bộ từ vựng', true);
      }
    } catch (err: any) {
      showMessage(err?.message || 'Lỗi mạng khi lưu từ vựng', true);
    }
  };

  return {
    editingQuestion,
    setEditingQuestion,
    isCreatingNew,
    uploadingField,
    handleUploadFile,
    openCreateQuestionModal,
    openEditQuestionModal,
    handleQuestionTypeChange,
    handleSaveQuestion,
    handleDeleteQuestion,
    showQ11Modal,
    setShowQ11Modal,
    editingQ11Words,
    setEditingQ11Words,
    cloneQ11ToAllDays,
    setCloneQ11ToAllDays,
    currentQ11Words,
    openEditQ11Modal,
    handleClearQ11Words,
    handleSaveQ11Words,
  };
}
