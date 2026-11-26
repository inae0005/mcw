package app.connection.terminal;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkRequest;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.net.http.SslError;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The bridge is exposed only to the APK's packaged, immutable appassets origin. */
public final class MainActivity extends Activity {
    private static final String LOCAL_HOST = "appassets.androidplatform.net";
    private static final String KEY_ALIAS = "connection-device-p256-v1";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService updater = Executors.newSingleThreadExecutor();
    private volatile boolean updating;
    private WebView web;
    private SharedPreferences preferences;
    private volatile boolean destroyed;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback networkCallback;
    private final Runnable networkChanged = () -> {
        if (!destroyed && web != null) web.evaluateJavascript("window.dispatchEvent(new Event('connection-network-change'))", null);
    };

    private void notifyNetworkChanged() { uiHandler.removeCallbacks(networkChanged); uiHandler.postDelayed(networkChanged, 500); }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        preferences = getSharedPreferences("connection", MODE_PRIVATE);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(40, 44, 52));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= 33) settings.setAlgorithmicDarkeningAllowed(false);
        else if (Build.VERSION.SDK_INT >= 29) settings.setForceDark(WebSettings.FORCE_DARK_OFF);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.addJavascriptInterface(new Bridge(), "NativeBridge");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                // WebSocket uses Chromium's network stack; all UI resources must be local.
                if (!"https".equals(uri.getScheme()) || !LOCAL_HOST.equals(uri.getHost())
                        || !"GET".equals(request.getMethod())) return denied();
                String path = uri.getPath();
                if (path == null || !path.startsWith("/assets/") || path.contains("..")
                        || path.contains("\\")) return denied();
                String name = path.substring("/assets/".length());
                String extension = name.substring(name.lastIndexOf('.') + 1);
                String type;
                switch (extension) {
                    case "html": type = "text/html"; break;
                    case "js": type = "text/javascript"; break;
                    case "mjs": type = "text/javascript"; break;
                    case "css": type = "text/css"; break;
                    case "svg": type = "image/svg+xml"; break;
                    case "png": type = "image/png"; break;
                    case "woff2": type = "font/woff2"; break;
                    case "woff": type = "font/woff"; break;
                    case "ttf": type = "font/ttf"; break;
                    case "bcmap":
                    case "pfb": type = "application/octet-stream"; break;
                    case "wasm": type = "application/wasm"; break;
                    case "json": type = "application/json"; break;
                    case "txt": type = "text/plain"; break;
                    case "webmanifest": type = "application/manifest+json"; break;
                    default: return denied();
                }
                try {
                    Map<String, String> headers = new HashMap<>();
                    headers.put("X-Content-Type-Options", "nosniff");
                    headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; img-src 'self' blob:; font-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
                    return new WebResourceResponse(type, "UTF-8", 200, "OK", headers,
                            getAssets().open("web/" + name));
                } catch (IOException e) {
                    return denied();
                }
            }
        });
        setContentView(web);
        web.loadUrl("https://" + LOCAL_HOST + "/assets/index.html");
        connectivity = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { notifyNetworkChanged(); }
            @Override public void onLost(Network network) { notifyNetworkChanged(); }
        };
        // The Tailscale VPN can remain the default network while its underlying
        // Wi-Fi/cellular transport changes. Observe physical Internet networks.
        connectivity.registerNetworkCallback(new NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build(), networkCallback);
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private synchronized KeyStore.PrivateKeyEntry deviceKey() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY_ALIAS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                    KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build());
            generator.generateKeyPair();
        }
        return (KeyStore.PrivateKeyEntry) store.getEntry(KEY_ALIAS, null);
    }

    public final class Bridge {
        @JavascriptInterface
        public void setTheme(String theme) {
            final boolean light = "light".equals(theme);
            runOnUiThread(() -> {
                if (destroyed) return;
                int color = light ? Color.rgb(245,246,248) : Color.rgb(33,37,43);
                getWindow().setStatusBarColor(color); getWindow().setNavigationBarColor(color);
                int flags = getWindow().getDecorView().getSystemUiVisibility();
                int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                getWindow().getDecorView().setSystemUiVisibility(light ? flags | mask : flags & ~mask);
            });
        }
        @JavascriptInterface
        public String getServer() {
            return preferences.getString("server", "");
        }

        @JavascriptInterface
        public void setServer(String value) {
            final URI uri;
            try { uri = new URI(value.trim()); }
            catch (URISyntaxException e) { throw new IllegalArgumentException("请输入 HTTPS 站点根地址。", e); }
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getHost().isEmpty()
                    || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                    || (uri.getPath() != null && !uri.getPath().isEmpty() && !"/".equals(uri.getPath()))) {
                throw new IllegalArgumentException("请输入 HTTPS 站点根地址。");
            }
            String port = uri.getPort() == -1 || uri.getPort() == 443 ? "" : ":" + uri.getPort();
            String host = uri.getHost();
            if (host.contains(":") && !host.startsWith("[")) host = "[" + host + "]";
            preferences.edit().putString("server", "https://" + host + port).commit();
        }

        @JavascriptInterface
        public String getPublicKey() {
            try {
                return Base64.encodeToString(deviceKey().getCertificate().getPublicKey().getEncoded(), Base64.NO_WRAP);
            } catch (GeneralSecurityException | IOException e) {
                throw new IllegalStateException("无法读取设备密钥。", e);
            }
        }

        @JavascriptInterface
        public String sign(String message) {
            if (message.length() > 2048 || !message.startsWith("connection-v1\n")) {
                throw new IllegalArgumentException("无效的签名请求。");
            }
            try {
                Signature signer = Signature.getInstance("SHA256withECDSA");
                signer.initSign(deviceKey().getPrivateKey());
                signer.update(message.getBytes(StandardCharsets.UTF_8));
                return Base64.encodeToString(signer.sign(), Base64.NO_WRAP);
            } catch (GeneralSecurityException | IOException e) {
                throw new IllegalStateException("无法完成设备签名。", e);
            }
        }

        @JavascriptInterface
        public void copyText(String text) {
            if (text.length() > 200000) return;
            runOnUiThread(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE))
                    .setPrimaryClip(ClipData.newPlainText("终端选择", text)));
        }

        @JavascriptInterface
        public String appVersion() {
            return "{\"versionName\":" + JSONObject.quote(BuildConfig.VERSION_NAME) + ",\"versionCode\":" + BuildConfig.VERSION_CODE + "}";
        }

        @JavascriptInterface
        public void installUpdate(String pathOrUrl, String expectedSha256) {
            if (expectedSha256 == null || !expectedSha256.matches("[0-9a-fA-F]{64}")) {
                notifyUpdate("error", 0, "安装包校验值格式无效。");
                return;
            }
            final String targetUrl;
            if ("/api/update/apk".equals(pathOrUrl)) {
                String base = getServer();
                if (!base.startsWith("https://")) { notifyUpdate("error", 0, "尚未配置电脑 HTTPS 地址。"); return; }
                targetUrl = base + pathOrUrl;
            } else {
                notifyUpdate("error", 0, "不受信任的更新地址。");
                return;
            }
            if (updating) { notifyUpdate("downloading", 0, "正在下载更新，请稍候…"); return; }
            updating = true;
            final String expected = expectedSha256.toLowerCase();
            updater.execute(() -> {
                HttpURLConnection connection = null;
                File dir = new File(getCacheDir(), "updates");
                File apk = new File(dir, "update.apk");
                File tmp = new File(dir, "update.apk.tmp");
                try {
                    if (!dir.exists()) dir.mkdirs();
                    if (apk.isFile() && expected.equals(sha256File(apk))) {
                        launchApkInstaller();
                        return;
                    }
                    notifyUpdate("downloading", 0, "正在从电脑下载安装包…");
                    connection = (HttpURLConnection) new URL(targetUrl).openConnection();
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(30000);
                    connection.setInstanceFollowRedirects(false);
                    int status = connection.getResponseCode();
                    if (status != 200) throw new IOException("下载失败（HTTP " + status + "）");
                    long total = connection.getContentLengthLong();
                    if (total > 64L * 1024L * 1024L) throw new IOException("安装包超过 64 MB 限制。");
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    long received = 0;
                    int lastPercent = -1;
                    try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            received += n;
                            if (received > 64L * 1024L * 1024L) throw new IOException("安装包超过 64 MB 限制。");
                            md.update(buf, 0, n);
                            out.write(buf, 0, n);
                            if (total > 0) {
                                int pct = (int) Math.min(100, (received * 100L) / total);
                                if (pct != lastPercent && (pct == 100 || pct - lastPercent >= 5)) {
                                    lastPercent = pct;
                                    notifyUpdate("downloading", pct, "正在下载安装包 " + pct + "%…");
                                }
                            }
                        }
                    }
                    String actual = hex(md.digest());
                    if (!expected.equals(actual)) {
                        tmp.delete();
                        throw new IOException("安装包 SHA-256 校验不匹配，已取消安装。");
                    }
                    if (apk.exists()) apk.delete();
                    if (!tmp.renameTo(apk)) throw new IOException("无法保存安装包缓存。");
                    launchApkInstaller();
                } catch (Exception e) {
                    tmp.delete();
                    notifyUpdate("error", 0, "更新失败：" + e.getLocalizedMessage());
                } finally {
                    if (connection != null) connection.disconnect();
                    updating = false;
                }
            });
        }

        @JavascriptInterface
        public void request(String path, String payload, String id) {
            if (!("/api/health".equals(path) || "/api/update".equals(path) || "/api/login".equals(path)
                    || "/api/challenge".equals(path) || "/api/auth".equals(path))
                    || !id.matches("[0-9]{1,12}") || payload.getBytes(StandardCharsets.UTF_8).length > 8192) {
                throw new IllegalArgumentException("无效的连接请求。");
            }
            String base = getServer();
            if (!base.startsWith("https://")) throw new IllegalArgumentException("请先填写电脑的 HTTPS 地址。");
            network.execute(() -> {
                HttpURLConnection connection = null;
                try {
                    connection = (HttpURLConnection) new URL(base + path).openConnection();
                    connection.setConnectTimeout(7000);
                    connection.setReadTimeout(7000);
                    connection.setInstanceFollowRedirects(false);
                    connection.setRequestProperty("Accept", "application/json");
                    if (!payload.isEmpty()) {
                        connection.setRequestMethod("POST");
                        connection.setDoOutput(true);
                        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        try (OutputStream output = connection.getOutputStream()) {
                            output.write(payload.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                    int status = connection.getResponseCode();
                    byte[] bytes;
                    try (InputStream stream = status >= 200 && status <= 299
                            ? connection.getInputStream() : connection.getErrorStream()) {
                        bytes = stream == null ? new byte[0] : readBytesLimited(stream, 65536);
                    }
                    String text = new String(bytes, StandardCharsets.UTF_8);
                    callback(id, status, text.isEmpty() ? messageJson("服务器返回空响应：" + status) : text);
                } catch (Exception e) {
                    callback(id, 503, messageJson("无法连接电脑，请检查 Tailscale、地址和证书：" + e.getLocalizedMessage()));
                } finally {
                    if (connection != null) connection.disconnect();
                }
            });
        }
    }

    private static byte[] readBytesLimited(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (output.size() + count > limit) throw new IOException("服务器响应过大。");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }

    private static String messageJson(String message) {
        return "{\"message\":" + JSONObject.quote(message) + "}";
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format("%02x", b & 0xff));
        return sb.toString();
    }

    private static String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    private void launchApkInstaller() {
        runOnUiThread(() -> {
            if (destroyed) return;
            try {
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    notifyUpdate("permission", 100, "请在系统设置中允许 Connection 安装应用，返回后再点一次安装。");
                    Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(perm);
                    return;
                }
                Uri contentUri = Uri.parse("content://" + ApkUpdateProvider.AUTHORITY + ApkUpdateProvider.APK_PATH);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                notifyUpdate("installing", 100, "已校验安装包，请在系统界面确认更新。");
            } catch (Exception e) {
                notifyUpdate("error", 0, "无法拉起系统安装器：" + e.getLocalizedMessage());
            }
        });
    }

    private void notifyUpdate(String state, int percent, String message) {
        if (destroyed) return;
        runOnUiThread(() -> {
            if (!destroyed) web.evaluateJavascript("window.connectionUpdateProgress&&window.connectionUpdateProgress("
                    + JSONObject.quote(state) + "," + percent + "," + JSONObject.quote(message) + ")", null);
        });
    }

    private void callback(String id, int status, String text) {
        if (destroyed) return;
        runOnUiThread(() -> {
            if (!destroyed) web.evaluateJavascript("window.connectionNativeResponse("
                    + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")", null);
        });
    }

    @Deprecated
    @Override
    public void onBackPressed() { moveTaskToBack(true); }

    @Override
    protected void onResume() { super.onResume(); notifyNetworkChanged(); }

    @Override
    protected void onDestroy() {
        destroyed = true;
        uiHandler.removeCallbacks(networkChanged);
        if (connectivity != null && networkCallback != null) connectivity.unregisterNetworkCallback(networkCallback);
        network.shutdownNow();
        updater.shutdownNow();
        web.removeJavascriptInterface("NativeBridge");
        web.destroy();
        super.onDestroy();
    }
}
