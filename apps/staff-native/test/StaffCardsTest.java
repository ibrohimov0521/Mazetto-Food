package uz.mazettofood.staff.nativeapp;

import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class StaffCardsTest {
    public static void main(String[] args) throws Exception {
        JSONObject account = new JSONObject("{\"permissions\":[\"COURIER_DELIVERY_VIEW\",\"KITCHEN_VIEW\",\"OTHER\"]}");
        check(StaffCards.available(account).equals(List.of(StaffCards.Screen.COURIER, StaffCards.Screen.KITCHEN)));
        check(StaffCards.available(new JSONObject()).isEmpty());

        JSONArray courier = new JSONArray("[{\"status\":\"READY\",\"deliveryAddress\":\"Sergeli\",\"order\":{\"status\":\"SERVED\",\"displayOrderNumber\":\"17\",\"orderNumber\":\"internal\",\"outstandingAmount\":\"12500.50\"}}]");
        StaffCards.Row c = StaffCards.parse(StaffCards.Screen.COURIER, courier).get(0);
        check(c.title.equals("#17")); check(c.status.startsWith("Yo‘lda")); check(c.detail.contains("12 500.5 so‘m"));
        check(!c.detail.contains("internal"));
        check(StaffCards.amount("1e4").isEmpty());
        check(StaffCards.amount("0").equals("0 so‘m"));

        JSONObject kitchen = new JSONObject("{\"items\":[{\"status\":\"READY\",\"order\":{\"orderNumber\":\"71\",\"status\":\"READY\"},\"items\":[{\"productName\":\"Lavash\",\"quantity\":\"2\"}]}]}");
        StaffCards.Row k = StaffCards.parse(StaffCards.Screen.KITCHEN, kitchen).get(0);
        check(k.title.equals("#71") && k.status.equals("Tayyor") && k.detail.equals("2× Lavash"));
        JSONArray shifts = new JSONArray("[{\"shiftNumber\":47,\"status\":\"CLOSED\",\"openedAt\":\"2026-12-16T05:01:00Z\",\"salesTotal\":\"12000.00\"}]");
        StaffCards.Row s = StaffCards.parse(StaffCards.Screen.SHIFTS, shifts).get(0);
        check(s.title.equals("#47") && s.status.equals("Yopiq"));
        check(s.detail.contains("16.12 · 10:01") && s.detail.contains("12 000 so‘m"));
        JSONArray over = new JSONArray();
        for (int i=0; i<60; i++) over.put(shifts.get(0));
        check(StaffCards.parse(StaffCards.Screen.SHIFTS, over).size()==25);
        try { StaffCards.parse(StaffCards.Screen.COURIER, new JSONObject()); throw new AssertionError("wrong envelope accepted"); }
        catch (JSONException expected) { /* response shape mismatch is not an empty list */ }
        System.out.println("Staff permissions, localized server fields, Uzbekistan time and bounded lists verified.");
    }
    private static void check(boolean pass) {
        if (!pass) throw new AssertionError("staff cards assertion failed");
    }
}
