FROM python:3.11-slim

# Kraken's CPU dependencies need OpenMP; keep OS packages out of the final cache.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy code only: scans, model files, and credentials are supplied at runtime.
COPY app ./app
RUN useradd --create-home --uid 10001 archive-worker
USER archive-worker

CMD ["python", "-m", "app.worker"]
