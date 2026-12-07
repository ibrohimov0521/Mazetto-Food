package uz.mazettofood.staff;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public final class StaffActivity extends Activity {
    private static final int LOCATION_REQUEST = 3101;
    private static final int IMAGE_REQUEST = 3102;
    private static final int SURFACE = Color.rgb(246, 248, 244);
    private static final int INK = Color.rgb(9, 61, 59);

    private WebView web;
    private ProgressBar progress;
    private LinearLayout errorPanel;
    private TextView errorText;
    private ValueCallback<Uri[]> uploadCallback;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private boolean didFail;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(SURFACE);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets padding = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
                return insets;
            });
        }
        setContentView(root);
        try { web = new WebView(this); }
        catch (RuntimeException missingWebView) {
            addErrorPanel(root);
            showError("Android System WebView yoki Chrome’ni yangilang.");
            return;
        }
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));
        addErrorPanel(root);
        web.setBackgroundColor(SURFACE);
        web.setWebViewClient(new StaffWebClient());
        web.setWebChromeClient(new StaffChromeClient());
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSafeBrowsingEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString() + " MazettoStaffAndroid/0.1.0");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        if (state == null || web.restoreState(state) == null) web.loadUrl(StaffOrigin.HOME);
    }

    private void addErrorPanel(FrameLayout root) {
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28), dp(24), dp(28), dp(24));
        errorPanel.setBackgroundColor(SURFACE);
        errorPanel.setVisibility(View.GONE);
        TextView title = new TextView(this);
        title.setText("Mazetto Staff");
        title.setTextSize(25);
        title.setTextColor(INK);
        title.setGravity(Gravity.CENTER);
        errorPanel.addView(title);
        errorText = new TextView(this);
        errorText.setTextColor(INK);
        errorText.setGravity(Gravity.CENTER);
        errorText.setTextSize(16);
        errorText.setPadding(0, dp(12), 0, dp(14));
        errorPanel.addView(errorText);
        Button retry = new Button(this);
        retry.setText("Qayta urinish");
        retry.setOnClickListener(v -> {
            if (web == null) { recreate(); return; }
            errorPanel.setVisibility(View.GONE);
            didFail = false;
            if (StaffOrigin.trusted(web.getUrl())) web.reload();
            else web.loadUrl(StaffOrigin.HOME);
        });
        errorPanel.addView(retry);
        root.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showError(String message) {
        didFail = true;
        if (progress != null) progress.setVisibility(View.GONE);
        errorText.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
        errorText.announceForAccessibility(message);
    }

    private int dp(int amount) {
        return Math.round(amount * getResources().getDisplayMetrics().density);
    }

    private final class StaffWebClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (!request.isForMainFrame()) return !StaffOrigin.trusted(url);
            if (StaffOrigin.trusted(url)) return false;
            StaffOrigin.External external = StaffOrigin.external(url, request.hasGesture());
            if (external != StaffOrigin.External.NONE) {
                try {
                    Intent open = new Intent(external == StaffOrigin.External.DIAL ?
                            Intent.ACTION_DIAL : Intent.ACTION_VIEW, request.getUrl());
                    if (external == StaffOrigin.External.MAP) open.addCategory(Intent.CATEGORY_BROWSABLE);
                    startActivity(open);
                } catch (ActivityNotFoundException unavailable) {
                    Toast.makeText(StaffActivity.this, "Mos ilova topilmadi.", Toast.LENGTH_SHORT).show();
                }
            }
            return true;
        }

        @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            if (!StaffOrigin.trusted(url)) {
                view.stopLoading();
                showError("Bu sahifani ilova ichida ochib bo‘lmaydi.");
                return;
            }
            didFail = false;
            errorPanel.setVisibility(View.GONE);
            progress.setVisibility(View.VISIBLE);
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (!didFail) progress.setVisibility(View.GONE);
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showError("Ulanish amalga oshmadi. Internetni tekshirib, qayta urining.");
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse error) {
            if (request.isForMainFrame() && error.getStatusCode() >= 500) {
                showError("Mazetto xizmati javob bermadi. Birozdan keyin qayta urining.");
            }
        }

        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (error.getUrl().equals(view.getUrl()) || error.getUrl().equals(view.getOriginalUrl())) {
                showError("Xavfsiz ulanish tasdiqlanmadi.");
            }
        }
    }

    private final class StaffChromeClient extends WebChromeClient {
        @Override public void onProgressChanged(WebView view, int value) {
            progress.setProgress(value);
            progress.setVisibility(value < 100 && !didFail ? View.VISIBLE : View.GONE);
        }

        @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (!StaffOrigin.trusted(origin) || !StaffOrigin.trusted(web.getUrl())) {
                callback.invoke(origin, false, false);
                return;
            }
            if (locationGranted()) {
                callback.invoke(origin, true, false);
                return;
            }
            if (locationCallback != null) {
                callback.invoke(origin, false, false);
                return;
            }
            locationCallback = callback;
            locationOrigin = origin;
            requestPermissions(new String[] {
                    Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION
            }, LOCATION_REQUEST);
        }

        @Override public void onGeolocationPermissionsHidePrompt() {
            resetLocation(false);
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams chooser) {
            String[] types = chooser.getAcceptTypes();
            boolean images = types != null && types.length > 0 &&
                    java.util.Arrays.stream(types).allMatch(type -> type.startsWith("image/"));
            if (!StaffOrigin.trusted(view.getUrl()) || !images || uploadCallback != null) {
                result.onReceiveValue(null);
                return true;
            }
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*");
            if (chooser.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            uploadCallback = result;
            try { startActivityForResult(intent, IMAGE_REQUEST); }
            catch (ActivityNotFoundException missingPicker) {
                uploadCallback = null;
                result.onReceiveValue(null);
            }
            return true;
        }
    }

    private boolean locationGranted() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void resetLocation(boolean granted) {
        GeolocationPermissions.Callback callback = locationCallback;
        String origin = locationOrigin;
        locationCallback = null;
        locationOrigin = null;
        if (callback != null) {
            callback.invoke(origin, granted && StaffOrigin.trusted(origin) &&
                    web != null && StaffOrigin.trusted(web.getUrl()), false);
        }
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == LOCATION_REQUEST) resetLocation(locationGranted());
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == IMAGE_REQUEST && uploadCallback != null) {
            ValueCallback<Uri[]> callback = uploadCallback;
            uploadCallback = null;
            Uri[] selected = FileChooserParamsCompat.parse(result, data);
            callback.onReceiveValue(web != null && StaffOrigin.trusted(web.getUrl()) ? selected : null);
        }
    }

    private static final class FileChooserParamsCompat {
        static Uri[] parse(int result, Intent data) {
            if (result != RESULT_OK || data == null) return null;
            if (data.getClipData() != null) {
                android.content.ClipData clip = data.getClipData();
                Uri[] items = new Uri[clip.getItemCount()];
                for (int i = 0; i < items.length; i++) {
                    items[i] = clip.getItemAt(i).getUri();
                    if (items[i] == null || !"content".equals(items[i].getScheme())) return null;
                }
                return items;
            }
            Uri item = data.getData();
            return item != null && "content".equals(item.getScheme()) ? new Uri[] { item } : null;
        }
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        if (web != null) web.saveState(out);
        super.onSaveInstanceState(out);
    }

    @Override protected void onPause() { if (web != null) web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        resetLocation(false);
        if (uploadCallback != null) {
            uploadCallback.onReceiveValue(null);
            uploadCallback = null;
        }
        if (web != null) {
            web.stopLoading();
            ((android.view.ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
