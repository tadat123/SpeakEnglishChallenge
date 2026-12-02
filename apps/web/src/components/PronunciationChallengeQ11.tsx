import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Volume2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Cloud,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { Lang, WorkplaceWordItem } from '@speak-right/shared';
import { playPronunciation } from '../utils/audio';
import { apiFetch, resolveMediaUrl } from '../utils/apiClient';
import { Q11SubmissionData, Q11_TEXT } from './q11/q11Data';
import { analyzeWordPronunciation, getWordSyllableGuide } from './q11/q11Analyzer';
import { AutoPronunciationGraphic } from './q11/AutoPronunciationGraphic';

export type { Q11SubmissionData };

interface PronunciationChallengeQ11Props {
  lang: Lang;
  darkMode: boolean;
  value?: Q11SubmissionData | null;
  onChange: (data: Q11SubmissionData) => void;
  words?: WorkplaceWordItem[];
  token?: string | null;
  dayNumber?: number;
}

interface WordRecordingEntry {
  localUrl?: string;
  serverUrl?: string;
  durationSec: number;
  uploading: boolean;
  error?: string;
  recordedAt?: string;
}

const MAX_WORD_RECORD_SEC = 20;
const RECORDING_BITRATE_BPS = 24000; // 24 kbps (~35-50 KB per 15s word recording)

function pickSupportedAudioFormat(): { mimeType: string; ext: string } {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: '.webm' };
  }
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'audio/webm;codecs=opus', ext: '.webm' },
    { mimeType: 'audio/webm', ext: '.webm' },
    { mimeType: 'audio/mp4;codecs=mp4a.40.2', ext: '.m4a' },
    { mimeType: 'audio/mp4', ext: '.m4a' },
    { mimeType: 'audio/ogg;codecs=opus', ext: '.ogg' },
  ];
  for (const c of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // Ignore browser quirks
    }
  }
  return { mimeType: '', ext: '.m4a' };
}

function inferExtFromMime(mime: string, fallbackExt: string): string {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('webm')) return '.webm';
  if (lower.includes('mp4') || lower.includes('aac') || lower.includes('m4a')) return '.m4a';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('wav')) return '.wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  return fallbackExt;
}

export const PronunciationChallengeQ11: React.FC<PronunciationChallengeQ11Props> = ({
  lang,
  darkMode,
  value,
  onChange,
  words,
  token,
  dayNumber,
}) => {
  const qt = Q11_TEXT[lang];
  const effectiveWords = words ? words.slice(0, 5) : [];

  const [recordingWordId, setRecordingWordId] = useState<number | null>(null);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [activeWordId, setActiveWordId] = useState<number | null>(null);

  const [wordRecordings, setWordRecordings] = useState<Record<number, WordRecordingEntry>>(() => {
    const initial: Record<number, WordRecordingEntry> = {};
    if (value?.wordResults && Array.isArray(value.wordResults)) {
      value.wordResults.forEach((wr, idx) => {
        const wId = wr.wordId ?? idx + 1;
        const url = wr.recordedAudioUrl || '';
        // Only hydrate persistent server URLs (blob: URLs become invalid after page reload)
        if (url && !url.startsWith('blob:')) {
          initial[wId] = {
            serverUrl: url,
            durationSec: wr.recordedDurationSec || 1,
            uploading: false,
            recordedAt: wr.recordedAt,
          };
        }
      });
    }
    return initial;
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const wordRecordingsRef = useRef<Record<number, WordRecordingEntry>>(wordRecordings);
  wordRecordingsRef.current = wordRecordings;

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      try {
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      } catch {}
      blobUrlsRef.current.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
      blobUrlsRef.current.clear();
    };
  }, []);

  const buildPayload = (
    recordingsMap: Record<number, WordRecordingEntry>,
    markSubmitted: boolean
  ): Q11SubmissionData => {
    let totalDurationSec = 0;
    let recordedCount = 0;

    const wordResults = effectiveWords.map((w, idx) => {
      const wId = w.id || idx + 1;
      const rec = recordingsMap[wId];
      const recUrl = rec?.serverUrl || rec?.localUrl || undefined;
      if (recUrl) {
        recordedCount += 1;
        totalDurationSec += rec?.durationSec || 1;
      }
      const tip = w.tip || (lang === 'vi' ? w.tipVi : lang === 'en' ? w.tipEn : w.tipKo);
      return {
        wordId: wId,
        word: w.word,
        ipa: w.ipa,
        syllables: getWordSyllableGuide(w),
        imageUrl: w.imageUrl,
        audioUrl: w.audioUrl,
        recordedAudioUrl: recUrl,
        recordedDurationSec: rec?.durationSec,
        recordedAt: rec?.recordedAt,
        matched: true,
        score: 100,
        tip,
      };
    });

    const summaryText =
      recordedCount > 0
        ? lang === 'vi'
          ? `Đã thu âm tự luyện ${recordedCount}/${effectiveWords.length} từ vựng công sở (${totalDurationSec}s). Bạn có thể bấm nghe lại từng từ bất cứ lúc nào!`
          : lang === 'en'
          ? `Recorded ${recordedCount}/${effectiveWords.length} workplace words (${totalDurationSec}s). You can replay each word anytime!`
          : `사내 영단어 ${recordedCount}/${effectiveWords.length}개 녹음 완료 (${totalDurationSec}초). 언제든지 다시 들을 수 있습니다!`
        : lang === 'vi'
        ? `Đã hoàn thành tự luyện đọc ${effectiveWords.length} từ vựng công sở.`
        : lang === 'en'
        ? `Completed practicing ${effectiveWords.length} workplace words.`
        : `${effectiveWords.length}개 사내 필수 영단어 발음 연습을 완료했습니다.`;

    return {
      submitted: markSubmitted || recordedCount > 0,
      recordedDurationSec: totalDurationSec,
      recognizedTranscript:
        recordedCount > 0
          ? lang === 'vi'
            ? `Đã thu âm ${recordedCount}/${effectiveWords.length} từ (${totalDurationSec}s)`
            : `Recorded ${recordedCount}/${effectiveWords.length} words (${totalDurationSec}s)`
          : lang === 'vi'
          ? 'Đã xem hướng dẫn & tự luyện đọc'
          : 'Reviewed pronunciation guide & practiced',
      overallAccuracy: 100,
      wordResults,
      aiSummaryFeedback: summaryText,
      submittedAt: new Date().toISOString(),
    };
  };

  const handleListenWord = (item: WorkplaceWordItem) => {
    setActiveWordId(item.id);
    playPronunciation(item.spokenText || item.word, item.audioUrl);
    setTimeout(() => {
      setActiveWordId((prev) => (prev === item.id ? null : prev));
    }, 1100);
  };

  const stopActiveRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {}
    setRecordingWordId(null);
  };

  const uploadWordRecording = async (
    wordId: number,
    blob: Blob,
    ext: string,
    durationSec: number,
    localUrl: string
  ) => {
    if (!token || !dayNumber) {
      const updatedMap: Record<number, WordRecordingEntry> = {
        ...wordRecordingsRef.current,
        [wordId]: {
          localUrl,
          durationSec,
          uploading: false,
          recordedAt: new Date().toISOString(),
        },
      };
      setWordRecordings(updatedMap);
      onChange(buildPayload(updatedMap, Boolean(value?.submitted)));
      return;
    }

    try {
      const formData = new FormData();
      formData.append('wordId', String(wordId));
      formData.append('file', blob, `q11-word-${wordId}${ext}`);

      const res = await apiFetch(
        `/api/challenges/${dayNumber}/q11-recording?wordId=${encodeURIComponent(String(wordId))}`,
        {
          method: 'POST',
          token,
          body: formData,
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.audioUrl) {
        throw new Error(data?.message || data?.error || 'Không thể lưu bản thu lên máy chủ');
      }

      const updatedMap: Record<number, WordRecordingEntry> = {
        ...wordRecordingsRef.current,
        [wordId]: {
          localUrl,
          serverUrl: data.audioUrl,
          durationSec,
          uploading: false,
          recordedAt: new Date().toISOString(),
        },
      };
      setWordRecordings(updatedMap);
      onChange(buildPayload(updatedMap, Boolean(value?.submitted)));
    } catch (err: any) {
      const updatedMap: Record<number, WordRecordingEntry> = {
        ...wordRecordingsRef.current,
        [wordId]: {
          localUrl,
          durationSec,
          uploading: false,
          error:
            err?.message ||
            (lang === 'vi'
              ? 'Chưa tải lên máy chủ được (vẫn nghe lại tạm tại đây).'
              : 'Upload failed (still playable locally).'),
          recordedAt: new Date().toISOString(),
        },
      };
      setWordRecordings(updatedMap);
      onChange(buildPayload(updatedMap, Boolean(value?.submitted)));
    }
  };

  const startRecordingWord = async (wordId: number) => {
    setErrorMsg('');

    if (recordingWordId !== null) {
      stopActiveRecording();
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setErrorMsg(
        lang === 'vi'
          ? 'Trình duyệt này chưa hỗ trợ thu âm trực tiếp hoặc kết nối không phải HTTPS.'
          : lang === 'en'
          ? 'This browser does not support direct microphone recording or requires HTTPS.'
          : '이 브라우저는 직접 녹음을 지원하지 않거나 HTTPS 연결이 필요합니다.'
      );
      return;
    }

    setRecordSeconds(0);
    chunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const format = pickSupportedAudioFormat();
      let recorder: MediaRecorder;
      try {
        const opts: MediaRecorderOptions = { audioBitsPerSecond: RECORDING_BITRATE_BPS };
        if (format.mimeType) opts.mimeType = format.mimeType;
        recorder = new MediaRecorder(stream, opts);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;
      recordStartMsRef.current = Date.now();

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mediaStreamRef.current === stream) {
          mediaStreamRef.current = null;
        }

        const actualMime = recorder.mimeType || format.mimeType || 'audio/mp4';
        const actualExt = inferExtFromMime(actualMime, format.ext);
        const blob = new Blob(chunksRef.current, { type: actualMime });
        if (blob.size === 0) return;

        const durationSec = Math.max(1, Math.round((Date.now() - recordStartMsRef.current) / 1000));
        const localUrl = URL.createObjectURL(blob);
        blobUrlsRef.current.add(localUrl);

        // Immediately display local audio player while uploading in background
        const optimisticMap: Record<number, WordRecordingEntry> = {
          ...wordRecordingsRef.current,
          [wordId]: {
            localUrl,
            durationSec,
            uploading: Boolean(token && dayNumber),
            recordedAt: new Date().toISOString(),
          },
        };
        setWordRecordings(optimisticMap);

        void uploadWordRecording(wordId, blob, actualExt, durationSec, localUrl);
      };

      recorder.start();
      setRecordingWordId(wordId);

      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_WORD_RECORD_SEC) {
            stopActiveRecording();
          }
          return next;
        });
      }, 1000);
    } catch {
      setErrorMsg(
        lang === 'vi'
          ? 'Vui lòng cấp quyền Micro (Microphone) cho trình duyệt để thu âm giọng đọc của bạn.'
          : lang === 'en'
          ? 'Please allow Microphone access in your browser to record your pronunciation.'
          : '발음 녹음을 위해 브라우저에서 마이크(Microphone) 권한을 허용해 주세요.'
      );
    }
  };

  const handleCompletePractice = () => {
    if (recordingWordId !== null) {
      stopActiveRecording();
    }
    onChange(buildPayload(wordRecordingsRef.current, true));
  };

  const recordedWordsCount = effectiveWords.filter((w, idx) => {
    const rec = wordRecordings[w.id || idx + 1];
    return Boolean(rec?.serverUrl || rec?.localUrl);
  }).length;

  return (
    <div className="space-y-4">
      {/* Header Câu 11 */}
      <div
        className={`rounded-2xl p-4 sm:p-5 border ${
          darkMode
            ? 'bg-indigo-950/60 border-indigo-700/70 text-white'
            : 'bg-gradient-to-br from-indigo-50/90 to-blue-50/90 border-indigo-200 text-slate-900'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold bg-indigo-600 text-white px-2.5 py-0.5 rounded-md mb-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          {qt.badge}
        </span>
        <h3 className="text-base sm:text-lg font-black leading-snug">{qt.title}</h3>
        <p className={`text-xs mt-1 leading-relaxed ${darkMode ? 'text-slate-300' : 'text-slate-600'}`}>
          {qt.subtitle}
        </p>
        <div className="mt-3 p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-start gap-2">
          <span className="text-sm shrink-0">⏱️</span>
          <span className="leading-relaxed">{qt.untimedBanner}</span>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Danh sách 5 từ: Nghe chuẩn + Thu âm lẻ + Nghe lại trực tiếp trên từng từ */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div
            className={`text-xs font-extrabold flex items-center gap-1.5 ${
              darkMode ? 'text-blue-300' : 'text-blue-700'
            }`}
          >
            <Volume2 className="w-4 h-4" />
            <span>{qt.listenAllHint}:</span>
          </div>
          <span
            className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${
              recordedWordsCount > 0
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : darkMode
                ? 'bg-slate-800 border-slate-700 text-slate-300'
                : 'bg-slate-100 border-slate-200 text-slate-600'
            }`}
          >
            🎙️ {recordedWordsCount}/{effectiveWords.length}{' '}
            {lang === 'vi' ? 'từ đã thu' : lang === 'en' ? 'recorded' : '녹음됨'}
          </span>
        </div>

        <div className="space-y-3">
          {effectiveWords.map((item, idx) => {
            const wordId = item.id || idx + 1;
            const isPlaying = activeWordId === wordId;
            const isRecordingThis = recordingWordId === wordId;
            const rec = wordRecordings[wordId];
            const playbackSrc = rec?.localUrl || (rec?.serverUrl ? resolveMediaUrl(rec.serverUrl) : '');
            const meaning =
              lang === 'vi'
                ? item.meaningVi
                : lang === 'en'
                ? item.meaningEn
                : item.meaningKo;
            const tipText =
              item.tip ||
              (lang === 'vi' ? item.tipVi : lang === 'en' ? item.tipEn : item.tipKo);
            const analysis = analyzeWordPronunciation(item);
            const resolvedImg = item.imageUrl ? resolveMediaUrl(item.imageUrl) : '';

            return (
              <div
                key={wordId}
                className={`p-3.5 sm:p-4 rounded-2xl border transition space-y-3 ${
                  isRecordingThis
                    ? 'border-rose-500 ring-2 ring-rose-500/25 bg-rose-500/5 dark:bg-rose-950/25'
                    : isPlaying
                    ? 'border-blue-500 ring-2 ring-blue-500/25 bg-blue-500/10'
                    : darkMode
                    ? 'border-slate-700/80 bg-slate-800/75 hover:border-blue-400/60 text-white'
                    : 'border-slate-200/90 bg-white/90 hover:border-blue-300 text-slate-900 shadow-sm'
                }`}
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center">
                  {/* Cột trái: Từ vựng + IPA + Cách đọc tách âm + Khẩu hình */}
                  <div className="md:col-span-7 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-blue-600 text-white text-xs font-black inline-flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-base sm:text-lg font-black tracking-tight">
                          {item.word}
                        </span>
                        <span
                          className={`text-xs sm:text-sm font-mono font-bold px-2 py-0.5 rounded-lg ${
                            darkMode
                              ? 'bg-slate-900 text-blue-300 border border-slate-700'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {item.ipa}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            darkMode ? 'text-slate-300' : 'text-slate-600'
                          }`}
                        >
                          — {meaning}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleListenWord(item)}
                        className={`px-3 py-1.5 rounded-xl font-extrabold text-xs inline-flex items-center gap-1.5 transition shrink-0 ${
                          isPlaying
                            ? 'bg-blue-600 text-white shadow-md scale-105'
                            : 'bg-blue-600/10 hover:bg-blue-600 hover:text-white text-blue-600 dark:text-blue-300 border border-blue-500/30'
                        }`}
                      >
                        <Volume2 className={`w-4 h-4 ${isPlaying ? 'animate-bounce' : ''}`} />
                        <span>
                          {lang === 'vi' ? 'Nghe mẫu' : lang === 'en' ? 'Listen' : '듣기'}
                        </span>
                      </button>
                    </div>

                    {/* Cách đọc phiên âm tách âm tiết */}
                    <div
                      className={`p-2.5 rounded-xl border flex flex-wrap items-center gap-2 ${
                        darkMode
                          ? 'bg-indigo-950/50 border-indigo-800/60'
                          : 'bg-indigo-50/70 border-indigo-200/80'
                      }`}
                    >
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300 flex items-center gap-1">
                        <BookOpen className="w-3.5 h-3.5" />
                        {qt.howToReadLabel}:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {analysis.syllables.map((syl, pIdx) => (
                          <React.Fragment key={pIdx}>
                            {pIdx > 0 && <span className="text-slate-400 font-bold">·</span>}
                            <span
                              className={`px-2 py-0.5 rounded-lg text-xs font-black ${
                                syl.stressed
                                  ? 'bg-amber-500 text-white shadow-sm'
                                  : darkMode
                                  ? 'bg-slate-800 text-slate-200 border border-slate-700'
                                  : 'bg-white text-slate-800 border border-slate-200'
                              }`}
                            >
                              {syl.label}
                            </span>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    {/* Hướng dẫn khẩu hình miệng & lưỡi */}
                    <p
                      className={`text-xs leading-relaxed ${
                        darkMode ? 'text-slate-300' : 'text-slate-700'
                      }`}
                    >
                      <span className="font-extrabold text-emerald-600 dark:text-emerald-400">
                        💡 {qt.mouthTipLabel}:{' '}
                      </span>
                      {tipText || `${analysis.mouthLabelVi}. ${analysis.endingCueVi}`}
                    </p>
                  </div>

                  {/* Cột phải: Hình vẽ tự động gen hoặc ảnh minh họa */}
                  <div className="md:col-span-5">
                    {resolvedImg ? (
                      <div
                        onClick={() => handleListenWord(item)}
                        className={`relative rounded-xl overflow-hidden border cursor-pointer group h-32 sm:h-36 flex items-center justify-center ${
                          darkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <img
                          src={resolvedImg}
                          alt={`Cách đọc ${item.word}`}
                          className="w-full h-full object-contain group-hover:scale-105 transition duration-300"
                        />
                        <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold">
                          🔊 Bấm để nghe
                        </span>
                      </div>
                    ) : (
                      <AutoPronunciationGraphic
                        item={item}
                        isPlaying={isPlaying}
                        darkMode={darkMode}
                        onListen={() => handleListenWord(item)}
                      />
                    )}
                  </div>
                </div>

                {/* Thanh Thu âm lẻ & Nghe lại ngay trong từng thẻ từ */}
                <div
                  className={`pt-3 border-t space-y-2 ${
                    darkMode ? 'border-slate-700/80' : 'border-slate-200/80'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {!isRecordingThis ? (
                        <button
                          type="button"
                          onClick={() => startRecordingWord(wordId)}
                          className={`px-3.5 py-2 rounded-xl font-extrabold text-xs inline-flex items-center gap-1.5 transition active:scale-95 ${
                            playbackSrc
                              ? darkMode
                                ? 'bg-slate-700 hover:bg-rose-600 text-white'
                                : 'bg-slate-100 hover:bg-rose-600 hover:text-white text-slate-800 border border-slate-200'
                              : 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm shadow-rose-600/25'
                          }`}
                        >
                          {playbackSrc ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{qt.reRecordWordBtn}</span>
                            </>
                          ) : (
                            <>
                              <Mic className="w-3.5 h-3.5" />
                              <span>{qt.recordWordBtn}</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopActiveRecording}
                          className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-md animate-pulse"
                        >
                          <Square className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
                          <span>
                            {qt.stopWordBtn} ({recordSeconds}s / {MAX_WORD_RECORD_SEC}s)
                          </span>
                        </button>
                      )}

                      {isRecordingThis && (
                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                          🔴 {lang === 'vi' ? `Hãy đọc to từ "${item.word}"...` : `Say "${item.word}" clearly...`}
                        </span>
                      )}
                    </div>

                    {/* Trạng thái lưu file */}
                    {rec && !isRecordingThis && (
                      <div className="flex items-center gap-1.5 text-[11px] font-bold">
                        {rec.uploading ? (
                          <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            {qt.uploadingWord}
                          </span>
                        ) : rec.serverUrl ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <Cloud className="w-3.5 h-3.5" />
                            {qt.savedWordBadge} ({rec.durationSec}s)
                          </span>
                        ) : rec.error ? (
                          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                            <AlertCircle className="w-3.5 h-3.5" />
                            {rec.error}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                            {qt.guestLocalBadge} ({rec.durationSec}s)
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Trình phát audio gốc trình duyệt (tương thích 100% iOS Safari & Android Chrome) */}
                  {playbackSrc && !isRecordingThis && (
                    <div
                      className={`p-2 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-2 ${
                        darkMode
                          ? 'bg-slate-900/75 border-slate-700'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <span className="text-[11px] font-extrabold text-indigo-600 dark:text-indigo-300 shrink-0 pl-1">
                        🎧 {qt.myVoiceLabel}:
                      </span>
                      <audio
                        key={playbackSrc}
                        controls
                        playsInline
                        preload="metadata"
                        src={playbackSrc}
                        className="w-full h-9"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Khu vực Xác nhận hoàn thành & Ghi chú lưu trữ */}
      <div
        className={`rounded-2xl p-4 border space-y-3 ${
          darkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-white/75 border-white/80 shadow-sm'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={`text-xs font-semibold flex-1 ${darkMode ? 'text-slate-300' : 'text-slate-600'}`}>
            {token ? qt.storageNote : qt.guestStorageNote}
          </p>

          {!value?.submitted && (
            <button
              type="button"
              onClick={handleCompletePractice}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm shadow-md flex items-center gap-1.5 transition shrink-0"
            >
              <CheckCircle2 className="w-4 h-4" />
              {qt.submitBtn}
            </button>
          )}
        </div>
      </div>

      {/* Trạng thái hoàn thành tự luyện Câu 11 */}
      {value?.submitted && (
        <div
          className={`rounded-2xl p-4 border-2 flex items-center justify-between gap-3 ${
            darkMode
              ? 'bg-emerald-950/40 border-emerald-600/70 text-white'
              : 'bg-emerald-50/85 border-emerald-400 text-slate-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
            <div>
              <div className="text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400">
                {qt.submittedBadge}
              </div>
              <div className={`text-xs mt-0.5 ${darkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                {value.aiSummaryFeedback}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
