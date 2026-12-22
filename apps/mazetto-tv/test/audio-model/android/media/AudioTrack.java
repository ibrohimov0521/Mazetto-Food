package android.media;

import android.os.Handler;
import android.os.SystemClock;

public class AudioTrack {
    public static final int MODE_STATIC=1;
    public static int speech, chimes, activeTracks, maxConcurrentTracks, incompleteSpeech;
    public static boolean failNextSpeech, slowNextSpeech, omitNextSpeechMarker,
            earlyNextSpeechMarker, stallNextSpeech;
    private AudioAttributes a;
    private OnPlaybackPositionUpdateListener listener;
    private Handler handler;
    private boolean released, playing, stalled;
    private int frames;
    private long started, duration;
    private float speed=1f;

    public static class Builder {
        AudioTrack o=new AudioTrack();
        public Builder setAudioAttributes(AudioAttributes a){o.a=a;return this;}
        public Builder setAudioFormat(AudioFormat a){return this;}
        public Builder setTransferMode(int n){return this;}
        public Builder setBufferSizeInBytes(int n){return this;}
        public AudioTrack build(){return o;}
    }
    public interface OnPlaybackPositionUpdateListener {
        void onMarkerReached(AudioTrack t);
        void onPeriodicNotification(AudioTrack t);
    }
    public int write(short[] p,int o,int n){
        if(a.type==AudioAttributes.CONTENT_TYPE_SPEECH){
            if(failNextSpeech){failNextSpeech=false;return -1;}
            if(n<4320)throw new AssertionError("missing drain silence");
            for(int i=n-4320;i<n;i++)if(p[i]!=0)throw new AssertionError("drain must be silent");
        }
        return n;
    }
    public void setPlaybackParams(PlaybackParams p){speed=p.speed;}
    public void setPlaybackPositionUpdateListener(OnPlaybackPositionUpdateListener l,Handler h){listener=l;handler=h;}
    public void setNotificationMarkerPosition(int n){frames=n;}
    public int getPlaybackHeadPosition(){
        if(!playing||stalled)return 0;
        long elapsed=Math.max(0,SystemClock.now-started);
        return (int)Math.min(frames,(frames*elapsed)/Math.max(1,duration));
    }
    public void play(){
        playing=true;
        activeTracks++;
        maxConcurrentTracks=Math.max(maxConcurrentTracks,activeTracks);
        started=SystemClock.now;
        duration=Math.max(1,(long)Math.ceil(frames*1000.0/(24000*speed)));
        boolean noMarker=false, earlyMarker=false;
        if(a.type==AudioAttributes.CONTENT_TYPE_SPEECH){
            speech++;
            if(slowNextSpeech){duration+=1800;slowNextSpeech=false;}
            if(stallNextSpeech){stalled=true;stallNextSpeech=false;}
            noMarker=omitNextSpeechMarker;omitNextSpeechMarker=false;
            earlyMarker=earlyNextSpeechMarker;earlyNextSpeechMarker=false;
        }else chimes++;
        if(listener!=null&&!noMarker&&!stalled){
            handler.postDelayed(()->{if(!released)listener.onMarkerReached(this);},earlyMarker?duration/2:duration);
        }
    }
    public void release(){
        if(!released&&playing){
            if(a.type==AudioAttributes.CONTENT_TYPE_SPEECH&&getPlaybackHeadPosition()<frames)incompleteSpeech++;
            activeTracks--;
        }
        released=true;
    }
}
