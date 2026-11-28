package com.syncboard.app

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.CombinedVibration
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.InetAddress
import java.util.concurrent.TimeUnit

/**
 * SyncBoard Desk Companion — Native Android Kiosk Application
 *
 * Highlights:
 * - Embedded local web UI loaded from android_asset/web/index.html
 * - Strictly locked to 16:9 Landscape ratio container
 * - Hardware keep-awake for 24/7 desk dock mounting
 * - Fullscreen immersive sticky mode (hides navigation pills and status bar)
 * - Native bridge for haptic feedback, real device battery, subnet discovery
 * - Automatic background Mac discovery on local Wi-Fi / USB
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences
    private val scope = CoroutineScope(Dispatchers.Main + Job())
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(500, TimeUnit.MILLISECONDS)
        .readTimeout(800, TimeUnit.MILLISECONDS)
        .build()

    companion object {
        private const val PREFS_NAME = "syncboard_prefs"
        private const val KEY_MAC_IP = "mac_ip_address"
        private const val DEFAULT_MAC_IP = "10.79.169.212"
        private const val DEFAULT_PORT = 3000
        private const val FIXED_RATIO = 16.0 / 9.0
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 1. Force Landscape orientation
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE

        // 2. Keep display awake 24/7 on desk mount
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // 3. Immersive fullscreen
        hideSystemBars()

        prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        // 4. Root 16:9 Letterbox Container (Warm Luxury Creme Theme)
        val rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F5F2EA"))
        }

        webView = WebView(this)

        rootContainer.addOnLayoutChangeListener { _, left, top, right, bottom, _, _, _, _ ->
            val availW = right - left
            val availH = bottom - top
            if (availW > 0 && availH > 0) {
                val targetW: Int
                val targetH: Int
                if (availW.toDouble() / availH.toDouble() > FIXED_RATIO) {
                    targetH = availH
                    targetW = (availH * FIXED_RATIO).toInt()
                } else {
                    targetW = availW
                    targetH = (availW / FIXED_RATIO).toInt()
                }
                val lp = webView.layoutParams as? FrameLayout.LayoutParams
                if (lp == null || lp.width != targetW || lp.height != targetH) {
                    webView.layoutParams = FrameLayout.LayoutParams(targetW, targetH, Gravity.CENTER)
                }
            }
        }

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
        )

        setContentView(rootContainer)
        setupWebView()
        loadLocalDashboard()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val s: WebSettings = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = true
        s.allowContentAccess = true
        s.allowFileAccessFromFileURLs = true
        s.allowUniversalAccessFromFileURLs = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        s.displayZoomControls = false
        s.builtInZoomControls = false
        s.cacheMode = WebSettings.LOAD_DEFAULT

        webView.setBackgroundColor(Color.parseColor("#F5F2EA"))

        // Register Native JavaScript Bridge
        webView.addJavascriptInterface(SyncBoardBridge(this), "SyncBoardNative")

        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                // Pass stored IP to web app upon launch
                val savedIp = getStoredMacIp()
                view?.evaluateJavascript(
                    "if(window.onNativeReady) window.onNativeReady('$savedIp');",
                    null
                )
            }
        }
    }

    private fun loadLocalDashboard() {
        // Loads the rich local embedded web dashboard
        webView.loadUrl("file:///android_asset/web/index.html")
    }

    fun getStoredMacIp(): String {
        return prefs.getString(KEY_MAC_IP, DEFAULT_MAC_IP) ?: DEFAULT_MAC_IP
    }

    fun setStoredMacIp(ip: String) {
        prefs.edit().putString(KEY_MAC_IP, ip.trim()).apply()
    }

    fun triggerVibrate(durationMs: Long) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.vibrate(CombinedVibration.createParallel(
                    VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
                ))
            } else {
                @Suppress("DEPRECATION")
                val v = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v?.vibrate(VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE))
                } else {
                    @Suppress("DEPRECATION")
                    v?.vibrate(durationMs)
                }
            }
        } catch (_: Exception) {}
    }

    fun getDeviceBatteryLevel(): Int {
        val batteryStatus: Intent? = registerReceiver(
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        )
        val level: Int = batteryStatus?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale: Int = batteryStatus?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        return if (level >= 0 && scale > 0) {
            (level * 100 / scale)
        } else {
            100
        }
    }

    fun isDeviceCharging(): Boolean {
        val batteryStatus: Intent? = registerReceiver(
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        )
        val status: Int = batteryStatus?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        return status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
    }

    /**
     * Coroutine-based local subnet auto-scan for the Mac SyncBoard daemon
     */
    fun scanSubnetForMacAgent() {
        scope.launch {
            val foundIp = withContext(Dispatchers.IO) {
                // Priority 1: Check localhost (USB reverse active)
                if (checkAgentReachable("127.0.0.1", DEFAULT_PORT)) {
                    return@withContext "127.0.0.1"
                }

                // Priority 2: Check stored IP
                val current = getStoredMacIp()
                if (checkAgentReachable(current, DEFAULT_PORT)) {
                    return@withContext current
                }

                // Priority 3: Subnet sweep around local Wi-Fi IP
                val baseSubnet = getLocalSubnetPrefix()
                if (baseSubnet != null) {
                    for (i in 1..254) {
                        val candidate = "$baseSubnet.$i"
                        if (checkAgentReachable(candidate, DEFAULT_PORT)) {
                            return@withContext candidate
                        }
                    }
                }
                null
            }

            if (foundIp != null) {
                setStoredMacIp(foundIp)
                triggerVibrate(30)
                Toast.makeText(this@MainActivity, "✨ Connected to Mac at $foundIp", Toast.LENGTH_SHORT).show()
                webView.evaluateJavascript("if(window.onMacDiscovered) window.onMacDiscovered('$foundIp');", null)
            } else {
                Toast.makeText(this@MainActivity, "No Mac detected. Check Wi-Fi or USB connection.", Toast.LENGTH_LONG).show()
                webView.evaluateJavascript("if(window.onMacScanFailed) window.onMacScanFailed();", null)
            }
        }
    }

    private fun checkAgentReachable(ip: String, port: Int): Boolean {
        return try {
            val req = Request.Builder()
                .url("http://$ip:$port/api/state")
                .get()
                .build()
            val resp = httpClient.newCall(req).execute()
            resp.isSuccessful
        } catch (_: Exception) {
            false
        }
    }

    private fun getLocalSubnetPrefix(): String? {
        return try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            val ipInt = wm?.connectionInfo?.ipAddress ?: 0
            if (ipInt != 0) {
                val ip = String.format(
                    "%d.%d.%d.%d",
                    ipInt and 0xff,
                    ipInt shr 8 and 0xff,
                    ipInt shr 16 and 0xff,
                    ipInt shr 24 and 0xff
                )
                val parts = ip.split(".")
                if (parts.size == 4) "${parts[0]}.${parts[1]}.${parts[2]}" else null
            } else null
        } catch (_: Exception) {
            null
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemBars()
        }
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.let { controller ->
                controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
            )
        }
    }

    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    /**
     * JavaScript Interface Bridge exposed as window.SyncBoardNative
     */
    class SyncBoardBridge(private val activity: MainActivity) {

        @JavascriptInterface
        fun getMacIp(): String {
            return activity.getStoredMacIp()
        }

        @JavascriptInterface
        fun setMacIp(ip: String) {
            activity.setStoredMacIp(ip)
        }

        @JavascriptInterface
        fun vibrate(durationMs: Long) {
            activity.triggerVibrate(durationMs)
        }

        @JavascriptInterface
        fun getBatteryLevel(): Int {
            return activity.getDeviceBatteryLevel()
        }

        @JavascriptInterface
        fun isCharging(): Boolean {
            return activity.isDeviceCharging()
        }

        @JavascriptInterface
        fun showToast(message: String) {
            activity.runOnUiThread {
                Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun scanSubnet() {
            activity.scanSubnetForMacAgent()
        }

        @JavascriptInterface
        fun isNative(): Boolean {
            return true
        }
    }
}
