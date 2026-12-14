"""
backend/api/index.py — Vercel Python Serverless Entry Point for Event Verse ✦
Exposes `handler(BaseHTTPRequestHandler)` without starting ThreadingHTTPServer.
"""

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import EventVerseHandler  # noqa: E402


class handler(EventVerseHandler):
    """Vercel serverless HTTP entrypoint extending EventVerseHandler (BaseHTTPRequestHandler)."""

    def log_message(self, format, *args):
        # Structured logging for Vercel runtime logs without noisy stdout overhead
        print(f'[EventVerse-Serverless] {format % args}')
