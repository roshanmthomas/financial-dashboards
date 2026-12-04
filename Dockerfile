# Kosh (MyFinance v29) - one container serving the web app and the API.
# Stage 1: build the static web app.
FROM node:20-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_API_URL=
RUN npm run build

# Stage 2: Python runtime.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    MYFINANCE_DB=/data/finance.db \
    MYFINANCE_BACKUP_DIR=/data/backups \
    MYFINANCE_WEB_DIR=/app/web \
    MYFINANCE_REQUIRE_PASSWORD=1 \
    PORT=8000
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY --from=web /web/out ./web
RUN useradd -m kosh && mkdir -p /data && chown kosh /data
USER kosh
VOLUME ["/data"]
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
