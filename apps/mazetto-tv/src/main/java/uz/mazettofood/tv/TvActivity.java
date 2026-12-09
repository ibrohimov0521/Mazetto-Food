package uz.mazettofood.tv;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.*;
import android.util.TypedValue;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

public final class TvActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ReadyChime chime = new ReadyChime();
    private final TvSound sound = new TvSound();
    private final Runnable poll = this::poll;
    private String token, pairing, code, scope = "", shown = "";
    private long expires, updated;
    private int life;
    private boolean active;
    private List<String> preparing = Collections.emptyList(), ready = Collections.emptyList();
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!active) return;
            if (updated != 0) {
                long now = SystemClock.elapsedRealtime();
                if (now - updated > 18000) {
                    updated = 0;
                    chime.reset();
                    message("Ulanish tiklanmoqda", "");
                } else board(now);
            }
            handler.postDelayed(this, 1000);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        token = getPreferences(MODE_PRIVATE).getString("device", null);
        message(token == null ? "Mazetto TV" : "Ulanmoqda", "");
    }
    @Override protected void onStart() {
        super.onStart();
        active = true;
        rebase();
        handler.post(poll);
        handler.post(tick);
    }
    @Override protected void onStop() {
        active = false;
        life++;
        handler.removeCallbacks(poll);
        handler.removeCallbacks(tick);
        rebase();
        sound.release();
        message(token == null ? "Mazetto TV" : "Ulanmoqda", "");
        super.onStop();
    }
    @Override protected void onDestroy() {
        network.shutdownNow();
        super.onDestroy();
    }
    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) fullscreen();
    }
    @SuppressWarnings("deprecation") private void fullscreen() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
    private void rebase() {
        updated = 0;
        chime.reset();
    }
    private void poll() {
        if (!active) return;
        if (pairing != null && SystemClock.elapsedRealtime() >= expires) {
            pairing = null;
            message("Yangi kod olinmoqda", "");
        }
        String device = token, secret = pairing;
        int generation = life;
        network.execute(() -> {
            TvApi.Reply result = null;
            try {
                if (device != null) result = TvApi.request("/board", null, device);
                else if (secret != null) result = TvApi.request("/pairing/claim", new JSONObject().put("pairingToken", secret), null);
                else result = TvApi.request("/pairing/start", new JSONObject(), null);
            } catch (Exception ignored) {}
            TvApi.Reply reply = result;
            handler.post(() -> { if (active && life == generation) accept(device, secret, reply); });
        });
    }
    private void accept(String device, String secret, TvApi.Reply reply) {
        int delay = 3200;
        try {
            if (reply == null) throw new IllegalStateException();
            if (device != null && reply.status == 401) {
                token = null;
                getPreferences(MODE_PRIVATE).edit().remove("device").apply();
                rebase();
                message("Yangi ulanish", "");
                delay = 0;
            } else if (secret != null && (reply.status == 410 || reply.status == 404)) {
                pairing = null;
                message("Yangi kod olinmoqda", "");
                delay = 1000;
            } else {
                JSONObject data = reply.json;
                if (data == null) throw new IllegalStateException();
                if (device != null) {
                    List<String> ids = new ArrayList<>();
                    List<String> nextReady = numbers(data.getJSONArray("ready"), ids);
                    List<String> nextPreparing = numbers(data.getJSONArray("preparing"), new ArrayList<>());
                    boolean enabled = data.getBoolean("soundEnabled");
                    String nextScope = data.optString("scopeVersion");
                    if (!scope.equals(nextScope)) {
                        scope = nextScope;
                        chime.reset();
                    }
                    preparing = nextPreparing;
                    ready = nextReady;
                    updated = SystemClock.elapsedRealtime();
                    board(updated);
                    if (chime.update(ids, enabled)) sound.play();
                } else if (secret != null) {
                    String status = data.getString("status");
                    if ("paired".equals(status)) {
                        token = checkedToken(data, "deviceToken");
                        getPreferences(MODE_PRIVATE).edit().putString("device", token).apply();
                        pairing = null;
                        rebase();
                        message("Ulanmoqda", "");
                        delay = 0;
                    } else if ("pending".equals(status)) {
                        message("Televizorni ulash", code);
                    } else throw new IllegalArgumentException();
                } else {
                    String nextCode = data.getString("code");
                    long serverTime = reply.serverTimeMillis == 0 ? System.currentTimeMillis() : reply.serverTimeMillis;
                    long remaining = Instant.parse(data.getString("expiresAt")).toEpochMilli() - serverTime;
                    if (!nextCode.matches("[0-9]{6}") || remaining <= 0) throw new IllegalArgumentException();
                    pairing = checkedToken(data, "pairingToken");
                    code = nextCode;
                    expires = SystemClock.elapsedRealtime() + Math.min(900000, remaining);
                    message("Televizorni ulash", code);
                }
            }
        } catch (Exception ignored) {
            chime.reset();
            if ((token == null && pairing == null) || (token != null && updated == 0)) message("Ulanish tiklanmoqda", "");
            delay = 7000;
        }
        handler.postDelayed(poll, delay);
    }
    private String checkedToken(JSONObject data, String key) throws JSONException {
        String value = data.getString(key);
        if (!value.matches("[A-Za-z0-9_.~-]{24,512}")) throw new IllegalArgumentException();
        return value;
    }
    private List<String> numbers(JSONArray rows, List<String> ids) throws JSONException {
        List<String> values = new ArrayList<>();
        for (int i = 0; i < rows.length() && i < 500; i++) {
            JSONObject row = rows.getJSONObject(i);
            String number = row.getString("number").trim();
            if (number.matches("[A-Za-z0-9# /-]{1,20}")) {
                values.add(number);
                ids.add(row.getString("id"));
            }
        }
        return values;
    }
    private void message(String title, String digits) {
        String key = "m:" + title + digits;
        if (shown.equals(key)) return;
        shown = key;
        LinearLayout root = vertical();
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(0xff07383a);
        root.addView(text(title, 42));
        if (!digits.isEmpty()) {
            TextView number = text(digits, 104);
            number.setTextColor(0xffffdb59);
            number.setLetterSpacing(.16f);
            root.addView(number);
            root.addView(text("Admin panel → Qurilmalar → Televizor qo‘shish", 23));
        }
        setContentView(root);
        fullscreen();
    }
    private void board(long now) {
        List<String> p = page(preparing, now, 4), r = page(ready, now, 8);
        String key = "b:" + p + ":" + r;
        if (shown.equals(key)) return;
        shown = key;
        LinearLayout root = new LinearLayout(this);
        root.setBaselineAligned(false);
        root.addView(panel("Tayyorlanmoqda", 0xff801f32, p, 1), new LinearLayout.LayoutParams(0, -1, 1));
        root.addView(panel("Tayyor", 0xff106044, r, 2), new LinearLayout.LayoutParams(0, -1, 2));
        setContentView(root);
        fullscreen();
    }
    private static List<String> page(List<String> values, long now, int capacity) {
        int count = Math.max(1, (values.size() + capacity - 1) / capacity);
        int start = (int) ((now / 6500) % count) * capacity;
        return values.subList(start, Math.min(start + capacity, values.size()));
    }
    private LinearLayout panel(String title, int color, List<String> numbers, int columns) {
        LinearLayout panel = vertical();
        panel.setBackgroundColor(color);
        int safe = dp(18);
        panel.setPadding(safe, safe, safe, safe);
        panel.addView(text(title, 32), new LinearLayout.LayoutParams(-1, dp(58)));
        for (int row = 0; row < 4; row++) {
            LinearLayout line = new LinearLayout(this);
            line.setBaselineAligned(false);
            for (int col = 0; col < columns; col++) {
                int index = row * columns + col;
                line.addView(text(index < numbers.size() ? numbers.get(index) : "", 92),
                        new LinearLayout.LayoutParams(0, -1, 1));
            }
            panel.addView(line, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        return panel;
    }
    private TextView text(String value, int maxSp) {
        TextView view = new TextView(this);
        view.setGravity(Gravity.CENTER);
        view.setText(value);
        view.setSingleLine();
        view.setTextColor(Color.WHITE);
        view.setTextSize(maxSp);
        view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (maxSp == 92 || maxSp == 32) view.setAutoSizeTextTypeUniformWithConfiguration(14, maxSp, 1, TypedValue.COMPLEX_UNIT_SP);
        view.setPadding(dp(4), 0, dp(4), 0);
        return view;
    }
    private LinearLayout vertical() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
