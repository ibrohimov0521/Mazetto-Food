package uz.mazettofood.staff;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Process;
import android.provider.DocumentsContract;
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
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

public final class StaffActivity extends Activity {
    private static final int LOCATION_REQUEST = 3101;
    private static final int DOCUMENT_REQUEST = 3102;
    private static final int SURFACE = Color.rgb(246, 248, 244);
    private static final int INK = Color.rgb(9, 61, 59);
    private static final int MUTED = Color.rgb(64, 90, 85);
    private static final int GOLD = Color.rgb(255, 216, 61);

    private WebView web;
    private ProgressBar progress;
    private ScrollView errorPanel;
    private TextView errorText;
    private ValueCallback<Uri[]> uploadCallback;
    private String[] uploadTypes;
    private boolean uploadMultiple;
    private boolean documentPickerOpen;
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
        progress.setProgressTintList(ColorStateList.valueOf(GOLD));
        progress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.rgb(222, 232, 226)));
        progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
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
        errorPanel = new ScrollView(this);
        errorPanel.setFillViewport(true);
        errorPanel.setBackgroundColor(SURFACE);
        errorPanel.setClickable(true);
        errorPanel.setVisibility(View.GONE);

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER);
        content.setPadding(dp(24), dp(28), dp(24), dp(28));
        ImageView mark = new ImageView(this);
        mark.setImageResource(getApplicationInfo().icon);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams markSize = new LinearLayout.LayoutParams(dp(56), dp(56));
        markSize.bottomMargin = dp(12);
        content.addView(mark, markSize);

        TextView brand = new TextView(this);
        brand.setText("MAZETTO STAFF");
        brand.setTextSize(13);
        brand.setTypeface(Typeface.DEFAULT_BOLD);
        brand.setTextColor(MUTED);
        brand.setGravity(Gravity.CENTER);
        content.addView(brand);

        TextView title = new TextView(this);
        title.setText("Panel ochilmadi");
        title.setTextSize(26);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(INK);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(8), 0, 0);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        content.addView(title);

        errorText = new TextView(this);
        errorText.setTextColor(MUTED);
        errorText.setGravity(Gravity.CENTER);
        errorText.setTextSize(16);
        errorText.setPadding(0, dp(8), 0, dp(20));
        errorText.setMaxWidth(dp(340));
        content.addView(errorText);

        Button retry = new Button(this);
        retry.setText("Qayta urinish");
        retry.setAllCaps(false);
        retry.setTypeface(Typeface.DEFAULT_BOLD);
        retry.setTextColor(INK);
        retry.setMinHeight(dp(48));
        retry.setPadding(dp(24), dp(8), dp(24), dp(8));
        GradientDrawable fill = new GradientDrawable();
        fill.setColor(GOLD);
        fill.setCornerRadius(dp(24));
        retry.setBackground(new RippleDrawable(ColorStateList.valueOf(Color.argb(30, 9, 61, 59)), fill, null));
        retry.setOnClickListener(v -> {
            if (web == null) { recreate(); return; }
            hideError();
            didFail = false;
            if (StaffOrigin.trusted(web.getUrl())) web.reload();
            else web.loadUrl(StaffOrigin.HOME);
        });
        content.addView(retry);
        errorPanel.addView(content, new ScrollView.LayoutParams(-1, -2));
        root.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));
    }

    private void hideError() {
        errorPanel.setVisibility(View.GONE);
        if (web != null) web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    private void showError(String message) {
        didFail = true;
        if (progress != null) progress.setVisibility(View.GONE);
        errorText.setText(message);
        if (web != null) web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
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
            finishUpload(null);
            if (!StaffOrigin.trusted(url)) {
                view.stopLoading();
                showError("Bu sahifani ilova ichida ochib bo‘lmaydi.");
                return;
            }
            didFail = false;
            hideError();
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
            String[] types = StaffUploadTypes.allowed(chooser.getAcceptTypes());
            int mode = chooser.getMode();
            if (view != web || !StaffOrigin.trusted(view.getUrl()) || types.length == 0 ||
                    documentPickerOpen || (mode != FileChooserParams.MODE_OPEN &&
                    mode != FileChooserParams.MODE_OPEN_MULTIPLE)) {
                result.onReceiveValue(null);
                return true;
            }
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setType(StaffUploadTypes.pickerType(types));
            if (types.length > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types);
            uploadMultiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
            if (uploadMultiple) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            uploadTypes = types;
            uploadCallback = result;
            documentPickerOpen = true;
            try { startActivityForResult(intent, DOCUMENT_REQUEST); }
            catch (ActivityNotFoundException | SecurityException unavailable) {
                documentPickerOpen = false;
                finishUpload(null);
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
        if (request != DOCUMENT_REQUEST) return;
        documentPickerOpen = false;
        if (uploadCallback == null) return;
        Uri[] selected = null;
        if (result == RESULT_OK && data != null && web != null &&
                StaffOrigin.trusted(web.getUrl())) {
            selected = validatedDocuments(data);
        }
        finishUpload(selected);
    }

    private void finishUpload(Uri[] selected) {
        ValueCallback<Uri[]> callback = uploadCallback;
        uploadCallback = null;
        uploadTypes = null;
        uploadMultiple = false;
        if (callback != null) callback.onReceiveValue(selected);
    }

    private Uri[] validatedDocuments(Intent data) {
        android.content.ClipData clip = data.getClipData();
        int count = clip == null ? 1 : clip.getItemCount();
        if (count == 0 || (!uploadMultiple && count != 1)) return null;
        Uri[] uris = new Uri[count];
        for (int i = 0; i < count; i++) {
            Uri uri = clip == null ? data.getData() : clip.getItemAt(i).getUri();
            if (uri == null || !"content".equals(uri.getScheme()) || uri.getAuthority() == null) return null;
            try {
                if (!DocumentsContract.isDocumentUri(this, uri) ||
                        checkUriPermission(uri, Process.myPid(), Process.myUid(),
                                Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return null;
                if (!StaffUploadTypes.matches(uploadTypes, getContentResolver().getType(uri))) return null;
            } catch (RuntimeException unavailable) {
                return null;
            }
            uris[i] = uri;
        }
        return uris;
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
        finishUpload(null);
        if (web != null) {
            web.stopLoading();
            ((android.view.ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
