package uz.mazettofood.tv;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.LinkedHashSet;
import java.util.Set;

final class ReadyChime {
    private final Set<String> seen = new LinkedHashSet<>();

    void reset() {
        seen.clear();
    }

    List<String> update(Collection<String> currentReady, Set<String> eligible) {
        List<String> newlyReady = new ArrayList<>();
        for (String id : currentReady) {
            // The first successful snapshot after startup or a scope change is
            // authoritative too. Still-ready eligible orders must not wait a full minute.
            if (seen.add(id) && eligible.contains(id)) newlyReady.add(id);
        }
        // Bound memory while keeping all currently displayed order IDs.
        if (seen.size() > 4096) {
            Set<String> visible = new LinkedHashSet<>(currentReady);
            java.util.Iterator<String> iterator = seen.iterator();
            while (seen.size() > 2048 && iterator.hasNext()) {
                if (!visible.contains(iterator.next())) iterator.remove();
            }
        }
        return newlyReady;
    }
}
