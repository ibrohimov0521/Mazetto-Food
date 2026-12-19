package uz.mazettofood.staff.nativeapp;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Converts the authoritative read APIs into bounded presentation rows. */
final class StaffCards {
    static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("dd.MM · HH:mm")
            .withZone(ZoneId.of("Asia/Tashkent"));
    enum Screen {
        COURIER("Yetkazmalar", "COURIER_DELIVERY_VIEW", "/courier/orders?limit=25&offset=0"),
        KITCHEN("Oshxona", "KITCHEN_VIEW", "/kitchen/orders"),
        SHIFTS("Smenalar", "SHIFT_VIEW_BRANCH", "/shifts?limit=25&offset=0");
        final String label, permission, endpoint;
        Screen(String label, String permission, String endpoint) {
            this.label = label; this.permission = permission; this.endpoint = endpoint;
        }
    }
    static final class Row {
        final String title, status, detail, activeDeliveryId, courierId;
        Row(String title, String status, String detail) { this(title, status, detail, "", ""); }
        Row(String title, String status, String detail, String activeDeliveryId, String courierId) {
            this.title=title; this.status=status; this.detail=detail;
            this.activeDeliveryId=activeDeliveryId; this.courierId=courierId;
        }
    }

    static List<Screen> available(JSONObject user) {
        List<Screen> screens = new ArrayList<>();
        JSONArray permissions = user.optJSONArray("permissions");
        if (permissions == null) return screens;
        for (Screen screen : Screen.values()) {
            for (int i = 0; i < permissions.length(); i++) {
                if (screen.permission.equals(permissions.optString(i))) {
                    screens.add(screen);
                    break;
                }
            }
        }
        return screens;
    }

    static List<Row> parse(Screen screen, Object data) throws JSONException {
        JSONArray items = screen == Screen.KITCHEN && data instanceof JSONObject
                ? ((JSONObject) data).optJSONArray("items")
                : data instanceof JSONArray ? (JSONArray) data : null;
        if (items == null) throw new JSONException("Unexpected staff response");
        List<Row> rows = new ArrayList<>();
        for (int i = 0; i < Math.min(25, items.length()); i++) {
            JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            if (screen == Screen.SHIFTS) {
                JSONObject branch = o.optJSONObject("branch");
                String branchName = label(branch, "name");
                String opened = date(label(o, "openedAt")), closed = date(label(o, "closedAt"));
                String total = amount(label(o, "salesTotal"));
                String detail = join(branchName, join(opened, closed.isEmpty() ? "" : "Yopildi " + closed));
                rows.add(new Row(number(label(o, "shiftNumber")), status(label(o, "status")),
                        join(detail, total.isEmpty() ? "" : "Savdo: " + total)));
                continue;
            }
            JSONObject order = o.optJSONObject("order");
            if (order == null) continue;
            String orderNo = first(label(order, "displayOrderNumber"), label(order, "orderNumber"));
            String state = status(screen == Screen.KITCHEN ? first(label(o, "status"), label(order, "status")) : first(label(order, "status"), label(o, "status")));
            if (screen == Screen.COURIER) {
                String due = amount(label(order, "outstandingAmount"));
                boolean enRoute = "SERVED".equals(label(order, "status"));
                rows.add(new Row(number(orderNo), state,
                        join(label(o, "deliveryAddress"), due.isEmpty() ? "" : "Qolgan to‘lov: " + due),
                        enRoute ? label(o, "id") : "", enRoute ? label(order, "servedById") : ""));
            } else {
                JSONArray products = o.optJSONArray("items");
                if (products == null) products = order.optJSONArray("items");
                String detail = productSummary(products);
                rows.add(new Row(number(orderNo), state,
                        join(detail, date(label(o, "createdAt")))));
            }
        }
        return rows;
    }
    private static String productSummary(JSONArray products) {
        if (products == null) return "";
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < Math.min(products.length(), 4); i++) {
            JSONObject p = products.optJSONObject(i);
            String name = label(p, "productName");
            if (name.isEmpty()) continue;
            if (result.length() > 0) result.append(" · ");
            String qty = label(p, "quantity");
            if (!qty.isEmpty()) result.append(qty).append("× ");
            result.append(name);
        }
        if (products.length() > 4) result.append(" · …");
        return result.toString();
    }
    static String label(JSONObject o, String field) {
        if (o == null || o.isNull(field)) return "";
        String value = o.optString(field, "").trim();
        return value.length() > 160 ? value.substring(0, 159) + "…" : value;
    }
    private static String first(String a, String b) { return a.isEmpty() ? b : a; }
    private static String number(String value) { return value.isEmpty() ? "Raqam yo‘q" : "#" + value; }
    private static String join(String a, String b) { return a.isEmpty() ? b : b.isEmpty() ? a : a + "\n" + b; }
    private static String date(String value) {
        if (value.isEmpty()) return "";
        try { return TIME.format(Instant.parse(value)); } catch (RuntimeException e) { return ""; }
    }
    static String amount(String s) {
        if (!s.matches("^-?[0-9]{1,12}(\\.[0-9]{1,2})?$")) return "";
        DecimalFormat f = new DecimalFormat("#,##0.##", DecimalFormatSymbols.getInstance(Locale.US));
        return f.format(new BigDecimal(s)).replace(',', ' ') + " so‘m";
    }
    private static String status(String code) {
        switch (code) {
            case "NEW": return "Yangi";
            case "CONFIRMED": case "ACCEPTED": return "Qabul qilindi";
            case "PREPARING": case "IN_PROGRESS": return "Tayyorlanmoqda";
            case "READY": return "Tayyor";
            case "SERVED": return "Yo‘lda / topshirilmoqda";
            case "COMPLETED": return "Yakunlandi";
            case "CANCELLED": return "Bekor qilingan";
            case "OPEN": return "Ochiq";
            case "CLOSED": return "Yopiq";
            default: return "Holat ko‘rsatilmagan";
        }
    }
}
