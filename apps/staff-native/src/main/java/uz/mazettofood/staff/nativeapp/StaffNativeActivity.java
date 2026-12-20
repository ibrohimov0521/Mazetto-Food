package uz.mazettofood.staff.nativeapp;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.app.AlertDialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.util.Patterns;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Native read-only pilot. Staff actions, navigation and money remain in the established panels. */
public final class StaffNativeActivity extends Activity {
    private static final int BG = 0xfff3f7f3, GREEN = 0xff113e37, MUTED = 0xff4c6860,
            WHITE = Color.WHITE, EDGE = 0xffc8dbd0, SUN = 0xffffda38, PALE = 0xffe6f0e9,
            RED = 0xff8a281c;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private NativeStaffApi api;
    private static final int GPS_PERMISSION = 3201, NOTIFICATION_PERMISSION = 3202;
    private final Handler gpsUi = new Handler(Looper.getMainLooper());
    private ImageButton gpsButton;
    private FrameLayout routeCard;
    private LinearLayout listPane;
    private TextView routeAddress, routeFallback;
    private boolean routesExpanded = true;
    private TextView routeTitle, routeEta, routeManeuver;
    private NativeRoadPreview routeOutline;
    private ImageButton routeNavigate;
    private String routeDestination;
    private String routeOrderId = "";
    private String routePlanLabel;
    private NativeRoadPreview.Preview routeData;
    private boolean foreground, routeReading, gpsProbeRunning, gpsDisclosureOpen, continueGpsPermission;
    private boolean gpsPromptedThisVisit, gpsPermissionPending;
    private long nextGpsProbe;
    private AlertDialog gpsDisclosure;
    private long nextRouteRead;
    private final Runnable gpsStatusTick = new Runnable() {
        @Override public void run() {
            if (gpsButton != null) {
                String label = "GPS · " + CourierGpsService.status();
                if (!label.contentEquals(gpsButton.getContentDescription())) gpsButton.setContentDescription(label);
                gpsButton.setSelected(CourierGpsService.running());
                gpsButton.setColorFilter(CourierGpsService.running() ? GREEN : MUTED);
            }
            updateRoadPreview();
            maybeStartCourierGps();
            gpsUi.postDelayed(this, 1500);
        }
    };
    private JSONObject user;
    private StaffCards.Screen selected;
    private List<StaffCards.Screen> screens = new ArrayList<>();
    private LinearLayout root;
    private TextView notice;
    private Button refresh, previous, next;
    private Rows rows;
    private EditText email, password;
    private boolean busy, destroyed;
    private int offset;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        api = NativeStaffApi.shared(this);
        CourierGpsService.restorePause(this);
        showLoading();
        restore();
    }

    private void showLoading() {
        base();
        heading(root, "Mazetto Staff", 28);
        notice = text("Sessiya tekshirilmoqda…", 15, MUTED);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(notice);
    }
    private void restore() {
        if (busy) return;
        busy = true;
        worker.execute(() -> {
            try {
                JSONObject account = api.restore();
                finishOnUi(() -> { if (account == null) showLogin(""); else showHome(account); });
            } catch (Exception e) {
                finishOnUi(() -> {
                    showLoading();
                    notice.setText(error(e));
                    root.addView(button("Qayta urinish", true, v -> restore()));
                });
            }
        });
    }

    private void showLogin(String message) {
        CourierGpsService.stop(this);
        clearRoadPreview();
        if (gpsDisclosure != null) gpsDisclosure.dismiss();
        gpsButton = null;
        gpsPromptedThisVisit = false;
        user = null; selected = null; screens = new ArrayList<>(); rows = null;
        base();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, -1));
        LinearLayout content = vertical();
        scroll.addView(content);
        content.setPadding(dp(4), dp(22), dp(4), dp(16));
        TextView badge = text("MAZETTO FOOD", 13, GREEN);
        badge.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        content.addView(badge);
        heading(content, "Mazetto Staff", 32);
        content.addView(text("Xodimlar uchun yangi Android ilova", 16, MUTED));
        LinearLayout form = vertical();
        form.setPadding(dp(16), dp(12), dp(16), dp(14));
        form.setBackground(shape(WHITE, EDGE, 18));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(22);
        content.addView(form, params);
        heading(form, "Hisobga kirish", 22);
        email = field(form, "Ish emailingiz", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        email.setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS);
        password = field(form, "Parol", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
        notice = text(message, 14, MUTED);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        form.addView(notice);
        Button login = button("Kirish", true, null);
        login.setOnClickListener(v -> login(login));
        form.addView(login, spaceAbove(6));
        content.addView(text("Sinov versiyasi · faqat ko‘rish", 13, MUTED), spaceAbove(16));
    }

    private void login(Button button) {
        if (busy) return;
        String id = email.getText().toString().trim();
        String secret = password.getText().toString();
        if (id.length() > 254 || !Patterns.EMAIL_ADDRESS.matcher(id).matches()) {
            errorText("Ish emailingizni to‘g‘ri kiriting."); return;
        }
        if (secret.isEmpty() || secret.length() > 4096) {
            errorText("Parolni kiriting."); return;
        }
        hideKeyboard();
        busy = true; button.setEnabled(false);
        notice.setTextColor(MUTED); notice.setText("Kirilmoqda…");
        password.setText("");
        worker.execute(() -> {
            try {
                JSONObject account = api.login(id, secret);
                finishOnUi(() -> showHome(account));
            } catch (Exception e) {
                finishOnUi(() -> { button.setEnabled(true); errorText(error(e)); });
            }
        });
    }

    private void showHome(JSONObject account) {
        user = account;
        screens = new ArrayList<>();
        for (StaffCards.Screen screen : StaffCards.available(account))
            if (screen == StaffCards.Screen.COURIER) screens.add(screen);
        selected = screens.isEmpty() ? null : screens.get(0);
        String previousScreen = getPreferences(MODE_PRIVATE).getString("selected_workspace", "");
        for (StaffCards.Screen screen : screens) if (screen.name().equals(previousScreen)) selected = screen;
        offset = 0;
        buildHome();
        if (selected != null) refresh(false);
        maybeStartCourierGps();
    }
    private void buildHome() {
        clearRoadPreview();
        base();
        LinearLayout top = horizontal();
        boolean courier = selected == StaffCards.Screen.COURIER && canShareGps();
        TextView h = text(courier ? "Yetkazish" : selected == null ? "Mazetto Staff" : selected.label, 20, GREEN);
        h.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        top.addView(h, new LinearLayout.LayoutParams(0, -2, 1));
        if (courier) {
            gpsButton = iconButton("gps", "GPS · " + CourierGpsService.status(), v -> confirmGps());
            top.addView(gpsButton, iconSize());
        } else gpsButton = null;
        top.addView(iconButton("profile", "Profil va ish bo‘limlari", v -> showWorkspaceMenu()), iconSize());
        root.addView(top);
        if (screens.isEmpty()) {
            notice = text("Bu hisobga ish bo‘limlari ochilmagan.", 16, GREEN);
            root.addView(notice, spaceAbove(12)); return;
        }
        if (courier) {
            routeCard = new FrameLayout(this);
            routeCard.setBackgroundColor(PALE);
            routeCard.setClipToOutline(true);
            routeFallback = text("Marshrut ma’lumoti kutilmoqda", 15, MUTED);
            routeFallback.setGravity(android.view.Gravity.CENTER);
            FrameLayout.LayoutParams fallback = new FrameLayout.LayoutParams(-1, -1);
            fallback.bottomMargin = dp(106);
            routeCard.addView(routeFallback, fallback);
            routeOutline = new NativeRoadPreview(this);
            FrameLayout.LayoutParams road = new FrameLayout.LayoutParams(-1, -1);
            road.bottomMargin = dp(106);
            routeCard.addView(routeOutline, road);

            LinearLayout sheet = vertical();
            sheet.setPadding(dp(14), dp(9), dp(14), dp(9));
            sheet.setBackground(shape(WHITE, WHITE, 15));
            sheet.setElevation(dp(2));
            routeTitle = text("", 17, GREEN);
            routeTitle.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            sheet.addView(routeTitle);
            routeEta = text("", 14, MUTED);
            sheet.addView(routeEta, spaceAbove(4));
            routeManeuver = text("", 14, GREEN);
            routeManeuver.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            routeManeuver.setVisibility(View.GONE);
            sheet.addView(routeManeuver, spaceAbove(4));
            routeAddress = text("", 14, GREEN);
            routeAddress.setMaxLines(2);
            sheet.addView(routeAddress, spaceAbove(4));
            routeNavigate = iconButton("navigate", "Xarita ilovasida ochish", v -> openNavigation());
            routeNavigate.setVisibility(View.GONE);
            FrameLayout.LayoutParams navAction = new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.END | Gravity.TOP);
            navAction.setMargins(0, dp(6), dp(8), 0);
            routeCard.addView(routeNavigate, navAction);
            ImageButton recenter = iconButton("gps", "Marshrutni markazga qaytarish", v -> routeOutline.recenter());
            FrameLayout.LayoutParams recenterParams = new FrameLayout.LayoutParams(dp(46), dp(46),
                    Gravity.TOP | Gravity.END);
            recenterParams.setMargins(0, dp(60), dp(10), 0);
            routeCard.addView(recenter, recenterParams);
            ImageButton orderList = iconButton("back", "Buyurtmalar ro‘yxati", v -> {
                routesExpanded = false; showCourierPane();
            });
            FrameLayout.LayoutParams listAction = new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.START | Gravity.TOP);
            listAction.setMargins(dp(8), dp(6), 0, 0);
            routeCard.addView(orderList, listAction);
            FrameLayout.LayoutParams dock = new FrameLayout.LayoutParams(-1, -2, android.view.Gravity.BOTTOM);
            dock.setMargins(dp(8), 0, dp(8), dp(8));
            routeCard.addView(sheet, dock);
            sheet.addOnLayoutChangeListener((view, left, topEdge, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                int inset = bottom - topEdge + dp(12);
                if (road.bottomMargin != inset) {
                    road.bottomMargin = inset; fallback.bottomMargin = inset;
                    if (routeOutline != null && routeOutline.getParent() == view.getParent())
                        routeOutline.setLayoutParams(road);
                    if (routeFallback != null && routeFallback.getParent() == view.getParent())
                        routeFallback.setLayoutParams(fallback);
                }
            });
            routeCard.setVisibility(View.GONE);
            root.addView(routeCard, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        listPane = vertical();
        root.addView(listPane, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout controls = horizontal();
        refresh = button("Yangilash", false, v -> refresh(false));
        compactControl(refresh, "refresh", "Yangilash");
        previous = button("Oldingi", false, v -> { if (offset >= 25) { offset -= 25; refresh(true); } });
        next = button("Keyingi", false, v -> { if (offset < 975) { offset += 25; refresh(true); } });
        compactControl(previous, "back", "Oldingi sahifa");
        compactControl(next, "next", "Keyingi sahifa");
        previous.setEnabled(false); next.setEnabled(false);
        controls.addView(refresh, iconSize());
        if (selected != StaffCards.Screen.KITCHEN) {
            controls.addView(previous, iconSize());
            controls.addView(next, iconSize());
        }
        listPane.addView(controls, spaceAbove(8));
        notice = text("", 13, MUTED);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        listPane.addView(notice, spaceAbove(6));
        ListView list = new ListView(this);
        list.setDivider(null);
        list.setClipToPadding(false);
        list.setPadding(0, dp(6), 0, dp(8));
        rows = new Rows();
        list.setAdapter(rows);
        if (selected == StaffCards.Screen.COURIER && canShareGps()) {
            list.setOnItemClickListener((parent, view, position, id) -> {
                StaffCards.Row row = (StaffCards.Row) rows.getItem(position);
                if (isOwnDelivery(row)) { routesExpanded = true; setRoadOrder(row); }
            });
        }
        listPane.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    private void showWorkspaceMenu() {
        if (busy || user == null) return;
        String[] choices = new String[screens.size() + 1];
        for (int i = 0; i < screens.size(); i++) choices[i] = screens.get(i).label;
        choices[screens.size()] = "Hisobdan chiqish";
        new AlertDialog.Builder(this).setTitle("Ish bo‘limlari").setItems(choices, (dialog, which) -> {
            if (which == screens.size()) { askLogout(); return; }
            StaffCards.Screen screen = screens.get(which);
            if (selected == screen) return;
            selected = screen;
            getPreferences(MODE_PRIVATE).edit().putString("selected_workspace", screen.name()).apply();
            offset = 0; buildHome(); refresh(false);
        }).show();
    }

    private void refresh(boolean changingPage) {
        if (busy || selected == null) return;
        final StaffCards.Screen screen = selected;
        final int requested = offset;
        if (changingPage) rows.replace(new ArrayList<>());
        busy = true; setControls(false, false);
        notice.setTextColor(MUTED); notice.setText("Yangilanmoqda…");
        worker.execute(() -> {
            try {
                final String endpoint = screen == StaffCards.Screen.KITCHEN
                        ? screen.endpoint : screen.endpoint.replace("offset=0", "offset=" + requested);
                List<StaffCards.Row> data = StaffCards.parse(screen, api.get(endpoint));
                finishOnUi(() -> {
                    rows.replace(data);
                    selectRoadPreview(data);
                    notice.setText(data.isEmpty() ? "Buyurtma yoki smena topilmadi."
                            : "Yangilandi · " + StaffCards.TIME.format(Instant.now()));
                    setControls(true, data.size() == 25);
                });
            } catch (Exception e) {
                finishOnUi(() -> {
                    if (e instanceof NativeStaffApi.NativeApiException
                            && ((NativeStaffApi.NativeApiException) e).status == 401) {
                        showLogin("Sessiya tugadi. Qayta kiring."); return;
                    }
                    if (e instanceof NativeStaffApi.NativeApiException
                            && ((NativeStaffApi.NativeApiException) e).status == 403) {
                        rows.replace(new ArrayList<>());
                        setRoadOrder(null);
                    }
                    String message = error(e);
                    errorText(rows.getCount() == 0 ? message : message + " Ro‘yxat yangilanmagan.");
                    setControls(true, false);
                });
            }
        });
    }
    private void setControls(boolean enabled, boolean canNext) {
        refresh.setEnabled(enabled);
        previous.setEnabled(enabled && offset >= 25);
        next.setEnabled(enabled && canNext && offset < 975);
    }

    private void clearRoadPreview() {
        routeOrderId = "";
        routeData = null;
        routeCard = null;
        routeAddress = null;
        routeFallback = null;
        routeEta = null;
        routeTitle = null;
        routeOutline = null;
        routeNavigate = null;
        routeDestination = null;
        nextRouteRead = 0;
    }

    private boolean isOwnDelivery(StaffCards.Row row) {
        if (user == null || row == null) return false;
        String courierId = user.optString("employeeId");
        return !courierId.isEmpty() && courierId.equals(row.courierId) && !row.activeDeliveryId.isEmpty();
    }
    private void selectRoadPreview(List<StaffCards.Row> data) {
        if (routeCard == null || user == null) return;
        StaffCards.Row first = null;
        for (StaffCards.Row row : data) {
            if (!isOwnDelivery(row)) continue;
            if (row.activeDeliveryId.equals(routeOrderId)) { setRoadOrder(row); return; }
            if (first == null) first = row;
        }
        setRoadOrder(first);
    }

    private void setRoadOrder(StaffCards.Row row) {
        if (routeCard == null) return;
        String next = row == null ? "" : row.activeDeliveryId;
        if (!routeOrderId.equals(next)) {
            routeData = null;
            routeDestination = null;
            routeOrderId = next;
            nextRouteRead = 0;
        }
        showCourierPane();
        if (row != null) {
            routeTitle.setText("Yo‘ldagi buyurtma · " + row.title);
            routeAddress.setText(row.detail.split("\\n", 2)[0]);
        }
        updateRoadPreview();
    }

    private void showCourierPane() {
        if (routeCard == null || listPane == null) return;
        boolean showRoute = routesExpanded && !routeOrderId.isEmpty();
        routeCard.setVisibility(showRoute ? View.VISIBLE : View.GONE);
        listPane.setVisibility(showRoute ? View.GONE : View.VISIBLE);
        if (notice != null && showRoute) {
            // The route card has its own empty-state text and ETA.
            notice.setText("");
        }
    }

    private void updateRoadPreview() {
        if (!foreground || routeCard == null || routeOrderId.isEmpty()) return;
        if (routeData != null && routeData.expiresAt <= System.currentTimeMillis()) {
            routeData = null;
            routeDestination = null;
        }
        routeOutline.show(routeData);
        routeFallback.setVisibility(routeData == null ? View.VISIBLE : View.GONE);
        routeNavigate.setVisibility(routeDestination == null ? View.GONE : View.VISIBLE);
        routeEta.setText(routeData == null ? "Yetib borish vaqti hozircha aniqlanmagan" : "Keyingi manzil · taxminan " + routeData.minutes + " daqiqa");
        routeAddress.setVisibility(routePlanLabel != null && routeData != null ? View.VISIBLE : View.GONE);
        if (routePlanLabel != null && routeData != null) routeAddress.setText(routePlanLabel);
        String maneuver = routeData == null ? null : routeData.nextManeuver;
        routeManeuver.setText(maneuver == null ? "" : maneuver);
        routeManeuver.setVisibility(maneuver == null ? View.GONE : View.VISIBLE);
        long now = android.os.SystemClock.elapsedRealtime();
        if (busy || routeReading || now < nextRouteRead) return;
        final String id = routeOrderId;
        final FrameLayout identity = routeCard;
        final List<StaffCards.Row> visibleAssignments = rows == null ? new ArrayList<>() : new ArrayList<>(rows.values);
        routeReading = true;
        nextRouteRead = now + 15000;
        worker.execute(() -> {
            NativeRoadPreview.Preview result = null;
            String destination = null;
            String label = null;
            boolean ended = false;
            try {
                Object data = api.get("/courier/navigation/plan");
                result = NativeRoadPreview.readPlan(data, System.currentTimeMillis());
                destination = result == null ? null : NativeRoadPreview.planDestination(data);
                JSONObject first = NativeRoadPreview.nextStop(data);
                if (first != null && result != null) {
                    org.json.JSONArray stops = ((JSONObject)data).optJSONArray("stops");
                    String firstId = first.optString("orderId");
                    label = stops.length() + " ta manzil";
                    for (StaffCards.Row row : visibleAssignments) {
                        if (firstId.equals(row.activeDeliveryId)) {
                            label += " · Keyingi: " + row.title;
                            break;
                        }
                    }
                }
                ended = data instanceof JSONObject && "empty".equals(((JSONObject)data).optString("status"));
            } catch (Exception unavailable) { /* Do not present a stale or direct route as the multi-stop plan. */ }
            final NativeRoadPreview.Preview estimate = result;
            final String target = destination, summary = label;
            final boolean deliveryEnded = ended;
            runOnUiThread(() -> {
                routeReading = false;
                if (destroyed || !foreground || routeCard != identity || !routeOrderId.equals(id)) return;
                if (deliveryEnded) {
                    setRoadOrder(null);
                    refresh(false);
                    return;
                }
                routeTitle.setText("Yetkazish marshruti");
                routeData = estimate;
                routeDestination = target;
                routePlanLabel = summary;
                updateRoadPreview();
            });
        });
    }

    private void openNavigation() {
        final String target = routeDestination, order = routeOrderId;
        if (target == null || !foreground || !canShareGps()) return;
        new AlertDialog.Builder(this).setTitle("Xarita ilovasida ochish?")
                .setMessage("Tanlangan xarita ilovasiga faqat yetkazish nuqtasi uzatiladi.")
                .setNegativeButton("Bekor qilish", null)
                .setPositiveButton("Xaritani tanlash", (dialog, which) -> {
                    if (!foreground || !order.equals(routeOrderId) || !target.equals(routeDestination)) return;
                    try {
                        startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW, Uri.parse(target)), "Xarita ilovasi"));
                    } catch (ActivityNotFoundException unavailable) {
                        errorText("Telefoningizda xarita ilovasi topilmadi.");
                    }
                }).show();
    }

    private boolean canShareGps() {
        if (user == null) return false;
        org.json.JSONArray permissions = user.optJSONArray("permissions");
        if (permissions == null) return false;
        for (int i = 0; i < permissions.length(); i++)
            if ("COURIER_DELIVERY_UPDATE".equals(permissions.optString(i))) return true;
        return false;
    }

    private boolean gpsConsent() { return getPreferences(MODE_PRIVATE).getBoolean("courier_gps_disclosed", false); }

    private void maybeStartCourierGps() {
        if (!foreground || !canShareGps() || destroyed) return;
        if (!gpsConsent() || !CourierGpsService.permission(this)) {
            if (!gpsPromptedThisVisit && !gpsPermissionPending && !gpsDisclosureOpen) {
                gpsPromptedThisVisit = true;
                if (!gpsConsent()) discloseGps();
                else requestGps();
            }
            return;
        }
        if (CourierGpsService.manuallyPaused() || CourierGpsService.running() || gpsProbeRunning
                || !CourierGpsService.permission(this) || !CourierGpsService.notifications(this)) return;
        final long now = android.os.SystemClock.elapsedRealtime();
        if (now < nextGpsProbe) return;
        nextGpsProbe = now + 12_000;
        final JSONObject account = user;
        gpsProbeRunning = true;
        worker.execute(() -> {
            boolean eligible = false;
            try {
                Object shift = api.get("/cash-register/courier-shift");
                eligible = shift instanceof JSONObject && "OPEN".equals(((JSONObject) shift).optString("status"));
            } catch (Exception ignored) { /* Do not collect GPS until eligibility is confirmed. */ }
            final boolean start = eligible;
            runOnUiThread(() -> {
                gpsProbeRunning = false;
                if (!start || destroyed || !foreground || user != account || !canShareGps() || !gpsConsent()
                        || CourierGpsService.manuallyPaused() || CourierGpsService.running()
                        || !CourierGpsService.permission(this) || !CourierGpsService.notifications(this)) return;
                try { startForegroundService(new Intent(this, CourierGpsService.class)); }
                catch (RuntimeException denied) { if (notice != null) errorText("GPS boshlanmadi. Qayta urinib ko‘ring."); }
            });
        });
    }

    private void confirmGps() {
        if (!foreground || !canShareGps() || selected != StaffCards.Screen.COURIER) return;
        if (CourierGpsService.running()) {
            CourierGpsService.pause(this);
            return;
        }
        CourierGpsService.resumeByUser(this);
        if (gpsConsent()) requestGps();
        else discloseGps();
    }

    private void discloseGps() {
        if (!canShareGps() || !foreground || gpsDisclosureOpen) return;
        gpsDisclosureOpen = true;
        gpsDisclosure = new AlertDialog.Builder(this).setTitle("Yetkazish uchun GPS")
                .setMessage("Faol yetkazish paytida mijoz sizning joylashuvingizni ko‘radi. GPS ekran qulflanganda ham ishlaydi; yetkazish tugasa yoki bildirishnomadan to‘xtatsangiz, ulashish yakunlanadi. Smenadan tashqari joylashuv yuborilmaydi.")
                .setNegativeButton("Hozir emas", null)
                .setPositiveButton("Davom etish", (dialog, which) -> {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("courier_gps_disclosed", true).apply();
                    CourierGpsService.resumeByUser(this);
                    gpsUi.post(this::requestGps);
                }).create();
        gpsDisclosure.setOnDismissListener(dialog -> { gpsDisclosureOpen = false; gpsDisclosure = null; });
        gpsDisclosure.show();
    }

    private void requestGps() {
        if (!canShareGps() || !foreground || !gpsConsent() || gpsPermissionPending || gpsDisclosureOpen) return;
        if (!CourierGpsService.permission(this)) {
            boolean previouslyRequested = getPreferences(MODE_PRIVATE).getBoolean("courier_gps_system_asked", false);
            if (previouslyRequested && !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) {
                showGpsSettings();
                return;
            }
            getPreferences(MODE_PRIVATE).edit().putBoolean("courier_gps_system_asked", true).apply();
            gpsPermissionPending = true;
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, GPS_PERMISSION);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            gpsPermissionPending = true;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION);
            return;
        }
        if (!CourierGpsService.notifications(this)) { errorText("Telefon sozlamasidan GPS bildirishnomasini yoqing."); return; }
        nextGpsProbe = 0;
        maybeStartCourierGps();
    }
    private void showGpsSettings() {
        if (gpsDisclosureOpen || !foreground || !canShareGps()) return;
        gpsDisclosureOpen = true;
        gpsDisclosure = new AlertDialog.Builder(this).setTitle("Aniq joylashuvga ruxsat kerak")
                .setMessage("Yetkazish navigatsiyasi uchun Sozlamalar → Ruxsatlar → Joylashuv bo‘limidan aniq joylashuvni yoqing.")
                .setNegativeButton("Hozir emas", null)
                .setPositiveButton("Sozlamalarni ochish", (dialog, which) -> {
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", getPackageName(), null)));
                    } catch (ActivityNotFoundException unavailable) {
                        errorText("Telefon sozlamalaridan joylashuvga ruxsat bering.");
                    }
                }).create();
        gpsDisclosure.setOnDismissListener(dialog -> { gpsDisclosureOpen = false; gpsDisclosure = null; });
        gpsDisclosure.show();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(request, permissions, result);
        if (request != GPS_PERMISSION && request != NOTIFICATION_PERMISSION) return;
        gpsPermissionPending = false;
        if (result.length == 0 || (request == GPS_PERMISSION && !CourierGpsService.permission(this))
                || (request == NOTIFICATION_PERMISSION && result[0] != PackageManager.PERMISSION_GRANTED)) {
            if (notice != null) errorText("Aniq joylashuv va bildirishnomaga ruxsat kerak.");
            return;
        }
        if (foreground) requestGps();
        else continueGpsPermission = true;
    }
    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        if (continueGpsPermission) { continueGpsPermission = false; requestGps(); }
        nextRouteRead = 0;
        gpsUi.removeCallbacks(gpsStatusTick);
        gpsUi.post(gpsStatusTick);
    }
    @Override protected void onStop() {
        super.onStop();
        if (!gpsPermissionPending) gpsPromptedThisVisit = false;
    }

    @Override protected void onPause() {
        foreground = false;
        routeData = null;
        routeDestination = null;
        if (routeNavigate != null) routeNavigate.setVisibility(View.GONE);
        if (routeOutline != null) routeOutline.show(null);
        gpsUi.removeCallbacks(gpsStatusTick);
        super.onPause();
    }

    private void askLogout() {
        if (busy || user == null) return;
        new AlertDialog.Builder(this).setTitle("Hisobdan chiqish")
                .setMessage("Chiqqaningizdan keyin shu hisob bilan boshqa qurilmadan kirish mumkin.")
                .setNegativeButton("Qolish", null)
                .setPositiveButton("Chiqish", (dialog, which) -> logout()).show();
    }
    private void logout() {
        if (busy) return;
        busy = true;
        CourierGpsService.stop(this);
        notice.setTextColor(MUTED); notice.setText("Chiqilmoqda…");
        worker.execute(() -> {
            try { api.logout(); finishOnUi(() -> showLogin("Hisobdan chiqildi.")); }
            catch (Exception e) { finishOnUi(() -> errorText("Chiqish tasdiqlanmadi. Internetni tekshirib, yana urining.")); }
        });
    }
    private static String error(Exception e) {
        if (e instanceof NativeStaffApi.NativeApiException) {
            NativeStaffApi.NativeApiException a = (NativeStaffApi.NativeApiException) e;
            if ("NAVIGATION_PILOT_REQUIRED".equals(a.code)) return "Bu APK faqat belgilangan sinov kuryeri uchun.";
            if (a.status == 409 && "STAFF_SESSION_ALREADY_ACTIVE".equals(a.code))
                return "Hisob boshqa qurilmada ochiq. Avval o‘sha qurilmadan chiqing.";
            if (a.status == 401) return "Email yoki parolni tekshiring.";
            if (a.status == 403) return "Bu bo‘lim uchun ruxsat yo‘q.";
            if (a.status == 429) return "Urinishlar ko‘paydi. Birozdan keyin qayta urining.";
        }
        return "Ma’lumot olinmadi. Internetni tekshirib, yana urining.";
    }
    private void errorText(String value) { notice.setTextColor(RED); notice.setText(value); }
    private void finishOnUi(Runnable action) {
        runOnUiThread(() -> { if (destroyed || isFinishing()) return; busy = false; action.run(); });
    }
    @Override protected void onDestroy() { destroyed = true; worker.shutdownNow(); super.onDestroy(); }

    private void base() {
        root = vertical();
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((v, i) -> {
            v.setPadding(dp(16) + i.getSystemWindowInsetLeft(), dp(10) + i.getSystemWindowInsetTop(),
                    dp(16) + i.getSystemWindowInsetRight(), dp(6) + i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
        root.requestApplyInsets();
    }
    private EditText field(LinearLayout into, String hint, int type) {
        TextView label = text(hint, 14, GREEN);
        int id = View.generateViewId(); label.setLabelFor(id);
        into.addView(label, spaceAbove(10));
        EditText field = new EditText(this);
        field.setId(id); field.setSingleLine(true); field.setTextSize(17);
        field.setInputType(type); field.setTextColor(GREEN); field.setHintTextColor(MUTED);
        field.setBackground(shape(BG, EDGE, 10)); field.setMinHeight(dp(50));
        field.setPadding(dp(12), 0, dp(12), 0);
        into.addView(field, spaceAbove(4));
        return field;
    }
    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused != null) ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE))
                .hideSoftInputFromWindow(focused.getWindowToken(), 0);
    }
    private LinearLayout vertical() { LinearLayout l = new LinearLayout(this); l.setOrientation(1); return l; }
    private LinearLayout horizontal() { LinearLayout l = new LinearLayout(this); l.setGravity(Gravity.CENTER_VERTICAL); return l; }
    private LinearLayout.LayoutParams spaceAbove(int n) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2); p.topMargin = dp(n); return p;
    }
    private TextView text(String value, int sp, int color) {
        TextView t = new TextView(this); t.setText(value); t.setTextSize(sp); t.setTextColor(color); return t;
    }
    private void heading(LinearLayout into, String value, int sp) {
        TextView t = text(value, sp, GREEN); t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        into.addView(t, spaceAbove(6));
    }
    private Button button(String label, boolean main, View.OnClickListener action) {
        Button b = new Button(this); b.setText(label); b.setTextSize(14); b.setAllCaps(false); b.setMinHeight(dp(48));
        b.setPadding(dp(7), dp(5), dp(7), dp(5));
        b.setTextColor(new ColorStateList(new int[][]{new int[]{-android.R.attr.state_enabled}, new int[]{}},
                new int[]{0xff71867e, GREEN}));
        b.setStateListAnimator(null);
        b.setBackground(actionBackground(main));
        b.setOnClickListener(action); return b;
    }
    private Drawable actionBackground(boolean main) {
        int fill = main ? SUN : PALE;
        int rim = main ? 0xffd7ac26 : 0xffb8cdc5;
        int pressed = main ? 0xffecc32f : 0xffd1e1d8;
        StateListDrawable state = new StateListDrawable();
        state.addState(new int[]{-android.R.attr.state_enabled}, shape(BG, EDGE, 12));
        state.addState(new int[]{android.R.attr.state_pressed}, new LayerDrawable(new Drawable[]{
                shape(rim, rim, 12), new InsetDrawable(shape(pressed, rim, 12), 0, dp(1), 0, 0)
        }));
        state.addState(new int[]{android.R.attr.state_focused}, shape(fill, GREEN, 12));
        state.addState(new int[]{}, new LayerDrawable(new Drawable[]{
                shape(rim, rim, 12), new InsetDrawable(shape(fill, main ? fill : EDGE, 12), 0, 0, 0, dp(1))
        }));
        return state;
    }
    private LinearLayout.LayoutParams iconSize() { return new LinearLayout.LayoutParams(dp(48), dp(48)); }
    private void compactControl(Button b, String key, String label) {
        b.setText(""); b.setMinWidth(dp(48)); b.setPadding(dp(13), 0, dp(13), 0);
        Drawable glyph = new StaffGlyph(key); glyph.setBounds(0, 0, dp(21), dp(21));
        b.setCompoundDrawables(glyph, null, null, null);
        b.setBackground(null);
        b.setContentDescription(label);
        b.setTooltipText(label);
    }
    private ImageButton iconButton(String key, String label, View.OnClickListener action) {
        ImageButton b = new ImageButton(this);
        b.setImageDrawable(new StaffGlyph(key));
        b.setScaleType(android.widget.ImageView.ScaleType.CENTER);
        b.setBackground(null);
        b.setPadding(0, 0, 0, 0);
        b.setContentDescription(label);
        b.setTooltipText(label);
        b.setOnClickListener(action);
        return b;
    }
    private final class StaffGlyph extends Drawable {
        final String icon;
        private boolean pressed;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        StaffGlyph(String key) {
            icon = key; paint.setColor(GREEN); paint.setStrokeWidth(1.8f); paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND); paint.setStrokeJoin(Paint.Join.ROUND);
        }
        @Override public boolean isStateful() { return true; }
        @Override protected boolean onStateChange(int[] states) {
            boolean enabled = false, down = false, focused = false;
            for (int state : states) {
                if (state == android.R.attr.state_enabled) enabled = true;
                if (state == android.R.attr.state_pressed) down = true;
                if (state == android.R.attr.state_focused) focused = true;
            }
            pressed = down && enabled;
            paint.setColor(!enabled ? 0xff71867e : pressed || focused ? 0xff006f66 : GREEN);
            invalidateSelf();
            return true;
        }
        @Override public int getIntrinsicWidth() { return dp(23); }
        @Override public int getIntrinsicHeight() { return dp(23); }
        @Override public void draw(Canvas canvas) {
            canvas.save();
            canvas.translate(getBounds().left, getBounds().top);
            canvas.scale(getBounds().width() / 24f, getBounds().height() / 24f);
            if (pressed) canvas.translate(0, 1);
            Path p = new Path();
            switch (icon) {
                case "profile":
                    canvas.drawCircle(12, 7, 3.2f, paint);
                    canvas.drawRoundRect(4, 13, 20, 21, 4, 4, paint);
                    break;
                case "gps":
                    canvas.drawCircle(12, 12, 7, paint);
                    canvas.drawCircle(12, 12, 2.5f, paint);
                    canvas.drawLine(12, 2, 12, 5, paint); canvas.drawLine(12, 19, 12, 22, paint);
                    canvas.drawLine(2, 12, 5, 12, paint); canvas.drawLine(19, 12, 22, 12, paint);
                    break;
                case "navigate":
                    p.moveTo(21, 3); p.lineTo(15, 21); p.lineTo(11, 13); p.lineTo(3, 9); p.close();
                    canvas.drawPath(p, paint); break;
                case "refresh":
                    canvas.drawArc(5, 5, 19, 19, -31, 303, false, paint);
                    p.moveTo(20, 4); p.lineTo(20, 10); p.lineTo(14, 10); canvas.drawPath(p, paint); break;
                case "next":
                    canvas.drawLine(4, 12, 20, 12, paint);
                    p.moveTo(14, 6); p.lineTo(20, 12); p.lineTo(14, 18); canvas.drawPath(p, paint); break;
                default:
                    canvas.drawLine(4, 12, 20, 12, paint);
                    p.moveTo(10, 6); p.lineTo(4, 12); p.lineTo(10, 18); canvas.drawPath(p, paint);
            }
            canvas.restore();
        }
        @Override public void setAlpha(int a) { paint.setAlpha(a); }
        @Override public void setColorFilter(ColorFilter f) { paint.setColorFilter(f); }
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
    private GradientDrawable shape(int fill, int stroke, int radius) {
        GradientDrawable d = new GradientDrawable(); d.setColor(fill); d.setCornerRadius(dp(radius));
        d.setStroke(dp(1), stroke); return d;
    }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private final class Rows extends BaseAdapter {
        private List<StaffCards.Row> values = new ArrayList<>();
        void replace(List<StaffCards.Row> newValues) { values = newValues; notifyDataSetChanged(); }
        @Override public int getCount() { return values.size(); }
        @Override public Object getItem(int i) { return values.get(i); }
        @Override public long getItemId(int i) { return i; }
        @Override public View getView(int position, View reusable, ViewGroup parent) {
            Card card = reusable == null ? new Card() : (Card) reusable.getTag();
            StaffCards.Row row = values.get(position);
            card.title.setText(row.title); card.status.setText(row.status); card.detail.setText(row.detail);
            card.detail.setVisibility(row.detail.isEmpty() ? View.GONE : View.VISIBLE);
            return card.outer;
        }
    }
    private final class Card {
        final LinearLayout outer, body;
        final TextView title, status, detail;
        Card() {
            outer = vertical(); outer.setPadding(0, 0, 0, dp(8)); outer.setTag(this);
            body = vertical(); body.setPadding(dp(10), dp(8), dp(10), dp(8));
            body.setBackground(shape(WHITE, WHITE, 10)); outer.addView(body);
            LinearLayout row = horizontal(); body.addView(row);
            title = text("", 21, GREEN); title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            row.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
            status = text("", 13, GREEN); status.setPadding(dp(8), dp(4), dp(8), dp(4));
            status.setBackground(shape(PALE, PALE, 9)); row.addView(status);
            detail = text("", 15, MUTED); body.addView(detail, spaceAbove(6));
        }
    }
}
