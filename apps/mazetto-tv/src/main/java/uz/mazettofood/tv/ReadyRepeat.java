package uz.mazettofood.tv;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Schedules only from fresh ready-board snapshots; temporarily pause playback on loss of freshness. */
final class ReadyRepeat {
    static final long INTERVAL_MS = 60_000;
    private final Set<String> unspoken = new HashSet<>();
    private final Map<String, Long> nextDue = new LinkedHashMap<>();

    void reset() {
        nextDue.clear();
        unspoken.clear();
    }

    List<String> due(Collection<String> eligibleReady, Collection<String> newlyReady, long now) {
        Set<String> eligible = new HashSet<>(eligibleReady);
        Set<String> firstAnnouncements = new HashSet<>(newlyReady);
        nextDue.keySet().retainAll(eligible);
        unspoken.retainAll(eligible);
        for (String id : eligibleReady) {
            if (nextDue.containsKey(id)) continue;
            boolean first = firstAnnouncements.contains(id);
            if (first) unspoken.add(id);
            nextDue.put(id, first ? now : now + INTERVAL_MS);
        }
        List<String> result = new ArrayList<>();
        for (Map.Entry<String, Long> entry : nextDue.entrySet()) {
            if (entry.getValue() <= now) result.add(entry.getKey());
        }
        // A bounded player queue may defer a row. Give older due rows priority on the next poll.
        result.sort(Comparator.comparingLong(nextDue::get));
        return result;
    }

    boolean isFirst(String id) { return unspoken.contains(id); }

    void failed(String id, long now) {
        if (nextDue.containsKey(id)) nextDue.put(id, now + 5000);
    }

    void completed(String id, long startTime) {
        // Preserve the one-minute start cadence, but only commit it after actual playback.
        unspoken.remove(id);
        if (nextDue.containsKey(id)) nextDue.put(id, startTime + INTERVAL_MS);
    }
}
