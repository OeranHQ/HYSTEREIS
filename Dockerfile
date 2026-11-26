FROM node:22-alpine AS dashboard
WORKDIR /app/hysteresis/web
COPY hysteresis/web/package.json hysteresis/web/package-lock.json ./
RUN npm ci
COPY hysteresis/web ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    HYSTERESIS_DB=/data/research.sqlite3
WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY hysteresis ./hysteresis
COPY --from=dashboard /app/hysteresis/web/dist ./hysteresis/web/dist
RUN pip install --no-cache-dir . \
    && useradd --create-home --uid 10001 research \
    && mkdir /data \
    && chown research:research /data
USER research
EXPOSE 8000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).close()"]
ENTRYPOINT ["hysteresis", "serve", "--host", "0.0.0.0"]
