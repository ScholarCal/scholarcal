FROM node:22-bookworm-slim AS node-runtime

FROM python:3.12-slim

# Current yt-dlp YouTube extraction executes EJS challenge scripts. Keep the
# runtime in the image rather than relying on a mutable host installation.
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates libstdc++6 \
  && node --version \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./

ENV PORT=8080
CMD ["sh", "-c", "exec gunicorn --bind :${PORT} --workers 1 --threads 4 --timeout 3600 app:app"]
