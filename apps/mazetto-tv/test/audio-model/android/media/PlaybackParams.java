package android.media;
public class PlaybackParams{
    float speed=1f;
    public PlaybackParams allowDefaults(){return this;}
    public PlaybackParams setSpeed(float speed){if(speed!=0.9f)throw new AssertionError(speed);this.speed=speed;return this;}
    public PlaybackParams setPitch(float pitch){if(pitch!=1f)throw new AssertionError(pitch);return this;}
}
