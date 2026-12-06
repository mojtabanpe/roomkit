"""Loopback HTTP endpoint. Loads only previously verified local artifacts."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path

from classifier import Classifier, ROLES, Vectorizer

MAX_REQUEST_BYTES = 20 * 1024


def serve(classifier, port):
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(3)

        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path == "/health":
                self.reply(200, {"ready": True})
            else:
                self.reply(404, {"error": "unknown route"})

        def do_POST(self):
            if self.path != "/classify":
                self.reply(404, {"error": "unknown route"})
                return
            try:
                size = int(self.headers.get("content-length", "0"))
                if not 0 < size <= MAX_REQUEST_BYTES:
                    raise ValueError("invalid input length")
                request = json.loads(self.rfile.read(size))
                if (not isinstance(request, dict) or set(request) != {"scope", "text"}
                        or not isinstance(request["scope"], str) or request["scope"] not in ROLES
                        or not isinstance(request["text"], str) or len(request["text"]) > 4000):
                    raise ValueError("invalid input")
            except (ValueError, TimeoutError):
                self.reply(400, {"error": "invalid request"})
                return
            try:
                decision = classifier.classify(request["scope"], request["text"])
            except (RuntimeError, ValueError):
                self.reply(503, {"error": "classification unavailable"})
                return
            self.reply(200, {"decision": decision})

        def reply(self, status, value):
            data = json.dumps(value).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    with HTTPServer(("127.0.0.1", port), Handler) as server:
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--port", type=int, default=11543)
    parser.add_argument("--threads", type=int, choices=range(1, 17), default=4)
    args = parser.parse_args()
    serve(Classifier(Vectorizer(args.models, args.threads)), args.port)
