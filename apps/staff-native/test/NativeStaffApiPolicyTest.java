package uz.mazettofood.staff.nativeapp;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

public final class NativeStaffApiPolicyTest {
    public static void main(String[] args) throws Exception {
        for (String path : new String[]{"/kitchen/orders", "/kitchen/orders?active=true",
                "/courier/orders", "/courier/tracking/eligible", "/courier/navigation/access", "/courier/navigation/plan", "/courier/orders/demo/location", "/courier/orders/demo/navigation", "/cash-register/courier-shift", "/auth/me", "/shifts"}) {
            if (!NativeStaffApi.allowedRead(path)) throw new AssertionError(path);
        }
        for (String path : new String[]{null, "https://outside.invalid", "//outside.invalid/",
                "/kitchen/orders/cancel", "/auth/refresh", "/shiftsElse", "/courier/../auth/me",
                "/courier/%2e%2e/auth/me", "/courier/orders#fragment", "/courier/orders?x=1\n"}) {
            if (NativeStaffApi.allowedRead(path)) throw new AssertionError(path);
        }
        if (NativeStaffApi.allowedRead("/courier/orders/demo/native-location/fix") ||
                NativeStaffApi.allowedRead("/courier/manage") ||
                !NativeStaffApi.locationPath("qa-order_1").equals("/courier/orders/qa-order_1"))
            throw new AssertionError("GPS origin and path policy");
        for (String id : new String[]{"", "order/../staff", "order?x=1", "https://foreign"}) {
            try { NativeStaffApi.locationPath(id); throw new AssertionError("Accepted bad order ID"); }
            catch (IllegalArgumentException expected) { /* expected */ }
        }
        if (!NativeStaffApi.validFix(41.31, 69.25, 24) ||
                NativeStaffApi.validFix(41.31, 69.25, 101) ||
                NativeStaffApi.validFix(Double.NaN, 69.25, 12) ||
                NativeStaffApi.validFix(41.31, 181, 12) ||
                !NativeStaffApi.validLocationSession("89c771ad-5269-4b2f-8ed5-9aa030550ca0") ||
                NativeStaffApi.validLocationSession("not-a-session"))
            throw new AssertionError("Only precise, valid location and session data");
        byte[] utf8 = "O‘zbekcha".getBytes(StandardCharsets.UTF_8);
        if (!NativeStaffApi.readBounded(new ByteArrayInputStream(utf8)).equals("O‘zbekcha"))
            throw new AssertionError("UTF-8 decoding");
        NativeStaffApi.readBounded(new ByteArrayInputStream(new byte[1048576]));
        try {
            NativeStaffApi.readBounded(new ByteArrayInputStream(new byte[1048577]));
            throw new AssertionError("Response limit");
        } catch (IOException expected) {
            if (!expected.getMessage().contains("katta")) throw expected;
        }
        if (!NativeStaffApi.errorMessage(409, "STAFF_SESSION_ALREADY_ACTIVE", "/auth/login").contains("boshqa qurilmada"))
            throw new AssertionError("409 staff session explanation");
        if (NativeStaffApi.errorMessage(500, "<unsanitized>", "/auth/login").contains("<unsanitized>"))
            throw new AssertionError("Raw server error must not reach the UI");
        System.out.println("Native staff policy: safe paths, response size, UTF-8 and private error render passed.");
    }
}
