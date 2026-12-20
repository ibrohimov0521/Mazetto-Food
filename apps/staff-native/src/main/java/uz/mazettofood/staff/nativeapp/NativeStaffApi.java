package uz.mazettofood.staff.nativeapp;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Synchronous transport. Use one instance and invoke methods on a background worker. */
public final class NativeStaffApi {
    static final String API = "https://pos.mazettofood.uz/api/v1";
    private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_.-]{20,8192}");
    private static final Pattern PATH = Pattern.compile("/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*(?:\\?[A-Za-z0-9_&=%.,+~-]{1,1024})?");
    private static NativeStaffApi instance;
    private final NativeSessionStore store;

    static synchronized NativeStaffApi shared(Context context) {
        if (instance == null) instance = new NativeStaffApi(new NativeSessionStore(context.getApplicationContext()));
        return instance;
    }
    private boolean loaded;
    private JSONObject session;

    public static final class NativeApiException extends IOException {
        public final int status;
        public final String code;
        NativeApiException(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    public NativeStaffApi(NativeSessionStore store) { this.store = store; }

    public synchronized JSONObject login(String email, String password) throws IOException, JSONException {
        JSONObject data = requireObject(request("POST", "/auth/login",
                new JSONObject().put("identifier", email.trim()).put("password", password), null));
        JSONObject user = data.getJSONObject("user");
        accept(data);
        requirePilotAccess();
        return user;
    }

    public synchronized JSONObject restore() throws IOException, JSONException {
        if (session() == null) return null;
        try {
            JSONObject user = requireObject(get("/auth/me"));
            requirePilotAccess();
            return user;
        } catch (NativeApiException e) {
            if (e.status != 401) throw e;
            session = null;
            store.clear();
            return null;
        }
    }

    private void requirePilotAccess() throws IOException, JSONException {
        try {
            if (requireObject(get("/courier/navigation/access")).optBoolean("enabled")) return;
        } catch (NativeApiException unavailable) {
            if (unavailable.status != 403 && unavailable.status != 404) throw unavailable;
        }
        try { logout(); } catch (Exception ignored) { session = null; store.clear(); }
        throw new NativeApiException(403, "NAVIGATION_PILOT_REQUIRED",
                "Bu APK faqat belgilangan sinov kuryeri uchun.");
    }

    public synchronized Object get(String path) throws IOException, JSONException {
        if (!allowedRead(path)) throw new IllegalArgumentException("Unsupported staff endpoint");
        return authenticated("GET", path, null, null);
    }

    synchronized JSONObject startLocation(String id) throws IOException, JSONException {
        return requireObject(authenticated("POST", locationPath(id) + "/native-location/session", null, null));
    }

    synchronized void sendLocation(String id, String sessionId, double lat, double lon, float accuracy)
            throws IOException, JSONException {
        if (!validLocationSession(sessionId) || !validFix(lat, lon, accuracy))
            throw new IllegalArgumentException("Invalid courier fix");
        authenticated("POST", locationPath(id) + "/native-location/fix", new JSONObject()
                .put("sessionId", sessionId).put("latitude", lat).put("longitude", lon).put("accuracyMeters", accuracy), null);
    }

    synchronized void stopLocation(String id, String sessionId) throws IOException, JSONException {
        if (!validLocationSession(sessionId) || session() == null) return;
        request("DELETE", locationPath(id) + "/location", null, session.getString("accessToken"), sessionId);
    }

    static String locationPath(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,80}")) throw new IllegalArgumentException("Invalid order ID");
        return "/courier/orders/" + id;
    }

    static boolean validLocationSession(String value) {
        return value != null && value.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    }

    static boolean validFix(double lat, double lon, float accuracy) {
        return Double.isFinite(lat) && Math.abs(lat) <= 90 && Double.isFinite(lon) && Math.abs(lon) <= 180
                && Float.isFinite(accuracy) && accuracy > 0 && accuracy <= 100;
    }

    private Object authenticated(String method, String path, JSONObject body, String tracking)
            throws IOException, JSONException {
        JSONObject current = session();
        if (current == null) throw new NativeApiException(401, null, "Hisobga qayta kiring.");
        try {
            return request(method, path, body, current.getString("accessToken"), tracking);
        } catch (NativeApiException failure) {
            if (failure.status != 401) throw failure;
        }
        try {
            JSONObject data = requireObject(request("POST", "/auth/refresh",
                    new JSONObject().put("refreshToken", current.getString("refreshToken")), null));
            accept(data);
            return request(method, path, body, session.getString("accessToken"), tracking);
        } catch (NativeApiException e) {
            if (e.status == 401) {
                session = null;
                store.clear();
            }
            throw e;
        }
    }

    public synchronized void logout() throws IOException, JSONException {
        JSONObject current = session();
        if (current != null)
            request("POST", "/auth/logout", new JSONObject().put("refreshToken", current.getString("refreshToken")), null);
        session = null;
        store.clear();
    }

    private JSONObject session() {
        if (!loaded) {
            loaded = true;
            session = store.read();
        }
        return session;
    }

    private void accept(JSONObject data) throws IOException, JSONException {
        JSONObject tokens = data.getJSONObject("tokens");
        if (!TOKEN.matcher(tokens.optString("accessToken")).matches() ||
                !TOKEN.matcher(tokens.optString("refreshToken")).matches())
            throw new IOException("Server noto‘g‘ri sessiya qaytardi.");
        session = tokens;
        loaded = true;
        try { store.write(tokens); }
        catch (Exception ignored) { store.clear(); } // never persist tokens unencrypted
    }

    private static JSONObject requireObject(Object value) throws IOException {
        if (!(value instanceof JSONObject)) throw new IOException("Server noto‘g‘ri javob qaytardi.");
        return (JSONObject) value;
    }

    private static Object request(String method, String path, JSONObject body, String access)
            throws IOException, JSONException {
        return request(method, path, body, access, null);
    }

    private static Object request(String method, String path, JSONObject body, String access, String tracking)
            throws IOException, JSONException {
        if (!PATH.matcher(path).matches()) throw new IllegalArgumentException("Unsupported staff URL");
        HttpsURLConnection c = (HttpsURLConnection) new URL(API + path).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setRequestMethod(method);
        c.setRequestProperty("Accept", "application/json");
        if (access != null) c.setRequestProperty("Authorization", "Bearer " + access);
        if (tracking != null) c.setRequestProperty("x-tracking-session", tracking);
        try {
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                c.setFixedLengthStreamingMode(bytes.length);
                c.setDoOutput(true);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            }
            int status = c.getResponseCode();
            JSONObject payload = null;
            try (InputStream in = status >= 200 && status < 300 ? c.getInputStream() : c.getErrorStream()) {
                if (in != null) {
                    try { payload = new JSONObject(readBounded(in)); }
                    catch (JSONException ignored) { /* Normalize all protocol errors below. */ }
                }
            }
            if (status < 200 || status >= 300 || payload == null || !payload.optBoolean("success")) {
                JSONObject error = payload == null ? null : payload.optJSONObject("error");
                String code = error == null ? null : error.optString("code");
                throw new NativeApiException(status, code, errorMessage(status, code, path));
            }
            Object data = payload.opt("data");
            return data == JSONObject.NULL ? null : data;
        } finally {
            c.disconnect();
        }
    }

    static boolean allowedRead(String path) {
        if (path == null || !PATH.matcher(path).matches()) return false;
        if (path.startsWith("/courier/navigation/") && path.contains("?")) return false;
        String route = path.split("\\?", 2)[0];
        return route.equals("/auth/me") || route.equals("/kitchen/orders") ||
                route.equals("/courier/orders") || route.equals("/courier/tracking/eligible") ||
                route.equals("/courier/navigation/plan") || route.equals("/courier/navigation/access") ||
                route.matches("/courier/orders/[A-Za-z0-9_-]{1,80}/(?:location|navigation)") ||
                route.equals("/shifts") || route.equals("/cash-register/courier-shift");
    }

    static String readBounded(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int read; (read = in.read(buffer)) != -1;) {
            if (out.size() + read > 1048576) throw new IOException("Server javobi juda katta.");
            out.write(buffer, 0, read);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    static String errorMessage(int status, String code, String path) {
        if ("STAFF_SESSION_ALREADY_ACTIVE".equals(code))
            return "Bu hisob boshqa qurilmada ochiq. Avval o‘sha qurilmadan chiqing.";
        if (status == 401 && "/auth/login".equals(path)) return "Email yoki parol noto‘g‘ri.";
        if (status == 401) return "Hisobga qayta kiring.";
        if (status == 403) return "Bu bo‘limda ishlash uchun ruxsat yo‘q.";
        if (status == 429) return "Biroz kutib, qayta urinib ko‘ring.";
        return "Server so‘rovni bajara olmadi.";
    }
}
