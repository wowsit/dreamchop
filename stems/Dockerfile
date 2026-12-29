# Stem separation server for DreamChop: Demucs (htdemucs, 4 stems) behind a tiny HTTP API.
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir demucs fastapi uvicorn python-multipart soundfile
WORKDIR /app
# Download the model once while building, so the first split doesn't wait for it.
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs')"
COPY server.py .
EXPOSE 8000
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
