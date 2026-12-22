package android.media; import android.os.Handler; public class AudioTrack {
public static final int MODE_STATIC=1; public static int speech, chimes; public static boolean failNextSpeech; private AudioAttributes a; private OnPlaybackPositionUpdateListener l; private Handler h; private boolean released; private int frames;
public static class Builder{ AudioTrack o=new AudioTrack(); public Builder setAudioAttributes(AudioAttributes a){o.a=a;return this;}public Builder setAudioFormat(AudioFormat a){return this;} public Builder setTransferMode(int n){return this;} public Builder setBufferSizeInBytes(int n){return this;} public AudioTrack build(){return o;} }
public interface OnPlaybackPositionUpdateListener {void onMarkerReached(AudioTrack t);void onPeriodicNotification(AudioTrack t);}
public int write(short[] p,int o,int n){if(failNextSpeech && a.type==AudioAttributes.CONTENT_TYPE_SPEECH){failNextSpeech=false;return -1;}return n;}
public void setPlaybackParams(PlaybackParams p){} public void setPlaybackPositionUpdateListener(OnPlaybackPositionUpdateListener l,Handler h){this.l=l;this.h=h;}public void setNotificationMarkerPosition(int n){frames=n;} public int getPlaybackHeadPosition(){return frames;}
public void play(){if(a.type==AudioAttributes.CONTENT_TYPE_SPEECH){speech++;h.postDelayed(()->{if(!released)l.onMarkerReached(this);},Math.max(1, Math.round(frames * 1000.0 / (24000 * 0.9))));}else chimes++;} public void release(){released=true;}
}

