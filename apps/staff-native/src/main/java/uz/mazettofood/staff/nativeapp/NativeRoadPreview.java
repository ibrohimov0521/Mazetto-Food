package uz.mazettofood.staff.nativeapp;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.View;
import java.time.Instant;
import org.json.JSONArray;
import org.json.JSONObject;

/** An honest native route outline, not a basemap or a straight-line estimate. */
final class NativeRoadPreview extends View {
    private static final int GREEN = 0xff00675f, YELLOW = 0xffffcd30;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private Preview preview;

    NativeRoadPreview(Context context) {
        super(context);
        setContentDescription("Yetkazish yo‘li chizmasi");
        setVisibility(GONE);
    }

    static final class Preview {
        final double[][] points;
        final long expiresAt;
        final int minutes;
        final String nextManeuver;
        Preview(double[][] points, long expiresAt, int minutes, String nextManeuver) {
            this.points = points; this.expiresAt = expiresAt; this.minutes = minutes;
            this.nextManeuver = nextManeuver;
        }
    }

    static String destinationUri(Object value) {
        if (!(value instanceof JSONObject)) return null;
        JSONObject data = (JSONObject) value;
        String state = data.optString("status");
        if (!("waiting".equals(state) || "active".equals(state) || "stale".equals(state))) return null;
        JSONObject target = data.optJSONObject("destination");
        if (target == null) return null;
        double lat = target.optDouble("latitude"), lon = target.optDouble("longitude");
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
        return "geo:0,0?q=" + lat + "," + lon;
    }

    static Preview read(Object value, long now) {
        if (!(value instanceof JSONObject)) return null;
        JSONObject data = (JSONObject) value, route = data.optJSONObject("route"), location = data.optJSONObject("location");
        if (!"active".equals(data.optString("status")) || route == null || location == null) return null;
        long timestamp;
        try { timestamp = Instant.parse(location.optString("updatedAt")).toEpochMilli(); }
        catch (RuntimeException invalid) { return null; }
        if (timestamp > now + 5000 || timestamp + 30_000 <= now) return null;
        double seconds = route.optDouble("durationSeconds");
        double meters = route.optDouble("distanceMeters");
        JSONArray geometry = route.optJSONArray("geometry");
        if (!Double.isFinite(seconds) || seconds <= 0 || seconds > 14_400 || !Double.isFinite(meters) || meters <= 0 ||
                geometry == null || geometry.length() < 2 || geometry.length() > 5000) return null;
        double[][] points = new double[geometry.length()][2];
        for (int i = 0; i < points.length; i++) {
            JSONArray pair = geometry.optJSONArray(i);
            if (pair == null || pair.length() != 2) return null;
            double lat = pair.optDouble(0), lon = pair.optDouble(1);
            if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
            points[i][0] = lat; points[i][1] = lon;
        }
        return new Preview(points, timestamp + 30_000, (int) Math.max(1, Math.ceil(seconds / 60)),
                nextManeuver(route.optJSONArray("steps"), meters));
    }

    private static String nextManeuver(JSONArray steps, double routeMeters) {
        if (steps == null || steps.length() < 2 || steps.length() > 500) return null;
        JSONObject depart = steps.optJSONObject(0), turn = steps.optJSONObject(1);
        if (depart == null || turn == null || !"depart".equals(depart.optString("type"))) return null;
        double meters = depart.optDouble("distanceMeters");
        if (!Double.isFinite(meters) || meters < 0 || meters > routeMeters + 1) return null;
        String type = turn.optString("type"), label;
        if ("arrive".equals(type)) label = "Manzil oldinda";
        else if ("roundabout".equals(type) || "rotary".equals(type)) label = "Aylanma chorraha";
        else if ("turn".equals(type) || "fork".equals(type) || "end of road".equals(type) ||
                "continue".equals(type) || "new name".equals(type)) {
            switch (turn.optString("modifier")) {
                case "left": case "slight left": case "sharp left": label = "Chapga"; break;
                case "right": case "slight right": case "sharp right": label = "O‘ngga"; break;
                case "uturn": label = "Qayrilish"; break;
                case "straight": label = "To‘g‘riga"; break;
                default: return null;
            }
        } else return null;
        return label + " · " + Math.round(meters) + " m";
    }

    void show(Preview value) {
        if (preview == value) return;
        preview = value;
        setVisibility(value == null ? GONE : VISIBLE);
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        Preview p = preview;
        if (p == null || p.expiresAt <= System.currentTimeMillis()) return;
        float density = getResources().getDisplayMetrics().density;
        double lonScale = Math.max(0.01, Math.cos(Math.toRadians(p.points[0][0])));
        double minX = Double.POSITIVE_INFINITY, minY = minX, maxX = Double.NEGATIVE_INFINITY, maxY = maxX;
        for (double[] item : p.points) {
            minX = Math.min(minX, item[1] * lonScale); maxX = Math.max(maxX, item[1] * lonScale);
            minY = Math.min(minY, item[0]); maxY = Math.max(maxY, item[0]);
        }
        if (maxX - minX > 5 || maxY - minY > 5) return;
        double pad = 20 * density;
        double scale = Math.min(Math.max(1, getWidth() - 2 * pad) / Math.max(0.00001, maxX - minX),
                Math.max(1, getHeight() - 2 * pad) / Math.max(0.00001, maxY - minY));
        Path path = new Path();
        float startX = 0, startY = 0, x = 0, y = 0;
        for (int i = 0; i < p.points.length; i++) {
            x = (float) (getWidth() / 2d + (p.points[i][1] * lonScale - (minX + maxX) / 2d) * scale);
            y = (float) (getHeight() / 2d - (p.points[i][0] - (minY + maxY) / 2d) * scale);
            if (i == 0) { path.moveTo(x, y); startX = x; startY = y; }
            else path.lineTo(x, y);
        }
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(5 * density);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setColor(GREEN);
        canvas.drawPath(path, paint);
        paint.setStyle(Paint.Style.FILL);
        canvas.drawCircle(startX, startY, 7 * density, paint);
        paint.setColor(YELLOW);
        canvas.drawCircle(x, y, 8 * density, paint);
    }
}
