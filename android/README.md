# PhoneDash — Android Companion App

This is the native Android companion app for PhoneDash. It runs the dashboard in a borderless, full-screen kiosk WebView that keeps the phone screen active 24/7 on your desk stand.

## How it works
1. **USB Mode (Zero Latency)**: When plugged in via USB, the desktop `connect.sh android` forwards `tcp:3000` to the phone via `adb reverse tcp:3000 tcp:3000`. The app connects to `http://localhost:3000`.
2. **Wi-Fi Mode**: If USB is not detected, it automatically falls back to your Mac's Wi-Fi network address (`http://<Mac-IP>:3000`).
3. **Screen Wake**: `FLAG_KEEP_SCREEN_ON` is active so the phone never goes to sleep while mounted on your stand.
4. **Orientation**: Locked to Landscape mode to match the horizontal desk dock aesthetic.

## Opening in Android Studio
1. Open Android Studio → **Open Project** → Select `/Users/vaishnavipunalkar/Desktop/Phonedash/android`.
2. Let Gradle sync and click **Run** (or `Shift + F10`) to deploy to your connected phone.

## Building APK via Command Line
```bash
cd android
./gradlew assembleDebug
```
The output APK will be generated at `app/build/outputs/apk/debug/app-debug.apk`.
Install directly with:
```bash
adb install app/build/outputs/apk/debug/app-debug.apk
```
