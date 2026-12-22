package uz.mazettofood.tv;
import android.os.*; import android.content.*; import android.media.*; import java.util.*;

public final class TvVoiceLoadTest {
    static void check(boolean c, String m) { if (!c) throw new AssertionError(m); }
    static final class Model {
        final Handler handler = new Handler();
        final ReadyRepeat repeat = new ReadyRepeat();
        final Map<String, String> live = new LinkedHashMap<>();
        final Map<String, List<Long>> starts = new LinkedHashMap<>();
        final List<String> order = new ArrayList<>(), failed = new ArrayList<>();
        final List<String> firsts = new ArrayList<>();
        final Set<String> finishingRemoved = new HashSet<>();
        long last;
        final TvSound player;
        Model() {
            SystemClock.now = 0;
            AudioTrack.speech = AudioTrack.chimes = AudioTrack.activeTracks = AudioTrack.maxConcurrentTracks = AudioTrack.incompleteSpeech = 0;
            AudioTrack.slowNextSpeech = AudioTrack.omitNextSpeechMarker = AudioTrack.earlyNextSpeechMarker = AudioTrack.stallNextSpeech = false;
            AudioTrack.failNextSpeech = false;
            player = new TvSound(handler, (id, start) -> {
                check(live.containsKey(id) || finishingRemoved.contains(id), "started stale ticket " + id);
                List<Long> times = starts.computeIfAbsent(id, x -> new ArrayList<>());
                if (!times.isEmpty()) check(start - times.get(times.size()-1) >= 60_000, "early duplicate " + id);
                times.add(start);
                order.add(id);
                last = SystemClock.now;
                repeat.completed(id, start);
            }, id -> {
                failed.add(id);
                repeat.failed(id, SystemClock.now);
            });
            player.start(new Context(), Runnable::run);
            handler.advance(0);
        }
        void add(int number) { String id = "o" + number; live.put(id, "" + number); firsts.add(id); }
        void baseline(int number) { live.put("o" + number, "" + number); }
        void tick(long now) {
            handler.advance(now);
            player.update(live, repeat.due(live.keySet(), firsts, now), repeat::isFirst);
            firsts.clear();
        }
        void stop() {
            int launched = AudioTrack.speech;
            player.stop();
            handler.advance(1_000_000);
            check(AudioTrack.speech == launched, "late audio after stop");
            check(AudioTrack.maxConcurrentTracks <= 1 && AudioTrack.activeTracks == 0, "serial playback track invariant");
        }
    }
    public static void main(String[] args) {
        Context.pcm = args[0];
        long worst = 0;
        for (int wave = 0; wave < 12; wave++) {
            Model m = new Model();
            for (int i=1; i<=48; i++) m.add(wave*48+i);
            m.tick(0);
            m.handler.advance(1250);
            m.player.suspend();
            m.handler.advance(2000);
            int previous = AudioTrack.speech;
            for (int i=41; i<=48; i++) m.live.remove("o"+(wave*48+i));
            m.handler.advance(3500);
            check(AudioTrack.speech == previous, "new speech launched while board stale");
            AudioTrack.failNextSpeech = true;
            int atMinute = -1;
            for (int t=3500; t<481000; t+=1250) {
                m.tick(t);
                if (atMinute < 0 && t >= 60_000) atMinute = m.starts.size();
                if (m.starts.size() == 40) break;
            }
            check(m.starts.keySet().equals(m.live.keySet()), "missing survived ticket");
            check(!AudioTrack.failNextSpeech && m.failed.size() <= 1, "must isolate injected fault");
            long firstDone = m.last;
            m.stop();
            worst = Math.max(worst, firstDone);
            System.out.printf(Locale.ROOT, "adverse wave %2d: first by 61s=%2d, all firsts by %7.3fs%n",
                    wave, atMinute == -1 ? 40 : atMinute, firstDone/1000.0);
        }
        System.out.printf(Locale.ROOT, "adverse total=480; removed=96; faults=12; worst=%.3fs%n", worst/1000.0);

        for (int base : new int[]{0, 100, 300, 360, 900, 2000, 8000}) {
            Model m = new Model();
            for (int i=1; i<=40; i++) m.add(base+i);
            int atMinute = -1;
            for (int t=0; t<480000; t+=1250) {
                m.tick(t);
                if (t == 60_000) atMinute = m.starts.size();
                if (m.starts.size() == 40) break;
            }
            check(m.starts.size() == 40 && m.failed.isEmpty(), "clean wave failed");
            System.out.printf(Locale.ROOT, "clean %d–%d: first by 60s=%d, all by %.3fs%n",
                    base+1,base+40,atMinute == -1 ? 40 : atMinute,m.last/1000.0);
            m.stop();
        }

        Model m = new Model();
        m.add(1);
        for (int t=0; t<=120_000; t+=1000) m.tick(t);
        check(m.starts.get("o1").equals(Arrays.asList(0L,60_000L)), "single cadence or chime changed");
        check(AudioTrack.chimes == 3, "normal single mode retains each chime");
        m.tick(125_000);
        check(m.starts.get("o1").equals(Arrays.asList(0L,60_000L,120_000L)), "third repeat missing");
        m.stop();

        m = new Model();
        for (int i=1;i<=8;i++) m.baseline(i);
        for (int t=0;t<=60_000;t+=1250)m.tick(t);
        m.tick(62_000); // First repeat has already started; queue contains seven older repeats.
        for (int i=200; i<=202; i++) m.add(i);
        m.tick(62_001);
        for (int t=62_500;t<=105_000;t+=1250)m.tick(t);
        int firstNew=m.order.indexOf("o200");
        check(firstNew>=1 && firstNew<=2 && m.order.subList(firstNew,firstNew+3).equals(Arrays.asList("o200","o201","o202")),
                "new firsts overtaken by queued repeats (already-started phrase may finish) " + m.order);
        for (int i=1; i<=8; i++) check(m.starts.containsKey("o"+i), "retained repeat never caught up");
        m.stop();

        m = new Model();
        for (int i=1; i<=48; i++) m.baseline(i);
        m.tick(0);
        m.tick(60_000);
        for (int i=201; i<=203; i++) m.add(i);
        m.tick(60_001);
        for (int t=61_000;t<=74_000;t+=1000)m.tick(t);
        check(m.order.size() >= 4 && m.order.subList(1,4).equals(Arrays.asList("o201","o202","o203")),
                "saturated reminder queue blocked first announcements " + m.order);
        for (int t=74_001; t<480_000 && m.starts.size()<51; t+=1250) m.tick(t);
        check(m.starts.keySet().equals(m.live.keySet()), "evicted reminder did not catch up");
        m.stop();
        System.out.println("Three fresh announcements admitted ahead of 48 due reminders.");

        m = new Model();
        for (int i=1; i<=8; i++) m.add(i);
        m.tick(0);
        AudioTrack.failNextSpeech = true; // First complete announcement fails before playback.
        for (int t=1_250; t<=35_000; t+=1250)m.tick(t);
        check(m.failed.equals(Collections.singletonList("o1")), "failed full phrase must retry alone " + m.failed);
        check(m.starts.size() == 8 && m.order.size() == 8, "failed phrase recovered without replaying completed numbers");
        m.stop();
        m = new Model();
        for (int t=0; t<=220_000; t+=1250) {
            m.handler.advance(t);
            if (t <= 60_000 && t % 15_000 == 0) {
                for (int i=1; i<=8; i++) m.add(40 + 8*(t/15_000) + i);
            }
            if (t == 35_000) {
                m.player.suspend();
                m.live.remove("o62");
                m.live.remove("o63");
                m.live.remove("o64");
                int active = AudioTrack.speech;
                m.handler.advance(37_500);
                check(AudioTrack.speech == active, "speech launched during simulated outage");
                t = 37_500;
            }
            m.tick(t);
        }
        check(m.starts.keySet().equals(m.live.keySet()), "missing first in rolling waves");
        check(m.starts.size() == 37 && m.failed.isEmpty(), "rolling ticket accounting");
        long maxRollingWait = 0;
        for (Map.Entry<String, List<Long>> ticket : m.starts.entrySet()) {
            int n = Integer.parseInt(ticket.getKey().substring(1));
            long queuedAt = (n-41)/8 * 15_000L;
            long wait = ticket.getValue().get(0) - queuedAt;
            maxRollingWait = Math.max(maxRollingWait, wait);
        }
        check(maxRollingWait < 60_000, "ordinary rolling first delayed past minute");
        System.out.printf(Locale.ROOT, "rolling=37 announced, 3 handed off, worst first start=%.3fs%n",
                maxRollingWait/1000.0);
        m.stop();
        // The exact 151–200 full phrases must stay serial even after an
        // early/lost marker or a slow device that exceeds nominal duration.
        m = new Model();
        m.add(151); m.add(167); m.add(200); m.tick(0);
        AudioTrack.slowNextSpeech = true;
        AudioTrack.earlyNextSpeechMarker = true;
        for(int t=500;t<=7500;t+=500)m.tick(t);
        check(m.order.contains("o151"), "slow/early marker phrase must finish");
        for(int t=8000;t<=20_000;t+=500)m.tick(t);
        check(m.order.equals(Arrays.asList("o151","o167","o200")), "full serial 151-200 " + m.order);
        check(m.failed.isEmpty() && AudioTrack.incompleteSpeech==0, "no premature release or retry");
        m.stop();

        // Marker may never arrive, but playback-head completion still advances.
        m = new Model();
        m.add(199); m.add(200); m.tick(0);
        AudioTrack.omitNextSpeechMarker = true;
        for(int t=500;t<=12_000;t+=500)m.tick(t);
        check(m.order.equals(Arrays.asList("o199","o200")) && m.failed.isEmpty()
                && AudioTrack.incompleteSpeech==0, "missing marker must not truncate");
        m.stop();

        // Same-scope collection during active speech never drops syllables.
        m = new Model();
        m.add(151); m.add(152); m.tick(0);
        m.handler.advance(700);
        check(AudioTrack.speech==1, "first already audible");
        m.finishingRemoved.add("o151");
        m.live.remove("o151"); m.live.remove("o152"); m.tick(700);
        m.handler.advance(6000);
        check(m.order.equals(Collections.singletonList("o151")) && AudioTrack.incompleteSpeech==0,
                "in-progress phrase finishes; queued noneligible order is dropped");
        m.stop();

        // Explicit scope revocation/lifecycle stop prevents further old-branch audio.
        m = new Model();
        m.add(151); m.add(152); m.tick(0); m.handler.advance(700);
        m.stop();
        check(AudioTrack.incompleteSpeech==1 && m.order.isEmpty(), "scope stop cancels immediately");

        // A truly stalled track is released and only that ticket can retry.
        m = new Model();
        m.add(151); m.add(152); m.tick(0);
        AudioTrack.stallNextSpeech=true;
        for(int t=500;t<=20_000;t+=500)m.tick(t);
        check(m.failed.equals(Collections.singletonList("o151")) && m.starts.size()==2,
                "stalled playback isolated and retried");
        m.stop();
        System.out.println("Full 1-200, delayed/early/missing markers, serial playback, same-scope collection, scope revocation, and stalled-device recovery passed.");
        System.out.println("Cadence, rolling fresh priority, single-ordinal retry, stale guard and stop passed.");
    }
}

