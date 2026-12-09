package uz.mazettofood.tv;

import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Set;

final class ReadyChime {
    private final Set<String> seen = new LinkedHashSet<>();
    private boolean initialized;

    void reset() {
        initialized = false;
        seen.clear();
    }

    boolean update(Collection<String> currentReady, boolean soundEnabled) {
        boolean play = false;
        for (String id : currentReady) {
            if (seen.add(id) && initialized && soundEnabled) play = true;
        }
        // Bound memory while keeping all currently displayed order IDs.
        if (seen.size() > 4096) {
            Set<String> visible = new LinkedHashSet<>(currentReady);
            java.util.Iterator<String> iterator = seen.iterator();
            while (seen.size() > 2048 && iterator.hasNext()) {
                if (!visible.contains(iterator.next())) iterator.remove();
            }
        }
        initialized = true;
        return play;
    }
}
