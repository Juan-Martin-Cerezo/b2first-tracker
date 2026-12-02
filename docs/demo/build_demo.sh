#!/usr/bin/env bash
# Reproducible build for the FirstTracker hackathon demo video.
# Default: v2 54s launch film -> docs/demo/firsttracker-demo.mp4
# Usage: ./docs/demo/build_demo.sh [all|capture|audio|render]
#        ./docs/demo/build_demo.sh v1    # 89s fallback film
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_ROOT"

if [ "${1:-}" = "v1" ]; then
  STAGE="${2:-all}"
  exec uv run --no-project --with playwright --with pillow --with edge-tts \
    python tools/make_demo_video.py --stage "$STAGE"
fi

STAGE="${1:-all}"
exec uv run --no-project --with playwright --with pillow --with edge-tts --with numpy \
  python tools/make_demo_video_v2.py --stage "$STAGE"
