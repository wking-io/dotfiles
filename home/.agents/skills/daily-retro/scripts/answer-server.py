#!/usr/bin/env python3
"""Serve a retro HTML report and save the answers its form posts, for retro step 6.

Usage: answer-server.py <date> [port=8765]
Serves $RETRO_HOME/reports/<date>.html at http://127.0.0.1:<port>/ and writes each
POST /answers body to $RETRO_HOME/reports/<date>-answers.json (the latest submit wins).
"""
import json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RETRO_HOME = os.environ.get("RETRO_HOME", os.path.expanduser("~/.pi/agent/retro"))
date = sys.argv[1]
port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
page = os.path.join(RETRO_HOME, "reports", f"{date}.html")
answers = os.path.join(RETRO_HOME, "reports", f"{date}-answers.json")


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, kind="application/json"):
        data = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            self._send(200, open(page).read(), "text/html; charset=utf-8")
        elif self.path == "/answers":
            self._send(200, open(answers).read() if os.path.exists(answers) else "{}")
        else:
            self._send(404, "{}")

    def do_POST(self):
        if self.path != "/answers":
            return self._send(404, "{}")
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        parsed = json.loads(body)
        with open(answers, "w") as f:
            json.dump(parsed, f, indent=2)
        self._send(200, json.dumps({"saved": answers}))

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
