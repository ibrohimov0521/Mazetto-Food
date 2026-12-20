package uz.mazettofood.staff.nativeapp;

import java.time.Instant;
import org.json.JSONArray;
import org.json.JSONObject;

public final class NativeRoadPreviewTest {
    public static void main(String[] args) throws Exception {
        long now = Instant.parse("2026-12-20T08:00:00Z").toEpochMilli();
        JSONObject road = new JSONObject().put("distanceMeters", 920).put("durationSeconds", 121)
                .put("geometry", new JSONArray("[[41.31,69.25],[41.305,69.245],[41.3,69.24]]"));
        road.put("steps", new JSONArray("[{\"type\":\"depart\",\"distanceMeters\":120},{\"type\":\"turn\",\"modifier\":\"right\"}]"));
        JSONObject scope = new JSONObject().put("status", "active").put("route", road)
                .put("location", new JSONObject().put("updatedAt", Instant.ofEpochMilli(now - 5000).toString()))
                .put("destination", new JSONObject().put("latitude", 41.3).put("longitude", 69.24).put("description", "never shared"));
        NativeRoadPreview.Preview value = NativeRoadPreview.read(scope, now);
        if (value == null || value.minutes != 3 || value.expiresAt != now + 25_000 || value.points.length != 3)
            throw new AssertionError("Real fresh route only");
        if (!"O‘ngga · 120 m".equals(value.nextManeuver)) throw new AssertionError("Real next turn");
        road.put("steps", new JSONArray("[{\"type\":\"depart\",\"distanceMeters\":9210},{\"type\":\"turn\",\"modifier\":\"right\"}]"));
        if (NativeRoadPreview.read(scope, now).nextManeuver != null) throw new AssertionError("Invalid maneuver");
        road.remove("steps");
        if (NativeRoadPreview.read(scope, now).nextManeuver != null) throw new AssertionError("Guessed maneuver");
        if (NativeRoadPreview.read(scope, now + 25_000) != null) throw new AssertionError("Stale route displayed");
        if (!"geo:0,0?q=41.3,69.24".equals(NativeRoadPreview.destinationUri(scope)))
            throw new AssertionError("Only validated coordinates to user-selected map");
        scope.put("status", "ended");
        if (NativeRoadPreview.destinationUri(scope) != null) throw new AssertionError("Ended destination shared");

        if (NativeRoadPreview.read(scope, now) != null) throw new AssertionError("Ended route displayed");
        scope.put("status", "active");
        road.put("geometry", new JSONArray("[[41.31,69.25],[999,69.245]]"));
        if (NativeRoadPreview.read(scope, now) != null) throw new AssertionError("Invalid coordinates accepted");
        scope.remove("route");
        if (NativeRoadPreview.read(scope, now) != null) throw new AssertionError("Guessed ETA");
        System.out.println("Native route: approved shape, rounded time, expiry and fail-closed cases passed.");
    }
}
