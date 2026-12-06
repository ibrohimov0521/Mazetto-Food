package uz.mazettofood.staff;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** Intentionally restricts the web and geolocation grants to the staff origin. */
final class StaffOrigin {
    static final String HOME = "https://pos.mazettofood.uz/";
    private static final String HOST = "pos.mazettofood.uz";
    private static final Set<String> MAP_HOSTS = new HashSet<>(Arrays.asList(
            "www.google.com", "maps.google.com", "maps.app.goo.gl",
            "yandex.com", "yandex.uz", "maps.yandex.com", "maps.yandex.uz"));

    private StaffOrigin() {}

    enum External { NONE, MAP, DIAL }

    static boolean trusted(String url) {
        URI uri = uri(url);
        return https(uri) && HOST.equalsIgnoreCase(uri.getHost());
    }

    static External external(String url, boolean userGesture) {
        if (!userGesture) return External.NONE;
        URI uri = uri(url);
        if (uri == null) return External.NONE;
        if ("tel".equalsIgnoreCase(uri.getScheme()) &&
                uri.getRawSchemeSpecificPart().matches("\\+?[0-9().-]{3,24}")) {
            return External.DIAL;
        }
        if (https(uri) && MAP_HOSTS.contains(uri.getHost().toLowerCase(Locale.ROOT))) {
            String path = uri.getPath();
            if (uri.getHost().equalsIgnoreCase("maps.app.goo.gl") ||
                    uri.getHost().toLowerCase(Locale.ROOT).startsWith("maps.") ||
                    (path != null && (path.equals("/maps") || path.startsWith("/maps/")))) {
                return External.MAP;
            }
        }
        return External.NONE;
    }

    private static URI uri(String value) {
        if (value == null) return null;
        try { return URI.create(value); }
        catch (IllegalArgumentException invalid) { return null; }
    }

    private static boolean https(URI uri) {
        return uri != null && "https".equalsIgnoreCase(uri.getScheme()) &&
                uri.getHost() != null && uri.getUserInfo() == null &&
                (uri.getPort() == -1 || uri.getPort() == 443);
    }
}
