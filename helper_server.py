"""로컬 HTTP 서버 · CORS/PNA 보안 검사 · 입력/업로드 요청 처리.
Handler는 win_ctrl·upload_opener·version·frozen 등을 클래스 속성으로 보유해
테스트에서 AST 변조 없이 깔끔하게 목을 주입할 수 있다.
"""
import json
import math
import re
import threading
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from helper_win import COMBOS, IS_WIN, KEYS, WinController

ALLOWED_ORIGINS = re.compile(
    r'^(https://versusmangho\.(github\.io|onrender\.com|netlify\.app)|http://(localhost|127\.0\.0\.1)(:\d+)?)$'
)
UPLOAD_URL = 'https://v-archive.net/client/open/{}/score'
UUID_RE = re.compile(r'^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$')
CLIP_MAX = 200
PATTERNS = ('NORMAL', 'HARD', 'MAXIMUM', 'SC')


class NoUploadRedirect(urllib.request.HTTPRedirectHandler):
    """인증 토큰과 기록을 다른 주소로 전달하지 않는다. 등록 API 주소 하나만 사용한다."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


default_upload_opener = urllib.request.build_opener(NoUploadRedirect())


class Server(ThreadingHTTPServer):
    # 윈도우에서는 SO_REUSEADDR을 꺼서 이미 켜진 도우미와 포트가 겹치지 않게 한다.
    allow_reuse_address = not IS_WIN


class Handler(SimpleHTTPRequestHandler):
    version = 11
    frozen = False
    site_seen = {'url': None}
    win_ctrl = WinController()
    upload_opener = default_upload_opener
    key_lock = threading.Lock()

    def end_headers(self):
        if not self.path.startswith('/helper/'):
            self.send_header('Cache-Control', 'no-store')
        else:
            origin = self.headers.get('Origin')
            if origin and ALLOWED_ORIGINS.match(origin):
                if origin.startswith('https://'):
                    self.site_seen['url'] = origin + ('/versusmangho/' if origin.endswith('github.io') else '/')
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
        super().end_headers()

    def _host_ok(self):
        raw = (self.headers.get('Host') or '').strip().lower()
        host, sep, port = raw.partition(':')
        return host in ('localhost', '127.0.0.1') and (not sep or port.isdigit())

    def do_OPTIONS(self):
        origin = self.headers.get('Origin') or ''
        ok = self.path.startswith('/helper/') and self._host_ok() and ALLOWED_ORIGINS.match(origin)
        self.send_response(204 if ok else 403)
        if ok:
            self.send_header('Access-Control-Allow-Methods', 'GET, POST')
            self.send_header('Access-Control-Allow-Headers', 'X-VMH, Content-Type')
            self.send_header('Access-Control-Max-Age', '600')
            if self.headers.get('Access-Control-Request-Private-Network') == 'true':
                self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def log_message(self, fmt, *args):
        if '/helper/key' in (self.path or ''):
            return
        super().log_message(fmt, *args)

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _allowed(self):
        if not self._host_ok() or self.headers.get('X-VMH') != '1':
            return False
        origin = self.headers.get('Origin')
        return not origin or bool(ALLOWED_ORIGINS.match(origin))

    def _body(self):
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n <= 0 or n > 64 * 1024:
                return None
            return json.loads(self.rfile.read(n).decode('utf-8'), parse_constant=self._bad_json_constant)
        except ValueError:
            return None

    @staticmethod
    def _bad_json_constant(value):
        raise ValueError('non-finite JSON number')

    def do_GET(self):
        if not self._host_ok():
            return self._json(403, {'ok': False, 'error': 'forbidden'})
        if self.path.startswith('/helper/'):
            if not self._allowed():
                return self._json(403, {'ok': False, 'error': 'forbidden'})
            if self.path == '/helper/status':
                return self._json(200, {
                    'ok': True,
                    'version': self.version,
                    'windows': self.win_ctrl.is_win,
                    'exe': bool(self.frozen),
                    'foreground': self.win_ctrl.foreground_title(),
                })
            return self._json(404, {'ok': False, 'error': 'not found'})
        if self.frozen:
            body = '버망호 도우미 프로그램이 켜져 있습니다. 웹 페이지의 성과 스캔 탭에서 쓰세요.'.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def do_HEAD(self):
        if self.frozen or not self._host_ok() or (self.path.startswith('/helper/') and not self._allowed()):
            self.send_response(403)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        return super().do_HEAD()

    def do_POST(self):
        if not self.path.startswith('/helper/') or not self._allowed():
            return self._json(403, {'ok': False, 'error': 'forbidden'})
        data = self._body()
        if not isinstance(data, dict):
            return self._json(400, {'ok': False, 'error': 'bad json'})
        if self.path == '/helper/key':
            return self._key(data)
        if self.path == '/helper/clipboard':
            return self._clipboard(data)
        if self.path == '/helper/restore':
            return self._restore()
        if self.path == '/helper/upload':
            return self._upload(data)
        return self._json(404, {'ok': False, 'error': 'not found'})

    def _focus(self, data):
        if data.get('activate') is True and self.win_ctrl.activate_game():
            return None
        title = self.win_ctrl.foreground_title()
        if self.win_ctrl.foreground_is_game():
            return None
        return {'ok': False, 'error': 'focus', 'foreground': title}

    def _key(self, data):
        key = data.get('key')
        hold = data.get('hold', 40)
        if not isinstance(key, str) or (key not in KEYS and key not in COMBOS) or type(hold) not in (int, float) or not 10 <= hold <= 500:
            return self._json(400, {'ok': False, 'error': 'bad key'})
        if not self.win_ctrl.is_win:
            return self._json(200, {'ok': False, 'error': 'windows-only'})
        with self.key_lock:
            err = self._focus(data)
            if err:
                return self._json(200, err)
            ok, err_code = self.win_ctrl.press(key, hold)
            if not ok:
                if not self.win_ctrl.foreground_is_game():
                    return self._json(200, {'ok': False, 'error': 'focus', 'foreground': self.win_ctrl.foreground_title()})
                return self._json(200, {'ok': False, 'error': 'sendinput', 'code': err_code})
        return self._json(200, {'ok': True})

    def _restore(self):
        if not self.win_ctrl.is_win:
            return self._json(200, {'ok': False, 'error': 'windows-only'})
        with self.key_lock:
            return self._json(200, {'ok': True, 'restored': self.win_ctrl.restore_focus()})

    def _clipboard(self, data):
        text = data.get('text')
        if not isinstance(text, str):
            return self._json(400, {'ok': False, 'error': 'bad text'})
        text = re.sub(r'\s+', ' ', text).strip()[:CLIP_MAX]
        if not text:
            return self._json(400, {'ok': False, 'error': 'bad text'})
        if not self.win_ctrl.is_win:
            return self._json(200, {'ok': False, 'error': 'windows-only'})
        with self.key_lock:
            err = self._focus(data)
            if err:
                return self._json(200, err)
            if not self.win_ctrl.set_clipboard(text):
                return self._json(200, {'ok': False, 'error': 'clipboard'})
        return self._json(200, {'ok': True, 'text': text})

    def _upload(self, data):
        user_no, token, rec = data.get('userNo'), data.get('token'), data.get('record')
        if type(user_no) is not int or user_no <= 0 or not isinstance(token, str) or not UUID_RE.fullmatch(token):
            return self._json(400, {'ok': False, 'error': 'bad account'})
        if not isinstance(rec, dict):
            return self._json(400, {'ok': False, 'error': 'bad record'})
        name, button, pattern, score = (rec.get(k) for k in ('name', 'button', 'pattern', 'score'))
        max_combo = rec.get('maxCombo', 0)
        composer = rec.get('composer')
        if (
            not isinstance(name, str) or not name.strip()
            or type(button) is not int or button not in (4, 5, 6, 8)
            or not isinstance(pattern, str) or pattern not in PATTERNS
            or type(score) not in (int, float) or not 0 <= score <= 100 or not math.isfinite(score)
            or type(max_combo) not in (bool, int) or max_combo not in (0, 1)
            or (composer is not None and not isinstance(composer, str))
        ):
            return self._json(400, {'ok': False, 'error': 'bad record'})
        body = {'name': name, 'button': button, 'pattern': pattern, 'score': score, 'maxCombo': int(max_combo)}
        if composer:
            body['composer'] = composer
        req = urllib.request.Request(
            UPLOAD_URL.format(user_no),
            data=json.dumps(body, ensure_ascii=False).encode('utf-8'),
            method='POST',
            headers={'Content-Type': 'application/json', 'Authorization': token},
        )
        try:
            with self.upload_opener.open(req, timeout=20) as res:
                return self._json(200, {'ok': True, 'status': res.status, 'body': res.read().decode('utf-8', 'replace')})
        except urllib.error.HTTPError as e:
            return self._json(200, {'ok': False, 'status': e.code, 'body': e.read().decode('utf-8', 'replace')})
        except (urllib.error.URLError, OSError) as e:
            return self._json(200, {'ok': False, 'status': 0, 'body': str(e)})
