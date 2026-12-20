# Andaaz Se

**Andaaz Se** turns a grandmother's informal Hindi/Hinglish cooking video commentary into a structured, beginner-friendly recipe with exact measurements, decoded *"andaaz"* rules, and timestamp-linked visual & aroma cues.

Built for **AWS Winter Hacks**, it runs completely locally out of the box with `USE_MOCK_AWS=true` and is structured to flip cleanly to real **Amazon S3**, **Amazon Transcribe**, and **Strands Agents** with a single environment flag.

## Architecture

```mermaid
flowchart LR
    A["User Video (MP4 / Audio)"] --> B["Amazon S3 (or backend/uploads/)"]
    B --> C["Amazon Transcribe (hi-IN / en-IN)"]
    C --> D["Strands Agent (Pydantic RecipeOutput)"]
    D --> E["FastAPI Backend (/api/process-recipe)"]
    E --> F["React + Tailwind UI (Split-Screen Player)"]
```

## Project Structure

```text
andaaz-se/
├── backend/
│   ├── requirements.txt
│   ├── main.py
│   ├── agent.py
│   ├── aws_services.py
│   └── sample_transcript.json
├── frontend/
│   ├── package.json
│   ├── index.html
│   └── src/
│       ├── main.jsx
│       ├── app.jsx
│       └── components/
│           ├── StepCard.jsx
│           └── UploadBox.jsx
└── README.md
```

## Run Locally (Mock AWS Mode)

### 1. Backend (FastAPI)

```powershell
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

- Health check: `http://localhost:8000/api/health`
- API endpoint: `POST http://localhost:8000/api/process-recipe` (`file` upload or `use_sample=true`)

### 2. Frontend (Vite + React + Tailwind CSS)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` and click **Try Sample Dadi Halwa Video** to test the full pipeline in one click, or drag and drop your own Hindi/Hinglish cooking clip.

> **Note:** If you don't have Strands Agent LLM credentials (Amazon Bedrock / Anthropic / OpenAI / Ollama) configured yet, `backend/agent.py` gracefully falls back to a deterministic parser so local demos never crash.

## Switching to Real AWS (`USE_MOCK_AWS=false`)

Create a `backend/.env` file (or export environment variables):

```env
USE_MOCK_AWS=false
AWS_REGION=ap-south-1
S3_BUCKET_NAME=your-andaaz-se-bucket
TRANSCRIBE_LANGUAGE_CODE=hi-IN
ENABLE_STRANDS_AGENT=true
```

Make sure your AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, or IAM role) have permissions for:
- `s3:PutObject` on your target bucket
- `transcribe:StartTranscriptionJob` and `transcribe:GetTranscriptionJob`
- Amazon Bedrock model invocation (when using Strands Agents with Bedrock)
