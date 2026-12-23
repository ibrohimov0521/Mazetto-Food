package uz.mazettofood.tv;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.drawable.Drawable;
import android.text.style.ReplacementSpan;

/** Monochrome vector immediately before the number, measured as part of the auto-sizing text. */
final class CourierMark extends ReplacementSpan {
    private final Drawable icon;
    private final int maximum;
    private final int spacing;

    CourierMark(Drawable icon, int maximum, int spacing) {
        this.icon = icon;
        this.maximum = maximum;
        this.spacing = spacing;
    }

    private int size(Paint paint) {
        return Math.max(1, Math.min(maximum, Math.round(paint.getTextSize() * .59f)));
    }

    @Override public int getSize(Paint paint, CharSequence text, int start, int end,
                                 Paint.FontMetricsInt metrics) {
        return size(paint) + spacing;
    }

    @Override public void draw(Canvas canvas, CharSequence text, int start, int end, float x,
                               int top, int baseline, int bottom, Paint paint) {
        int size = size(paint);
        int left = Math.round(x);
        int y = Math.round(baseline + (paint.ascent() + paint.descent() - size) * .5f);
        icon.setBounds(left, y, left + size, y + size);
        icon.draw(canvas);
    }
}
