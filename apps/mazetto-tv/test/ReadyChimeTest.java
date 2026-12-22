package uz.mazettofood.tv;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.LinkedHashSet;

public final class ReadyChimeTest {
    public static void main(String[] args) throws IOException {
        ReadyChime chime = new ReadyChime();
        check(legacy(chime, Arrays.asList("a"), true).equals(Collections.singletonList("a")), "first fresh board announces a still-ready order");
        check(legacy(chime, Arrays.asList("a", "b"), true).equals(Collections.singletonList("b")), "new ready order chimes");
        check(legacy(chime, Arrays.asList("a", "b"), true).isEmpty(), "repeat poll is silent");
        check(legacy(chime, Collections.emptyList(), true).isEmpty(), "empty poll is silent");
        check(legacy(chime, Arrays.asList("b"), true).isEmpty(), "already seen order is silent");
        check(legacy(chime, Arrays.asList("c"), false).isEmpty(), "sound off is silent");
        check(legacy(chime, Arrays.asList("c"), true).isEmpty(), "sound enable does not replay");
        chime.reset();
        check(legacy(chime, Arrays.asList("d"), true).equals(Collections.singletonList("d")), "first fresh board after scope reset announces ready orders");
        check(legacy(chime, Arrays.asList("d", "e"), true).equals(Collections.singletonList("e")), "new transition after reconnect chimes");
        check(legacy(chime, Arrays.asList("d", "e", "h", "g", "h"), true)
                .equals(Arrays.asList("h", "g")), "batch order and dedup");
        check(ReadySoundPolicy.shouldAnnounce(true, false, true), "selective true overrides legacy mixed mute");
        check(!ReadySoundPolicy.shouldAnnounce(true, true, false), "selective false stays silent");
        check(!ReadySoundPolicy.shouldAnnounce(true, true, null), "missing row flag stays silent in selective mode");
        check(!ReadySoundPolicy.shouldAnnounce(true, true, "true"), "string flags are not permission");
        check(ReadySoundPolicy.shouldAnnounce(null, true, null), "legacy enabled boards announce without flags");
        check(!ReadySoundPolicy.shouldAnnounce(null, false, true), "legacy mute remains authoritative");
        chime.reset();
        check(chime.update(Arrays.asList("old", "initial-muted"), Collections.singleton("old")).equals(Collections.singletonList("old")), "selective initial snapshot never announces muted orders");
        check(chime.update(Arrays.asList("old", "muted", "new"), Collections.singleton("new"))
                .equals(Collections.singletonList("new")), "selective mixed policy plays only eligible transition");
        check(chime.update(Arrays.asList("old", "muted", "new"), Collections.singleton("muted")).isEmpty(),
                "permission change never replays a previously muted order");
        chime.reset();
        check(chime.update(Arrays.asList("offline"), Collections.singleton("offline")).equals(Collections.singletonList("offline")),
                "first snapshot in refreshed scope does not delay ready speech");
        check(chime.update(Arrays.asList("offline", "live"), Collections.singleton("live"))
                .equals(Collections.singletonList("live")), "eligible order after scope reset plays");
        check(ReadyVoice.SPEAK_SPEED_PERCENT == 90, "TV announcements run at 90% speed");
        check(ReadyVoice.playbackMillis(24_000, 90) == 1112,
                "speech timeout rounds up at 90% speed, not the chime duration");
        check(ReadyVoice.playbackMillis(24_000, 100) == 1000, "native rate fallback retains timing");
        ReadyVoice voice = ReadyVoice.load(Files.newInputStream(Paths.get(args[0])));
        for (int i = 1; i <= 200; i++) verifyAudio(voice, Integer.toString(i));
        for (String code : Arrays.asList("#103", "151", "200", "201", "909", "1000", "999999", "WEB1", "001", "A/2-9"))
            verifyAudio(voice, code);
        for (int i=1;i<=200;i++) check(ReadyVoice.labels(String.valueOf(i)).equals(Collections.singletonList("n_"+i)), "complete phrase "+i);
        check(ReadyVoice.labels("201").equals(Arrays.asList("ikki","yuz","birinchi","ready")), "exact fallback ordinal order");
        check(ReadyVoice.labels("WEB1").equals(Arrays.asList("letter_w", "letter_e", "letter_b", "bir", "code_ready")), "exact web code");
        check(voice.audio("<bad>").length == 0, "invalid code is silent");
        boolean rejected = false;
        try {
            ReadyVoice.load(new ByteArrayInputStream(new byte[] {0, 0, 0, 0, 0, 0}));
        } catch (IOException expected) {
            rejected = true;
        }
        check(rejected, "bad asset is rejected");
        System.out.println("Ready transitions, speech timing and actual packaged audio checks passed.");
    }
    private static List<String> legacy(ReadyChime chime, List<String> ids, boolean enabled) {
        return chime.update(ids, enabled ? new LinkedHashSet<>(ids) : Collections.emptySet());
    }

    private static void verifyAudio(ReadyVoice voice, String code) {
        short[] samples = voice.audio(code);
        int peak = 0;
        for (short sample : samples) peak = Math.max(peak, Math.abs((int) sample));
        check(samples.length > 12_000 && samples.length < 24_000 * 16
                && peak > 1000 && peak < 32000, "non-clipped audible clip: " + code);
    }
    private static void check(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }
}
