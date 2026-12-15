package pe.testgo.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int FILE_PICKER = 71;
    private static final int GREEN = Color.rgb(20, 96, 69);
    private SharedPreferences preferences;
    private WebView web;
    private URI connected;
    private ValueCallback<Uri[]> filePicker;
    private EditText address;
    private Button connect;
    private TextView status;
    private int connectionAttempt;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(GREEN);
        getWindow().setNavigationBarColor(GREEN);
        preferences = getSharedPreferences("testgo", MODE_PRIVATE);
        String saved = preferences.getString("server", "");
        showConnection(saved, null);
        if (!saved.isEmpty()) verifyConnection();
        else if (canPin() && !preferences.getBoolean("askedToPin", false)) {
            address.postDelayed(() -> {
                if (!isFinishing() && !isDestroyed()) pinToHome();
            }, 450);
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(String text, float size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextColor(Color.rgb(22, 42, 35));
        view.setTextSize(size);
        return view;
    }

    private void showConnection(String value, String message) {
        connectionAttempt++;
        connected = null;
        if (web != null) {
            web.stopLoading();
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.rgb(241, 250, 245));
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setGravity(Gravity.CENTER);
        form.setPadding(dp(26), dp(24), dp(26), dp(24));
        scroll.addView(form);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        form.addView(icon, new LinearLayout.LayoutParams(dp(96), dp(96)));
        TextView title = label("TEST-GO", 29);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setPadding(0, dp(12), 0, dp(16));
        form.addView(title);
        TextView guide = label("En la PC, abre TEST-GO y pulsa «Conectar celular». Escribe la dirección que muestra y conecta ambos equipos a la misma red privada.", 16);
        form.addView(guide);
        address = new EditText(this);
        address.setHint("http://192.168.1.30:4174");
        address.setContentDescription("Dirección de la PC");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setSingleLine(true);
        address.setText(value);
        address.setOnEditorActionListener((view, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            verifyConnection();
            return true;
        });
        form.addView(address, new LinearLayout.LayoutParams(-1, -2));
        connect = new Button(this);
        connect.setText("Conectar");
        connect.setOnClickListener(view -> verifyConnection());
        form.addView(connect, new LinearLayout.LayoutParams(-1, -2));
        status = label(message == null ? "" : message, 14);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        form.addView(status, new LinearLayout.LayoutParams(-1, -2));
        if (canPin()) {
            Button pin = new Button(this);
            pin.setText("Añadir a pantalla de inicio");
            pin.setOnClickListener(view -> pinToHome());
            form.addView(pin);
        }
        setContentView(scroll);
    }

    private boolean canPin() {
        if (Build.VERSION.SDK_INT < 26) return false;
        ShortcutManager manager = getSystemService(ShortcutManager.class);
        return manager != null && manager.isRequestPinShortcutSupported();
    }

    private void pinToHome() {
        if (!canPin()) return;
        ShortcutManager manager = getSystemService(ShortcutManager.class);
        ShortcutInfo shortcut = new ShortcutInfo.Builder(this, "test-go")
            .setShortLabel("TEST-GO").setIcon(Icon.createWithResource(this, R.mipmap.ic_launcher))
            .setIntent(new Intent(this, MainActivity.class).setAction(Intent.ACTION_VIEW)).build();
        if (manager.requestPinShortcut(shortcut, null)) {
            preferences.edit().putBoolean("askedToPin", true).apply();
        }
    }

    private static boolean isPrivateIpv4(String host) {
        if (host == null || !host.matches("[0-9]+(\\.[0-9]+){3}")) return false;
        String[] parts = host.split("\\.");
        int[] ip = new int[4];
        for (int i = 0; i < 4; i++) {
            if (parts[i].length() > 3 || (parts[i].length() > 1 && parts[i].startsWith("0"))) return false;
            ip[i] = Integer.parseInt(parts[i]);
            if (ip[i] > 255) return false;
        }
        return ip[0] == 10 || (ip[0] == 192 && ip[1] == 168)
            || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31);
    }

    private static URI serverAddress(String input) throws Exception {
        String value = input.trim();
        if (!value.contains("://")) value = "http://" + value;
        URI uri = new URI(value);
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost();
        int port = uri.getPort();
        if (host == null || uri.getUserInfo() != null || uri.getQuery() != null
                || uri.getFragment() != null || (!uri.getPath().isEmpty() && !uri.getPath().equals("/"))
                || port == 0 || port > 65535
                || !(scheme.equals("https") || (scheme.equals("http") && isPrivateIpv4(host)))) {
            throw new IllegalArgumentException();
        }
        return new URI(scheme, null, host, port, "/", null, null);
    }

    private void verifyConnection() {
        final URI candidate;
        try {
            candidate = serverAddress(address.getText().toString());
        } catch (Exception invalid) {
            status.setText("Escribe la dirección de red que aparece en TEST-GO en la PC.");
            return;
        }
        int attempt = ++connectionAttempt;
        connect.setEnabled(false);
        status.setText("Conectando con TEST-GO…");
        new Thread(() -> {
            boolean verified = false;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) candidate.resolve("/api/mobile").toURL().openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(4500);
                connection.setReadTimeout(4500);
                if (connection.getResponseCode() == 200) {
                    byte[] bytes = new byte[1024];
                    int size = 0;
                    try (InputStream body = connection.getInputStream()) {
                        while (size < bytes.length) {
                            int received = body.read(bytes, size, bytes.length - size);
                            if (received < 0) break;
                            size += received;
                        }
                    }
                    if (size < bytes.length) {
                        JSONObject json = new JSONObject(new String(bytes, 0, size, StandardCharsets.UTF_8));
                        verified = "test-go".equals(json.optString("app")) && json.optInt("protocol") == 1;
                    }
                }
            } catch (Exception unavailable) {
                // The address can change when the PC switches networks.
            } finally {
                if (connection != null) connection.disconnect();
            }
            boolean ready = verified;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || connectionAttempt != attempt) return;
                if (ready) {
                    preferences.edit().putString("server", candidate.toString()).apply();
                    showApp(candidate);
                } else {
                    connect.setEnabled(true);
                    status.setText("No se pudo conectar. Comprueba la dirección, la red y que TEST-GO esté abierto en la PC.");
                }
            });
        }, "testgo-pair").start();
    }

    private int port(Uri uri) {
        return uri.getPort() >= 0 ? uri.getPort() : ("https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80);
    }

    private boolean sameOrigin(Uri uri) {
        Uri server = Uri.parse(connected.toString());
        return server.getScheme().equalsIgnoreCase(uri.getScheme())
            && server.getHost().equalsIgnoreCase(uri.getHost()) && port(server) == port(uri)
            && uri.getUserInfo() == null;
    }

    private void showApp(URI server) {
        connected = server;
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        Button change = new Button(this);
        change.setText("Cambiar PC");
        change.setAllCaps(false);
        change.setOnClickListener(view -> showConnection(server.toString(), null));
        layout.addView(change, new LinearLayout.LayoutParams(-1, -2));
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && openOutside(request.getUrl());
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openOutside(Uri.parse(url));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) view.post(() -> {
                    if (web == view) showConnection(server.toString(), "Se perdió la conexión. Verifica que la PC esté encendida y pulsa «Conectar».");
                });
            }

            private boolean openOutside(Uri uri) {
                if (connected != null && sameOrigin(uri)) return false;
                if ("https".equalsIgnoreCase(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException missing) {
                        Toast.makeText(MainActivity.this, "No se encontró un navegador.", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePicker != null) filePicker.onReceiveValue(null);
                filePicker = callback;
                try { startActivityForResult(params.createIntent(), FILE_PICKER); }
                catch (ActivityNotFoundException missing) { finishFilePicker(null); }
                return true;
            }
        });
        layout.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
        web.loadUrl(server.toString());
    }

    private void finishFilePicker(Uri[] result) {
        if (filePicker == null) return;
        ValueCallback<Uri[]> callback = filePicker;
        filePicker = null;
        callback.onReceiveValue(result);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == FILE_PICKER) finishFilePicker(WebChromeClient.FileChooserParams.parseResult(result, data));
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onDestroy() {
        finishFilePicker(null);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
