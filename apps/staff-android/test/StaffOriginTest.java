package uz.mazettofood.staff;

public final class StaffOriginTest {
    private static void require(boolean condition, String scenario) {
        if (!condition) throw new AssertionError(scenario);
    }

    public static void main(String[] args) {
        require(StaffOrigin.trusted(StaffOrigin.HOME), "exact staff site");
        require(StaffOrigin.trusted("https://POS.MAZETTOFOOD.UZ:443/login"), "canonical HTTPS");
        for (String bad : new String[] {
                "http://pos.mazettofood.uz/", "https://pos.mazettofood.uz:444/",
                "https://pos.mazettofood.uz.evil.example/", "https://pos.mazettofood.uz@evil.example/",
                "https://evil@pos.mazettofood.uz/", "https://pos.mazettofood.uz./",
                "file:///data/local/tmp/", "content://com.example/", "javascript:alert(1)",
                "intent://pos.mazettofood.uz/#Intent;scheme=https;end", "https://mazettofood.uz/"
        }) require(!StaffOrigin.trusted(bad), bad);
        require(StaffOrigin.external("https://www.google.com/maps/dir/?destination=1", true) == StaffOrigin.External.MAP, "gesture maps");
        require(StaffOrigin.external("https://yandex.uz/maps/?rtext=1", false) == StaffOrigin.External.NONE, "no auto map");
        require(StaffOrigin.external("https://www.google.com/search", true) == StaffOrigin.External.NONE, "unrelated external route");
        require(StaffOrigin.external("https://maps.google.com.evil.example/", true) == StaffOrigin.External.NONE, "lookalike map host");
        require(StaffOrigin.external("tel:+998901234567", true) == StaffOrigin.External.DIAL, "dial requires user action");
        require(StaffOrigin.external("tel:*123%23", true) == StaffOrigin.External.NONE, "no dial service codes");
        require(StaffOrigin.external("tel:+998901234567", false) == StaffOrigin.External.NONE, "no automatic dial");
        System.out.println("Staff WebView origin / external navigation policy tests passed.");
    }
}
