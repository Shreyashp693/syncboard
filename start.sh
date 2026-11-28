#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════
# PhoneDash — Reliable Background Daemon Starter
# ══════════════════════════════════════════════════════════════

cd "$(dirname "$0")"

ACTION="${1:-start}"
PORT=3000
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "127.0.0.1")

if [ "$ACTION" = "stop" ]; then
  echo "🛑 Stopping PhoneDash..."
  pkill -f "node server.js" 2>/dev/null || true
  sleep 1
  echo "✅ PhoneDash stopped."
  exit 0
fi

# Kill any existing server on this port
pkill -f "node server.js" 2>/dev/null || true
sleep 0.5

echo "🚀 Starting PhoneDash server in background..."
nohup node server.js >> /tmp/phonedash.log 2>&1 &
SERVER_PID=$!

# Wait for server to bind port
for i in {1..10}; do
  sleep 0.5
  if lsof -i :$PORT -sTCP:LISTEN -t &>/dev/null; then
    echo "✅ PhoneDash is running! (PID: $SERVER_PID)"
    echo ""
    echo "🌐 Mac browser : http://127.0.0.1:$PORT"
    echo "📱 Phone (WiFi): http://$IP:$PORT"
    echo "🔌 Phone (USB) : run ./connect.sh"
    echo "📜 Logs        : tail -f /tmp/phonedash.log"
    echo ""
    exit 0
  fi
done

echo "⚠️ Server took longer than expected to bind port $PORT. Checking logs:"
cat /tmp/phonedash.log | tail -n 15
