"""
DreamChop stem separation server (local use only).

POST /jobs            multipart "file"  -> {"id": "..."}
GET  /jobs/{id}                         -> {"status": "queued|working|done|error", "stems": [...], "error": "..."}
GET  /jobs/{id}/{stem}.wav              -> the stem audio (drums, bass, other, vocals)
GET  /search?site=youtube|soundcloud&q=... -> [{"url", "title", "by", "length"}] (yt-dlp, nothing is downloaded)
GET  /download?url=...                  -> the link's audio as MP3 (yt-dlp; the app's backup when Cobalt fails)
"""
import asyncio
import json
import os
import shutil
import subprocess
import tempfile
import threading
import uuid
from queue import Queue

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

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
        cmd = ["python", "-m", "demucs.separate", "-n", "htdemucs", "-d", "cpu", "-o", out, job["src"]]
        try:
            subprocess.run(cmd, check=True, capture_output=True, text=True)
            folder = os.path.join(out, "htdemucs", os.path.splitext(os.path.basename(job["src"]))[0])
            job["files"] = {s: os.path.join(folder, f"{s}.wav") for s in STEMS if os.path.exists(os.path.join(folder, f"{s}.wav"))}
            job["status"] = "done"
        except subprocess.CalledProcessError as e:
            job["status"] = "error"
            job["error"] = (e.stderr or str(e))[-400:]
        QUEUE.task_done()


threading.Thread(target=worker, daemon=True).start()


@app.get("/")
def info():
    return {"service": "dreamchop-stems", "model": "htdemucs", "stems": STEMS}


def _save_upload(fobj, path: str) -> None:
    # Off the event loop, so a big upload doesn't stall other requests.
    with open(path, "wb") as f:
        shutil.copyfileobj(fobj, f)


@app.post("/jobs")
async def create(file: UploadFile):
    job_id = uuid.uuid4().hex[:12]
    folder = os.path.join(ROOT, job_id)
    os.makedirs(folder)
    ext = os.path.splitext(file.filename or "song.mp3")[1] or ".mp3"
    src = os.path.join(folder, "input" + ext)
    await asyncio.to_thread(_save_upload, file.file, src)
    JOBS[job_id] = {"status": "queued", "dir": folder, "src": src}
    QUEUE.put(job_id)
    return {"id": job_id}


@app.get("/jobs/{job_id}")
def status(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "unknown job")
    return {"status": job["status"], "stems": list(job.get("files", {}).keys()), "error": job.get("error")}


@app.get("/jobs/{job_id}/{stem}.wav")
def stem(job_id: str, stem: str):
    job = JOBS.get(job_id)
    path = job and job.get("files", {}).get(stem)
    if not path:
        raise HTTPException(404, "not ready")
    return FileResponse(path, media_type="audio/wav")


SEARCH = {"youtube": "ytsearch", "soundcloud": "scsearch"}


@app.get("/search")
def search(q: str, site: str = "youtube"):
    """Songs on YouTube or SoundCloud: only the list, nothing is downloaded."""
    q = " ".join(q.split())
    if site not in SEARCH or not q or len(q) > 200:
        raise HTTPException(400, "That search doesn't look right.")
    cmd = ["python", "-m", "yt_dlp", "--flat-playlist", "--no-warnings", "-q", "-J", "--", f"{SEARCH[site]}25:{q}"]
    try:
        p = subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=45)
        entries = [e for e in (json.loads(p.stdout) or {}).get("entries") or [] if e]
    except (subprocess.TimeoutExpired, ValueError):
        raise HTTPException(502, "The search didn't answer.") from None
    if p.returncode != 0 and not entries:
        raise HTTPException(502, "The search didn't answer.")
    out = []
    for e in entries:
        url = e.get("webpage_url") or e.get("url") or ""
        # No live streams and channels: only things with a length.
        if url.startswith("https://") and e.get("title") and e.get("duration"):
            out.append({"url": url, "title": e["title"], "by": e.get("channel") or e.get("uploader") or "", "length": e["duration"]})
    return out


@app.get("/download")
def download(url: str):
    """Backup downloader: yt-dlp, best audio, converted to MP3 320."""
    if not url.startswith(("http://", "https://")) or len(url) > 2000:
        raise HTTPException(400, "That link doesn't look right.")
    folder = tempfile.mkdtemp(prefix="dl-", dir=ROOT)
    cmd = [
        "python", "-m", "yt_dlp", "--no-playlist", "--no-warnings", "-q",
        "-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "320K",
        "--max-filesize", "300M", "-o", os.path.join(folder, "%(title).150B.%(ext)s"),
        "--", url,  # "--": the link can never be read as an option
    ]
    try:
        p = subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        shutil.rmtree(folder, ignore_errors=True)
        raise HTTPException(504, "The download took too long.") from None
    files = [f for f in os.listdir(folder) if f.endswith(".mp3")]
    if p.returncode != 0 or not files or os.path.getsize(os.path.join(folder, files[0])) == 0:
        shutil.rmtree(folder, ignore_errors=True)
        err = (p.stderr or "").strip().splitlines()
        raise HTTPException(502, err[-1][-300:] if err else "Nothing came back for that link.")
    path = os.path.join(folder, files[0])
    return FileResponse(path, media_type="audio/mpeg", filename=files[0], background=BackgroundTask(shutil.rmtree, folder, True))
