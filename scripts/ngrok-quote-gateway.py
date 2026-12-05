"""Loopback gateway for the shared ngrok tunnel, with read-only quote access."""

from contextlib import closing
from hmac import compare_digest
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
from secrets import token_urlsafe
from threading import BoundedSemaphore, Thread
from time import sleep
from urllib.parse import parse_qs, urlencode


STEEL_PATHS = {"/health", "/cct/current", "/cct/calculate"}
QUOTE_SITE = "https://exposure-manager.vercel.app"
QUOTE_PATHS = {"/exposure-quotes/quotes": "/quotes", "/exposure-quotes/stream": "/stream"}
STEEL_HEADERS = {
    "authorization", "content-type", "origin",
    "access-control-request-method", "access-control-request-headers",
}
HOP_HEADERS = {
    "connection", "content-length", "date", "keep-alive", "proxy-authenticate",
    "proxy-authorization", "server", "te", "trailer", "transfer-encoding", "upgrade",
}

PREVIEW_HTML = """<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>曝險管理｜ngrok 推播測試</title>
<style nonce="{nonce}">body{{font:1.1rem system-ui;margin:2rem auto;padding:0 1.25rem;max-width:35rem}}
small{{color:#526170}}output{{display:block;font-size:1.4rem;margin:1rem 0}}</style></head>
<body><h1>ngrok 行情推播測試</h1><p>以下為合成報價，僅供測試。</p>
<output id="quotes">等待第一筆報價…</output>
<p id="status" role="status">正在連線…</p><small>約每 2 秒更新一次，共 8 筆。</small>
<script nonce="{nonce}">
const status = document.querySelector('#status');
const quotes = document.querySelector('#quotes');
const stream = new EventSource(location.pathname + '/stream');
stream.onmessage = event => {{
  const data = JSON.parse(event.data);
  quotes.textContent = '0050  ' + data.etf.toFixed(2) + '　加權指數  ' + data.index.toFixed(2);
  status.textContent = '收到第 ' + data.sequence + ' 筆';
  if (data.sequence === 8) {{
    stream.close();
    status.textContent = '測試完成，已收到 8 筆推播';
  }}
}};
stream.onerror = () => {{
  stream.close();
  status.textContent = '連線中斷，請重新整理後再試';
}};
</script></body></html>
"""


def start_gateway(steel_port, public_origin, preview_code, read_token=""):
    if not re.fullmatch(r"[A-Za-z0-9_-]{24,64}", preview_code):
        raise ValueError("Invalid preview path")
    page_path = f"/exposure-preview/{preview_code}"
    slots = BoundedSemaphore(3)
    quote_slots = BoundedSemaphore(6)
    expected_auth = b"Bearer " + read_token.encode("ascii") if re.fullmatch(r"[A-Za-z0-9_-]{43}", read_token) else None

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def preview_headers(self, content_type):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")

        def page(self):
            nonce = token_urlsafe(18)
            body = PREVIEW_HTML.format(nonce=nonce).encode("utf-8")
            self.preview_headers("text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Security-Policy",
                             f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; "
                             "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(body)

        def preview_stream(self):
            if self.headers.get("Origin") not in (None, public_origin):
                return self.send_error(403)
            if not slots.acquire(blocking=False):
                return self.send_error(503)
            try:
                self.preview_headers("text/event-stream; charset=utf-8")
                self.end_headers()
                for sequence in range(1, 9):
                    data = {"sequence": sequence, "etf": 100 + sequence / 10, "index": 40000 + sequence}
                    self.wfile.write(f"data: {json.dumps(data)}\n\n".encode("ascii"))
                    self.wfile.flush()
                    if sequence < 8:
                        sleep(2)
            except OSError:
                pass
            finally:
                slots.release()

        def steel(self):
            if self.path not in STEEL_PATHS:
                return self.send_error(404)
            headers = {key: self.headers[key] for key in STEEL_HEADERS if key in self.headers}
            body = None
            if self.command == "POST":
                if self.path != "/cct/calculate":
                    return self.send_error(404)
                lengths = self.headers.get_all("Content-Length", [])
                if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,6}", lengths[0]) or self.headers.get("Transfer-Encoding"):
                    return self.send_error(400)
                length = int(lengths[0])
                if not 0 < length <= 128 * 1024:
                    return self.send_error(413)
                try:
                    body = self.rfile.read(length)
                except OSError:
                    return self.send_error(408)
                if len(body) != length:
                    return self.send_error(400)
            with closing(HTTPConnection("127.0.0.1", steel_port, timeout=195)) as upstream:
                try:
                    upstream.request(self.command, self.path, body=body, headers=headers)
                    response = upstream.getresponse()
                    payload = response.read()
                except (OSError, HTTPException):
                    return self.send_error(502)
                self.send_response(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in HOP_HEADERS:
                        self.send_header(key, value)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        def quote_response(self, status, content_type=None, length=None):
            self.send_response(status)
            if self.headers.get("Origin") == QUOTE_SITE:
                self.send_header("Access-Control-Allow-Origin", QUOTE_SITE)
                self.send_header("Vary", "Origin")
            if content_type:
                self.send_header("Content-Type", content_type)
            if length is not None:
                self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")

        def quote_error(self, status):
            self.quote_response(status, length=0)
            self.end_headers()

        def quote(self, route, query):
            if self.headers.get("Origin") != QUOTE_SITE:
                return self.quote_error(403)
            supplied = self.headers.get_all("Authorization", [])
            if expected_auth is None or len(supplied) != 1 or not compare_digest(supplied[0].encode("latin-1"), expected_auth):
                return self.quote_error(401)
            if len(query) > 2000:
                return self.quote_error(400)
            try:
                fields = parse_qs(query, max_num_fields=5)
            except ValueError:
                return self.quote_error(400)
            if "symbols" not in fields or not set(fields).issubset({"symbols", "flow", "threshold", "mode"}) or any(len(values) != 1 for values in fields.values()):
                return self.quote_error(400)
            if ("threshold" in fields or "mode" in fields) and "flow" not in fields:
                return self.quote_error(400)
            if fields.get("mode", ["amount"])[0] not in ("amount", "xq"):
                return self.quote_error(400)
            if "flow" in fields:
                if not re.fullmatch(r"\d{4,6}[A-Z]?", fields["flow"][0]) or fields["flow"][0] not in fields["symbols"][0].split(","):
                    return self.quote_error(400)
                try:
                    if not 10_000 <= float(fields.get("threshold", [1_000_000])[0]) <= 1_000_000_000:
                        return self.quote_error(400)
                except (ValueError, OverflowError):
                    return self.quote_error(400)
            streaming = route == "/stream"
            params = {key: values[0] for key, values in fields.items()}
            if streaming:
                if not quote_slots.acquire(blocking=False):
                    return self.quote_error(503)
            try:
                with closing(HTTPConnection("127.0.0.1", 8765, timeout=24)) as upstream:
                    try:
                        upstream.request("GET", route + "?" + urlencode(params))
                        response = upstream.getresponse()
                        if response.status != 200:
                            return self.quote_error(response.status)
                        if not streaming:
                            body = response.read()
                    except (OSError, HTTPException):
                        return self.quote_error(502)
                    content_type = "text/event-stream; charset=utf-8" if streaming else "application/json; charset=utf-8"
                    self.quote_response(200, content_type, None if streaming else len(body))
                    self.end_headers()
                    if streaming:
                        for line in response:
                            self.wfile.write(line)
                            self.wfile.flush()
                    else:
                        self.wfile.write(body)
            except (OSError, HTTPException):
                pass
            finally:
                if streaming:
                    quote_slots.release()

        def do_GET(self):
            path, _, query = self.path.partition("?")
            if path in QUOTE_PATHS:
                return self.quote(QUOTE_PATHS[path], query)
            if self.path == page_path:
                return self.page()
            if self.path == page_path + "/stream":
                return self.preview_stream()
            return self.steel()

        do_POST = steel

        def do_OPTIONS(self):
            if self.path.partition("?")[0] not in QUOTE_PATHS:
                return self.steel()
            if self.headers.get("Origin") != QUOTE_SITE or self.headers.get("Access-Control-Request-Method") != "GET":
                return self.quote_error(403)
            self.quote_response(204)
            self.send_header("Access-Control-Allow-Methods", "GET")
            self.send_header("Access-Control-Allow-Headers", "Authorization, ngrok-skip-browser-warning")
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    return server
