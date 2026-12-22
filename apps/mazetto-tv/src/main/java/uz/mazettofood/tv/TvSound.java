package uz.mazettofood.tv;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.PlaybackParams;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.BiConsumer;
import java.util.function.Predicate;

/** Every ticket is one complete local utterance, never a network stream or a burst of isolated words. */
final class TvSound {
    private static final int RATE = ReadyVoice.RATE;
    private static final int CHIME_MS = 340;
    private static final int GAP_MS = 80;
    // Leave acoustic drain after the final syllable before releasing the track.
    private static final int TAIL_MS = 180;
    private static final int VOLUME = 9300;
    private static final int MAX_PENDING = 48;
    private static final long MAX_FRESH_MS = 10_000;
    private static final int CHECK_MS = 250;
    private static final int NO_PROGRESS_MS = 3000;
    private static final AudioAttributes CHIME_ATTRIBUTES = attrs(AudioAttributes.CONTENT_TYPE_MUSIC);
    private static final AudioAttributes SPEECH_ATTRIBUTES = attrs(AudioAttributes.CONTENT_TYPE_SPEECH);
    private static final short[] CHIME = chime();

    private final Handler handler;
    private final BiConsumer<String, Long> onCompleted;
    private final Consumer<String> onFailed;
    private long freshUntil;
    private short[] speech;
    private final ArrayDeque<Entry> pending = new ArrayDeque<>();
    private AudioTrack output;
    private ReadyVoice voice;
    private boolean loading, delayNext;
    private Entry playing;
    private enum Stage { CHIME, GAP, SPEECH }
    private Stage stage;
    private int expectedFrames, lastFrames;
    private long checkAfter, hardDeadline, lastProgress;
    private final Runnable afterChime = this::speak;
    private final Runnable afterPlayback = this::checkPlayback;
    private final Runnable afterTicket = () -> { delayNext = false; next(); };

    TvSound(Handler handler, BiConsumer<String, Long> onCompleted, Consumer<String> onFailed) {
        this.handler = handler;
        this.onCompleted = onCompleted;
        this.onFailed = onFailed;
    }

    private static AudioAttributes attrs(int type) {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(type).build();
    }

    void start(Context context, Executor loader) {
        if (voice != null || loading) return;
        loading = true;
        Context app = context.getApplicationContext();
        loader.execute(() -> {
            ReadyVoice loaded = null;
            try {
                int resource = app.getResources().getIdentifier("ready_uz", "raw", app.getPackageName());
                loaded = ReadyVoice.load(app.getResources().openRawResource(resource));
            } catch (RuntimeException | IOException failure) {
                Log.w("MazettoTvSound", "Bundled speech unavailable; using chime", failure);
            }
            final ReadyVoice readyVoice = loaded;
            handler.post(() -> {
                voice = readyVoice;
                loading = false;
                next();
            });
        });
    }

    void update(Map<String, String> audible, List<String> announcements, Predicate<String> isFirst) {
        freshUntil = SystemClock.elapsedRealtime() + MAX_FRESH_MS;
        pending.removeIf(entry -> !entry.number.equals(audible.get(entry.id)));
        if (playing != null && !playing.number.equals(audible.get(playing.id))) {
            String replacement = audible.get(playing.id);
            // A same-scope order may be collected/muted while its previously
            // authorized phrase is in progress. Complete that single phrase,
            // never start another stale one. A changed label must stop at once.
            // Revocation, scope change and lifecycle stop all call stop().
            if (stage != Stage.SPEECH || replacement != null) cancelPlaying();
        }
        Set<String> queued = new HashSet<>();
        for (Entry entry : pending) queued.add(entry.id);
        if (playing != null) queued.add(playing.id);
        enqueue(audible, announcements, isFirst, queued, true);
        enqueue(audible, announcements, isFirst, queued, false);
        next();
    }

    private void enqueue(Map<String, String> audible, List<String> announcements,
                         Predicate<String> isFirst, Set<String> queued, boolean first) {
        for (String id : announcements) {
            if (queued.contains(id) || isFirst.test(id) != first) continue;
            String number = audible.get(id);
            if (number == null) continue;
            if (queued.size() >= MAX_PENDING) {
                if (!first || !deferReminder(queued)) break;
            }
            queued.add(id);
            pending.addLast(new Entry(id, number, first));
        }
    }

    private boolean deferReminder(Set<String> queued) {
        Iterator<Entry> last = pending.descendingIterator();
        while (last.hasNext()) {
            Entry entry = last.next();
            if (entry.first) continue;
            last.remove();
            queued.remove(entry.id);
            return true;
        }
        return false;
    }

    private Entry nextDue() {
        for (Entry entry : pending) if (entry.first) return entry;
        return pending.peekFirst();
    }

    private void next() {
        if (!fresh() || loading || playing != null || delayNext) return;
        Entry upcoming = nextDue();
        if (upcoming == null) return;
        pending.remove(upcoming);
        playing = upcoming;
        speech = voice == null ? new short[0] : voice.audio(playing.number);
        playing.started = SystemClock.elapsedRealtime();
        stage = Stage.CHIME;
        if (!play(CHIME, CHIME_ATTRIBUTES, false)) finish(false);
    }

    private boolean fresh() {
        return freshUntil > SystemClock.elapsedRealtime();
    }

    void suspend() {
        freshUntil = 0;
        // Already authorized speech can finish. No new utterance starts
        // until a successful board reconfirms this order.
    }

    private void speak() {
        if (playing == null || stage != Stage.GAP) return;
        if (!fresh()) {
            // Requeue via ReadyRepeat on the next eligible snapshot.
            cancelPlaying();
            return;
        }
        if (speech.length == 0) {
            finish(true);
            return;
        }
        stage = Stage.SPEECH;
        short[] withTail = Arrays.copyOf(speech, speech.length + RATE * TAIL_MS / 1000);
        if (!play(withTail, SPEECH_ATTRIBUTES, true)) finish(false);
    }

    private void checkPlayback() {
        if (output == null || playing == null) return;
        long now = SystemClock.elapsedRealtime();
        int frames = -1;
        try {
            frames = output.getPlaybackHeadPosition();
        } catch (RuntimeException ignored) {}
        if (frames >= expectedFrames) {
            handler.removeCallbacks(afterPlayback);
            releaseTrack();
            if (stage == Stage.CHIME) {
                stage = Stage.GAP;
                handler.postDelayed(afterChime, GAP_MS);
            } else if (stage == Stage.SPEECH) finish(true);
            return;
        }
        if (frames > lastFrames) {
            lastFrames = frames;
            lastProgress = now;
        }
        // A marker can arrive early or be lost on a slow TV. A nominal
        // duration is NOT proof of completion/failure. Keep polling while
        // the playback head moves, but bound a genuinely stalled device.
        if (now >= hardDeadline || (now >= checkAfter && now - lastProgress >= NO_PROGRESS_MS)) {
            finish(false);
            return;
        }
        handler.removeCallbacks(afterPlayback);
        handler.postDelayed(afterPlayback, CHECK_MS);
    }

    private void finish(boolean completed) {
        Entry done = playing;
        cancelPlaying();
        if (done != null) {
            if (completed) onCompleted.accept(done.id, done.started);
            else onFailed.accept(done.id);
        }
        // Yield to network/UI callbacks, including faulty devices.
        delayNext = true;
        handler.post(afterTicket);
    }

    private boolean play(short[] pcm, AudioAttributes attributes, boolean speech) {
        try {
            output = new AudioTrack.Builder().setAudioAttributes(attributes)
                    .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(pcm.length * 2).build();
            if (output.write(pcm, 0, pcm.length) == pcm.length) {
                int speedPercent = 100;
                if (speech) {
                    try {
                        output.setPlaybackParams(new PlaybackParams().allowDefaults()
                                .setSpeed(ReadyVoice.SPEAK_SPEED_PERCENT / 100f).setPitch(1f));
                        speedPercent = ReadyVoice.SPEAK_SPEED_PERCENT;
                    } catch (IllegalArgumentException | IllegalStateException ignored) {
                        // Native-speed fallback retains complete, uncut speech.
                    }
                }
                expectedFrames = pcm.length;
                lastFrames = 0;
                lastProgress = SystemClock.elapsedRealtime();
                long duration = ReadyVoice.playbackMillis(pcm.length, speedPercent);
                checkAfter = lastProgress + duration + CHECK_MS;
                hardDeadline = lastProgress + duration * 2 + 5000;
                output.setPlaybackPositionUpdateListener(new AudioTrack.OnPlaybackPositionUpdateListener() {
                    @Override public void onMarkerReached(AudioTrack track) {
                        if (output == track) checkPlayback();
                    }
                    @Override public void onPeriodicNotification(AudioTrack track) {}
                }, handler);
                output.setNotificationMarkerPosition(pcm.length);
                output.play();
                handler.postDelayed(afterPlayback, CHECK_MS);
                return true;
            }
        } catch (RuntimeException ignored) {
            // Audio errors must not stop the live order display.
        }
        releaseTrack();
        return false;
    }

    private static short[] chime() {
        short[] pcm = new short[RATE * CHIME_MS / 1000];
        for (int i = 0; i < pcm.length; i++) {
            double t = i / (double) RATE;
            pcm[i] = (short) (VOLUME * (tone(t, 587.33) + .85 * tone(t - .105, 783.99)));
        }
        return pcm;
    }

    private static double tone(double time, double hz) {
        if (time < 0 || time >= .235) return 0;
        double attack = Math.min(1, time / .025);
        double envelope = (.5 - .5 * Math.cos(Math.PI * attack)) * Math.pow(1 - time / .235, 2);
        return envelope * Math.sin(2 * Math.PI * hz * time);
    }

    private void releaseTrack() {
        if (output == null) return;
        AudioTrack previous = output;
        output = null;
        try { previous.release(); } catch (RuntimeException ignored) {}
    }

    void stop() {
        suspend();
        pending.clear();
        delayNext = false;
        handler.removeCallbacks(afterTicket);
        cancelPlaying();
    }

    private void cancelPlaying() {
        handler.removeCallbacks(afterChime);
        handler.removeCallbacks(afterPlayback);
        playing = null;
        stage = null;
        speech = null;
        releaseTrack();
    }

    private static final class Entry {
        final String id, number;
        long started;
        final boolean first;
        Entry(String id, String number, boolean first) {
            this.id = id;
            this.number = number;
            this.first = first;
        }
    }
}
