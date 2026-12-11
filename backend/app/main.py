from __future__ import annotations

import shutil
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response

from .models import BassTabProject, JobStatusResponse, TUNING_PRESETS
from .pipeline.audio import generate_demo_bass_wav
from .pipeline.exporter import export_ascii, export_gp5, export_midi
from .pipeline.runner import analyze_audio
from .pipeline.separator import is_demucs_available

JOBS_ROOT = Path("/tmp/basstab_studio_jobs")
JOB_TTL_SECONDS = 3600 * 2  # 2時間で一時音声を自動削除
MAX_UPLOAD_BYTES = 40 * 1024 * 1024  # 40MB


@dataclass
class JobRecord:
    job_id: str
    work_dir: Path
    created_at: float = field(default_factory=time.time)
    status: str = "queued"
    progress: int = 0
    step: str = "待機中"
    error: Optional[str] = None
    project: Optional[BassTabProject] = None
    original_wav: Optional[Path] = None
    bass_wav: Optional[Path] = None


JOBS: dict[str, JobRecord] = {}

app = FastAPI(title="BassTab Studio API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _cleanup_expired_jobs() -> None:
    now = time.time()
    expired = [jid for jid, rec in JOBS.items() if (now - rec.created_at) > JOB_TTL_SECONDS]
    for jid in expired:
        rec = JOBS.pop(jid, None)
        if rec and rec.work_dir.exists():
            shutil.rmtree(rec.work_dir, ignore_errors=True)


def _parse_tuning_param(tuning: str) -> list[int]:
    if tuning in TUNING_PRESETS:
        return TUNING_PRESETS[tuning]
    parts = [p.strip() for p in tuning.split(",") if p.strip()]
    try:
        vals = [int(p) for p in parts]
        if 4 <= len(vals) <= 6:
            return vals
    except ValueError:
        pass
    return TUNING_PRESETS["standard_4"]


def _run_job(
    job_id: str,
    input_path: Path,
    title: str,
    tuning: list[int],
    frets: int,
    skip_separation: bool,
    quantize_subdiv: int,
) -> None:
    rec = JOBS[job_id]
    rec.status = "processing"
    rec.progress = 5
    rec.step = "解析を開始中"

    def progress_cb(pct: int, step: str) -> None:
        rec.progress = pct
        rec.step = step

    try:
        project, orig_wav, bass_wav = analyze_audio(
            input_path=input_path,
            work_dir=rec.work_dir / "work",
            title=title,
            tuning=tuning,
            frets=frets,
            skip_separation=skip_separation,
            quantize_subdiv=quantize_subdiv,
            progress_cb=progress_cb,
        )
        rec.project = project
        rec.original_wav = orig_wav
        rec.bass_wav = bass_wav
        rec.status = "done"
        rec.progress = 100
        rec.step = "解析完了"
    except Exception as exc:
        rec.status = "error"
        rec.error = str(exc)
        rec.step = "解析エラー"


@app.get("/api/health")
def health() -> dict[str, object]:
    _cleanup_expired_jobs()
    return {
        "status": "ok",
        "demucs_available": is_demucs_available(),
    }


@app.post("/api/analyze")
async def analyze_endpoint(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    tuning: str = Form("standard_4"),
    frets: int = Form(24),
    skip_separation: bool = Form(False),
    quantize_subdiv: int = Form(4),
) -> dict[str, str]:
    _cleanup_expired_jobs()
    JOBS_ROOT.mkdir(parents=True, exist_ok=True)

    filename = file.filename or "uploaded_track.wav"
    suffix = Path(filename).suffix.lower() or ".wav"
    if suffix not in {".mp3", ".wav", ".flac", ".m4a", ".ogg"}:
        raise HTTPException(status_code=400, detail="対応していない音声形式です（mp3 / wav を指定してください）。")

    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="ファイルサイズが上限（40MB）を超えています。")
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="空のファイルです。")

    job_id = uuid.uuid4().hex[:12]
    job_dir = JOBS_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    input_path = job_dir / f"input{suffix}"
    input_path.write_bytes(content)

    JOBS[job_id] = JobRecord(job_id=job_id, work_dir=job_dir)
    background_tasks.add_task(
        _run_job,
        job_id,
        input_path,
        Path(filename).stem,
        _parse_tuning_param(tuning),
        max(12, min(30, frets)),
        skip_separation,
        2 if quantize_subdiv == 2 else 4,
    )
    return {"jobId": job_id}


@app.post("/api/demo")
def demo_endpoint(background_tasks: BackgroundTasks) -> dict[str, str]:
    _cleanup_expired_jobs()
    JOBS_ROOT.mkdir(parents=True, exist_ok=True)

    job_id = uuid.uuid4().hex[:12]
    job_dir = JOBS_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    demo_wav = job_dir / "demo_input.wav"
    demo_info = generate_demo_bass_wav(demo_wav)

    JOBS[job_id] = JobRecord(job_id=job_id, work_dir=job_dir)
    background_tasks.add_task(
        _run_job,
        job_id,
        demo_wav,
        demo_info["title"],
        TUNING_PRESETS["standard_4"],
        24,
        True,
        4,
    )
    return {"jobId": job_id}


@app.get("/api/jobs/{job_id}", response_model=JobStatusResponse)
def get_job(job_id: str) -> JobStatusResponse:
    rec = JOBS.get(job_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="ジョブが見つかりません。")

    orig_url = f"/api/jobs/{job_id}/audio/original" if rec.original_wav and rec.original_wav.exists() else None
    bass_url = f"/api/jobs/{job_id}/audio/bass" if rec.bass_wav and rec.bass_wav.exists() else None

    return JobStatusResponse(
        jobId=rec.job_id,
        status=rec.status,  # type: ignore[arg-type]
        progress=rec.progress,
        step=rec.step,
        error=rec.error,
        project=rec.project,
        originalAudioUrl=orig_url,
        bassAudioUrl=bass_url,
    )


@app.get("/api/jobs/{job_id}/audio/{track}")
def get_job_audio(job_id: str, track: str) -> FileResponse:
    rec = JOBS.get(job_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="ジョブが見つかりません。")
    target = rec.original_wav if track == "original" else rec.bass_wav if track == "bass" else None
    if target is None or not target.exists():
        raise HTTPException(status_code=404, detail="音声ファイルがまだ準備されていません。")
    return FileResponse(path=str(target), media_type="audio/wav", filename=f"{track}.wav")


@app.post("/api/export/gp5")
def export_gp5_endpoint(project: BassTabProject) -> Response:
    data = export_gp5(project)
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Disposition": 'attachment; filename="basstab.gp5"'},
    )


@app.post("/api/export/midi")
def export_midi_endpoint(project: BassTabProject) -> Response:
    data = export_midi(project)
    return Response(
        content=data,
        media_type="audio/midi",
        headers={"Content-Disposition": 'attachment; filename="basstab.mid"'},
    )


@app.post("/api/export/ascii")
def export_ascii_endpoint(project: BassTabProject) -> PlainTextResponse:
    text = export_ascii(project)
    return PlainTextResponse(
        content=text,
        headers={"Content-Disposition": 'attachment; filename="basstab.txt"'},
    )
