package uz.mazettofood.tv;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;

final class TvSound {
    private AudioTrack output;

    void play() {
        release();
        try {
            int rate = 24000;
            short[] pcm = new short[rate * 7 / 20];
            for (int i = 0; i < pcm.length; i++) {
                double t = i / (double) rate;
                double note1 = tone(t, 659.25);
                double note2 = tone(t - 0.105, 880);
                pcm[i] = (short) (5200 * (note1 + note2));
            }
            output = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .setBufferSizeInBytes(pcm.length * 2).build();
            if (output.write(pcm, 0, pcm.length) == pcm.length) output.play();
            else release();
        } catch (RuntimeException ignored) {
            // Order display must continue on devices whose audio is unavailable.
            release();
        }
    }

    private static double tone(double time, double hz) {
        if (time < 0 || time >= .24) return 0;
        double envelope = Math.min(1, time / .012) * Math.pow(1 - time / .24, 2);
        return envelope * Math.sin(2 * Math.PI * hz * time);
    }

    void release() {
        if (output != null) {
            AudioTrack previous = output;
            output = null;
            try { previous.release(); } catch (RuntimeException ignored) {}
        }
    }
}
