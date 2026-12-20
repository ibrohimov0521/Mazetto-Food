package uz.mazettofood.staff.nativeapp;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Started by the courier in a visible activity. No boot restart or saved location. */
public final class CourierGpsService extends Service implements LocationListener {
    private static final String CHANNEL = "courier-gps";
    private static final String STOP = "uz.mazettofood.staff.nativeapp.STOP_GPS";
    private static final int NOTIFICATION = 2402;
    private static volatile String status = "GPS o‘chiq";
    private static volatile boolean running, manuallyPaused;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Map<String,String> sessions = new HashMap<>();
    private volatile Location fix;
    private volatile boolean active;
    private NativeStaffApi api;
    private LocationManager locations;
    private int networkFailures;
    private long nextWorkCheck;

    static String status() { return manuallyPaused ? "GPS pauzada" : status; }
    static boolean running() { return running; }
    static boolean permission(Context context) {
        return context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }
    static boolean manuallyPaused() { return manuallyPaused; }
    private static android.content.SharedPreferences controls(Context context) {
        return context.getSharedPreferences("courier_gps_control", MODE_PRIVATE);
    }
    static void restorePause(Context context) {
        manuallyPaused = controls(context).getBoolean("paused", false);
    }
    static void resumeByUser(Context context) {
        manuallyPaused = false;
        controls(context).edit().putBoolean("paused", false).apply();
    }
    static void pause(Context context) {
        manuallyPaused = true;
        controls(context).edit().putBoolean("paused", true).apply();
        stop(context);
    }
    static boolean notifications(Context context) {
        return context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static void stop(Context context) {
        context.stopService(new Intent(context, CourierGpsService.class));
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        restorePause(this);
        if (intent != null && STOP.equals(intent.getAction())) {
            manuallyPaused = true;
            controls(this).edit().putBoolean("paused", true).apply();
            active = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent == null || manuallyPaused) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (active) return START_NOT_STICKY;
        if (!permission(this) || !notifications(this)) {
            status = "GPS yoki bildirishnoma ruxsati yo‘q";
            stopSelf();
            return START_NOT_STICKY;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Faol yetkazish GPS", NotificationManager.IMPORTANCE_LOW));
        if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
            status = "GPS bildirishnomasini yoqing";
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29)
                startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTIFICATION, notification());
        } catch (RuntimeException denied) {
            status = "GPS xizmati boshlanmadi";
            stopSelf();
            return START_NOT_STICKY;
        }
        api = NativeStaffApi.shared(this);
        locations = getSystemService(LocationManager.class);
        active = running = true;
        status = "Yetkazish tekshirilmoqda";
        worker.scheduleWithFixedDelay(this::cycle, 0, 8, TimeUnit.SECONDS);
        return START_NOT_STICKY;
    }

    private Notification notification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, StaffNativeActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, CourierGpsService.class).setAction(STOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("Yetkazish GPS xizmati")
                .setContentText("Joylashuv faqat sizga biriktirilgan faol yetkazishda ulashiladi.")
                .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .addAction(new Notification.Action.Builder(null, "To‘xtatish", stop).build())
                .build();
    }

    private void startProvider() {
        if (!active || !permission(this)) return;
        try {
            if (!locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                end("Telefon GPS’i o‘chiq");
                return;
            }
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 4000L, 3f, this, Looper.getMainLooper());
        } catch (SecurityException denied) {
            end("GPS ruxsati bekor qilindi");
        }
    }

    private boolean providerStarted;
    private void idleWithoutLocation() {
        for (Map.Entry<String,String> entry : sessions.entrySet()) stopOne(entry.getKey(), entry.getValue());
        sessions.clear();
        fix = null;
        if (providerStarted && locations != null) {
            locations.removeUpdates(this);
            providerStarted = false;
        }
        // Recheck the open shift and assignment every 24 seconds when there is no work.
        // Keep a visible notification, but do not subscribe to GPS or send coordinates.
        nextWorkCheck = SystemClock.elapsedRealtime() + 24_000;
        status = "Faol yetkazish kutilmoqda";
    }
    private void cycle() {
        try {
            if (!active) return;
            if (!permission(this) || !notifications(this)) { end("GPS ruxsati bekor qilindi"); return; }
            if (SystemClock.elapsedRealtime() < nextWorkCheck) return;
            Object shift = api.get("/cash-register/courier-shift");
            if (!(shift instanceof JSONObject) || !"OPEN".equals(((JSONObject) shift).optString("status"))) {
                end("Kuryer smenasi ochilmagan");
                return;
            }
            Object response = api.get("/courier/tracking/eligible");
            JSONArray ids = response instanceof JSONObject ? ((JSONObject) response).optJSONArray("orderIds") : null;
            if (!active) return;
            if (ids == null) { end("Buyurtmalarni tekshirib bo‘lmadi"); return; }
            if (ids.length() == 0) { networkFailures = 0; idleWithoutLocation(); return; }
            if (ids.length() > 12) { end("Faol yetkazishlar soni me’yordan ko‘p"); return; }
            Set<String> eligible = new HashSet<>();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.getString(i);
                NativeStaffApi.locationPath(id);
                eligible.add(id);
            }
            for (Iterator<Map.Entry<String,String>> it = sessions.entrySet().iterator(); it.hasNext();) {
                Map.Entry<String,String> entry = it.next();
                if (!eligible.contains(entry.getKey())) {
                    stopOne(entry.getKey(), entry.getValue()); it.remove();
                }
            }
            if (!providerStarted) {
                providerStarted = true;
                new android.os.Handler(Looper.getMainLooper()).post(this::startProvider);
            }
            boolean published = false;
            for (String id : eligible) {
                Location sample = fix;
                if (!usable(sample)) break;
                try {
                    String key = sessions.get(id);
                    if (key == null) {
                        key = api.startLocation(id).getString("sessionId");
                        if (!NativeStaffApi.validLocationSession(key)) throw new IllegalArgumentException();
                        sessions.put(id, key);
                    }
                    if (!usable(sample)) break;
                    api.sendLocation(id, key, sample.getLatitude(), sample.getLongitude(), sample.getAccuracy());
                    published = true;
                } catch (NativeStaffApi.NativeApiException denied) {
                    if (denied.status == 409 || denied.status == 404) {
                        // Do not re-open a lease that was displaced; require another explicit start.
                        end("Yetkazish yoki GPS sessiyasi tugadi");
                        return;
                    }
                    throw denied;
                }
            }
            networkFailures = 0;
            status = published ? "GPS faol" : "Aniq GPS signali kutilmoqda";
        } catch (NativeStaffApi.NativeApiException e) {
            if (e.status == 401 || e.status == 403) { end("GPS sessiyasi tugadi"); return; }
            offline();
        } catch (Exception e) {
            offline();
        }
    }

    private boolean usable(Location point) {
        if (!active || manuallyPaused || !permission(this) || !notifications(this) || point == null || !point.hasAccuracy()) return false;
        long age = SystemClock.elapsedRealtimeNanos() - point.getElapsedRealtimeNanos();
        return age >= 0 && age <= TimeUnit.SECONDS.toNanos(18) &&
                NativeStaffApi.validFix(point.getLatitude(), point.getLongitude(), point.getAccuracy());
    }

    private void offline() {
        if (!active) return;
        fix = null; // No backlog and no upload of a sample from an earlier network state.
        if (++networkFailures >= 3) end("Internet yo‘q; GPS to‘xtatildi");
        else status = "Internet kutilmoqda";
    }
    private void end(String reason) { status = reason; active = false; stopSelf(); }
    private void stopOne(String id, String lease) {
        try { if (api != null) api.stopLocation(id, lease); }
        catch (Exception ignored) { /* Server hides the last fix after its short TTL. */ }
    }
    @Override public void onLocationChanged(Location value) {
        if (active && permission(this)) fix = new Location(value);
    }
    @Override public void onProviderDisabled(String provider) { end("Telefon GPS’i o‘chiq"); }
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onStatusChanged(String provider, int state, Bundle extras) {}
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onDestroy() {
        active = running = false;
        fix = null;
        if ("GPS faol".equals(status) || "Aniq GPS signali kutilmoqda".equals(status)) status = "GPS o‘chiq";
        if (locations != null) locations.removeUpdates(this);
        worker.execute(() -> { sessions.forEach(this::stopOne); sessions.clear(); });
        worker.shutdown();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
