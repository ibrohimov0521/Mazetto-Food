package uz.mazettofood.tv;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.text.SpannableString;
import android.text.Spanned;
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
    private final ExecutorService voiceLoader = Executors.newSingleThreadExecutor();
    private final ReadyChime chime = new ReadyChime();
    private final ReadyRepeat repeat = new ReadyRepeat();
    private final TvSound sound = new TvSound(handler, repeat::completed, id ->
            repeat.failed(id, SystemClock.elapsedRealtime()));
    private final Runnable poll = this::poll;
    private String token, pairing, code, scope = "", shown = "";
    private long expires, updated;
    private int life, boardFailures;
    private boolean active;
    private List<BoardTicket> preparing = Collections.emptyList(), ready = Collections.emptyList();
    private List<BoardTicket> visiblePreparing = Collections.emptyList(), visibleReady = Collections.emptyList();
    private CourierMark courierMark;
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!active) return;
            if (updated != 0) {
                long now = SystemClock.elapsedRealtime();
                if (now - updated > 18000) {
                    updated = 0;
                    sound.suspend();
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
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);
        sound.start(this, voiceLoader);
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
        message(token == null ? "Mazetto TV" : "Ulanmoqda", "");
        super.onStop();
    }
    @Override protected void onDestroy() {
        network.shutdownNow();
        voiceLoader.shutdownNow();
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
        boardFailures = 0;
        updated = 0;
        resetAnnouncements();
    }

    private void resetAnnouncements() {
        chime.reset();
        repeat.reset();
        sound.stop();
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
            long started = SystemClock.elapsedRealtime();
            TvApi.Reply result = null;
            try {
                if (device != null) result = TvApi.request("/board", null, device);
                else if (secret != null) result = TvApi.request("/pairing/claim", new JSONObject().put("pairingToken", secret), null);
                else result = TvApi.request("/pairing/start", new JSONObject(), null);
            } catch (Exception ignored) {}
            TvApi.Reply reply = result;
            handler.post(() -> { if (active && life == generation) accept(device, secret, reply, started); });
        });
    }
    private void accept(String device, String secret, TvApi.Reply reply, long started) {
        int delay = device == null ? BoardDisplay.PAIR_POLL_MS
                : BoardDisplay.healthyDelay(SystemClock.elapsedRealtime() - started);
        try {
            if (reply == null) throw new IllegalStateException();
            if (device != null && reply.status == 401) {
                token = null;
                getPreferences(MODE_PRIVATE).edit().remove("device").apply();
                rebase();
                message("Yangi ulanish", "");
                delay = 0;
            } else if (device != null && reply.status == 403) {
                // Explicit authorization denial may mean deactivated branch.
                // Stop already playing speech immediately, not just pending audio.
                rebase();
                message("TV ulanishi vaqtincha cheklangan", "");
                delay = BoardDisplay.errorDelay(true, 403, 3);
            } else if (secret != null && (reply.status == 410 || reply.status == 404)) {
                pairing = null;
                message("Yangi kod olinmoqda", "");
                delay = 1000;
            } else {
                JSONObject data = reply.json;
                if (data == null) throw new IllegalStateException();
                if (device != null) {
                    List<String> ids = new ArrayList<>();
                    Map<String, String> audible = new LinkedHashMap<>();
                    Object selectiveSound = data.opt("selectiveSound");
                    boolean legacyEnabled = !Boolean.TRUE.equals(selectiveSound) && data.getBoolean("soundEnabled");
                    List<BoardTicket> nextReady = numbers(data.getJSONArray("ready"), ids, audible, selectiveSound, legacyEnabled);
                    List<BoardTicket> nextPreparing = numbers(data.getJSONArray("preparing"), null, null, null, false);
                    String nextScope = data.optString("scopeVersion");
                    if (!scope.equals(nextScope)) {
                        scope = nextScope;
                        resetAnnouncements();
                    }
                    boardFailures = 0;
                    preparing = nextPreparing;
                    ready = nextReady;
                    updated = SystemClock.elapsedRealtime();
                    board(updated);
                    List<String> firstAnnouncements = chime.update(ids, audible.keySet());
                    sound.update(audible, repeat.due(audible.keySet(), firstAnnouncements, updated), repeat::isFirst);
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
            sound.suspend();
            if ((token == null && pairing == null) || (token != null && updated == 0)) message("Ulanish tiklanmoqda", "");
            boardFailures = Math.min(boardFailures + 1, 3);
            delay = BoardDisplay.errorDelay(device != null, reply == null ? 0 : reply.status, boardFailures);
        }
        handler.postDelayed(poll, delay);
    }
    private String checkedToken(JSONObject data, String key) throws JSONException {
        String value = data.getString(key);
        if (!value.matches("[A-Za-z0-9_.~-]{24,512}")) throw new IllegalArgumentException();
        return value;
    }
    private List<BoardTicket> numbers(JSONArray rows, List<String> ids, Map<String, String> audible,
                                 Object selectiveSound, boolean legacyEnabled) throws JSONException {
        List<BoardTicket> values = new ArrayList<>();
        for (int i = 0; i < rows.length() && i < 500; i++) {
            JSONObject row = rows.getJSONObject(i);
            BoardTicket ticket = BoardTicket.fromWire(row.getString("number"), row.opt("delivery"));
            if (ticket != null) {
                values.add(ticket);
                String id = row.getString("id");
                if (ids != null) ids.add(id);
                if (audible != null && ReadySoundPolicy.shouldAnnounce(selectiveSound, legacyEnabled, row.opt("announce"))) {
                    audible.put(id, ticket.number);
                }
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
        List<BoardTicket> p = BoardDisplay.page(preparing, now, 4, false);
        List<BoardTicket> r = BoardDisplay.page(ready, now, 8, true);
        if ("board".equals(shown) && visiblePreparing.equals(p) && visibleReady.equals(r)) return;
        shown = "board";
        visiblePreparing = p;
        visibleReady = r;
        LinearLayout root = new LinearLayout(this);
        root.setBaselineAligned(false);
        root.addView(panel("Tayyorlanmoqda", 0xff801f32, p, 1), new LinearLayout.LayoutParams(0, -1, 1));
        root.addView(panel("Tayyor", 0xff106044, r, 2), new LinearLayout.LayoutParams(0, -1, 2));
        setContentView(root);
        fullscreen();
    }
    private LinearLayout panel(String title, int color, List<BoardTicket> numbers, int columns) {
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
                line.addView(numberCell(index < numbers.size() ? numbers.get(index) : null),
                        new LinearLayout.LayoutParams(0, -1, 1));
            }
            panel.addView(line, new LinearLayout.LayoutParams(-1, 0, 1));
        }
        return panel;
    }
    private TextView numberCell(BoardTicket ticket) {
        if (ticket == null) return text("", 92);
        if (!ticket.delivery) return text(ticket.number, 92);
        if (courierMark == null) {
            int iconId = getResources().getIdentifier("tv_courier", "drawable", getPackageName());
            Drawable icon = iconId == 0 ? null : getDrawable(iconId);
            if (icon != null) courierMark = new CourierMark(icon, dp(46), dp(8));
        }
        CharSequence value = ticket.number;
        if (courierMark != null) {
            SpannableString tagged = new SpannableString("\uFFFC" + ticket.number);
            tagged.setSpan(courierMark, 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            value = tagged;
        }
        TextView cell = text(value, 92);
        cell.setContentDescription("Yetkazib berish, " + ticket.number);
        return cell;
    }
    private TextView text(CharSequence value, int maxSp) {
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
