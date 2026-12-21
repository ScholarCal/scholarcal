import base64
import hmac
import os
import subprocess
import tempfile
import time
from pathlib import Path

import requests
from flask import Flask, jsonify, request

app = Flask(__name__)


def required(name: str) -> str:
    value = os.environ.get(name, '').strip()
    if not value:
        raise RuntimeError(f'{name} is required')
    return value


def authorized() -> bool:
    expected = os.environ.get('YOUTUBE_WORKER_SECRET', '').strip()
    authorization = request.headers.get('Authorization', '')
    supplied = authorization[7:].strip() if authorization.lower().startswith('bearer ') else ''
    return bool(expected and supplied and hmac.compare_digest(supplied, expected))


def app_request(path: str, payload: dict) -> requests.Response:
    base_url = required('SCHOLARCAL_APP_URL').rstrip('/')
    secret = required('YOUTUBE_WORKER_SECRET')
    return requests.post(
        f'{base_url}{path}',
        json=payload,
        headers={'Authorization': f'Bearer {secret}'},
        timeout=900,
    )


def claim_item():
    response = app_request('/api/internal/youtube-worker/claim', {})
    response.raise_for_status()
    return response.json().get('item')


def run_command(command: list[str], *, timeout: int) -> None:
    last_error = None
    for attempt in range(3):
        try:
            subprocess.run(command, check=True, timeout=timeout, capture_output=True, text=True)
            return
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            last_error = error
            stderr = getattr(error, 'stderr', '') or ''
            # Authentication/challenge failures do not improve with an
            # immediate retry. Fail once with an operator-facing explanation
            # and leave transient transport failures on the retry path.
            if 'Sign in to confirm you’re not a bot' in stderr or "Sign in to confirm you're not a bot" in stderr:
                cookie_hint = (
                    'The configured YouTube cookies were rejected or expired.'
                    if os.environ.get('YOUTUBE_COOKIES_BASE64', '').strip()
                    else 'YOUTUBE_COOKIES_BASE64 is not configured.'
                )
                raise RuntimeError(
                    f'YouTube blocked extraction from the worker. {cookie_hint} '
                    'Provide a fresh Netscape-format cookie file through the Cloud Run secret.'
                ) from error
            if attempt < 2:
                time.sleep(2 ** attempt)
    detail = getattr(last_error, 'stderr', '') or str(last_error)
    raise RuntimeError(f'Media command failed: {detail[-800:]}')


def download_audio(video_url: str, directory: Path) -> Path:
    output_template = directory / 'source.%(ext)s'
    cookies_path = None
    command = [
        'yt-dlp',
        '--no-playlist',
        '--no-progress',
        '--format', 'bestaudio/best',
        '--js-runtimes', 'node',
        '--max-filesize', '750M',
        '--output', str(output_template),
    ]
    proxy_url = os.environ.get('YOUTUBE_PROXY_URL', '').strip()
    if proxy_url:
        # A residential/egress proxy is what gets yt-dlp past the bot check that
        # YouTube applies to Cloud Run's datacenter IPs.
        command.extend(['--proxy', proxy_url])
    encoded_cookies = os.environ.get('YOUTUBE_COOKIES_BASE64', '').strip()
    if encoded_cookies:
        cookies_path = directory / 'cookies.txt'
        try:
            cookies_path.write_bytes(base64.b64decode(encoded_cookies, validate=True))
        except ValueError as error:
            raise RuntimeError('YOUTUBE_COOKIES_BASE64 is not valid base64') from error
        first_line = cookies_path.read_text(encoding='utf-8', errors='replace').splitlines()[:1]
        if not first_line or first_line[0] not in ('# HTTP Cookie File', '# Netscape HTTP Cookie File'):
            raise RuntimeError('YOUTUBE_COOKIES_BASE64 must contain a Netscape-format cookie file')
        command.extend(['--cookies', str(cookies_path)])
    command.append(video_url)
    run_command(command, timeout=1200)
    candidates = sorted(
        path for path in directory.glob('source.*')
        if path.is_file() and path != cookies_path and not path.name.endswith(('.part', '.ytdl'))
    )
    if not candidates or candidates[0].stat().st_size == 0:
        raise RuntimeError('YouTube extraction produced no audio')
    return candidates[0]


def split_audio(source: Path, directory: Path) -> list[Path]:
    # OpenAI file transcriptions accept files below 25 MB. Forty-minute,
    # 48-kbps mono MP3 chunks are about 15 MB and leave ample container room.
    output_pattern = directory / 'chunk-%03d.mp3'
    run_command([
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
        '-i', str(source), '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000',
        '-c:a', 'libmp3lame', '-b:a', '48k', '-f', 'segment',
        '-segment_time', '2400', '-reset_timestamps', '1', str(output_pattern),
    ], timeout=1200)
    chunks = sorted(directory.glob('chunk-*.mp3'))
    if not chunks:
        raise RuntimeError('Audio conversion produced no transcription chunks')
    max_upload_bytes = 25 * 1024 * 1024
    oversized = next((chunk for chunk in chunks if chunk.stat().st_size >= max_upload_bytes), None)
    if oversized:
        raise RuntimeError(f'Audio chunk exceeds the 25 MB transcription limit: {oversized.name}')
    return chunks


def transcribe_chunk(chunk: Path, prior_context: str) -> str:
    api_key = required('OPENAI_API_KEY')
    model = os.environ.get('OPENAI_STT_MODEL', 'gpt-4o-mini-transcribe').strip()
    prompt = 'Transcribe the spoken content accurately. Return no text for silence.'
    if prior_context:
        prompt += f' Continue naturally from this preceding transcript context:\n{prior_context[-1800:]}'

    last_error = None
    for attempt in range(3):
        try:
            with chunk.open('rb') as audio:
                data = {'model': model, 'prompt': prompt, 'response_format': 'json'}
                language = os.environ.get('OPENAI_STT_LANGUAGE', '').strip()
                if language:
                    data['language'] = language
                response = requests.post(
                    'https://api.openai.com/v1/audio/transcriptions',
                    headers={'Authorization': f'Bearer {api_key}'},
                    files={'file': (chunk.name, audio, 'audio/mpeg')},
                    data=data,
                    timeout=900,
                )
            response.raise_for_status()
            transcript = response.json().get('text', '').strip()
            if not transcript:
                raise RuntimeError('Transcription returned no text')
            return transcript
        except (requests.RequestException, RuntimeError, ValueError) as error:
            last_error = error
            if attempt < 2:
                time.sleep(2 ** attempt)
    raise RuntimeError(f'Transcription failed: {last_error}')


def transcribe_video(item: dict) -> str:
    with tempfile.TemporaryDirectory(prefix='scholarcal-youtube-') as directory_name:
        directory = Path(directory_name)
        source = download_audio(item['video_url'], directory)
        chunks = split_audio(source, directory)
        transcripts = []
        for chunk in chunks:
            transcripts.append(transcribe_chunk(chunk, transcripts[-1] if transcripts else ''))
        transcript = '\n\n'.join(transcripts).strip()
        if not transcript:
            raise RuntimeError('Transcription returned no text')
        return transcript


class VideoUnavailableError(RuntimeError):
    """The app reported the video itself as gone (HTTP 410). No path can recover it."""


class AudioFallbackNotConfiguredError(RuntimeError):
    """Captions were unavailable and the worker has no way past YouTube's bot check."""


def response_reason(response: requests.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ''
    if not isinstance(body, dict):
        return ''
    message = str(body.get('error') or '').strip()
    code = str(body.get('code') or '').strip()
    if code and message:
        return f'{message} [{code}]'
    return message or code


def audio_fallback_configured() -> bool:
    # Without a proxy or signed-in cookies, yt-dlp from Cloud Run hits the bot
    # check every time, so attempting it only burns the request and returns the
    # same unhelpful error.
    return bool(
        os.environ.get('YOUTUBE_PROXY_URL', '').strip()
        or os.environ.get('YOUTUBE_COOKIES_BASE64', '').strip()
    )


def caption_transcript(item: dict) -> tuple[str | None, str]:
    """Returns (transcript, reason). A None transcript means try the audio path."""
    # item_id lets the app reuse a Supadata "no captions" answer it already
    # paid for on this item instead of requesting it again (MTG-015).
    response = app_request('/api/internal/youtube-worker/captions', {
        'url': item['video_url'],
        'item_id': item['item_id'],
    })
    if response.status_code == 410:
        raise VideoUnavailableError(
            response_reason(response) or 'That video is private, removed, or not available in this region.'
        )
    if response.status_code == 404:
        return None, response_reason(response)
    response.raise_for_status()
    transcript = response.json().get('transcript', '').strip()
    if not transcript:
        raise RuntimeError('Caption endpoint returned no transcript')
    return transcript, ''


def ingest_video(item: dict) -> tuple[str, str]:
    transcript, caption_reason = caption_transcript(item)
    if transcript:
        return transcript, 'captions'
    if not audio_fallback_configured():
        detail = f' ({caption_reason})' if caption_reason else ''
        raise AudioFallbackNotConfiguredError(
            f'No captions could be read for this video{detail}, and audio transcription is not '
            'available: the worker has neither YOUTUBE_PROXY_URL nor YOUTUBE_COOKIES_BASE64 configured.'
        )
    return transcribe_video(item), 'whisper_fallback'


def complete(item: dict, transcript: str, ingestion_method: str):
    response = app_request('/api/internal/youtube-worker/complete', {
        'status': 'completed',
        'item_id': item['item_id'],
        'lease_token': item['lease_token'],
        'transcript': transcript,
        'ingestion_method': ingestion_method,
    })
    response.raise_for_status()


# What a yt-dlp failure actually means, in the words a user can act on. The raw
# stderr is an 800-character dump about cookie exporting and JS runtimes; stored
# verbatim it told the reader nothing about what to do.
EXTRACTION_DIAGNOSES = (
    ("sign in to confirm you", "YouTube is blocking automated access to this video from our servers. "
                               "A signed-in cookie file is needed to read it."),
    ("confirm you’re not a bot", "YouTube is blocking automated access to this video from our servers. "
                                 "A signed-in cookie file is needed to read it."),
    ("video unavailable", "That video is unavailable — it may be private, removed, or region-locked."),
    ("private video", "That video is private."),
    ("members-only", "That video is for channel members only."),
    ("age-restricted", "That video is age-restricted, so it cannot be read without a signed-in account."),
    ("requested format is not available", "No audio track could be downloaded for that video."),
    ("js runtime", "The worker is missing a JavaScript runtime, so YouTube extraction is degraded."),
)


def diagnose_extraction_error(raw: str) -> str | None:
    lowered = raw.lower()
    for needle, explanation in EXTRACTION_DIAGNOSES:
        if needle in lowered:
            return explanation
    return None


def fail(item: dict, error: Exception):
    raw = str(error)
    diagnosis = diagnose_extraction_error(raw)
    # Keep a short tail of the original so the cause stays debuggable.
    message = f'{diagnosis} ({raw[-200:].strip()})' if diagnosis else raw[:2000] or type(error).__name__
    response = app_request('/api/internal/youtube-worker/complete', {
        'status': 'failed',
        'item_id': item['item_id'],
        'lease_token': item['lease_token'],
        'error': message,
    })
    response.raise_for_status()


@app.get('/health')
def health():
    return jsonify({'ok': True})


@app.post('/run')
def run():
    if not authorized():
        return jsonify({'error': 'Unauthorized'}), 401
    try:
        requested_items = int((request.get_json(silent=True) or {}).get('max_items', 1))
    except (TypeError, ValueError):
        return jsonify({'error': 'max_items must be an integer'}), 400
    max_items = min(max(requested_items, 1), 20)
    processed = succeeded = failed = 0
    for _ in range(max_items):
        item = claim_item()
        if not item:
            break
        processed += 1
        try:
            transcript, ingestion_method = ingest_video(item)
            complete(item, transcript, ingestion_method)
            succeeded += 1
        except Exception as error:  # lease makes a crashed invocation retryable
            try:
                fail(item, error)
            finally:
                failed += 1
    return jsonify({'processed': processed, 'succeeded': succeeded, 'failed': failed})
