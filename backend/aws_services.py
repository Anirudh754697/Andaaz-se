"""AWS S3 and Amazon Transcribe services with hybrid faster-whisper + imageio-ffmpeg fallback."""

from __future__ import annotations

import json
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Callable, Optional

from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
SAMPLE_TRANSCRIPT_PATH = BASE_DIR / "sample_transcript.json"

USE_MOCK_AWS = os.getenv("USE_MOCK_AWS", "true").strip().lower() in {"1", "true", "yes"}
AWS_REGION = os.getenv("AWS_REGION", "ap-south-1")
AWS_S3_BUCKET = os.getenv("AWS_S3_BUCKET") or os.getenv("S3_BUCKET_NAME", "andaaz-se-media-bucket")
LOCAL_STT_ENGINE = os.getenv("LOCAL_STT_ENGINE", "auto").strip().lower()

StatusCallback = Optional[Callable[[str], None]]

# Lazy-loaded singleton so repeated uploads don't reload the Whisper weights.
_WHISPER_MODEL = None


def _emit(cb: StatusCallback, message: str) -> None:
    logger.info(message)
    if cb:
        cb(message)


def _sanitize_filename(filename: str) -> str:
    stem = Path(filename).stem
    suffix = Path(filename).suffix or ".mp4"
    clean_stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", stem).strip("-") or "recipe-video"
    return f"{clean_stem}-{uuid.uuid4().hex[:8]}{suffix.lower()}"


def _get_ffmpeg_exe() -> Optional[str]:
    """Return bundled ffmpeg from imageio-ffmpeg, falling back to system PATH."""
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception as exc:
        logger.warning("imageio-ffmpeg unavailable (%s); checking system PATH.", exc)
    return shutil.which("ffmpeg")


def _convert_to_wav_16k(source_path: Path, on_status: StatusCallback = None) -> tuple[Path, bool]:
    """Convert .mp4/.mov/.mp3/.m4a/.webm (or any audio/video) to 16kHz mono PCM WAV.

    Returns ``(wav_path, should_cleanup)``.
    """
    ffmpeg_exe = _get_ffmpeg_exe()
    if not ffmpeg_exe:
        if source_path.suffix.lower() == ".wav":
            return source_path, False
        raise RuntimeError(
            "ffmpeg binary not found. Install `imageio-ffmpeg` (`pip install imageio-ffmpeg`) "
            "to convert .mp3/.m4a/.mp4/.webm files on Windows."
        )

    tmp_wav = Path(tempfile.gettempdir()) / f"andaaz-{uuid.uuid4().hex[:8]}.wav"
    _emit(on_status, f"Converting {source_path.name} to 16kHz mono WAV via ffmpeg...")
    result = subprocess.run(
        [
            ffmpeg_exe,
            "-y",
            "-i",
            str(source_path),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
            str(tmp_wav),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if result.returncode != 0 or not tmp_wav.exists() or tmp_wav.stat().st_size == 0:
        err_tail = result.stderr.decode("utf-8", errors="ignore")[-300:]
        raise RuntimeError(f"Audio conversion failed for {source_path.name}: {err_tail}")

    return tmp_wav, True


def _get_whisper_model():
    global _WHISPER_MODEL
    if _WHISPER_MODEL is None:
        from faster_whisper import WhisperModel

        model_size = os.getenv("WHISPER_MODEL_SIZE", "base").strip() or "base"
        logger.info("Loading faster-whisper model '%s' (cpu, int8)...", model_size)
        _WHISPER_MODEL = WhisperModel(model_size, device="cpu", compute_type="int8")
    return _WHISPER_MODEL


def load_sample_transcript() -> list[dict]:
    """Load the built-in Dadi Gajar ka Halwa sample transcript (sample button only)."""
    return json.loads(SAMPLE_TRANSCRIPT_PATH.read_text(encoding="utf-8"))


def parse_custom_transcript(raw_text: str) -> list[dict]:
    """Convert pasted/dictated commentary into timestamped {start_sec, end_sec, text} segments."""
    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    if not lines:
        raise ValueError("Transcript text is empty.")

    if len(lines) == 1:
        chunks = [c.strip() for c in re.split(r"(?<=[.!?।])\s+", lines[0]) if c.strip()]
        if len(chunks) > 1:
            lines = chunks

    segments: list[dict] = []
    cursor = 0
    ts_pattern = re.compile(r"^[\[(]?(\d{1,2}):(\d{2})[\])]?\s*[-–:]?\s*(.+)$")

    for line in lines:
        match = ts_pattern.match(line)
        if match:
            mins, secs, text = int(match.group(1)), int(match.group(2)), match.group(3).strip()
            start = mins * 60 + secs
            cursor = start
        else:
            start = cursor
            text = line

        word_count = max(len(text.split()), 6)
        duration = max(8, min(20, round(word_count * 0.55)))
        end = start + duration
        segments.append(
            {
                "start_sec": start,
                "end_sec": end,
                "speaker": "Dadi",
                "text": text,
            }
        )
        cursor = end

    return segments


def upload_to_s3(file_bytes: bytes, filename: str, on_status: StatusCallback = None) -> tuple[str, str]:
    """Always save a local copy for Whisper fallback, and return a presigned S3 GET URL in AWS mode.

    Returns:
        Tuple of ``(media_uri, playback_url)``.
        - In AWS mode (when S3 succeeds): ``playback_url`` is a 1-hour presigned HTTPS GET URL.
        - In Mock mode (or if S3 is unavailable): ``playback_url`` is ``/uploads/<safe_name>``.
    """
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = _sanitize_filename(filename)
    local_path = UPLOADS_DIR / safe_name
    local_path.write_bytes(file_bytes)
    fallback_url = f"/uploads/{safe_name}"

    if USE_MOCK_AWS:
        _emit(on_status, f"Saved upload locally ({safe_name}) — Local Offline Mode")
        return str(local_path), fallback_url

    import boto3

    content_type, _ = mimetypes.guess_type(filename)
    if not content_type:
        ext = Path(filename).suffix.lower()
        content_type = {
            ".mp4": "video/mp4",
            ".mov": "video/quicktime",
            ".webm": "video/webm",
            ".mp3": "audio/mpeg",
            ".m4a": "audio/mp4",
            ".wav": "audio/wav",
        }.get(ext, "video/mp4")

    _emit(on_status, f"Uploading {filename} to Amazon S3 (s3://{AWS_S3_BUCKET})...")
    s3_key = f"uploads/{safe_name}"
    try:
        s3_client = boto3.client("s3", region_name=AWS_REGION)
        s3_client.put_object(
            Bucket=AWS_S3_BUCKET,
            Key=s3_key,
            Body=file_bytes,
            ContentType=content_type,
        )
        presigned_url = s3_client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": AWS_S3_BUCKET,
                "Key": s3_key,
                "ResponseContentType": content_type,
            },
            ExpiresIn=3600,
        )
        media_uri = f"s3://{AWS_S3_BUCKET}/{s3_key}"
        _emit(on_status, f"Uploaded to {media_uri} (presigned streaming URL ready)")
        return media_uri, presigned_url
    except Exception as exc:
        logger.warning("S3 upload/presign failed (%s); falling back to local %s.", exc, fallback_url)
        _emit(on_status, f"S3 unavailable — falling back to local playback ({safe_name})")
        return str(local_path), fallback_url


def _resolve_local_path(media_uri: str, local_path: Optional[str] = None) -> Optional[Path]:
    if local_path:
        p = Path(local_path)
        if p.exists():
            return p
    uri_path = Path(media_uri)
    if uri_path.exists():
        return uri_path
    # Check backend/uploads/<basename> if media_uri is an s3:// URI
    candidate = UPLOADS_DIR / Path(media_uri).name
    if candidate.exists():
        return candidate
    return None


def transcribe_media(
    media_uri: str,
    on_status: StatusCallback = None,
    local_path: Optional[str] = None,
) -> list[dict]:
    """Transcribe video/audio via Amazon Transcribe with automatic faster-whisper fallback.

    - In AWS mode (``USE_MOCK_AWS=false``): tries Amazon Transcribe first. If the account
      raises ``SubscriptionRequiredException`` or any other activation/client error,
      immediately falls back to local ``faster-whisper`` (with ``imageio-ffmpeg`` WAV conversion)
      on the uploaded file so processing finishes smoothly.
    - In Mock mode (``USE_MOCK_AWS=true``): runs local ``faster-whisper`` directly.
    """
    resolved_local = _resolve_local_path(media_uri, local_path)

    if USE_MOCK_AWS:
        if not resolved_local:
            raise FileNotFoundError(f"Local media file not found for: {media_uri}")
        return _transcribe_locally(resolved_local, on_status=on_status)

    try:
        return _transcribe_with_aws(media_uri, on_status=on_status)
    except Exception as exc:
        err_text = str(exc)
        is_subscription_or_client = (
            "SubscriptionRequiredException" in err_text
            or "AccessDenied" in err_text
            or "UnrecognizedClientException" in err_text
            or "InvalidSignature" in err_text
            or "Failed" in err_text
            or exc.__class__.__name__ == "ClientError"
        )
        if resolved_local and is_subscription_or_client:
            _emit(
                on_status,
                "Amazon Transcribe unavailable on this account — switching to local faster-whisper (16kHz WAV)...",
            )
            logger.warning("Amazon Transcribe failed (%s); falling back to faster-whisper.", exc)
            return _transcribe_locally(resolved_local, on_status=on_status)
        if resolved_local:
            _emit(
                on_status,
                f"Amazon Transcribe error ({exc.__class__.__name__}) — falling back to local faster-whisper...",
            )
            logger.warning("Amazon Transcribe error (%s); falling back to faster-whisper.", exc)
            return _transcribe_locally(resolved_local, on_status=on_status)
        raise


def _transcribe_with_aws(media_uri: str, on_status: StatusCallback = None) -> list[dict]:
    import boto3

    transcribe_client = boto3.client("transcribe", region_name=AWS_REGION)
    job_name = f"andaaz-se-{uuid.uuid4().hex[:12]}"

    media_format = Path(media_uri).suffix.lstrip(".").lower() or "mp4"
    if media_format == "mov":
        media_format = "mp4"
    if media_format not in {"mp3", "mp4", "wav", "flac", "ogg", "amr", "webm", "m4a"}:
        media_format = "mp4"

    _emit(on_status, "Starting Amazon Transcribe job (hi-IN / en-IN auto-detect)...")
    transcribe_client.start_transcription_job(
        TranscriptionJobName=job_name,
        Media={"MediaFileUri": media_uri},
        MediaFormat=media_format,
        IdentifyLanguage=True,
        LanguageOptions=["hi-IN", "en-IN"],
        Settings={
            "ShowSpeakerLabels": True,
            "MaxSpeakerLabels": 2,
        },
    )

    timeout_sec = 420
    deadline = time.time() + timeout_sec
    poll_count = 0
    while time.time() < deadline:
        response = transcribe_client.get_transcription_job(TranscriptionJobName=job_name)
        job = response["TranscriptionJob"]
        status = job["TranscriptionJobStatus"]

        if status == "COMPLETED":
            detected_lang = job.get("LanguageCode", "hi-IN / en-IN")
            _emit(on_status, f"Transcription complete (detected: {detected_lang}). Parsing timestamps...")
            transcript_url = job["Transcript"]["TranscriptFileUri"]
            with urllib.request.urlopen(transcript_url, timeout=30) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            return _parse_transcribe_payload(payload)

        if status == "FAILED":
            reason = job.get("FailureReason", "Unknown Amazon Transcribe error")
            raise RuntimeError(f"Amazon Transcribe job {job_name} failed: {reason}")

        poll_count += 1
        _emit(on_status, f"Amazon Transcribe status: {status} ({poll_count * 3}s elapsed)...")
        time.sleep(3)

    raise TimeoutError(f"Amazon Transcribe job {job_name} timed out after {timeout_sec}s.")


def _transcribe_locally(local_path: Path, on_status: StatusCallback = None) -> list[dict]:
    """Convert any audio/video to 16kHz mono WAV and transcribe with faster-whisper."""
    if not local_path.exists():
        raise FileNotFoundError(f"Uploaded media file not found: {local_path}")

    wav_path: Optional[Path] = None
    cleanup_wav = False
    try:
        wav_path, cleanup_wav = _convert_to_wav_16k(local_path, on_status=on_status)

        # 1. Primary local engine: faster-whisper (offline, accurate timestamps, Hindi/English)
        if LOCAL_STT_ENGINE in {"auto", "faster-whisper"}:
            try:
                _emit(on_status, "Transcribing with faster-whisper (base, CPU int8)...")
                model = _get_whisper_model()
                raw_segments, info = model.transcribe(str(wav_path), vad_filter=True)
                segments = [
                    {
                        "start_sec": round(seg.start),
                        "end_sec": max(round(seg.end), round(seg.start) + 1),
                        "speaker": "Dadi",
                        "text": seg.text.strip(),
                    }
                    for seg in raw_segments
                    if seg.text.strip()
                ]
                if segments:
                    lang = getattr(info, "language", "auto")
                    _emit(on_status, f"Whisper complete (language: {lang}, {len(segments)} segments).")
                    return segments
                logger.warning("faster-whisper returned 0 segments; retrying without VAD filter.")
                raw_segments, info = model.transcribe(str(wav_path), vad_filter=False)
                segments = [
                    {
                        "start_sec": round(seg.start),
                        "end_sec": max(round(seg.end), round(seg.start) + 1),
                        "speaker": "Dadi",
                        "text": seg.text.strip(),
                    }
                    for seg in raw_segments
                    if seg.text.strip()
                ]
                if segments:
                    return segments
            except ImportError:
                if LOCAL_STT_ENGINE == "faster-whisper":
                    raise RuntimeError(
                        "LOCAL_STT_ENGINE=faster-whisper requires `pip install faster-whisper`."
                    )
                logger.warning("faster-whisper not installed; falling back to SpeechRecognition.")
            except Exception as exc:
                logger.warning("faster-whisper failed (%s); falling back to SpeechRecognition.", exc)

        # 2. Secondary fallback: SpeechRecognition (Google Web Speech API, hi-IN)
        if LOCAL_STT_ENGINE in {"auto", "speech-recognition"}:
            import speech_recognition as sr

            _emit(on_status, "Transcribing audio with SpeechRecognition (hi-IN)...")
            recognizer = sr.Recognizer()
            segments: list[dict] = []
            chunk_sec = 15

            with sr.AudioFile(str(wav_path)) as source:
                total_duration = int(source.DURATION or 0)
                if total_duration <= 0:
                    audio = recognizer.record(source)
                    text = recognizer.recognize_google(audio, language="hi-IN")
                    if text.strip():
                        segments.append({"start_sec": 0, "end_sec": 15, "speaker": "Dadi", "text": text.strip()})
                else:
                    offset = 0
                    while offset < total_duration:
                        audio = recognizer.record(source, duration=chunk_sec)
                        try:
                            text = recognizer.recognize_google(audio, language="hi-IN").strip()
                            if text:
                                segments.append(
                                    {
                                        "start_sec": offset,
                                        "end_sec": min(offset + chunk_sec, total_duration),
                                        "speaker": "Dadi",
                                        "text": text,
                                    }
                                )
                        except sr.UnknownValueError:
                            pass
                        offset += chunk_sec

            if segments:
                return segments
            raise RuntimeError("No clear speech was detected in the uploaded audio.")

        raise RuntimeError(
            "Local transcription failed. Make sure `faster-whisper` and `imageio-ffmpeg` are installed."
        )
    finally:
        if cleanup_wav and wav_path and wav_path.exists():
            wav_path.unlink(missing_ok=True)


def _parse_transcribe_payload(payload: dict) -> list[dict]:
    """Group word-level Amazon Transcribe items into clean ~15-second timestamped segments."""
    items = payload.get("results", {}).get("items", [])
    if not items:
        transcripts = payload.get("results", {}).get("transcripts", [])
        full_text = transcripts[0]["transcript"] if transcripts else ""
        return [{"start_sec": 0, "end_sec": 15, "speaker": "Dadi", "text": full_text}]

    segments: list[dict] = []
    current_words: list[str] = []
    seg_start: float | None = None
    seg_end = 0.0
    speaker = "Dadi"

    for item in items:
        item_type = item.get("type")
        content = item.get("alternatives", [{}])[0].get("content", "")
        if not content:
            continue

        if item_type == "punctuation" and current_words:
            current_words[-1] = f"{current_words[-1]}{content}"
            continue

        start = float(item.get("start_time", seg_end))
        end = float(item.get("end_time", start))
        speaker = item.get("speaker_label", speaker)

        if seg_start is None:
            seg_start = start

        current_words.append(content)
        seg_end = end

        if seg_end - seg_start >= 15.0 and item_type == "pronunciation":
            segments.append(
                {
                    "start_sec": round(seg_start),
                    "end_sec": round(seg_end),
                    "speaker": speaker,
                    "text": " ".join(current_words),
                }
            )
            current_words = []
            seg_start = None

    if current_words:
        segments.append(
            {
                "start_sec": round(seg_start or 0),
                "end_sec": round(seg_end),
                "speaker": speaker,
                "text": " ".join(current_words),
            }
        )

    return segments
