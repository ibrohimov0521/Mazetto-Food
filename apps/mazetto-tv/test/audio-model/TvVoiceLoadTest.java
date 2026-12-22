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
        long last;
        final TvSound player;
        Model() {
            SystemClock.now = 0;
            AudioTrack.speech = AudioTrack.chimes = 0;
            AudioTrack.failNextSpeech = false;
            player = new TvSound(handler, (id, start) -> {
                check(live.containsKey(id), "announced handed-off ticket " + id);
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
        check(m.order.subList(1,4).equals(Arrays.asList("o200","o201","o202")),
                "new firsts overtaken by queued repeats " + m.order);
        for (int i=1; i<=8; i++) check(m.starts.containsKey("o"+i), "retained repeat never caught up");
        m.stop();

        m = new Model();
        for (int i=1; i<=48; i++) m.baseline(i);
        m.tick(0);
        m.tick(60_000);
        for (int i=201; i<=203; i++) m.add(i);
        m.tick(60_001);
        m.handler.advance(69_000);
        check(m.order.size() >= 3 && m.order.subList(0,3).equals(Arrays.asList("o201","o202","o203")),
                "saturated reminder queue blocked first announcements " + m.order);
        for (int t=69_001; t<480_000 && m.starts.size()<51; t+=1250) m.tick(t);
        check(m.starts.keySet().equals(m.live.keySet()), "evicted reminder did not catch up");
        m.stop();
        System.out.println("Three fresh announcements admitted ahead of 48 due reminders.");

        m = new Model();
        for (int i=1; i<=8; i++) m.add(i);
        m.tick(0);
        m.tick(1000); // Intro starts at 420ms and is approximately 1050ms.
        AudioTrack.failNextSpeech = true; // Fails first number, not the intro.
        for (int t=1_250; t<=35_000; t+=1250)m.tick(t);
        check(m.failed.equals(Collections.singletonList("o1")), "failed ordinal must retry alone " + m.failed);
        check(m.starts.size() == 8 && m.order.size() == 8, "failed ordinal recovered without replaying completed numbers");
        m.stop();
        m = new Model();
        for (int t=0; t<=150_000; t+=1250) {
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
        System.out.println("Cadence, rolling fresh priority, single-ordinal retry, stale guard and stop passed.");
    }
}

