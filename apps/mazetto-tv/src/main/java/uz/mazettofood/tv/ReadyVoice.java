package uz.mazettofood.tv;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

final class ReadyVoice {
    static final int RATE = 24000;
    static final int SPEAK_SPEED_PERCENT = 90;

    static long playbackMillis(int sampleCount, int speedPercent) {
        long perSecond = (long) RATE * speedPercent;
        return (sampleCount * 100_000L + perSecond - 1) / perSecond;
    }
    private static final int GAP = RATE * 32 / 1000;
    private static final int MAX_BYTES = 10 * 1024 * 1024;
    private static final String[] ONES = {"", "bir", "ikki", "uch", "to'rt", "besh", "olti", "yetti", "sakkiz", "to'qqiz"};
    private static final String[] TENS = {"", "o'n", "yigirma", "o'ttiz", "qirq", "ellik", "oltmish", "yetmish", "sakson", "to'qson"};
    private static final short[] DECODED = decoder();
    private final Map<String, byte[]> clips;

    private final Map<String, byte[]> groupClips;

    private ReadyVoice(Map<String, byte[]> clips) {
        this.clips = clips;
        groupClips = new HashMap<>(clips);
        for (Map.Entry<String, byte[]> entry : clips.entrySet()) {
            String key = entry.getKey();
            if (key.startsWith("n_") || key.startsWith("letter_")
                    || key.equals("ready") || key.equals("code_ready")) continue;
            byte[] compact = compactPauses(entry.getValue());
            if (compact != entry.getValue()) groupClips.put(key, compact);
        }
    }

    static ReadyVoice load(InputStream stream) throws IOException {
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(stream))) {
            if (in.readInt() != 0x4d545632) throw new IOException("Invalid Mazetto voice asset");
            int count = in.readUnsignedShort(), total = 0;
            if (count < 1 || count > 300) throw new IOException("Invalid voice clip count");
            Map<String, byte[]> entries = new HashMap<>();
            for (int i = 0; i < count; i++) {
                int nameLength = in.readUnsignedByte();
                if (nameLength < 1 || nameLength > 32) throw new IOException("Invalid voice clip name");
                byte[] name = new byte[nameLength];
                in.readFully(name);
                int length = in.readInt();
                if (length < 1 || length > 5 * RATE || total > MAX_BYTES - length)
                    throw new IOException("Invalid voice clip length");
                byte[] clip = new byte[length];
                in.readFully(clip);
                total += length;
                if (entries.put(new String(name, StandardCharsets.UTF_8), clip) != null)
                    throw new IOException("Duplicate voice clip");
            }
            if (in.read() != -1) throw new IOException("Trailing voice data");
            return new ReadyVoice(entries);
        }
    }

    short[] audio(String displayedNumber) {
        List<String> names = labels(displayedNumber);
        return render(names, clips);
    }

    boolean canGroup(String displayedNumber) {
        String code = clean(displayedNumber);
        return code.length() <= 4 && NUMBER.matcher(code).matches() && clips.containsKey("ready");
    }

    short[] groupIntro() { return render(Collections.singletonList("ready"), clips); }

    short[] groupNumber(String displayedNumber) {
        String code = clean(displayedNumber);
        if (code.length() > 4 || !NUMBER.matcher(code).matches()) return new short[0];
        List<String> names = new ArrayList<>(6);
        ordinal(Integer.parseInt(code), names);
        return render(names, groupClips);
    }

    private short[] render(List<String> names, Map<String, byte[]> clips) {
        if (names.isEmpty()) return new short[0];
        int len = GAP * (names.size() - 1), offset = 0;
        for (String name : names) {
            byte[] data = clips.get(name);
            if (data == null) return new short[0];
            len += data.length;
        }
        short[] output = new short[len];
        for (String name : names) {
            for (byte value : clips.get(name)) output[offset++] = DECODED[value + 128];
            offset += GAP;
        }
        return output;
    }

    /** Trim only sustained, near-silent interior pauses from overload-mode tokens.
     * Keep both edges at least 100ms, short phonetic gaps and all normal speech intact. */
    private static byte[] compactPauses(byte[] clip) {
        final int window = RATE / 100;
        final int edge = RATE / 10;
        final int minQuiet = RATE * 55 / 100;
        final int quietLimit = 24; // µ-law peak, about 230 PCM units out of 32767.
        int quietStart = -1, copied = 0;
        ByteArrayOutputStream compact = null;
        for (int pos = edge; pos + window <= clip.length - edge; pos += window) {
            boolean quiet = true;
            for (int i = pos; i < pos + window; i++) {
                if (Math.abs(clip[i]) > quietLimit) {
                    quiet = false;
                    break;
                }
            }
            if (quiet) {
                if (quietStart < 0) quietStart = pos;
            } else if (quietStart >= 0) {
                if (pos - quietStart >= minQuiet) {
                    if (compact == null) compact = new ByteArrayOutputStream(clip.length);
                    compact.write(clip, copied, quietStart + edge - copied);
                    copied = pos - edge;
                }
                quietStart = -1;
            }
        }
        if (compact == null) return clip;
        compact.write(clip, copied, clip.length - copied);
        return compact.toByteArray();
    }

    private static final java.util.regex.Pattern NUMBER = java.util.regex.Pattern.compile("[1-9][0-9]{0,5}");
    private static final java.util.regex.Pattern PREFIX = java.util.regex.Pattern.compile("^# *");

    private static String clean(String number) {
        return PREFIX.matcher(number.trim()).replaceFirst("");
    }

    static List<String> labels(String number) {
        String code = clean(number);
        if (!code.matches("[A-Za-z0-9][A-Za-z0-9 /-]{0,19}")) return Collections.emptyList();
        List<String> labels = new ArrayList<>();
        if (NUMBER.matcher(code).matches()) {
            int n = Integer.parseInt(code);
            if (n <= 150) return Collections.singletonList("n_" + n);
            ordinal(n, labels);
            labels.add("ready");
        } else {
            for (char c : code.toLowerCase(Locale.ROOT).toCharArray()) {
                if (c == '0') labels.add("nol");
                else if (c >= '1' && c <= '9') labels.add(ONES[c - '0']);
                else if (c >= 'a' && c <= 'z') labels.add("letter_" + c);
                else if (c == '-') labels.add("dash");
                else if (c == '/') labels.add("slash");
            }
            labels.add("code_ready");
        }
        return labels;
    }

    private static void ordinal(int n, List<String> out) {
        words(n, out);
        String last = out.remove(out.size() - 1);
        out.add(last + ("aeiou".indexOf(last.charAt(last.length() - 1)) >= 0 ? "nchi" : "inchi"));
    }

    private static void words(int n, List<String> out) {
        if (n >= 1000) {
            if (n >= 2000) words(n/1000,out);
            out.add("ming");
            n %= 1000;
        }
        if (n >= 100) {
            if (n >= 200) out.add(ONES[n/100]);
            out.add("yuz");
            n %= 100;
        }
        if (n >= 10) out.add(TENS[n/10]);
        if (n%10 != 0) out.add(ONES[n%10]);
    }

    private static short[] decoder() {
        short[] table = new short[256];
        for (int value = -127; value <= 127; value++) {
            double decoded = Math.expm1(Math.abs(value) * Math.log(256) / 127.0) / 255;
            table[value + 128] = (short) Math.round(Math.copySign(decoded * 32767, value));
        }
        return table;
    }
}
