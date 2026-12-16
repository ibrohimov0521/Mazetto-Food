package uz.mazettofood.staff.nativeapp;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

public final class NativeStaffApiPolicyTest {
    public static void main(String[] args) throws Exception {
        for (String path : new String[]{"/kitchen/orders", "/kitchen/orders?active=true",
                "/courier/orders", "/cash-register/courier-shift", "/auth/me", "/shifts"}) {
            if (!NativeStaffApi.allowedRead(path)) throw new AssertionError(path);
        }
        for (String path : new String[]{null, "https://outside.invalid", "//outside.invalid/",
                "/kitchen/orders/cancel", "/auth/refresh", "/shiftsElse", "/courier/../auth/me",
                "/courier/%2e%2e/auth/me", "/courier/orders#fragment", "/courier/orders?x=1\n"}) {
            if (NativeStaffApi.allowedRead(path)) throw new AssertionError(path);
        }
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
