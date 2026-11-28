package com.syncboard.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.*
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

/**
 * SyncBoard — Fullscreen Fixed Horizontal (16:9) Desk Dock Companion for Android
 *
 * Features:
 * - Strictly locked to Horizontal / Landscape orientation
 * - Fixed 16:9 horizontal aspect ratio container (prevents stretching on ultra-wide phones)
 * - Fullscreen immersive kiosk mode (hides status & navigation bars)
 * - Keeps screen awake 24/7 on desk stand (FLAG_KEEP_SCREEN_ON)
 * - Smart URL auto-switching: USB (localhost:3000) -> Wi-Fi fallback
 * - Double-tap or long-press opens Host Settings dialog to change Mac IP
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences
    private lateinit var gestureDetector: GestureDetector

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

        // 1. Force Horizontal / Landscape orientation
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE

        // 2. Keep display awake continuously while docked
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // 3. Hide system bars (immersive sticky full screen)
        hideSystemBars()

        prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        // Root container with warm creme background matching SyncBoard theme
        val rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F5F2EA"))
        }

        webView = WebView(this)

        // Fixed 16:9 Horizontal Ratio Layout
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

        rootContainer.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER
        ))

        setContentView(rootContainer)
        configureWebView()

        // Double-tap or long press detector for IP settings
        gestureDetector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(e: MotionEvent): Boolean {
                showSettingsDialog()
                return true
            }
            override fun onLongPress(e: MotionEvent) {
                showSettingsDialog()
            }
        })

        webView.setOnTouchListener { _, event ->
            gestureDetector.onTouchEvent(event)
            false
        }

        loadDashboard()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val s: WebSettings = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = true
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.displayZoomControls = false
        s.builtInZoomControls = false

        webView.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView?,
                errorCode: Int,
                description: String?,
                failingUrl: String?
            ) {
                if (failingUrl?.contains("localhost") == true) {
                    val savedIp = prefs.getString(KEY_MAC_IP, DEFAULT_MAC_IP) ?: DEFAULT_MAC_IP
                    val wifiUrl = "http://$savedIp:$DEFAULT_PORT"
                    Toast.makeText(
                        this@MainActivity,
                        "USB not connected. Trying Wi-Fi at $wifiUrl...",
                        Toast.LENGTH_SHORT
                    ).show()
                    webView.loadUrl(wifiUrl)
                }
            }
        }

        webView.webChromeClient = WebChromeClient()
    }

    private fun loadDashboard() {
        val usbUrl = "http://localhost:$DEFAULT_PORT"
        webView.loadUrl(usbUrl)
    }

    private fun showSettingsDialog() {
        val currentIp = prefs.getString(KEY_MAC_IP, DEFAULT_MAC_IP) ?: DEFAULT_MAC_IP
        val input = EditText(this).apply {
            setText(currentIp)
            hint = "e.g. 10.79.169.212"
            setSelection(text.length)
        }

        AlertDialog.Builder(this)
            .setTitle("⚙️ SyncBoard Settings")
            .setMessage("Enter your MacBook's IP Address for Wi-Fi connection:\n(Connect via USB: run ./connect.sh android on Mac)")
            .setView(input)
            .setPositiveButton("Connect") { _, _ ->
                val newIp = input.text.toString().trim()
                if (newIp.isNotEmpty()) {
                    prefs.edit().putString(KEY_MAC_IP, newIp).apply()
                    val targetUrl = "http://$newIp:$DEFAULT_PORT"
                    Toast.makeText(this, "Connecting to $targetUrl...", Toast.LENGTH_SHORT).show()
                    webView.loadUrl(targetUrl)
                }
            }
            .setNeutralButton("Use USB (localhost)") { _, _ ->
                loadDashboard()
            }
            .setNegativeButton("Cancel", null)
            .show()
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
}
