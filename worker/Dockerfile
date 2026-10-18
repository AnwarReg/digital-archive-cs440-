FROM python:3.11-slim

# Kraken's CPU dependencies need OpenMP; keep OS packages out of the final cache.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
# Kraken runs on this CPU-only node; preinstall compatible CPU wheels so pip
# does not pull the much larger CUDA runtime through its Torch dependency.
RUN pip install --no-cache-dir torch==2.9.1 torchvision==0.24.1 \
    --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir -r requirements.txt

# Scans and credentials stay outside the image; Kraken bundles its default segmenter.
COPY app ./app
RUN useradd --create-home --uid 10001 archive-worker
USER archive-worker

CMD ["python", "-m", "app.worker"]
