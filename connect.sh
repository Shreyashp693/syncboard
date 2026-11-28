#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════
#  connect.sh — USB connection helper for PhoneDash
#
#  Supports:
#    Android → ADB reverse port forwarding
#    iPhone  → iproxy (libimobiledevice)
#
#  Usage:
#    ./connect.sh           # auto-detect connected device
#    ./connect.sh android   # force Android mode
#    ./connect.sh iphone    # force iPhone mode
#    ./connect.sh wifi      # print WiFi URL + QR code
# ═══════════════════════════════════════════════════════════

set -euo pipefail
PORT=3000
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "unknown")
WIFI_URL="http://${IP}:${PORT}"
MODE="${1:-auto}"

GREEN='\033[0;32m'; CYAN='\033[0;36m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'

banner() { echo -e "\n${CYAN}╔══ PhoneDash Connect ══╗${NC}"; }
ok()     { echo -e "${GREEN}✅ $*${NC}"; }
warn()   { echo -e "${YELLOW}⚠️  $*${NC}"; }
err()    { echo -e "${RED}❌ $*${NC}"; }

banner

# ── Ensure server is running ──────────────────────────────
if ! lsof -i ":${PORT}" -sTCP:LISTEN -t &>/dev/null; then
  warn "Server not running — starting it now..."
  cd "$(dirname "$0")"
  node server.js > /tmp/phonedash.log 2>&1 &
  sleep 3
  if lsof -i ":${PORT}" -sTCP:LISTEN -t &>/dev/null; then
    ok "Server started on port ${PORT}"
  else
    err "Server failed to start. Check /tmp/phonedash.log"
    exit 1
  fi
else
  ok "Server already running on port ${PORT}"
fi

# ── WiFi mode ─────────────────────────────────────────────
wifi_connect() {
  echo ""
  echo -e "${CYAN}📶 WiFi Connection${NC}"
  echo -e "   Open on your phone: ${GREEN}${WIFI_URL}${NC}"
  echo ""
  # Print QR code if qrencode is available, otherwise use node
  if command -v qrencode &>/dev/null; then
    qrencode -t UTF8 "${WIFI_URL}"
  else
    node -e "
const QR = require('./node_modules/qrcode');
QR.toString('${WIFI_URL}', {type:'terminal',small:true}, (e,s) => { if(!e) console.log(s); });
" 2>/dev/null || echo "  (install qrencode for QR display: brew install qrencode)"
  fi
  echo ""
  ok "Make sure your phone is on the same WiFi network"
}

# ── Android USB mode ──────────────────────────────────────
android_connect() {
  echo ""
  echo -e "${CYAN}🤖 Android USB Connection${NC}"
  if ! command -v adb &>/dev/null; then
    warn "ADB not found. Install via: brew install android-platform-tools"
    echo "   Then plug in your phone with USB debugging enabled."
    return 1
  fi
  local devices
  devices=$(adb devices | grep -v "List of devices" | grep "device$" | wc -l | tr -d ' ')
  if [[ "$devices" -eq 0 ]]; then
    err "No Android device found. Make sure:"
    echo "   1. USB cable is connected"
    echo "   2. USB Debugging is ON (Settings → Developer options → USB Debugging)"
    echo "   3. You tapped 'Allow' on the phone's authorization dialog"
    return 1
  fi
  ok "Found ${devices} Android device(s)"
  # Reverse-forward: phone's localhost:PORT → Mac's server
  if adb reverse "tcp:${PORT}" "tcp:${PORT}" 2>/dev/null; then
    ok "Port forwarded: phone localhost:${PORT} → Mac :${PORT}"
    echo -e "   Opening on phone: ${GREEN}http://localhost:${PORT}${NC}"
    # Automatically launch on Android screen
    adb shell am start -a android.intent.action.VIEW -d "http://localhost:${PORT}" 2>/dev/null || true
  else
    err "adb reverse failed. Try unplugging and re-plugging."
    return 1
  fi
  # Keep forwarding alive
  echo ""
  ok "USB forwarding active. Keep this terminal open."
  echo "   Press Ctrl+C to stop."
  trap 'echo ""; warn "Stopping USB forwarding..."; adb reverse --remove-all 2>/dev/null; exit 0' INT
  while adb get-state &>/dev/null; do sleep 5; done
  err "Device disconnected."
}

# ── iPhone USB mode ───────────────────────────────────────
iphone_connect() {
  echo ""
  echo -e "${CYAN}🍎 iPhone USB Connection${NC}"
  if ! command -v iproxy &>/dev/null; then
    warn "iproxy not found. Install libimobiledevice:"
    echo "   brew install libimobiledevice"
    echo ""
    echo "   Alternatively, use WiFi connection (./connect.sh wifi)"
    return 1
  fi
  ok "Starting iproxy — forwarding iPhone localhost:${PORT} → Mac :${PORT}"
  echo -e "   Open on iPhone: ${GREEN}http://localhost:${PORT}${NC}"
  echo ""
  ok "USB forwarding active. Keep this terminal open."
  echo "   Press Ctrl+C to stop."
  iproxy "${PORT}" "${PORT}"
}

# ── Auto-detect ───────────────────────────────────────────
auto_detect() {
  if command -v adb &>/dev/null && adb devices | grep -q "device$"; then
    ok "Detected Android device via ADB"
    android_connect
  elif command -v iproxy &>/dev/null && ideviceinfo &>/dev/null 2>&1; then
    ok "Detected iPhone via libimobiledevice"
    iphone_connect
  else
    warn "No USB device detected — falling back to WiFi"
    wifi_connect
  fi
}

# ── Dispatch ──────────────────────────────────────────────
case "$MODE" in
  android) android_connect ;;
  iphone)  iphone_connect  ;;
  wifi)    wifi_connect    ;;
  auto)    auto_detect     ;;
  *)       echo "Usage: $0 [android|iphone|wifi|auto]"; exit 1 ;;
esac
