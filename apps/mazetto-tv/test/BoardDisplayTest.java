package uz.mazettofood.tv;
import java.util.*;
import java.util.stream.*;
public class BoardDisplayTest {
  public static void main(String[] args) {
    for (int capacity : new int[]{4, 8}) {
      for (int size = 0; size <= 48; size++) for (boolean first : new boolean[]{true, false}) {
        List<Integer> vals = IntStream.range(0,size).boxed().collect(Collectors.toList());
        Set<Integer> seen = new HashSet<>();
        int count = Math.max(1,(size+capacity-3)/(capacity-1));
        for(int page=0; page<count; page++) {
          List<Integer> view = BoardDisplay.page(vals,page*6500L,capacity,first);
          if(size <= capacity && !vals.equals(view)) throw new AssertionError("Small queue must retain order");
          if(size > capacity && view.get(0) != (first ? 0 : size-1)) throw new AssertionError("Latest row not pinned");
          if(view.size() > capacity || new HashSet<>(view).size() != view.size()) throw new AssertionError("Capacity/duplicates");
          seen.addAll(view);
        }
        if (!seen.equals(new HashSet<>(vals))) throw new AssertionError("Rotating row missing size="+size);
      }
    }
    if (!BoardDisplay.page(Arrays.asList(1,2,3,4,5,6),126500,4,false).contains(6))
      throw new AssertionError("Fresh Kassa row waits");
    if(BoardDisplay.PAIR_POLL_MS!=3200 ||
       BoardDisplay.errorDelay(true,0,1)!=1500 || BoardDisplay.errorDelay(true,502,2)!=3000 ||
       BoardDisplay.errorDelay(true,502,3)!=7000 || BoardDisplay.errorDelay(true,429,1)!=7000 ||
       BoardDisplay.errorDelay(false,0,1)!=7000) throw new AssertionError("Poll policy");
    if (BoardDisplay.healthyDelay(-1) != 1250 || BoardDisplay.healthyDelay(0) != 1250 ||
        BoardDisplay.healthyDelay(510) != 740 || BoardDisplay.healthyDelay(1000) != 250 ||
        BoardDisplay.healthyDelay(1960) != 250 || BoardDisplay.healthyDelay(Long.MAX_VALUE) != 250)
      throw new AssertionError("Start cadence or post-response floor");
    for (long elapsed : new long[]{0, 1, 400, 510, 999, 1250, 1960, 5000}) {
      long start = 0;
      int requests = 0;
      while (start < 60_000) {
        start += elapsed + BoardDisplay.healthyDelay(elapsed);
        requests++;
      }
      if (requests > 48) throw new AssertionError("Request ceiling exceeded: " + requests);
    }
    System.out.println("196 board cases, rotating coverage, 8 cadence ceilings, and retry policy passed");
  }
}
