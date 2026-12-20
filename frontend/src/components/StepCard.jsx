import React from 'react';
import { Clock, Eye, Sparkles, AlertTriangle, Quote } from 'lucide-react';

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function StepCard({ step, isActive, viewMode = 'beginner', onSeek }) {
  const showDadiFirst = viewMode === 'dadi';

  return (
    <article
      onClick={() => onSeek(step.timestamp_sec)}
      className={`cursor-pointer rounded-2xl border p-4 transition-all ${
        isActive
          ? 'border-halwa-500 bg-halwa-50 shadow-md ring-2 ring-halwa-200'
          : 'border-chai-200 bg-white hover:border-halwa-400/70 hover:shadow-sm'
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
              isActive ? 'bg-halwa-600 text-white' : 'bg-chai-100 text-chai-800'
            }`}
          >
            {step.step_number}
          </span>
          <span className="text-xs font-semibold uppercase tracking-wide text-chai-700">
            Step {step.step_number}
          </span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSeek(step.timestamp_sec);
          }}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
            isActive
              ? 'bg-halwa-600 text-white'
              : 'bg-chai-100 text-chai-800 hover:bg-halwa-100 hover:text-halwa-700'
          }`}
        >
          <Clock className="h-3 w-3" />
          {formatTime(step.timestamp_sec)}
        </button>
      </div>

      {showDadiFirst ? (
        <>
          {/* Dadi's Original Words Mode */}
          <div className="flex items-start gap-2 rounded-xl border border-halwa-200 bg-halwa-100/50 px-3.5 py-3 text-sm font-medium italic leading-relaxed text-chai-900">
            <Quote className="mt-0.5 h-4 w-4 shrink-0 text-halwa-600" />
            <p>“{step.original_quote}”</p>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-chai-700">
            <span className="font-semibold text-chai-900">Beginner translation:</span>{' '}
            {step.standardized_instruction}
          </p>
        </>
      ) : (
        <>
          {/* Beginner Mode */}
          <p className="text-sm font-medium leading-relaxed text-chai-900">
            {step.standardized_instruction}
          </p>
          {step.original_quote && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-chai-50 px-3 py-2 text-xs italic text-chai-700">
              <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-halwa-500" />
              <p>“{step.original_quote}”</p>
            </div>
          )}
        </>
      )}

      {/* Andaaz Decoded Pill */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-300/70">
          <Sparkles className="h-3 w-3 text-amber-700" />
          Andaaz Decoded: {step.andaaz_translation}
        </span>
      </div>

      {/* Visual & Aroma Cue */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
        <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
        <p>
          <span className="font-semibold">Visual &amp; Aroma Cue:</span> {step.visual_cue}
        </p>
      </div>

      {/* Optional Gesture Warning */}
      {step.gesture_warning && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-halwa-200 bg-halwa-100/60 px-3 py-2 text-xs text-halwa-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-halwa-600" />
          <p>
            <span className="font-semibold">Technique Tip:</span> {step.gesture_warning}
          </p>
        </div>
      )}
    </article>
  );
}
