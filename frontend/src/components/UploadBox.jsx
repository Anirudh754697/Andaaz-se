import React, { useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  Sparkles,
  Film,
  Loader2,
  Mic,
  Square,
  FileText,
  Send,
} from 'lucide-react';

const SAMPLE_PASTE_PLACEHOLDER = `[0:00] Kadhai mein 2 chammach ghee daalo aur thoda sa jeera tadkao.
[0:15] Ab ek badi katori pyaaz daal ke sunehra hone tak bhuno.
[0:30] Chutki bhar haldi aur swaadanusaar namak mila ke dheemi aanch par pakao.`;

export default function UploadBox({
  onUploadFile,
  onSubmitTranscript,
  onTrySample,
  isLoading,
}) {
  const inputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  const [tab, setTab] = useState('upload'); // 'upload' | 'paste'
  const [isDragging, setIsDragging] = useState(false);
  const [transcriptText, setTranscriptText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [micError, setMicError] = useState('');

  useEffect(() => {
    if (!isRecording) return undefined;
    const timer = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  const handleFiles = (files) => {
    const file = files?.[0];
    if (file && !isLoading) {
      onUploadFile(file);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const startRecording = async () => {
    setMicError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const ext = mimeType.includes('webm') ? 'webm' : 'm4a';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const audioFile = new File([blob], `dadi-dictation.${ext}`, { type: mimeType });
        onUploadFile(audioFile);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setIsRecording(true);
    } catch {
      setMicError('Microphone access denied. Paste commentary below instead.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const handlePasteSubmit = () => {
    if (transcriptText.trim() && !isLoading) {
      onSubmitTranscript(transcriptText.trim());
    }
  };

  return (
    <div className="space-y-3">
      {/* Mode Tabs */}
      <div className="grid grid-cols-2 rounded-xl bg-chai-100 p-1 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setTab('upload')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
            tab === 'upload'
              ? 'bg-white text-chai-900 shadow-sm'
              : 'text-chai-700 hover:text-chai-900'
          }`}
        >
          <UploadCloud className="h-3.5 w-3.5" />
          Upload Video/Audio
        </button>
        <button
          type="button"
          onClick={() => setTab('paste')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
            tab === 'paste'
              ? 'bg-white text-chai-900 shadow-sm'
              : 'text-chai-700 hover:text-chai-900'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          Dictate / Paste
        </button>
      </div>

      {tab === 'upload' ? (
        <div
          role="button"
          tabIndex={0}
          onClick={() => !isLoading && inputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isLoading) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`group cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center transition-all ${
            isDragging
              ? 'border-halwa-500 bg-halwa-50 scale-[1.01]'
              : 'border-chai-300 bg-white hover:border-halwa-400 hover:bg-halwa-50/50'
          } ${isLoading ? 'opacity-60 pointer-events-none' : ''}`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".mp4,.mov,.webm,.mp3,.wav,.m4a,video/*,audio/*"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />

          <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-xl bg-halwa-100 text-halwa-600 transition-transform group-hover:scale-105">
            {isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <UploadCloud className="h-5 w-5" />
            )}
          </div>

          <p className="text-sm font-semibold text-chai-900">
            {isLoading ? 'Running Andaaz Se pipeline…' : 'Drop Dadi’s cooking video here'}
          </p>
          <p className="mt-1 text-xs text-chai-700/80">
            MP4, MOV, WebM, MP3, WAV, or M4A — Hindi, Hinglish, or Indian English
          </p>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-chai-200 bg-chai-50/60 p-3.5">
          {/* Live Mic Dictation */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-chai-200 bg-white px-3 py-2">
            <div className="text-xs">
              <p className="font-semibold text-chai-900">Live Mic Dictation</p>
              <p className="text-chai-700/80">
                {isRecording
                  ? `Recording… ${recordSeconds}s (click Stop to decode)`
                  : 'Record quick Hindi/Hinglish instructions'}
              </p>
            </div>
            {isRecording ? (
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={isLoading}
                onClick={startRecording}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-chai-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-chai-800 disabled:opacity-50"
              >
                <Mic className="h-3.5 w-3.5" />
                Record
              </button>
            )}
          </div>
          {micError && <p className="text-xs text-red-700">{micError}</p>}

          {/* Paste / Edit Commentary */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-chai-800">
              Or paste Hindi / Hinglish commentary
            </label>
            <textarea
              rows={4}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder={SAMPLE_PASTE_PLACEHOLDER}
              className="w-full rounded-xl border border-chai-200 bg-white p-2.5 text-xs text-chai-900 placeholder:text-chai-700/50 focus:border-halwa-400 focus:outline-none focus:ring-2 focus:ring-halwa-100"
            />
          </div>

          <button
            type="button"
            disabled={isLoading || !transcriptText.trim()}
            onClick={handlePasteSubmit}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-chai-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-chai-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Decode Pasted Commentary
          </button>
        </div>
      )}

      {/* One-Click Sample Demo */}
      <button
        type="button"
        disabled={isLoading}
        onClick={onTrySample}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-halwa-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-halwa-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Processing Recipe…
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Try Sample Dadi Halwa Video
            <Film className="h-4 w-4 opacity-80" />
          </>
        )}
      </button>
    </div>
  );
}
