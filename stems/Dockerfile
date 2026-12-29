# DreamChop helper server: stem separation (Demucs htdemucs, 4 stems) and a backup link downloader (yt-dlp).
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir demucs fastapi uvicorn python-multipart soundfile
WORKDIR /app
# Download the model once while building, so the first split doesn't wait for it.
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs')"
# Backup link downloader: yt-dlp, with Deno for YouTube's JavaScript checks.
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno
RUN pip install --no-cache-dir -U "yt-dlp[default]"
COPY server.py .
EXPOSE 8000
# yt-dlp updates on every start, so it keeps up with YouTube's changes (skipped when offline).
CMD ["sh", "-c", "pip install -q --no-cache-dir -U 'yt-dlp[default]' >/dev/null 2>&1; exec uvicorn server:app --host 0.0.0.0 --port 8000"]
