#!/usr/bin/env python3
"""TeleHub — локальный прокси.
Одновременно:
  * раздаёт статику сайта (index.html, styles.css, app.js),
  * проксирует вызовы Telegram Bot API, чтобы обойти браузерный CORS,
  * отдаёт GET /api/token — токен из server/bot_token.json для авто-подключения
    (сам файл статикой не раздаётся, чтобы не светить токен в сети).

Запуск:
    python3 server/proxy.py [port] [host]
    python3 server/proxy.py 8740            # localhost (по умолчанию)
    python3 server/proxy.py 8740 0.0.0.0    # доступ из локальной сети
Затем открыть http://127.0.0.1:8740/

Эндпоинты:
    GET  /api/token               -> { "ok": true, "token": "..." } из server/bot_token.json
    POST /api/connect      { "token": "..." }            -> getMe
    POST /api/<method>     { "token": "..." , ...params } -> bot<token>/<method>
"""
import sys, json, os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8740
HOST = sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TG = "https://api.telegram.org/bot"
TOKEN_FILE = os.path.join(ROOT, "server", "bot_token.json")

# Пути, которые не должны раздаваться как статика: токены, исходники, .git и т.п.
_BLOCKED = (
    "/server/", "/netlify/", "/.git", "/config.json",
    "/netlify.toml", "/README.md", "/.gitignore",
)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    # ---------- helpers ----------
    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _api_path(self):
        return self.path.split("?")[0]

    def _serve_token(self):
        if not os.path.isfile(TOKEN_FILE):
            return self._json({"ok": False, "error": "no token file"}, 404)
        try:
            with open(TOKEN_FILE, encoding="utf-8") as f:
                cfg = json.load(f)
            token = cfg.get("token", "")
            if not token:
                return self._json({"ok": False, "error": "empty token"}, 404)
            return self._json({"ok": True, "token": token})
        except Exception as e:
            return self._json({"ok": False, "error": str(e)}, 500)

    # ---------- безопасная статика ----------
    def translate_path(self, path):
        # Проверяем на декодированном пути, чтобы %2e%2e / %2F не обходили блокировку.
        p = unquote(path.split("?")[0])
        if p in _BLOCKED or p.startswith(_BLOCKED) or p.endswith((".token", ".log", ".pyc")):
            return os.path.join(ROOT, "__telehub_blocked__")
        return super().translate_path(path)

    def list_directory(self, path):
        self.send_error(404, "Directory listing is disabled")
        return None

    # ---------- HTTP ----------
    def do_OPTIONS(self):
        self.send_response(204)
        for h in ("Access-Control-Allow-Origin", "*"), \
                   ("Access-Control-Allow-Methods", "POST, GET, OPTIONS"), \
                   ("Access-Control-Allow-Headers", "Content-Type"), \
                   ("Content-Length", "0"):
            self.send_header(*h)
        self.end_headers()

    def do_GET(self):
        if self._api_path() == "/api/token":
            return self._serve_token()
        return super().do_GET()

    def do_POST(self):
        path = self._api_path()
        if not path.startswith("/api/"):
            self._json({"ok": False, "error": "not an api path"}, 404)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(raw or b"{}")
        except Exception:
            data = {}
        token = data.get("token", "")
        if not token:
            self._json({"ok": False, "error": "token required"}, 400)
            return
        if path == "/api/connect":
            method, params = "getMe", {}
        else:
            method = path[len("/api/"):].strip("/")
            params = {k: v for k, v in data.items() if k != "token"}
        try:
            req = Request(
                f"{TG}{token}/{method}",
                data=json.dumps(params).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(req, timeout=20) as r:
                out = r.read().decode("utf-8")
            self._json(json.loads(out))
        except HTTPError as e:
            try:
                self._json(json.loads(e.read().decode("utf-8")), e.code)
            except Exception:
                self._json({"ok": False, "error": f"HTTP {e.code}"}, e.code)
        except URLError as e:
            self._json({"ok": False, "error": str(e.reason)}, 502)
        except Exception as e:
            self._json({"ok": False, "error": str(e)}, 500)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    print(f"TeleHub proxy -> http://{HOST}:{PORT}/  (root: {ROOT})")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
