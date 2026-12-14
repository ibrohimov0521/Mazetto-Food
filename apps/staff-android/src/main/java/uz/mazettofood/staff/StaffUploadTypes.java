package uz.mazettofood.staff;

import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

final class StaffUploadTypes {
    private StaffUploadTypes() {}

    static String[] allowed(String[] requested) {
        Set<String> result = new LinkedHashSet<>();
        if (requested != null) {
            for (String entry : requested) {
                if (entry == null) continue;
                for (String raw : entry.split(",")) {
                    String type = raw.trim().toLowerCase(Locale.ROOT);
                    if ("application/pdf".equals(type) || "image/*".equals(type) ||
                            type.matches("image/[a-z0-9][a-z0-9.+-]*")) result.add(type);
                }
            }
        }
        return result.toArray(new String[0]);
    }

    static String pickerType(String[] types) {
        if (types.length == 1) return types[0];
        for (String type : types) if (!type.startsWith("image/")) return "*/*";
        return "image/*";
    }

    static boolean matches(String[] types, String contentType) {
        if (types == null || contentType == null) return false;
        String mime = contentType.trim().toLowerCase(Locale.ROOT);
        if (!(mime.equals("application/pdf") || mime.matches("image/[a-z0-9][a-z0-9.+-]*"))) return false;
        for (String type : types) {
            if (type.equals(mime) || ("image/*".equals(type) && mime.startsWith("image/"))) return true;
        }
        return false;
    }
}
