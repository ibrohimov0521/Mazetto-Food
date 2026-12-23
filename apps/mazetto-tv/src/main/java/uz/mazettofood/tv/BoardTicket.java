package uz.mazettofood.tv;

import java.util.regex.Pattern;

/** Immutable visible row; the courier mark is metadata, never part of the spoken number. */
final class BoardTicket {
    private static final Pattern VALID_NUMBER = Pattern.compile("[A-Za-z0-9# /-]{1,20}");
    final String number;
    final boolean delivery;

    private BoardTicket(String number, boolean delivery) {
        this.number = number;
        this.delivery = delivery;
    }

    static BoardTicket fromWire(String rawNumber, Object delivery) {
        String number = rawNumber.trim();
        return VALID_NUMBER.matcher(number).matches()
                ? new BoardTicket(number, Boolean.TRUE.equals(delivery)) : null;
    }

    @Override public boolean equals(Object other) {
        if (other == this) return true;
        if (!(other instanceof BoardTicket)) return false;
        BoardTicket ticket = (BoardTicket) other;
        return delivery == ticket.delivery && number.equals(ticket.number);
    }

    @Override public int hashCode() {
        return 31 * number.hashCode() + (delivery ? 1 : 0);
    }
}
