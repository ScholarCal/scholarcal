"""Regression tests for the worker's caption/fallback routing (MTG-016).

Runs without the worker's dependencies installed: flask and requests are
stubbed when absent, since only the routing logic is under test.

    python -m unittest discover -s workers/youtube -p "test_*.py"
"""
import importlib
import os
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def _install_stubs() -> None:
    try:
        import flask  # noqa: F401
    except ImportError:
        flask_stub = types.ModuleType('flask')

        class _Flask:
            def __init__(self, *_args, **_kwargs):
                pass

            def _decorator(self, *_args, **_kwargs):
                return lambda fn: fn

            get = post = route = _decorator

        flask_stub.Flask = _Flask
        flask_stub.jsonify = lambda *a, **k: (a, k)
        flask_stub.request = types.SimpleNamespace(headers={}, get_json=lambda **_k: {})
        sys.modules['flask'] = flask_stub
    try:
        import requests  # noqa: F401
    except ImportError:
        requests_stub = types.ModuleType('requests')

        class RequestException(Exception):
            pass

        class Response:  # only used as a type annotation
            pass

        requests_stub.RequestException = RequestException
        requests_stub.Response = Response
        requests_stub.post = lambda *a, **k: None
        sys.modules['requests'] = requests_stub


_install_stubs()
app = importlib.import_module('app')


class FakeResponse:
    def __init__(self, status_code: int, body: dict):
        self.status_code = status_code
        self._body = body

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f'HTTP {self.status_code}')


ITEM = {'item_id': 'i1', 'lease_token': 't1', 'video_url': 'https://www.youtube.com/watch?v=abc123'}
CLEAN_ENV = {'YOUTUBE_PROXY_URL': '', 'YOUTUBE_COOKIES_BASE64': ''}


class IngestRoutingTests(unittest.TestCase):
    def test_captions_are_used_when_available(self):
        with mock.patch.object(app, 'app_request', return_value=FakeResponse(200, {'transcript': 'hello'})), \
                mock.patch.object(app, 'transcribe_video') as transcribe:
            self.assertEqual(app.ingest_video(ITEM), ('hello', 'captions'))
            transcribe.assert_not_called()

    def test_captions_request_names_the_item(self):
        # TC-YT-SUP-ONCE-06 (MTG-015): the item id lets the app reuse a Supadata
        # "no captions" answer instead of paying for a second request.
        with mock.patch.object(app, 'app_request', return_value=FakeResponse(200, {'transcript': 'hello'})) as request:
            app.caption_transcript(ITEM)
        request.assert_called_once_with('/api/internal/youtube-worker/captions', {
            'url': ITEM['video_url'],
            'item_id': ITEM['item_id'],
        })

    def test_410_is_a_final_failure_without_yt_dlp(self):
        body = {'error': 'That video is private, removed, or not available in this region.', 'code': 'YOUTUBE_VIDEO_UNAVAILABLE'}
        with mock.patch.dict(os.environ, {'YOUTUBE_PROXY_URL': 'http://proxy:8080'}), \
                mock.patch.object(app, 'app_request', return_value=FakeResponse(410, body)), \
                mock.patch.object(app, 'transcribe_video') as transcribe:
            with self.assertRaises(app.VideoUnavailableError) as raised:
                app.ingest_video(ITEM)
            transcribe.assert_not_called()
            self.assertIn('private, removed', str(raised.exception))

    def test_404_without_proxy_or_cookies_fails_with_a_clear_reason(self):
        body = {'error': 'YouTube is currently blocking automated transcript access for this video.', 'code': 'YOUTUBE_TRANSCRIPT_BLOCKED'}
        with mock.patch.dict(os.environ, CLEAN_ENV), \
                mock.patch.object(app, 'app_request', return_value=FakeResponse(404, body)), \
                mock.patch.object(app, 'transcribe_video') as transcribe:
            with self.assertRaises(app.AudioFallbackNotConfiguredError) as raised:
                app.ingest_video(ITEM)
            transcribe.assert_not_called()
            message = str(raised.exception)
            self.assertIn('YOUTUBE_PROXY_URL', message)
            self.assertIn('YOUTUBE_TRANSCRIPT_BLOCKED', message)

    def test_404_with_proxy_runs_the_audio_fallback(self):
        with mock.patch.dict(os.environ, {'YOUTUBE_PROXY_URL': 'http://proxy:8080', 'YOUTUBE_COOKIES_BASE64': ''}), \
                mock.patch.object(app, 'app_request', return_value=FakeResponse(404, {'code': 'YOUTUBE_TRANSCRIPT_UNAVAILABLE'})), \
                mock.patch.object(app, 'transcribe_video', return_value='audio text') as transcribe:
            self.assertEqual(app.ingest_video(ITEM), ('audio text', 'whisper_fallback'))
            transcribe.assert_called_once()

    def test_404_with_cookies_runs_the_audio_fallback(self):
        with mock.patch.dict(os.environ, {'YOUTUBE_PROXY_URL': '', 'YOUTUBE_COOKIES_BASE64': 'Y29va2ll'}), \
                mock.patch.object(app, 'app_request', return_value=FakeResponse(404, {})), \
                mock.patch.object(app, 'transcribe_video', return_value='audio text'):
            self.assertEqual(app.ingest_video(ITEM), ('audio text', 'whisper_fallback'))


class DownloadCommandTests(unittest.TestCase):
    def _command(self, env):
        captured = {}

        def fake_run(command, *, timeout):
            captured['command'] = command
            raise RuntimeError('stop after building the command')

        with mock.patch.dict(os.environ, env), mock.patch.object(app, 'run_command', side_effect=fake_run):
            with self.assertRaises(RuntimeError):
                app.download_audio('https://www.youtube.com/watch?v=abc123', Path('.'))
        return captured['command']

    def test_proxy_is_passed_to_yt_dlp(self):
        command = self._command({'YOUTUBE_PROXY_URL': 'http://proxy:8080', 'YOUTUBE_COOKIES_BASE64': ''})
        index = command.index('--proxy')
        self.assertEqual(command[index + 1], 'http://proxy:8080')

    def test_no_proxy_flag_without_proxy(self):
        command = self._command(CLEAN_ENV)
        self.assertNotIn('--proxy', command)


if __name__ == '__main__':
    unittest.main()
