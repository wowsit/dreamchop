"""
DreamChop stem separation server (local use only).

POST /jobs            multipart "file"  -> {"id": "..."}
GET  /jobs/{id}                         -> {"status": "queued|working|done|error", "stems": [...], "error": "..."}
GET  /jobs/{id}/{stem}.mp3              -> the stem audio (drums, bass, other, vocals)
"""
import os
import shutil
import subprocess
import tempfile
import threading
import uuid
from queue import Queue

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse

app = FastAPI()
ROOT = tempfile.mkdtemp(prefix="dreamchop-stems-")
JOBS: dict[str, dict] = {}
QUEUE: Queue = Queue()
STEMS = ["drums", "bass", "other", "vocals"]


def worker():
    while True:
        job_id = QUEUE.get()
        job = JOBS[job_id]
        job["status"] = "working"
        out = os.path.join(job["dir"], "out")
        cmd = ["python", "-m", "demucs.separate", "-n", "htdemucs", "-d", "cpu", "--mp3", "--mp3-bitrate", "320", "-o", out, job["src"]]
        try:
            subprocess.run(cmd, check=True, capture_output=True, text=True)
            folder = os.path.join(out, "htdemucs", os.path.splitext(os.path.basename(job["src"]))[0])
            job["files"] = {s: os.path.join(folder, f"{s}.mp3") for s in STEMS if os.path.exists(os.path.join(folder, f"{s}.mp3"))}
            job["status"] = "done"
        except subprocess.CalledProcessError as e:
            job["status"] = "error"
            job["error"] = (e.stderr or str(e))[-400:]
        QUEUE.task_done()


threading.Thread(target=worker, daemon=True).start()


@app.get("/")
def info():
    return {"service": "dreamchop-stems", "model": "htdemucs", "stems": STEMS}


@app.post("/jobs")
async def create(file: UploadFile):
    job_id = uuid.uuid4().hex[:12]
    folder = os.path.join(ROOT, job_id)
    os.makedirs(folder)
    ext = os.path.splitext(file.filename or "song.mp3")[1] or ".mp3"
    src = os.path.join(folder, "input" + ext)
    with open(src, "wb") as f:
        shutil.copyfileobj(file.file, f)
    JOBS[job_id] = {"status": "queued", "dir": folder, "src": src}
    QUEUE.put(job_id)
    return {"id": job_id}


@app.get("/jobs/{job_id}")
def status(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "unknown job")
    return {"status": job["status"], "stems": list(job.get("files", {}).keys()), "error": job.get("error")}


@app.get("/jobs/{job_id}/{stem}.mp3")
def stem(job_id: str, stem: str):
    job = JOBS.get(job_id)
    path = job and job.get("files", {}).get(stem)
    if not path:
        raise HTTPException(404, "not ready")
    return FileResponse(path, media_type="audio/mpeg")
