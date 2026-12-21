# ScholarCal YouTube worker

Deploy this directory to Google Cloud Run with a 60-minute request timeout and
at least 1 GiB of memory. Required environment variables are `OPENAI_API_KEY`,
`YOUTUBE_WORKER_SECRET`, and `SCHOLARCAL_APP_URL=https://scholarcal.com`.
`OPENAI_STT_MODEL` defaults to `gpt-4o-mini-transcribe`; an optional
`OPENAI_STT_LANGUAGE` can bias transcription when every source uses one
language. The image includes Node 22 and yt-dlp's EJS challenge scripts, which
current YouTube extraction requires. `YOUTUBE_COOKIES_BASE64` must hold a
base64-encoded Netscape cookie file when YouTube challenges the Cloud Run IP.
Store it as a Cloud Run secret, rotate it when the worker reports that cookies
were rejected or expired, and never commit the cookie file to this repository.

Set `YOUTUBE_WORKER_URL` and the same worker secret in Vercel. Cloud Scheduler
must invoke `POST /run` every minute with `Authorization: Bearer <secret>` and
body `{ "max_items": 1 }`. The immediate Vercel kickoff is best effort; the
lease-based queue and Scheduler invocation are the durable recovery path.

The worker first asks ScholarCal for accessible YouTube captions (Supadata
first when `SUPADATA_API_KEY` is set in Vercel). A 404 from the captions route
means "try audio"; a 410 means the video is private or removed and the item
fails immediately. The audio path runs ONLY when `YOUTUBE_PROXY_URL` (passed to
yt-dlp as `--proxy`) or `YOUTUBE_COOKIES_BASE64` is configured, because yt-dlp
from Cloud Run's datacenter IPs otherwise always hits YouTube's bot check;
without either, the item fails with a reason naming both variables. Routing is
covered by `python -m unittest discover -s workers/youtube -p "test_*.py"`.

When the audio path is configured and captions are unavailable, it downloads audio, transcode it into ordered
40-minute MP3 chunks below the Audio API's 25 MB upload limit, transcribe each
chunk, and pass the preceding chunk's text as context.
