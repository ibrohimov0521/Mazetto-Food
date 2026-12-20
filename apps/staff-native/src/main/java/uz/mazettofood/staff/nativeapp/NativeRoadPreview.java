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
    private final OfflineStreetMap streets;
    private final android.view.ScaleGestureDetector zoomGesture;
    private final android.view.GestureDetector dragGesture;
    private double zoom = 1, centerX, centerY, dragX, dragY, pixelsPerUnit = 1;

    NativeRoadPreview(Context context) {
        super(context);
        setContentDescription("Yetkazish xaritasi");
        streets = new OfflineStreetMap(context.getAssets(), this::invalidate);
        zoomGesture = new android.view.ScaleGestureDetector(context,
                new android.view.ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override public boolean onScale(android.view.ScaleGestureDetector gesture) {
                zoom = Math.max(.65, Math.min(6, zoom * gesture.getScaleFactor()));
                invalidate();
                return true;
            }
        });
        dragGesture = new android.view.GestureDetector(context,
                new android.view.GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(android.view.MotionEvent event) { return true; }
            @Override public boolean onScroll(android.view.MotionEvent down, android.view.MotionEvent now, float dx, float dy) {
                if (!zoomGesture.isInProgress()) {
                    dragX = Math.max(-3000, Math.min(3000, dragX + dx / pixelsPerUnit));
                    dragY = Math.max(-3000, Math.min(3000, dragY + dy / pixelsPerUnit));
                    invalidate();
                }
                return true;
            }
            @Override public boolean onDoubleTap(android.view.MotionEvent event) {
                recenter();
                return true;
            }
        });
        setClickable(true);
        setVisibility(GONE);
    }

    static final class Preview {
        final double[][] points;
        final double[][] stops;
        final long expiresAt;
        final int minutes;
        final String nextManeuver;
        Preview(double[][] points, long expiresAt, int minutes, String nextManeuver) {
            this(points, expiresAt, minutes, nextManeuver, new double[0][]);
        }
        Preview(double[][] points, long expiresAt, int minutes, String nextManeuver, double[][] stops) {
            this.points = points; this.stops = stops; this.expiresAt = expiresAt; this.minutes = minutes;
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

    static JSONObject nextStop(Object value) {
        if (!(value instanceof JSONObject)) return null;
        JSONObject plan = (JSONObject) value;
        JSONArray stops = plan.optJSONArray("stops");
        if (!"ready".equals(plan.optString("status")) || stops == null || stops.length() < 1 || stops.length() > 10) return null;
        return stops.optJSONObject(0);
    }

    static Preview readPlan(Object value, long now) {
        JSONObject first = nextStop(value);
        if (first == null) return null;
        JSONObject plan = (JSONObject) value;
        try {
            JSONObject route = new JSONObject().put("geometry", plan.optJSONArray("geometry"))
                    .put("steps", plan.optJSONArray("steps")).put("distanceMeters", plan.optDouble("totalDistanceMeters"))
                    .put("durationSeconds", first.optDouble("arrivalSeconds"));
            Preview road = read(new JSONObject().put("status", "active").put("route", route)
                    .put("location", new JSONObject().put("updatedAt", plan.optString("updatedAt"))), now);
            if (road == null) return null;
            JSONArray points = plan.getJSONArray("stops");
            double[][] stops = new double[points.length()][2];
            for (int i = 0; i < stops.length; i++) {
                JSONObject destination = points.getJSONObject(i).getJSONObject("destination");
                double lat = destination.getDouble("latitude"), lon = destination.getDouble("longitude");
                if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
                stops[i][0] = lat;
                stops[i][1] = lon;
            }
            return new Preview(road.points, road.expiresAt, road.minutes, road.nextManeuver, stops);
        } catch (org.json.JSONException invalid) { return null; }
    }

    static String planDestination(Object value) {
        JSONObject first = nextStop(value);
        if (first == null) return null;
        try {
            return destinationUri(new JSONObject().put("status", "active")
                    .put("destination", first.optJSONObject("destination")));
        } catch (org.json.JSONException invalid) { return null; }
    }

    private static String nextManeuver(JSONArray steps, double routeMeters) {
        if (steps == null || steps.length() < 2 || steps.length() > 1000) return null;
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
        if (value == null) recenter();
        preview = value;
        setVisibility(value == null ? GONE : VISIBLE);
        invalidate();
    }

    void recenter() { zoom = 1; dragX = 0; dragY = 0; invalidate(); }

    @Override public boolean onTouchEvent(android.view.MotionEvent event) {
        zoomGesture.onTouchEvent(event);
        dragGesture.onTouchEvent(event);
        return true;
    }

    private float screenX(double lon) { return (float)(getWidth()/2d+(OfflineStreetMap.x(lon)-centerX)*pixelsPerUnit); }
    private float screenY(double lat) { return (float)(getHeight()/2d+(OfflineStreetMap.y(lat)-centerY)*pixelsPerUnit); }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        Preview p = preview;
        if (p == null || p.expiresAt <= System.currentTimeMillis()) return;
        float d = getResources().getDisplayMetrics().density;
        double minX = Double.POSITIVE_INFINITY, minY = minX, maxX = Double.NEGATIVE_INFINITY, maxY = maxX;
        for (double[][] nodes : new double[][][] {p.points, p.stops}) for (double[] point : nodes) {
            double x = OfflineStreetMap.x(point[1]), y = OfflineStreetMap.y(point[0]);
            minX=Math.min(minX,x); maxX=Math.max(maxX,x); minY=Math.min(minY,y); maxY=Math.max(maxY,y);
        }
        if (maxX-minX>40000 || maxY-minY>40000) return;
        centerX = (minX+maxX)/2+dragX; centerY = (minY+maxY)/2+dragY;
        double pad = 32*d;
        pixelsPerUnit = Math.max(.03, Math.min(3.5, Math.min(
            Math.max(1,getWidth()-pad*2)/Math.max(12,maxX-minX),
            Math.max(1,getHeight()-pad*2)/Math.max(12,maxY-minY)))) * zoom;
        canvas.drawColor(0xffedf0e6);
        boolean covered = streets.draw(canvas, getWidth(), getHeight(), centerX, centerY, pixelsPerUnit);
        Path route = new Path();
        for (int i=0;i<p.points.length;i++) {
            float x=screenX(p.points[i][1]), y=screenY(p.points[i][0]);
            if (i==0) route.moveTo(x,y); else route.lineTo(x,y);
        }
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setStrokeWidth(9*d);
        paint.setColor(0xfff9fff8);
        canvas.drawPath(route,paint);
        paint.setStrokeWidth(5*d);
        paint.setColor(GREEN);
        canvas.drawPath(route,paint);
        paint.setStyle(Paint.Style.FILL);
        float startX=screenX(p.points[0][1]), startY=screenY(p.points[0][0]);
        paint.setColor(0xfff9fff8); canvas.drawCircle(startX,startY,11*d,paint);
        paint.setColor(GREEN); canvas.drawCircle(startX,startY,8*d,paint);
        double[][] stops=p.stops.length==0 ? new double[][] {p.points[p.points.length-1]} : p.stops;
        paint.setTypeface(android.graphics.Typeface.DEFAULT_BOLD); paint.setTextSize(12*d);
        paint.setTextAlign(Paint.Align.CENTER);
        for (int i=0;i<stops.length;i++) {
            float x=screenX(stops[i][1]), y=screenY(stops[i][0]);
            paint.setColor(0xfff9fff8); canvas.drawCircle(x,y,13*d,paint);
            paint.setColor(i==0 ? YELLOW : GREEN); canvas.drawCircle(x,y,10*d,paint);
            paint.setColor(i==0 ? 0xff113e37 : 0xffffffff); canvas.drawText(String.valueOf(i+1),x,y+4*d,paint);
        }
        paint.setTypeface(android.graphics.Typeface.DEFAULT);
        paint.setTextSize(10*d);
        paint.setTextAlign(Paint.Align.LEFT);
        String attribution = covered ? "© OpenStreetMap" : "Ko‘cha qatlami mavjud emas";
        float baseline=getHeight()-8*d;
        paint.setColor(0xfff9fff8);
        canvas.drawRoundRect(5*d,baseline-11*d,paint.measureText(attribution)+15*d,baseline+4*d,3*d,3*d,paint);
        paint.setColor(0xff3e5950);
        canvas.drawText(attribution,10*d,baseline,paint);
    }
}
