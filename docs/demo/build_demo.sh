#!/usr/bin/env bash
# Reproducible build script for the FirstTracker hackathon demo video.
# Generates docs/demo/firsttracker-demo.mp4 (1920x1080, 30fps, H.264 yuv420p, faststart)
# from live Playwright captures on an isolated server + ffmpeg motion graphics + voiceover.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

STAGE="${1:-all}"
exec uv run --no-project --with playwright --with pillow --with edge-tts \
    python tools/make_demo_video.py --stage "$STAGE"
