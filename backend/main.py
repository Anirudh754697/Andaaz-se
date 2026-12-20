"""FastAPI server for Andaaz Se with real-time NDJSON progress streaming."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import AsyncGenerator, Optional
from urllib.parse import urlparse

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from agent import process_transcript_with_strands
from aws_services import (
    SAMPLE_TRANSCRIPT_PATH,
    UPLOADS_DIR,
    USE_MOCK_AWS,
    load_sample_transcript,
    parse_custom_transcript,
    transcribe_media,
    upload_to_s3,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="Andaaz Se API",
    description="Turn informal Hindi/Hinglish cooking videos into exact, beginner-friendly recipes.",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


@app.get("/api/health")
def health_check() -> dict:
    return {
        "status": "ok",
        "mock_aws": USE_MOCK_AWS,
        "sample_transcript_ready": SAMPLE_TRANSCRIPT_PATH.exists(),
    }


def _ndjson(event_type: str, **payload) -> str:
    return json.dumps({"type": event_type, **payload}, ensure_ascii=False) + "\n"


@app.post("/api/process-recipe-stream")
async def process_recipe_stream(
    file: Optional[UploadFile] = File(default=None),
    use_sample: bool = Form(default=False),
    custom_transcript: Optional[str] = Form(default=None),
) -> StreamingResponse:
    """Stream live pipeline progress stages followed by the final structured recipe."""
    file_bytes: Optional[bytes] = None
    filename = "recipe.mp4"
    if file is not None:
        file_bytes = await file.read()
        filename = Path(file.filename or "recipe.mp4").name

    async def event_generator() -> AsyncGenerator[str, None]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[str] = asyncio.Queue()

        def emit_status(stage: int, message: str) -> None:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                _ndjson("status", stage=stage, message=message),
            )

        def run_pipeline() -> dict:
            if use_sample:
                emit_status(1, "1. Loading Dadi's Gajar ka Halwa sample clip…")
                transcript = load_sample_transcript()
                emit_status(2, "2. Loaded timestamped Hindi/Hinglish transcript (6 segments).")
                emit_status(3, "3. Strands Agent Decoding \"Andaaz\" Measurements…")
                recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=True)
                return {
                    "video_url": None,
                    "is_sample": True,
                    "mock_aws": USE_MOCK_AWS,
                    "engine": engine,
                    "tool_calls": tool_calls,
                    "transcript": transcript,
                    "recipe": recipe,
                }

            if custom_transcript and custom_transcript.strip():
                emit_status(1, "1. Preparing pasted / dictated commentary…")
                transcript = parse_custom_transcript(custom_transcript)
                emit_status(2, f"2. Segmented {len(transcript)} timestamped commentary lines.")
                emit_status(3, "3. Strands Agent Decoding \"Andaaz\" Measurements…")
                recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=False)
                return {
                    "video_url": None,
                    "is_sample": False,
                    "mock_aws": USE_MOCK_AWS,
                    "engine": engine,
                    "tool_calls": tool_calls,
                    "transcript": transcript,
                    "recipe": recipe,
                }

            if not file_bytes:
                raise ValueError("Please upload a video/audio file, paste commentary, or click Try Sample.")

            # Stage 1: Upload to S3 (or save locally in mock mode)
            emit_status(
                1,
                "1. Saving upload locally (Mock Mode)…"
                if USE_MOCK_AWS
                else "1. Uploading to Amazon S3…",
            )
            media_uri, playback_url = upload_to_s3(
                file_bytes,
                filename,
                on_status=lambda msg: emit_status(1, f"1. {msg}"),
            )

            # Stage 2: Transcribe Hindi/Hinglish Audio (Amazon Transcribe -> auto faster-whisper fallback)
            emit_status(
                2,
                "2. Transcribing Hindi/Hinglish Audio locally…"
                if USE_MOCK_AWS
                else "2. Transcribing Hindi/Hinglish Audio via Amazon Transcribe…",
            )
            local_name = Path(urlparse(media_uri).path).name if media_uri.startswith("s3://") else Path(media_uri).name
            local_file_path = str(UPLOADS_DIR / local_name)
            transcript = transcribe_media(
                media_uri,
                on_status=lambda msg: emit_status(2, f"2. {msg}"),
                local_path=local_file_path,
            )

            # Stage 3: Strands Agent Decoding
            emit_status(3, "3. Strands Agent Decoding \"Andaaz\" Measurements…")
            recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=False)
            return {
                "video_url": playback_url,
                "is_sample": False,
                "mock_aws": USE_MOCK_AWS,
                "engine": engine,
                "tool_calls": tool_calls,
                "transcript": transcript,
                "recipe": recipe,
            }

        future = loop.run_in_executor(None, run_pipeline)
        while not future.done():
            try:
                msg = await asyncio.wait_for(queue.get(), timeout=0.15)
                yield msg
            except asyncio.TimeoutError:
                continue

        while not queue.empty():
            yield queue.get_nowait()

        try:
            result = future.result()
            yield _ndjson("result", **result)
        except Exception as exc:
            logging.exception("Recipe processing failed")
            yield _ndjson("error", detail=str(exc))

    return StreamingResponse(event_generator(), media_type="application/x-ndjson")


@app.post("/api/process-recipe")
async def process_recipe(
    file: Optional[UploadFile] = File(default=None),
    use_sample: bool = Form(default=False),
    custom_transcript: Optional[str] = Form(default=None),
) -> dict:
    """Standard non-streaming endpoint returning the full recipe payload."""
    if use_sample:
        transcript = load_sample_transcript()
        recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=True)
        return {
            "video_url": None,
            "is_sample": True,
            "mock_aws": USE_MOCK_AWS,
            "engine": engine,
            "tool_calls": tool_calls,
            "transcript": transcript,
            "recipe": recipe,
        }

    if custom_transcript and custom_transcript.strip():
        transcript = parse_custom_transcript(custom_transcript)
        recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=False)
        return {
            "video_url": None,
            "is_sample": False,
            "mock_aws": USE_MOCK_AWS,
            "engine": engine,
            "tool_calls": tool_calls,
            "transcript": transcript,
            "recipe": recipe,
        }

    if file is None:
        raise HTTPException(
            status_code=400,
            detail="Please upload a video/audio file, paste commentary, or set use_sample=true.",
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    filename = Path(file.filename or "recipe.mp4").name
    media_uri, playback_url = upload_to_s3(file_bytes, filename)
    local_name = Path(urlparse(media_uri).path).name if media_uri.startswith("s3://") else Path(media_uri).name
    local_file_path = str(UPLOADS_DIR / local_name)
    transcript = transcribe_media(media_uri, local_path=local_file_path)
    recipe, tool_calls, engine = process_transcript_with_strands(transcript, is_sample=False)

    return {
        "video_url": playback_url,
        "is_sample": False,
        "mock_aws": USE_MOCK_AWS,
        "engine": engine,
        "tool_calls": tool_calls,
        "transcript": transcript,
        "recipe": recipe,
    }
