import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Flame,
  Play,
  Pause,
  Users,
  Clock,
  UtensilsCrossed,
  AlertCircle,
  ChefHat,
  CheckCircle2,
  Loader2,
  Wrench,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import UploadBox from './components/UploadBox.jsx';
import StepCard from './components/StepCard.jsx';

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";
const SAMPLE_DURATION_SEC = 95;

const PIPELINE_STEPS = [
  { id: 1, label: 'Uploading to Amazon S3…' },
  { id: 2, label: 'Transcribing Hindi/Hinglish Audio via Amazon Transcribe…' },
  { id: 3, label: 'Strands Agent Decoding "Andaaz" Measurements…' },
];

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function resolveVideoUrl(rawUrl) {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    return rawUrl;
  }
  if (rawUrl.startsWith('/')) {
    return `${API_BASE.replace(/\/$/, '')}${rawUrl}`;
  }
  return rawUrl;
}

export default function App() {
  const videoRef = useRef(null);
  const [videoUrl, setVideoUrl] = useState(null);
  const [isSample, setIsSample] = useState(false);
  const [recipe, setRecipe] = useState(null);
  const [toolCalls, setToolCalls] = useState([]);
  const [engine, setEngine] = useState('');
  const [mockAws, setMockAws] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [samplePlaying, setSamplePlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [pipelineStage, setPipelineStage] = useState(0);
  const [pipelineMessage, setPipelineMessage] = useState('');
  const [error, setError] = useState('');

  // Interactive recipe controls
  const [viewMode, setViewMode] = useState('beginner'); // 'beginner' | 'dadi'
  const [checkedIngredients, setCheckedIngredients] = useState({});
  const [showToolTrace, setShowToolTrace] = useState(false);

  useEffect(() => {
    if (!isSample || !samplePlaying || videoUrl) return undefined;
    const timer = setInterval(() => {
      setCurrentTime((prev) => {
        if (prev >= SAMPLE_DURATION_SEC) {
          setSamplePlaying(false);
          return SAMPLE_DURATION_SEC;
        }
        return prev + 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isSample, samplePlaying, videoUrl]);

  const activeStepNumber = useMemo(() => {
    if (!recipe?.steps?.length) return null;
    let active = recipe.steps[0].step_number;
    for (const step of recipe.steps) {
      if (currentTime >= step.timestamp_sec) {
        active = step.step_number;
      }
    }
    return active;
  }, [recipe, currentTime]);

  const activeStep = useMemo(
    () => recipe?.steps?.find((s) => s.step_number === activeStepNumber) || null,
    [recipe, activeStepNumber],
  );

  const preppedCount = useMemo(
    () => Object.values(checkedIngredients).filter(Boolean).length,
    [checkedIngredients],
  );

  const streamProcessRecipe = async (formData) => {
    setIsLoading(true);
    setError('');
    setSamplePlaying(false);
    setPipelineStage(1);
    setPipelineMessage('1. Starting pipeline…');

    try {
      const response = await fetch(`${API_BASE}/api/process-recipe-stream`, {
        method: 'POST',
        body: formData,
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `Server error (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          if (!rawLine.trim()) continue;
          const event = JSON.parse(rawLine);

          if (event.type === 'status') {
            setPipelineStage(event.stage || 1);
            setPipelineMessage(event.message || '');
          } else if (event.type === 'error') {
            throw new Error(event.detail || 'Pipeline error.');
          } else if (event.type === 'result') {
            setVideoUrl(resolveVideoUrl(event.video_url || event.recipe?.video_url || null));
            setIsSample(Boolean(event.is_sample));
            setMockAws(Boolean(event.mock_aws));
            setRecipe(event.recipe || null);
            setToolCalls(event.tool_calls || []);
            setEngine(event.engine || '');
            setCheckedIngredients({});
            setCurrentTime(0);
            setPipelineStage(4);
            setPipelineMessage('Done! Recipe decoded.');
          }
        }
      }
    } catch (err) {
      setError(err.message || 'Could not reach the backend server on http://localhost:8000.');
      setPipelineStage(0);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadFile = (file) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('use_sample', 'false');
    streamProcessRecipe(formData);
  };

  const handleSubmitTranscript = (text) => {
    const formData = new FormData();
    formData.append('custom_transcript', text);
    formData.append('use_sample', 'false');
    streamProcessRecipe(formData);
  };

  const handleTrySample = () => {
    const formData = new FormData();
    formData.append('use_sample', 'true');
    streamProcessRecipe(formData);
  };

  const handleSeek = (sec) => {
    const targetSec = Number(sec) || 0;
    setCurrentTime(targetSec);
    if (videoRef.current && videoUrl) {
      videoRef.current.currentTime = targetSec;
      videoRef.current.play().catch(() => { });
    }
  };

  const toggleIngredient = (idx) => {
    setCheckedIngredients((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-chai-50 via-halwa-50/40 to-chai-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-chai-200/80 bg-chai-50/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-halwa-600 text-white shadow-sm">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold leading-tight text-chai-900">
                Andaaz Se
              </h1>
              <p className="text-xs text-chai-700">
                Dadi’s intuition, decoded into exact beginner-friendly recipes
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-chai-200 bg-white px-3 py-1 text-xs font-medium text-chai-700 shadow-sm">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            {mockAws ? 'Local Offline Mode' : 'Live AWS S3 + Transcribe'}
          </span>
        </div>
      </header>

      {/* Main Split-Screen Workspace */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Left Column: Video Player + Upload / Dictation + Live Pipeline Status */}
        <section className="space-y-4 lg:col-span-5 lg:sticky lg:top-24 lg:self-start">
          <div className="overflow-hidden rounded-2xl border border-chai-200 bg-chai-900 shadow-lg">
            {videoUrl ? (
              <video
                ref={videoRef}
                src={resolveVideoUrl(videoUrl)}
                controls
                preload="metadata"
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                className="aspect-video w-full bg-black object-contain"
              />
            ) : isSample && recipe ? (
              <div className="flex aspect-video flex-col justify-between bg-gradient-to-br from-halwa-900 via-halwa-800 to-chai-900 p-5 text-white">
                <div className="flex items-center justify-between text-xs text-halwa-200">
                  <span className="rounded-full bg-white/10 px-2.5 py-1 font-semibold">
                    Sample Kitchen Timeline
                  </span>
                  <span>
                    {formatClock(currentTime)} / {formatClock(SAMPLE_DURATION_SEC)}
                  </span>
                </div>

                <div className="space-y-2 text-center">
                  <p className="font-display text-lg font-semibold text-halwa-100">
                    {activeStep ? `Step ${activeStep.step_number}` : 'Winter Gajar ka Halwa'}
                  </p>
                  <p className="line-clamp-2 text-xs text-white/85">
                    {activeStep?.original_quote}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSamplePlaying((p) => !p)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-halwa-500 text-white transition hover:bg-halwa-400"
                    aria-label={samplePlaying ? 'Pause timeline' : 'Play timeline'}
                  >
                    {samplePlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={SAMPLE_DURATION_SEC}
                    value={Math.min(currentTime, SAMPLE_DURATION_SEC)}
                    onChange={(e) => setCurrentTime(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-halwa-400"
                  />
                </div>
              </div>
            ) : (
              <div className="flex aspect-video flex-col items-center justify-center bg-gradient-to-br from-chai-800 to-halwa-900 px-6 text-center text-chai-100">
                <ChefHat className="mb-3 h-10 w-10 text-halwa-400" />
                <p className="font-display text-lg font-semibold">Ready for Dadi’s Recipe</p>
                <p className="mt-1 max-w-xs text-xs text-chai-200/80">
                  Upload any video/audio, dictate live, paste commentary, or click Try Sample below.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-chai-200 bg-white p-4 shadow-sm">
            <UploadBox
              onUploadFile={handleUploadFile}
              onSubmitTranscript={handleSubmitTranscript}
              onTrySample={handleTrySample}
              isLoading={isLoading}
            />

            {/* Real-time Pipeline Progress */}
            {isLoading && (
              <div className="mt-4 space-y-2 rounded-xl border border-halwa-200 bg-halwa-50/70 p-3">
                {PIPELINE_STEPS.map((st) => {
                  const isDone = pipelineStage > st.id;
                  const isCurrent = pipelineStage === st.id;
                  return (
                    <div
                      key={st.id}
                      className={`flex items-center gap-2 text-xs ${isDone
                          ? 'text-emerald-800 font-medium'
                          : isCurrent
                            ? 'text-halwa-800 font-semibold'
                            : 'text-chai-700/50'
                        }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : isCurrent ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-halwa-600" />
                      ) : (
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-chai-300" />
                      )}
                      <span>
                        {st.id}. {isCurrent && pipelineMessage ? pipelineMessage.replace(/^\d+\.\s*/, '') : st.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {error && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Dish Header, Ingredients Checklist, Steps + Tool Trace */}
        <section className="space-y-6 lg:col-span-7">
          {!recipe ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-chai-300 bg-white/70 p-8 text-center">
              <UtensilsCrossed className="mb-3 h-9 w-9 text-halwa-500" />
              <h2 className="font-display text-2xl font-bold text-chai-900">
                Turn “thoda sa” into exact grams
              </h2>
              <p className="mt-2 max-w-md text-sm text-chai-700">
                Upload a real Hindi/Hinglish cooking clip, record or paste commentary, or click{' '}
                <span className="font-semibold text-halwa-700">Try Sample Dadi Halwa Video</span>.
              </p>
            </div>
          ) : (
            <>
              {/* Dish Header */}
              <div className="rounded-2xl border border-chai-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-halwa-600">
                      Decoded Family Recipe
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-bold text-chai-900 sm:text-3xl">
                      {recipe.title}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    {recipe.prep_time && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-chai-100 px-2.5 py-1 text-chai-800">
                        <Clock className="h-3.5 w-3.5 text-chai-700" />
                        Prep {recipe.prep_time}
                      </span>
                    )}
                    {recipe.cook_time && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                        <Flame className="h-3.5 w-3.5 text-amber-700" />
                        Cook {recipe.cook_time}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-full bg-halwa-100 px-2.5 py-1 text-halwa-800">
                      <Users className="h-3.5 w-3.5" />
                      {recipe.servings}
                    </span>
                  </div>
                </div>

                {/* Strands Tool-Use Trace Badge */}
                <div className="mt-4 border-t border-chai-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowToolTrace((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-chai-50 px-2.5 py-1 text-xs font-medium text-chai-800 transition hover:bg-chai-100"
                  >
                    <Wrench className="h-3.5 w-3.5 text-halwa-600" />
                    Strands Engine: <span className="font-semibold">{engine || 'strands'}</span>
                    <span className="text-chai-700/70">
                      · {toolCalls.length} tool call{toolCalls.length === 1 ? '' : 's'}
                    </span>
                    {showToolTrace ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {showToolTrace && (
                    <div className="mt-2 space-y-1.5 rounded-xl bg-chai-900 p-3 font-mono text-[11px] text-chai-100">
                      {toolCalls.length === 0 ? (
                        <p className="text-chai-300">No unit-conversion tool calls logged for this clip.</p>
                      ) : (
                        toolCalls.map((call, idx) => (
                          <div key={idx} className="truncate">
                            <span className="text-halwa-400">{call.tool}</span>
                            (<span className="text-amber-200">"{call.input}"</span>) →{' '}
                            <span className="text-emerald-300">{call.output}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Checkable Standardized Ingredients Table */}
              <div className="overflow-hidden rounded-2xl border border-chai-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-chai-200 bg-chai-100/70 px-5 py-3">
                  <div>
                    <h3 className="font-display text-lg font-bold text-chai-900">
                      Standardized Ingredients
                    </h3>
                    <p className="text-xs text-chai-700">
                      Check items off as you prep your kitchen counter
                    </p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-chai-800 shadow-sm">
                    {preppedCount} / {recipe.ingredients.length} prepped
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-chai-200 bg-chai-50 text-xs uppercase tracking-wide text-chai-700">
                      <tr>
                        <th className="w-10 px-4 py-2.5" aria-label="Check" />
                        <th className="px-3 py-2.5 font-semibold">Ingredient</th>
                        <th className="px-3 py-2.5 font-semibold">Dadi’s Words</th>
                        <th className="px-3 py-2.5 font-semibold">Exact Qty</th>
                        <th className="px-3 py-2.5 font-semibold">Prep Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-chai-100">
                      {recipe.ingredients.map((ing, idx) => {
                        const checked = Boolean(checkedIngredients[idx]);
                        return (
                          <tr
                            key={`${ing.item}-${idx}`}
                            onClick={() => toggleIngredient(idx)}
                            className={`cursor-pointer transition ${checked ? 'bg-emerald-50/40 opacity-65' : 'hover:bg-halwa-50/40'
                              }`}
                          >
                            <td className="px-4 py-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleIngredient(idx)}
                                onClick={(e) => e.stopPropagation()}
                                className="h-4 w-4 cursor-pointer rounded border-chai-300 accent-halwa-600"
                              />
                            </td>
                            <td
                              className={`px-3 py-2.5 font-medium text-chai-900 ${checked ? 'line-through' : ''
                                }`}
                            >
                              {ing.item}
                            </td>
                            <td className="px-3 py-2.5 italic text-chai-700">
                              “{ing.dadi_phrase}”
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-halwa-700">
                              {ing.standardized_qty}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-chai-700">{ing.prep_note}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Steps Header + Beginner vs Dadi Toggle */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-bold text-chai-900">
                      Timestamped Steps ({recipe.steps.length})
                    </h3>
                    <p className="text-xs text-chai-700">
                      Click any card to seek the video to that exact second
                    </p>
                  </div>

                  <div className="inline-flex rounded-xl border border-chai-200 bg-white p-1 text-xs font-semibold shadow-sm">
                    <button
                      type="button"
                      onClick={() => setViewMode('beginner')}
                      className={`rounded-lg px-3 py-1.5 transition ${viewMode === 'beginner'
                          ? 'bg-halwa-600 text-white'
                          : 'text-chai-700 hover:bg-chai-50'
                        }`}
                    >
                      Beginner Mode
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('dadi')}
                      className={`rounded-lg px-3 py-1.5 transition ${viewMode === 'dadi'
                          ? 'bg-halwa-600 text-white'
                          : 'text-chai-700 hover:bg-chai-50'
                        }`}
                    >
                      Dadi’s Original Words
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {recipe.steps.map((step) => (
                    <StepCard
                      key={step.step_number}
                      step={step}
                      viewMode={viewMode}
                      isActive={activeStepNumber === step.step_number}
                      onSeek={handleSeek}
                    />
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
