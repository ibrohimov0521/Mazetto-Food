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
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.BiConsumer;
import java.util.function.Predicate;

final class TvSound {
    private static final int RATE = ReadyVoice.RATE;
    private static final int CHIME_MS = 340;
    private static final int GAP_MS = 80;
    private static final int VOLUME = 9300;
    private static final int MAX_PENDING = 48;
    private static final int GROUP_MIN = 4;
    private static final int GROUP_MAX = 8;
    private static final int GROUP_PAUSE_MS = 100;
    private static final long GROUP_RETRY_MS = 5000;
    private static final AudioAttributes CHIME_ATTRIBUTES = attrs(AudioAttributes.CONTENT_TYPE_MUSIC);
    private static final AudioAttributes SPEECH_ATTRIBUTES = attrs(AudioAttributes.CONTENT_TYPE_SPEECH);
    private final Handler handler;
    private static final long MAX_FRESH_MS = 10_000;
    private static final short[] CHIME = chime();
    private final BiConsumer<String, Long> onCompleted;
    private final Consumer<String> onFailed;
    private long freshUntil;
    private long groupAllowedAfter;
    private int groupRemaining;
    private boolean groupOpening, groupDelay;
    private short[] speech;
    private final ArrayDeque<Entry> pending = new ArrayDeque<>();
    private AudioTrack output;
    private ReadyVoice voice;
    private boolean loading;
    private Entry playing;
    private final Runnable afterChime = this::speak;
    private final Runnable afterSpeech = this::checkPlayback;
    private final Runnable afterGroupChime = this::startGroupIntro;
    private final Runnable afterGroupPause = () -> {
        groupDelay = false;
        next();
    };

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
            cancelPlaying();
        }
        Set<String> queued = new HashSet<>();
        for (Entry entry : pending) queued.add(entry.id);
        if (playing != null) queued.add(playing.id);
        // Admit fresh numbers before reminders; if reminders already fill the
        // bounded queue, defer one reminder rather than delaying the new order.
        enqueue(audible, announcements, isFirst, queued, true);
        enqueue(audible, announcements, isFirst, queued, false);
        if (pending.isEmpty() && groupOpening) {
            groupOpening = false;
            cancelPlaying();
        }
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
            // Its scheduler due time remains unchanged for the next poll.
            return true;
        }
        return false;
    }

    private Entry nextDue() {
        for (Entry entry : pending) if (entry.first) return entry;
        return pending.peekFirst();
    }

    private boolean groupWorthwhile(Entry upcoming) {
        if (voice == null || SystemClock.elapsedRealtime() < groupAllowedAfter) return false;
        int count = 0;
        for (Entry entry : pending) {
            if (entry.first == upcoming.first && !entry.chimed && voice.canGroup(entry.number)
                    && ++count >= GROUP_MIN) return true;
        }
        return false;
    }

    private void next() {
        if (!fresh() || loading || playing != null || groupOpening || groupDelay) return;
        Entry upcoming = nextDue();
        if (upcoming == null) {
            groupRemaining = 0;
            return;
        }
        boolean groupable = voice != null && !upcoming.chimed && voice.canGroup(upcoming.number);
        if (!groupable) groupRemaining = 0;
        if (groupRemaining == 0 && groupable && groupWorthwhile(upcoming)) {
            // Share one ready phrase across a small run. Each number is still
            // checked and acknowledged separately so one handover cannot drop a batch.
            groupOpening = true;
            if (!play(CHIME, CHIME_ATTRIBUTES, false)) finish(false);
            else handler.postDelayed(afterGroupChime, CHIME_MS + GAP_MS);
            return;
        }
        pending.remove(upcoming);
        playing = upcoming;
        if (groupRemaining > 0) {
            speech = voice.groupNumber(playing.number);
            if (speech.length > 0) {
                groupRemaining--;
                playing.started = SystemClock.elapsedRealtime();
                if (!play(speech, SPEECH_ATTRIBUTES, true)) finish(false);
                return;
            }
            groupRemaining = 0;
        }
        speech = voice == null ? new short[0] : voice.audio(playing.number);
        if (playing.chimed) {
            speak();
            return;
        }
        playing.started = SystemClock.elapsedRealtime();
        if (!play(CHIME, CHIME_ATTRIBUTES, false)) {
            finish(false);
            return;
        }
        playing.chimed = true;
        handler.postDelayed(afterChime, CHIME_MS + GAP_MS);
    }

    private void startGroupIntro() {
        if (!groupOpening) return;
        releaseTrack();
        if (!fresh()) {
            groupOpening = false;
            return;
        }
        short[] intro = voice.groupIntro();
        if (intro.length == 0 || !play(intro, SPEECH_ATTRIBUTES, true)) finish(false);
    }

    private boolean fresh() {
        return freshUntil > SystemClock.elapsedRealtime();
    }

    void suspend() {
        freshUntil = 0;
        groupRemaining = 0;
        // Already-started speech can finish; do not start a new announcement
        // until a successful snapshot reconfirms eligibility.
    }

    private void speak() {
        releaseTrack();
        if (playing == null) return;
        if (speech.length == 0) {
            finish(true);
            return;
        }
        if (!fresh()) {
            pending.addFirst(playing);
            playing = null;
            return;
        }
        short[] samples = speech;
        if (samples.length == 0 || !play(samples, SPEECH_ATTRIBUTES, true)) finish(false);
    }

    private int expectedFrames;

    private void checkPlayback() {
        boolean completed = false;
        try {
            completed = output != null && output.getPlaybackHeadPosition() >= expectedFrames;
        } catch (RuntimeException ignored) {}
        finish(completed);
    }

    private void finish(boolean completed) {
        handler.removeCallbacks(afterSpeech);
        releaseTrack();
        if (groupOpening) {
            groupOpening = false;
            if (completed && fresh()) {
                groupRemaining = GROUP_MAX;
            } else {
                groupRemaining = 0;
                if (!completed) groupAllowedAfter = SystemClock.elapsedRealtime() + GROUP_RETRY_MS;
            }
            continueAfterAudio(true);
            return;
        }
        Entry done = playing;
        playing = null;
        if (done != null) {
            if (completed) onCompleted.accept(done.id, done.started);
            else onFailed.accept(done.id);
        }
        // Yield to socket/UI callbacks even if a faulty audio device fails every clip.
        continueAfterAudio(groupRemaining != 0);
    }

    private void continueAfterAudio(boolean pause) {
        groupDelay = true;
        handler.postDelayed(afterGroupPause, pause ? GROUP_PAUSE_MS : 0);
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
                        // An older TV audio implementation must still be able to speak.
                    }
                    output.setPlaybackPositionUpdateListener(new AudioTrack.OnPlaybackPositionUpdateListener() {
                        @Override public void onMarkerReached(AudioTrack track) {
                            if (output == track) finish(true);
                        }
                        @Override public void onPeriodicNotification(AudioTrack track) {}
                    }, handler);
                    expectedFrames = pcm.length;
                    output.setNotificationMarkerPosition(pcm.length);
                }
                output.play();
                if (speech) handler.postDelayed(afterSpeech,
                        ReadyVoice.playbackMillis(pcm.length, speedPercent) + 500);
                return true;
            }
        } catch (RuntimeException ignored) {
            // Audio errors must not stop the live order screen.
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
        groupOpening = false;
        groupDelay = false;
        groupAllowedAfter = 0;
        handler.removeCallbacks(afterGroupPause);
        cancelPlaying();
    }

    private void cancelPlaying() {
        handler.removeCallbacks(afterChime);
        handler.removeCallbacks(afterGroupChime);
        handler.removeCallbacks(afterSpeech);
        playing = null;
        releaseTrack();
    }

    private static final class Entry {
        final String id, number;
        long started;
        final boolean first;
        boolean chimed;
        Entry(String id, String number, boolean first) {
            this.id = id;
            this.number = number;
            this.first = first;
        }
    }
}
