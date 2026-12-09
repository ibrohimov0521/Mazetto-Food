package uz.mazettofood.tv;

import java.util.Arrays;
import java.util.Collections;

public final class ReadyChimeTest {
    public static void main(String[] args) {
        ReadyChime chime = new ReadyChime();
        check(!chime.update(Arrays.asList("a"), true), "initial snapshot is silent");
        check(chime.update(Arrays.asList("a", "b"), true), "new ready order chimes");
        check(!chime.update(Arrays.asList("a", "b"), true), "repeat poll is silent");
        check(!chime.update(Collections.emptyList(), true), "empty poll is silent");
        check(!chime.update(Arrays.asList("b"), true), "already seen order is silent");
        check(!chime.update(Arrays.asList("c"), false), "sound off is silent");
        check(!chime.update(Arrays.asList("c"), true), "sound enable does not replay");
        chime.reset();
        check(!chime.update(Arrays.asList("d"), true), "reconnect snapshot is silent");
        check(chime.update(Arrays.asList("d", "e"), true), "new transition after reconnect chimes");
        System.out.println("9 ReadyChime checks passed");
    }
    private static void check(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }
}
