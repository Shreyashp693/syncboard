package com.syncboard.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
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
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL

/**
 * SyncBoard Desk Companion — Bulletproof Native Android Host
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences

    companion object {
        private const val PREFS_NAME = "syncboard_prefs"
        private const val KEY_MAC_IP = "mac_ip_address"
        private const val DEFAULT_MAC_IP = "10.79.169.212"
        private const val DEFAULT_PORT = 3000
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Global crash guard to prevent "App has a bug" crash dialog
        Thread.setDefaultUncaughtExceptionHandler { _, throwable ->
            throwable.printStackTrace()
        }

        try {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } catch (_: Throwable) {}

        prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        val rootContainer = AspectRatioLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F5F2EA"))
        }

        webView = WebView(this)
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        setContentView(rootContainer)
        setupWebView()
        hideSystemBars()
        loadLocalDashboard()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        try {
            val s: WebSettings = webView.settings
            s.javaScriptEnabled = true
            s.domStorageEnabled = true
            s.databaseEnabled = true
            s.useWideViewPort = true
            s.loadWithOverviewMode = true
            s.displayZoomControls = false
            s.builtInZoomControls = false

            try { s.mediaPlaybackRequiresUserGesture = false } catch (_: Throwable) {}
            try { s.allowFileAccess = true } catch (_: Throwable) {}
            try { s.allowContentAccess = true } catch (_: Throwable) {}
            try { s.allowFileAccessFromFileURLs = true } catch (_: Throwable) {}
            try { s.allowUniversalAccessFromFileURLs = true } catch (_: Throwable) {}

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                } catch (_: Throwable) {}
            }

            webView.setBackgroundColor(Color.parseColor("#F5F2EA"))
            webView.addJavascriptInterface(SyncBoardBridge(this), "SyncBoardNative")
            webView.webChromeClient = WebChromeClient()
            webView.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val savedIp = getStoredMacIp()
                    view?.evaluateJavascript(
                        "if(window.onNativeReady) window.onNativeReady('$savedIp');",
                        null
                    )
                }
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    private fun loadLocalDashboard() {
        try {
            webView.loadUrl("file:///android_asset/web/index.html")
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun getStoredMacIp(): String {
        return prefs.getString(KEY_MAC_IP, DEFAULT_MAC_IP) ?: DEFAULT_MAC_IP
    }

    fun setStoredMacIp(ip: String) {
        prefs.edit().putString(KEY_MAC_IP, ip.trim()).apply()
    }

    fun triggerVibrate(durationMs: Long) {
        try {
            val v = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(
                        VibrationEffect.createOneShot(
                            durationMs,
                            VibrationEffect.DEFAULT_AMPLITUDE
                        )
                    )
                } else {
                    @Suppress("DEPRECATION")
                    v.vibrate(durationMs)
                }
            }
        } catch (_: Throwable) {}
    }

    fun getDeviceBatteryLevel(): Int {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
                val cap = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
                if (cap in 0..100) cap else 100
            } else 100
        } catch (_: Throwable) {
            100
        }
    }

    fun isDeviceCharging(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
                bm?.isCharging == true
            } else false
        } catch (_: Throwable) {
            false
        }
    }

    fun scanSubnetForMacAgent() {
        Thread {
            val foundIp = findMacAgent()
            runOnUiThread {
                if (foundIp != null) {
                    setStoredMacIp(foundIp)
                    triggerVibrate(30)
                    Toast.makeText(this@MainActivity, "Connected to Mac at $foundIp", Toast.LENGTH_SHORT).show()
                    webView.evaluateJavascript(
                        "if(window.onMacDiscovered) window.onMacDiscovered('$foundIp');",
                        null
                    )
                } else {
                    Toast.makeText(this@MainActivity, "No Mac detected on local network", Toast.LENGTH_LONG).show()
                    webView.evaluateJavascript(
                        "if(window.onMacScanFailed) window.onMacScanFailed();",
                        null
                    )
                }
            }
        }.start()
    }

    private fun findMacAgent(): String? {
        try {
            // 1. Check localhost (USB mode)
            if (pingAgent("127.0.0.1", DEFAULT_PORT)) return "127.0.0.1"

            // 2. Check stored IP
            val stored = getStoredMacIp()
            if (pingAgent(stored, DEFAULT_PORT)) return stored

            // 3. Scan local subnet without needing location permissions
            val prefix = getLocalSubnetPrefix()
            if (prefix != null) {
                for (i in 1..254) {
                    val candidate = "$prefix.$i"
                    if (pingAgent(candidate, DEFAULT_PORT)) return candidate
                }
            }
        } catch (_: Throwable) {}
        return null
    }

    private fun pingAgent(ip: String, port: Int): Boolean {
        return try {
            val url = URL("http://$ip:$port/api/state")
            val conn = url.openConnection() as HttpURLConnection
            conn.connectTimeout = 400
            conn.readTimeout = 600
            conn.requestMethod = "GET"
            val code = conn.responseCode
            conn.disconnect()
            code == 200
        } catch (_: Throwable) {
            false
        }
    }

    private fun getLocalSubnetPrefix(): String? {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            while (interfaces.hasMoreElements()) {
                val nif = interfaces.nextElement()
                val addrs = nif.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        val host = addr.hostAddress ?: continue
                        val parts = host.split(".")
                        if (parts.size == 4) {
                            return "${parts[0]}.${parts[1]}.${parts[2]}"
                        }
                    }
                }
            }
            null
        } catch (_: Throwable) {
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
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.insetsController?.let { controller ->
                    controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                    controller.systemBarsBehavior =
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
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
        } catch (_: Throwable) {}
    }

    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    class SyncBoardBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun getMacIp(): String = activity.getStoredMacIp()

        @JavascriptInterface
        fun setMacIp(ip: String) = activity.setStoredMacIp(ip)

        @JavascriptInterface
        fun vibrate(durationMs: Long) = activity.triggerVibrate(durationMs)

        @JavascriptInterface
        fun getBatteryLevel(): Int = activity.getDeviceBatteryLevel()

        @JavascriptInterface
        fun isCharging(): Boolean = activity.isDeviceCharging()

        @JavascriptInterface
        fun showToast(message: String) {
            activity.runOnUiThread {
                Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun scanSubnet() = activity.scanSubnetForMacAgent()

        @JavascriptInterface
        fun isNative(): Boolean = true
    }

    /**
     * Fixed 16:9 Aspect Ratio FrameLayout that prevents stretching on ultra-wide screens
     */
    class AspectRatioLayout(context: Context) : FrameLayout(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val w = MeasureSpec.getSize(widthMeasureSpec)
            val h = MeasureSpec.getSize(heightMeasureSpec)
            if (w > 0 && h > 0) {
                val targetRatio = 16.0 / 9.0
                val actualRatio = w.toDouble() / h.toDouble()
                val childW: Int
                val childH: Int
                if (actualRatio > targetRatio) {
                    childH = h
                    childW = (h * targetRatio).toInt()
                } else {
                    childW = w
                    childH = (w / targetRatio).toInt()
                }
                val wSpec = MeasureSpec.makeMeasureSpec(childW, MeasureSpec.EXACTLY)
                val hSpec = MeasureSpec.makeMeasureSpec(childH, MeasureSpec.EXACTLY)
                measureChildren(wSpec, hSpec)
                setMeasuredDimension(w, h)
            } else {
                super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            }
        }

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            val count = childCount
            val parentW = right - left
            val parentH = bottom - top
            for (i in 0 until count) {
                val child = getChildAt(i)
                if (child.visibility != GONE) {
                    val cw = child.measuredWidth
                    val ch = child.measuredHeight
                    val cl = (parentW - cw) / 2
                    val ct = (parentH - ch) / 2
                    child.layout(cl, ct, cl + cw, ct + ch)
                }
            }
        }
    }
}
