package android.os; import java.util.*; public class Handler {
private final Map<Runnable,Long> q=new LinkedHashMap<>();
public boolean post(Runnable r){return postDelayed(r,0);} public boolean postDelayed(Runnable r,long d){q.put(r,SystemClock.now+d);return true;} public void removeCallbacks(Runnable r){q.remove(r);}
public void advance(long t){while(true){Runnable r=null; long next=t+1; for(Map.Entry<Runnable,Long> e:q.entrySet()){if(e.getValue()<next){next=e.getValue();r=e.getKey();}} if(r==null)break; q.remove(r); SystemClock.now=next;r.run();} SystemClock.now=t;}
}