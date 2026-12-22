package uz.mazettofood.tv;

import java.util.ArrayList;
import java.util.List;

/** Keep the latest eligible row visible while all other rows rotate independently. */
final class BoardDisplay {
    static final int POLL_INTERVAL_MS = 1250;
    private static final int MIN_AFTER_RESPONSE_MS = 250;
    static final int PAIR_POLL_MS = 3200;
    static final int LONG_BACKOFF_MS = 7000;
    private static final int PAGE_MS = 6500;

    /** Bound request rate without adding a full sleep on top of network latency. */
    static int healthyDelay(long elapsedMillis) {
        return (int) Math.max(MIN_AFTER_RESPONSE_MS, POLL_INTERVAL_MS - Math.max(0L, elapsedMillis));
    }

    static int errorDelay(boolean paired, int status, int failures) {
        if (!paired || status == 429 || failures >= 3) return LONG_BACKOFF_MS;
        return failures == 1 ? 1500 : 3000;
    }

    static <T> List<T> page(List<T> values, long now, int capacity, boolean newestFirst) {
        int size = values.size();
        if (size <= capacity) return values;
        if (capacity < 2) throw new IllegalArgumentException("At least two slots required");
        int rotatingSlots = capacity - 1;
        int rotatingSize = size - 1;
        int count = (rotatingSize + rotatingSlots - 1) / rotatingSlots;
        int start = (int) ((now / PAGE_MS) % count) * rotatingSlots;
        int offset = newestFirst ? 1 : 0;
        List<T> result = new ArrayList<>(capacity);
        result.add(values.get(newestFirst ? 0 : size - 1));
        result.addAll(values.subList(start + offset, Math.min(start + rotatingSlots, rotatingSize) + offset));
        return result;
    }

    private BoardDisplay() {}
}
