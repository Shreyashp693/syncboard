package com.syncboard.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.appcompat.app.AppCompatActivity;

import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.Enumeration;

/**
 * SyncBoard Desk Companion — Bulletproof Pure Android Host (Java)
 */
public class MainActivity extends AppCompatActivity {

    private WebView webView;
    private SharedPreferences prefs;

    private static final String PREFS_NAME = "syncboard_prefs";
    private static final String KEY_MAC_IP = "mac_ip_address";
    private static final String DEFAULT_MAC_IP = "10.79.169.212";
    private static final int DEFAULT_PORT = 3000;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Global crash guard
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            throwable.printStackTrace();
        });

        try {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Throwable ignored) {}

        prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        FrameLayout rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#0a0a0c"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0a0a0c"));
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootContainer);
        setupWebView();
        hideSystemBars();
        loadLocalDashboard();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        try {
            WebSettings s = webView.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(true);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setDisplayZoomControls(false);
            s.setBuiltInZoomControls(false);

            try { s.setMediaPlaybackRequiresUserGesture(false); } catch (Throwable ignored) {}
            try { s.setAllowFileAccess(true); } catch (Throwable ignored) {}
            try { s.setAllowContentAccess(true); } catch (Throwable ignored) {}
            try { s.setAllowFileAccessFromFileURLs(true); } catch (Throwable ignored) {}
            try { s.setAllowUniversalAccessFromFileURLs(true); } catch (Throwable ignored) {}

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                } catch (Throwable ignored) {}
            }

            webView.setBackgroundColor(Color.parseColor("#0a0a0c"));
            webView.addJavascriptInterface(new SyncBoardBridge(this), "SyncBoardNative");
            webView.setWebChromeClient(new WebChromeClient());
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    String savedIp = getStoredMacIp();
                    view.evaluateJavascript("if(window.onNativeReady) window.onNativeReady('" + savedIp + "');", null);
                }
            });
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void loadLocalDashboard() {
        try {
            webView.loadUrl("file:///android_asset/web/index.html");
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    public String getStoredMacIp() {
        return prefs.getString(KEY_MAC_IP, DEFAULT_MAC_IP);
    }

    public void setStoredMacIp(String ip) {
        if (ip != null) {
            prefs.edit().putString(KEY_MAC_IP, ip.trim()).apply();
        }
    }

    public void triggerVibrate(long durationMs) {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(durationMs);
                }
            }
        } catch (Throwable ignored) {}
    }

    public int getDeviceBatteryLevel() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
                if (bm != null) {
                    int cap = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                    if (cap >= 0 && cap <= 100) return cap;
                }
            }
        } catch (Throwable ignored) {}
        return 100;
    }

    public boolean isDeviceCharging() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
                if (bm != null) {
                    return bm.isCharging();
                }
            }
        } catch (Throwable ignored) {}
        return false;
    }

    public void scanSubnetForMacAgent() {
        new Thread(() -> {
            String foundIp = findMacAgent();
            runOnUiThread(() -> {
                if (foundIp != null) {
                    setStoredMacIp(foundIp);
                    triggerVibrate(30);
                    Toast.makeText(MainActivity.this, "Connected to Mac at " + foundIp, Toast.LENGTH_SHORT).show();
                    webView.evaluateJavascript("if(window.onMacDiscovered) window.onMacDiscovered('" + foundIp + "');", null);
                } else {
                    Toast.makeText(MainActivity.this, "No Mac detected on local network", Toast.LENGTH_LONG).show();
                    webView.evaluateJavascript("if(window.onMacScanFailed) window.onMacScanFailed();", null);
                }
            });
        }).start();
    }

    private String findMacAgent() {
        try {
            if (pingAgent("127.0.0.1", DEFAULT_PORT)) return "127.0.0.1";
            String stored = getStoredMacIp();
            if (pingAgent(stored, DEFAULT_PORT)) return stored;

            String prefix = getLocalSubnetPrefix();
            if (prefix != null) {
                for (int i = 1; i <= 254; i++) {
                    String candidate = prefix + "." + i;
                    if (pingAgent(candidate, DEFAULT_PORT)) return candidate;
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private boolean pingAgent(String ip, int port) {
        try {
            URL url = new URL("http://" + ip + ":" + port + "/api/state");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(400);
            conn.setReadTimeout(600);
            conn.setRequestMethod("GET");
            int code = conn.getResponseCode();
            conn.disconnect();
            return code == 200;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String getLocalSubnetPrefix() {
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces.hasMoreElements()) {
                NetworkInterface nif = interfaces.nextElement();
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                        String host = addr.getHostAddress();
                        if (host != null) {
                            String[] parts = host.split("\\.");
                            if (parts.length == 4) {
                                return parts[0] + "." + parts[1] + "." + parts[2];
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    private void hideSystemBars() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController controller = getWindow().getInsetsController();
                if (controller != null) {
                    controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
            } else {
                getWindow().getDecorView().setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_FULLSCREEN
                );
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    public static class SyncBoardBridge {
        private final MainActivity activity;

        public SyncBoardBridge(MainActivity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public String getMacIp() {
            return activity.getStoredMacIp();
        }

        @JavascriptInterface
        public void setMacIp(String ip) {
            activity.setStoredMacIp(ip);
        }

        @JavascriptInterface
        public void vibrate(long durationMs) {
            activity.triggerVibrate(durationMs);
        }

        @JavascriptInterface
        public int getBatteryLevel() {
            return activity.getDeviceBatteryLevel();
        }

        @JavascriptInterface
        public boolean isCharging() {
            return activity.isDeviceCharging();
        }

        @JavascriptInterface
        public void showToast(String message) {
            activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void scanSubnet() {
            activity.scanSubnetForMacAgent();
        }

        @JavascriptInterface
        public boolean isNative() {
            return true;
        }
    }

    public static class AspectRatioLayout extends FrameLayout {
        private static final double TARGET_RATIO = 16.0 / 9.0;

        public AspectRatioLayout(Context context) {
            super(context);
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            int w = MeasureSpec.getSize(widthMeasureSpec);
            int h = MeasureSpec.getSize(heightMeasureSpec);
            if (w > 0 && h > 0) {
                double actualRatio = (double) w / (double) h;
                int childW, childH;
                if (actualRatio > TARGET_RATIO) {
                    childH = h;
                    childW = (int) (h * TARGET_RATIO);
                } else {
                    childW = w;
                    childH = (int) (w / TARGET_RATIO);
                }
                int wSpec = MeasureSpec.makeMeasureSpec(childW, MeasureSpec.EXACTLY);
                int hSpec = MeasureSpec.makeMeasureSpec(childH, MeasureSpec.EXACTLY);
                measureChildren(wSpec, hSpec);
                setMeasuredDimension(w, h);
            } else {
                super.onMeasure(widthMeasureSpec, heightMeasureSpec);
            }
        }

        @Override
        protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            int count = getChildCount();
            int parentW = right - left;
            int parentH = bottom - top;
            for (int i = 0; i < count; i++) {
                View child = getChildAt(i);
                if (child.getVisibility() != GONE) {
                    int cw = child.getMeasuredWidth();
                    int ch = child.getMeasuredHeight();
                    int cl = (parentW - cw) / 2;
                    int ct = (parentH - ch) / 2;
                    child.layout(cl, ct, cl + cw, ct + ch);
                }
            }
        }
    }
}
