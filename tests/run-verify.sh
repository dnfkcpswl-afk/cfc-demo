#!/bin/bash
# 2026-12-15 v2.1 재검증 — 로컬 HTTP 서버 기동 → tests/verify.py → 서버 종료
# 사용: bash tests/run-verify.sh [desktop|mobile]   (인자를 주면 그 뷰포트만)
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=tests/verify-run-v2.1-20261215.log
ONLY="${1:-}"
: > "$LOG"
export TMPDIR=/workspace/.cache/pw-tmp
mkdir -p "$TMPDIR"
# 브라우저는 README 대로 /workspace/.browsers 에 있다(검증 도구 전용).
export PLAYWRIGHT_BROWSERS_PATH=/workspace/.browsers
# 이 컨테이너는 Chromium 시스템 라이브러리(libnspr4·libnss3·libatk 등)를 /workspace/.libs 아래에 따로 갖고 있다.
export LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
python3 -m http.server 8765 --bind 127.0.0.1 >/tmp/http-8765.log 2>&1 &
SRV=$!
sleep 1.5
echo "[server pid $SRV] health: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/index.html)" | tee -a "$LOG"
if [ -n "$ONLY" ]; then
  timeout 900 python3 tests/verify.py --only "$ONLY" >>"$LOG" 2>&1
else
  timeout 900 python3 tests/verify.py >>"$LOG" 2>&1
fi
RC=$?
echo "verify exit=$RC" | tee -a "$LOG"
kill "$SRV" 2>/dev/null
sleep 0.5
if kill -0 "$SRV" 2>/dev/null; then
  kill -9 "$SRV" 2>/dev/null
  echo "server killed -9 (still alive after TERM)" | tee -a "$LOG"
else
  echo "server stopped" | tee -a "$LOG"
fi
if curl -s -o /dev/null --max-time 2 http://127.0.0.1:8765/index.html; then
  echo "WARNING: port 8765 still answering" | tee -a "$LOG"
else
  echo "port 8765 closed (server terminated)" | tee -a "$LOG"
fi
exit "$RC"
