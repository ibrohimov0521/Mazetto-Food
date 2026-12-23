package uz.mazettofood.tv;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public final class ReadyRepeatTest {
    private static int count;
    private static final List<String> NONE = Collections.emptyList();

    public static void main(String[] args) {
        ReadyRepeat repeat = new ReadyRepeat();
        expect(repeat.due(ids("a"), NONE, 200), NONE, "initial snapshot is silent");
        expect(repeat.due(ids("a"), NONE, 60_199), NONE, "before one minute is silent");
        expect(repeat.due(ids("a"), NONE, 60_200), ids("a"), "baseline repeats after one minute");
        repeat.completed("a", 64_000);
        expect(repeat.due(ids("a"), NONE, 123_999), NONE, "minute measured from playback start");
        expect(repeat.due(ids("a"), NONE, 124_000), ids("a"), "exactly one minute from delayed start");
        repeat.completed("a", 124_000);
        expect(repeat.due(NONE, NONE, 184_000), NONE, "picked-up row does not speak");
        expect(repeat.due(ids("a"), NONE, 184_001), NONE, "ineligible then eligible starts a fresh minute");

        repeat.reset();
        expect(repeat.due(ids("a", "a", "b"), ids("a", "c"), 1_000), ids("a"), "only eligible new order plays once");
        repeat.completed("a", 1_010);
        expect(repeat.due(ids("a", "b"), NONE, 61_000), ids("b"), "different orders have independent due times");
        expect(repeat.due(ids("a", "b", "c"), ids("c"), 61_010), ids("b", "a", "c"), "queue deferrals prioritized and never silently dropped");
        repeat.completed("b", 61_011);
        expect(repeat.due(ids("a", "b", "c"), NONE, 61_012), ids("a", "c"), "played row no longer due");
        expect(repeat.due(ids("b", "c"), NONE, 61_013), ids("c"), "stale queued row removed on fresh snapshot");
        repeat.completed("a", 61_014);
        expect(repeat.due(ids("a", "b", "c"), NONE, 61_015), ids("c"), "stale start callback cannot resurrect removed row");

        repeat.reset();
        expect(repeat.due(ids("waiting"), NONE, 99_000), NONE, "reconnect baseline does not replay");
        expect(repeat.due(ids("waiting"), NONE, 159_000), ids("waiting"), "fresh reconnect starts a new minute");
        repeat.completed("waiting", 1_000_000);
        expect(repeat.due(ids("waiting"), NONE, 1_000_001), NONE, "no burst after missing minutes");
        expect(repeat.due(NONE, ids("waiting"), 1_060_000), NONE, "sound disabled cannot announce");
        expect(repeat.due(ids("waiting"), NONE, 1_060_001), NONE, "re-enable is silent immediately");
        expect(repeat.due(ids("waiting"), NONE, 1_120_001), ids("waiting"), "re-enabled row resumes on its own schedule");
        repeat.reset();
        String[] burst = new String[48];
        for (int i = 0; i < burst.length; i++) burst[i] = "order-" + i;
        expect(repeat.due(ids(burst), ids(burst), 1_000), ids(burst), "48 distinct burst orders eligible");
        repeat.failed(burst[0], 1200);
        repeat.completed(burst[1], 1_400);
        expect(repeat.due(ids(burst), NONE, 6000), ids(Arrays.copyOfRange(burst, 2, 48)),
                "audio failure does not starve others during cooldown");
        String[] retry = Arrays.copyOfRange(burst, 2, 49);
        retry[46] = burst[0];
        expect(repeat.due(ids(burst), NONE, 6200), ids(retry),
                "fresh reconnect retains the queue and failed clip retries behind earlier due clips");
        expect(repeat.due(ids(Arrays.copyOfRange(burst, 1, 48)), NONE, 6201),
                ids(Arrays.copyOfRange(burst, 2, 48)), "handover during outage removes pending retry");
        System.out.println(count + " timed TV announcement checks passed.");
    }

    private static List<String> ids(String... values) {
        return Arrays.asList(values);
    }

    private static void expect(List<String> actual, List<String> wanted, String behavior) {
        if (!actual.equals(wanted)) throw new AssertionError(behavior + ": " + actual + " vs " + wanted);
        count++;
    }
}
