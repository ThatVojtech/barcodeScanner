package cz.fitprosport.wms;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * Full-screen wrapper around the WMS web app. No address bar, no browser UI.
 * Finds the server automatically: last working address first, then the known ones.
 * If none answers, shows an offline screen where IP and port can be changed (kept until changed).
 * NFC: while the app is in front, every tapped card's UID is handed to the page as the
 * window event "wms-nfc" (detail.uid = hex, as the chip reports it). tel:/mailto: links open the phone apps.
 */
public class MainActivity extends Activity {

    static final String[] KNOWN = { "192.168.1.25:3000", "192.168.1.115:3000" };
    static final String DEFAULT_PORT = "3000";

    private WebView web;
    private SharedPreferences prefs;
    private String current;   // "host:port" of the server being shown
    private boolean failed;
    private int connectId = 0; // ignores results of an older connect() run

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        prefs = getSharedPreferences("wms", MODE_PRIVATE);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // scan beeps
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        web.addJavascriptInterface(new Bridge(), "WmsApp");

        // Keep the device-enrollment cookie across restarts
        CookieManager.getInstance().setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= 21) CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                // phone number / e-mail: hand over to the phone's dialer or mail app
                if (url.startsWith("tel:") || url.startsWith("mailto:")) {
                    try {
                        startActivity(new Intent(url.startsWith("tel:") ? Intent.ACTION_DIAL : Intent.ACTION_SENDTO, Uri.parse(url)));
                    } catch (Exception e) {
                        // no app for it on this device
                    }
                    return true;
                }
                return false; // stay inside the app
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                if (url.startsWith("http")) failed = false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (Build.VERSION.SDK_INT >= 21) CookieManager.getInstance().flush();
                // Remember the address that works, and this device's enrollment token
                if (!failed && current != null && url.startsWith(base(current))) {
                    prefs.edit().putString("server", current).apply();
                    saveToken();
                }
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) onLoadFailed();
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView v, int code, String desc, String url) {
                if (Build.VERSION.SDK_INT < 23) onLoadFailed();
            }
        });

        setContentView(web);
        web.requestFocus(); // hardware scanner keystrokes go to the page

        if (state != null) web.restoreState(state);
        else connect();
    }

    /** Saved value may be "host" (app 1.2) or "host:port". Always returns "host:port". */
    static String withPort(String server) {
        if (server == null || server.isEmpty()) return null;
        return server.contains(":") ? server : server + ":" + DEFAULT_PORT;
    }

    static String base(String hostPort) {
        return "http://" + hostPort + "/";
    }

    /**
     * Checks the saved address first, then the known ones, each with a short timeout,
     * in the background. Loads the first that answers; if none, shows the offline screen.
     */
    private void connect() {
        final int id = ++connectId;
        final List<String> list = new ArrayList<>();
        String saved = withPort(prefs.getString("server", null));
        if (saved != null) list.add(saved);
        for (String k : KNOWN) if (!list.contains(k)) list.add(k);
        new Thread(() -> {
            String found = null;
            for (String c : list) {
                if (reachable(c)) { found = c; break; }
            }
            final String f = found;
            web.post(() -> {
                if (id != connectId) return;
                if (f != null) open(f);
                else showOffline();
            });
        }).start();
    }

    /** True if something answers HTTP at this address within ~3 s. */
    private static boolean reachable(String hostPort) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base(hostPort)).openConnection();
            c.setConnectTimeout(3000);
            c.setReadTimeout(4000);
            c.setInstanceFollowRedirects(false);
            c.getResponseCode();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void open(String hostPort) {
        current = hostPort;
        failed = false;
        restoreToken(base(current));
        web.loadUrl(base(current));
    }

    /*
     * The server remembers an enrolled scanner by the "wms_dev" cookie. Cookies belong to one
     * exact address, so we keep a copy of the token and put it back for whatever address the
     * server is on now. The scanner then stays enrolled when the server's IP changes.
     */
    static final String DEVICE_COOKIE = "wms_dev";

    private static String cookieValue(String cookies, String name) {
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String p = part.trim();
            if (p.startsWith(name + "=")) return p.substring(name.length() + 1);
        }
        return null;
    }

    private void saveToken() {
        String t = cookieValue(CookieManager.getInstance().getCookie(base(current)), DEVICE_COOKIE);
        if (t != null && !t.isEmpty() && !t.equals(prefs.getString("token", null))) {
            prefs.edit().putString("token", t).apply();
        }
    }

    private void restoreToken(String url) {
        String saved = prefs.getString("token", null);
        if (saved == null) return;
        CookieManager cm = CookieManager.getInstance();
        if (cookieValue(cm.getCookie(url), DEVICE_COOKIE) != null) return; // already there
        cm.setCookie(url, DEVICE_COOKIE + "=" + saved + "; Path=/; Max-Age=157680000");
        if (Build.VERSION.SDK_INT >= 21) cm.flush();
    }

    private void onLoadFailed() {
        failed = true;
        web.post(this::connect);
    }

    private static String esc(String v) {
        return v.replace("&", "&amp;").replace("'", "&#39;").replace("<", "&lt;");
    }

    /** Shown when no server answers: IP and port can be changed; otherwise retries every 15 s. */
    private void showOffline() {
        String saved = withPort(prefs.getString("server", KNOWN[0]));
        int i = saved.lastIndexOf(':');
        String host = saved.substring(0, i), port = saved.substring(i + 1);
        String input = "font-size:22px;text-align:center;padding:10px;margin:6px;width:220px;border-radius:8px;border:0";
        String html = "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<body style='margin:0;background:#000;color:#fff;font-family:sans-serif;display:flex;"
                + "flex-direction:column;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:16px;box-sizing:border-box'>"
                + "<div style='font-size:48px'>📡</div>"
                + "<div style='font-size:22px;font-weight:900;margin:12px'>Server nedostupný</div>"
                + "<div style='color:#aaa'>Server je vypnutý, nebo má jinou adresu.<br>Zkontroluj Wi-Fi, nebo uprav adresu.</div>"
                + "<div style='margin-top:24px;color:#aaa;font-size:14px'>IP adresa serveru</div>"
                + "<input id=ip value='" + esc(host) + "' inputmode=decimal style='" + input + "'>"
                + "<div style='margin-top:8px;color:#aaa;font-size:14px'>Port</div>"
                + "<input id=port value='" + esc(port) + "' inputmode=numeric style='" + input + "'>"
                + "<button onclick='WmsApp.setServer(document.getElementById(\"ip\").value,document.getElementById(\"port\").value)' "
                + "style='margin-top:16px;font-size:20px;font-weight:900;padding:12px 48px;border:0;border-radius:8px;background:#059669;color:#fff'>"
                + "OK</button>"
                + "<div id=st style='margin-top:14px;color:#888;font-size:13px'>Zkouším znovu za 15 s…</div>"
                + "<script>var t=setTimeout(function(){WmsApp.retry()},15000);"
                + "function stop(){clearTimeout(t);document.getElementById('st').textContent=''}"
                + "document.getElementById('ip').addEventListener('focus',stop);"
                + "document.getElementById('port').addEventListener('focus',stop);</script>";
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
    }

    /** Called from the offline page. */
    class Bridge {
        @JavascriptInterface
        public void setServer(String ip, String port) {
            String h = ip == null ? "" : ip.trim().replaceAll("^https?://", "").replaceAll("[:/].*$", "");
            String p = port == null ? "" : port.replaceAll("[^0-9]", "");
            if (h.isEmpty()) return;
            if (p.isEmpty()) p = DEFAULT_PORT;
            prefs.edit().putString("server", h + ":" + p).apply();
            web.post(MainActivity.this::connect);
        }

        @JavascriptInterface
        public void retry() {
            web.post(MainActivity.this::connect);
        }

        /** Does this device read NFC cards (and is NFC switched on)? */
        @JavascriptInterface
        public boolean hasNfc() {
            NfcAdapter a = NfcAdapter.getDefaultAdapter(MainActivity.this);
            return a != null && a.isEnabled();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        NfcAdapter nfc = NfcAdapter.getDefaultAdapter(this);
        if (nfc != null && Build.VERSION.SDK_INT >= 19) {
            try { nfc.disableReaderMode(this); } catch (Exception e) { /* not enabled */ }
        }
        web.onPause();
        if (Build.VERSION.SDK_INT >= 21) CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        startNfc();
        web.onResume();
        hideSystemBars();
    }

    private String lastUid = "";
    private long lastUidAt = 0;

    /** Reader mode: this app gets the card directly (no Android "new tag" screen). */
    private void startNfc() {
        NfcAdapter nfc = NfcAdapter.getDefaultAdapter(this);
        if (nfc == null || Build.VERSION.SDK_INT < 19) return;
        int flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_NFC_F
                | NfcAdapter.FLAG_READER_NFC_V | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
        try {
            nfc.enableReaderMode(this, this::onTag, flags, null);
        } catch (Exception e) {
            // NFC off or not available
        }
    }

    private void onTag(Tag tag) {
        byte[] id = tag.getId();
        if (id == null || id.length == 0) return;
        StringBuilder hex = new StringBuilder();
        for (byte b : id) hex.append(String.format("%02x", b & 0xff));
        String uid = hex.toString();
        // the same card held on the reader fires repeatedly – pass it on once per 2 s
        long now = System.currentTimeMillis();
        if (uid.equals(lastUid) && now - lastUidAt < 2000) return;
        lastUid = uid;
        lastUidAt = now;
        web.post(() -> web.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('wms-nfc',{detail:{uid:'" + uid + "'}}))", null));
    }
}
