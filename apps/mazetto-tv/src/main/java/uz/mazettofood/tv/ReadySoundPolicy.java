package uz.mazettofood.tv;

final class ReadySoundPolicy {
    private ReadySoundPolicy() {}

    static boolean shouldAnnounce(Object selectiveSound, boolean legacySoundEnabled, Object rowAnnounce) {
        // Legacy mute may protect older APKs from mixed policies. This APK honors only
        // explicit JSON true flags when selective mode is advertised.
        return Boolean.TRUE.equals(selectiveSound) ? Boolean.TRUE.equals(rowAnnounce) : legacySoundEnabled;
    }
}
