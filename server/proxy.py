#!/usr/bin/env python3
"""TeleHub — локальный прокси.
Одновременно:
  * раздаёт статику сайта (index.html, styles.css, app.js),
  * проксирует вызовы Telegram Bot API, чтобы обойти браузерный CORS.

Запуск:
    python3 server/proxy.py 8740
Затем открыть http://127.0.0.1:8740/

Эндпоинты:
    POST /api/connect      { "token": "..." }            -> getMe
    POST /api/<method>     { "token": "...", ...params } -> bot<token>/<method>
"""
import sys, json, os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8740
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TG = "https://api.telegram.org/bot"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        for h in ("Access-Control-Allow-Origin", "*"), \
                   ("Access-Control-Allow-Methods", "POST, GET, OPTIONS"), \
                   ("Access-Control-Allow-Headers", "Content-Type"):
            self.send_header(*h)
        self.end_headers()

    def do_POST(self):
        if not self.path.startswith("/api/"):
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
        if self.path == "/api/connect":
            method, params = "getMe", {}
        else:
            method = self.path[len("/api/"):].strip("/")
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
    print(f"TeleHub proxy -> http://127.0.0.1:{PORT}/  (root: {ROOT})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
