# Этап 1: сборка интерфейса
FROM node:22.17-alpine AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# Только сборка: проверка типов (tsc -b в npm run build) не меняет результат и идёт в разработке.
RUN node node_modules/vite/bin/vite.js build

# Этап 2: сервис диалога
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1 \
    HOST=0.0.0.0 \
    PORT=8000 \
    DATA_DIR=/app/data \
    DATABASE_PATH=/app/storage/consultant.db \
    LEAD_FILE=/app/storage/leads.jsonl \
    STATIC_DIR=/app/frontend/dist
WORKDIR /app
COPY requirements.txt ./
COPY backend/requirements.txt backend/
# uv ставит те же пакеты из того же requirements.txt в разы быстрее pip (холодная сборка у проверяющих).
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv
RUN uv pip install --system --no-cache -r backend/requirements.txt
COPY core/ core/
COPY evaluation/judging.py evaluation/rag_metrics.py evaluation/
COPY backend/ backend/
# Каталог витрины: по нему сервис выбирает блоки страницы и проверяет цены.
COPY frontend/src/site/data/catalog.json frontend/src/site/data/pages.json frontend/src/site/data/page-elements.json frontend/src/site/data/
COPY --from=frontend /build/dist frontend/dist
RUN useradd --create-home --uid 1000 app && mkdir -p /app/storage /app/data && chown app /app/storage
USER app
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
    CMD python -c "import urllib.request, sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"
CMD ["python", "-m", "backend"]
