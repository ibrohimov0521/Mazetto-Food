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
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.util.Patterns;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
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
    private Button gpsButton;
    private LinearLayout routeCard;
    private TextView routeTitle, routeEta;
    private NativeRoadPreview routeOutline;
    private Button routeNavigate;
    private String routeDestination;
    private String routeOrderId = "";
    private NativeRoadPreview.Preview routeData;
    private boolean foreground, routeReading;
    private long nextRouteRead;
    private final Runnable gpsStatusTick = new Runnable() {
        @Override public void run() {
            if (gpsButton != null) gpsButton.setText(CourierGpsService.status());
            updateRoadPreview();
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
        gpsButton = null;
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
        user = account; screens = StaffCards.available(account);
        selected = screens.isEmpty() ? null : screens.get(0);
        String previousScreen = getPreferences(MODE_PRIVATE).getString("selected_workspace", "");
        for (StaffCards.Screen screen : screens) if (screen.name().equals(previousScreen)) selected = screen;
        offset = 0;
        buildHome();
        if (selected != null) refresh(false);
    }
    private void buildHome() {
        clearRoadPreview();
        base();
        LinearLayout top = horizontal();
        TextView h = text("MAZETTO STAFF", 21, GREEN);
        h.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        top.addView(h, new LinearLayout.LayoutParams(0, -2, 1));
        Button logout = button("Chiqish", false, v -> askLogout());
        top.addView(logout);
        root.addView(top);
        root.addView(text("Sinov · to‘lovlar va buyurtma amallari eski panelda", 13, MUTED));
        gpsButton = null;
        if (screens.isEmpty()) {
            notice = text("Bu hisobga sinovdagi bo‘limlar ochilmagan. Ishni amaldagi panelda davom ettiring.", 16, GREEN);
            root.addView(notice, spaceAbove(18)); return;
        }
        LinearLayout tabbar = horizontal();
        for (StaffCards.Screen screen : screens) {
            Button tab = button(screen.label, screen == selected, v -> {
                if (busy || selected == screen) return;
                selected = screen;
                getPreferences(MODE_PRIVATE).edit().putString("selected_workspace", screen.name()).apply();
                offset = 0; buildHome(); refresh(false);
            });
            tab.setSelected(screen == selected);
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
            p.setMarginEnd(dp(4));
            tabbar.addView(tab, p);
        }
        root.addView(tabbar, spaceAbove(12));
        if (selected == StaffCards.Screen.COURIER && canShareGps()) {
            LinearLayout gpsRow = horizontal();
            TextView queue = text("Yetkazishlar", 19, GREEN);
            queue.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            gpsRow.addView(queue, new LinearLayout.LayoutParams(0, -2, 1));
            gpsButton = button(CourierGpsService.status(), false, v -> confirmGps());
            gpsButton.setContentDescription("GPS holati va boshqaruvi");
            gpsRow.addView(gpsButton);
            root.addView(gpsRow, spaceAbove(8));
            routeCard = vertical();
            routeCard.setPadding(dp(12), dp(6), dp(12), dp(8));
            routeCard.setBackground(shape(WHITE, EDGE, 15));
            routeTitle = text("", 16, GREEN);
            routeTitle.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            routeEta = text("", 14, MUTED);
            routeOutline = new NativeRoadPreview(this);
            routeCard.addView(routeTitle, spaceAbove(4));
            routeCard.addView(routeEta, spaceAbove(4));
            routeCard.addView(routeOutline, new LinearLayout.LayoutParams(-1, dp(128)));
            routeNavigate = button("Xarita ilovasida ochish", false, v -> openNavigation());
            routeNavigate.setVisibility(View.GONE);
            routeCard.addView(routeNavigate, spaceAbove(4));
            routeCard.setVisibility(View.GONE);
            root.addView(routeCard, spaceAbove(8));
        }
        LinearLayout controls = horizontal();
        refresh = button("Yangilash", false, v -> refresh(false));
        previous = button("Oldingi", false, v -> { if (offset >= 25) { offset -= 25; refresh(true); } });
        next = button("Keyingi", false, v -> { if (offset < 975) { offset += 25; refresh(true); } });
        previous.setEnabled(false); next.setEnabled(false);
        controls.addView(refresh, new LinearLayout.LayoutParams(0, -2, 1));
        if (selected != StaffCards.Screen.KITCHEN) {
            controls.addView(previous, new LinearLayout.LayoutParams(0, -2, 1));
            controls.addView(next, new LinearLayout.LayoutParams(0, -2, 1));
        }
        root.addView(controls, spaceAbove(8));
        notice = text("", 13, MUTED);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(notice, spaceAbove(6));
        ListView list = new ListView(this);
        list.setDivider(null);
        list.setClipToPadding(false);
        list.setPadding(0, dp(6), 0, dp(8));
        rows = new Rows();
        list.setAdapter(rows);
        if (selected == StaffCards.Screen.COURIER && canShareGps()) {
            list.setOnItemClickListener((parent, view, position, id) -> {
                StaffCards.Row row = (StaffCards.Row) rows.getItem(position);
                if (isOwnDelivery(row)) setRoadOrder(row);
            });
        }
        root.addView(list, new LinearLayout.LayoutParams(-1, 0, 1));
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
        routeCard.setVisibility(row == null ? View.GONE : View.VISIBLE);
        if (row != null) routeTitle.setText("Yo‘ldagi buyurtma · " + row.title);
        updateRoadPreview();
    }

    private void updateRoadPreview() {
        if (!foreground || routeCard == null || routeOrderId.isEmpty()) return;
        if (routeData != null && routeData.expiresAt <= System.currentTimeMillis()) routeData = null;
        routeOutline.show(routeData);
        routeNavigate.setVisibility(routeDestination == null ? View.GONE : View.VISIBLE);
        routeEta.setText(routeData == null ? "Marshrut ma’lumoti kutilmoqda" : "Taxminan " + routeData.minutes + " daqiqa");
        long now = android.os.SystemClock.elapsedRealtime();
        if (busy || routeReading || now < nextRouteRead) return;
        final String id = routeOrderId;
        final LinearLayout identity = routeCard;
        routeReading = true;
        nextRouteRead = now + 8000;
        worker.execute(() -> {
            NativeRoadPreview.Preview result = null;
            String destination = null;
            try {
                Object data = api.get(NativeStaffApi.locationPath(id) + "/location");
                result = NativeRoadPreview.read(data, System.currentTimeMillis());
                destination = NativeRoadPreview.destinationUri(data);
            } catch (Exception unavailable) { /* Do not present a stale route as current. */ }
            final NativeRoadPreview.Preview estimate = result;
            final String target = destination;
            runOnUiThread(() -> {
                routeReading = false;
                if (destroyed || !foreground || routeCard != identity || !routeOrderId.equals(id)) return;
                routeData = estimate;
                routeDestination = target;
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

    private void confirmGps() {
        if (!canShareGps() || selected != StaffCards.Screen.COURIER) return;
        if (CourierGpsService.running()) {
            CourierGpsService.stop(this);
            return;
        }
        new AlertDialog.Builder(this).setTitle("Yetkazish uchun GPS")
                .setMessage("GPS faqat ochiq smenada, sizga biriktirilgan faol yetkazishlarda ishlaydi. Ekran o‘chsa ham davom etadi va bildirishnomadan to‘xtatish mumkin.")
                .setNegativeButton("Bekor qilish", null)
                .setPositiveButton("GPS’ni yoqish", (dialog, which) -> requestGps()).show();
    }
    private void requestGps() {
        if (!canShareGps() || selected != StaffCards.Screen.COURIER) return;
        if (!CourierGpsService.permission(this)) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, GPS_PERMISSION);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION);
            return;
        }
        if (!CourierGpsService.notifications(this)) { errorText("Telefon sozlamasidan GPS bildirishnomasini yoqing."); return; }
        try { startForegroundService(new Intent(this, CourierGpsService.class)); }
        catch (RuntimeException denied) { errorText("GPS boshlanmadi. Ilovani ochiq qoldirib, qayta urinib ko‘ring."); }
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(request, permissions, result);
        if (request != GPS_PERMISSION && request != NOTIFICATION_PERMISSION) return;
        if (result.length == 0 || (request == GPS_PERMISSION && !CourierGpsService.permission(this))
                || (request == NOTIFICATION_PERMISSION && result[0] != PackageManager.PERMISSION_GRANTED)) {
            if (notice != null) errorText("Aniq joylashuv va bildirishnomaga ruxsat kerak.");
            return;
        }
        requestGps();
    }
    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        nextRouteRead = 0;
        gpsUi.removeCallbacks(gpsStatusTick);
        gpsUi.post(gpsStatusTick);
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
        GradientDrawable background = shape(main ? SUN : PALE, main ? SUN : EDGE, 10);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33496c59), background, null));
        b.setOnClickListener(action); return b;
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
            body = vertical(); body.setPadding(dp(14), dp(10), dp(14), dp(12));
            body.setBackground(shape(WHITE, EDGE, 14)); outer.addView(body);
            LinearLayout row = horizontal(); body.addView(row);
            title = text("", 21, GREEN); title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            row.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
            status = text("", 13, GREEN); status.setPadding(dp(8), dp(4), dp(8), dp(4));
            status.setBackground(shape(PALE, PALE, 9)); row.addView(status);
            detail = text("", 15, MUTED); body.addView(detail, spaceAbove(6));
        }
    }
}
