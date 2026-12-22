package uz.mazettofood.tv;

import java.util.Arrays;
import java.util.List;

public final class BoardTicketTest {
    public static void main(String[] args) {
        BoardTicket pickup = BoardTicket.fromWire("  A/123-4 ", null);
        BoardTicket delivery = BoardTicket.fromWire("A/123-4", Boolean.TRUE);
        require(pickup != null && !pickup.delivery && pickup.number.equals("A/123-4"), "legacy/pickup");
        require(delivery != null && delivery.delivery && delivery.number.equals(pickup.number), "delivery metadata");
        require(!BoardTicket.fromWire("123", "true").delivery, "invalid string is not a delivery flag");
        require(!BoardTicket.fromWire("123", Boolean.FALSE).delivery, "explicit false remains plain");
        require(BoardTicket.fromWire("abcdef012345678901234", Boolean.TRUE) == null, "wire number limit");
        require(BoardTicket.fromWire("bad\nnumber", Boolean.TRUE) == null, "wire number validation");
        require(!pickup.equals(delivery), "same number with changed badge triggers redraw");
        require(pickup.equals(BoardTicket.fromWire("A/123-4", Boolean.FALSE)), "legacy and false snapshots stay equal");
        require(delivery.hashCode() == BoardTicket.fromWire("A/123-4", Boolean.TRUE).hashCode(), "equal rows hash equally");

        List<BoardTicket> preparing = Arrays.asList(pickup, delivery);
        List<BoardTicket> ready = Arrays.asList(delivery, pickup);
        require(BoardDisplay.page(preparing, 0, 4, false).get(1).delivery, "preparing icon retained");
        require(BoardDisplay.page(ready, 0, 8, true).get(0).delivery, "ready icon retained");
        System.out.println("11 delivery-badge, legacy row, equality and both-lane checks passed");
    }

    private static void require(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }
}
