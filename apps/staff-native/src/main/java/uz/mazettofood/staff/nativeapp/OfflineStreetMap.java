package uz.mazettofood.staff.nativeapp;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class OfflineStreetMap {
    static final int ZOOM = 14, TILE = 256, SIDE = 1 << ZOOM;
    private static final double WORLD = (double) TILE * SIDE;
    private static final String ROOT = "mazetto-map/14/";
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private static final LruCache<String, Bitmap> TILES = new LruCache<>(28);
    private static final Set<String> PENDING = new HashSet<>();
    private static volatile Set<String> available;
    private static boolean loadingIndex;
    private final AssetManager assets;
    private final Runnable redraw;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);

    OfflineStreetMap(AssetManager assets, Runnable redraw) {
        this.assets = assets;
        this.redraw = redraw;
        if (available == null && !loadingIndex) {
            loadingIndex = true;
            WORK.execute(() -> {
                Set<String> index = new HashSet<>();
                try (BufferedReader in = new BufferedReader(new InputStreamReader(
                        assets.open(ROOT + "manifest.txt"), StandardCharsets.UTF_8))) {
                    String line;
                    while (index.size() < 650 && (line = in.readLine()) != null) {
                        if (line.matches("[0-9]{1,5}_[0-9]{1,5}\\.png")) index.add(line);
                    }
                } catch (Exception unavailable) { index.clear(); }
                available = index;
                main.post(redraw);
            });
        }
    }

    static double x(double lon) { return (lon + 180d) / 360d * WORLD; }
    static double y(double lat) {
        double rad = Math.toRadians(Math.max(-85.05112878d, Math.min(85.05112878d, lat)));
        return (1d - Math.log(Math.tan(rad) + 1d / Math.cos(rad)) / Math.PI) * WORLD / 2d;
    }

    boolean covers(double x, double y) {
        Set<String> index = available;
        return index != null && index.contains(name((int)Math.floor(x/TILE), (int)Math.floor(y/TILE)));
    }

    private static String name(int x, int y) { return x + "_" + y + ".png"; }

    boolean draw(Canvas canvas, float width, float height, double centerX, double centerY, double scale) {
        Set<String> index = available;
        if (index == null || scale <= 0 || !Double.isFinite(scale)) return false;
        double minX = centerX - width / (2 * scale), minY = centerY - height / (2 * scale);
        int a0 = (int)Math.floor(minX / TILE), b0 = (int)Math.floor(minY / TILE);
        int a1 = (int)Math.floor((centerX + width / (2 * scale)) / TILE);
        int b1 = (int)Math.floor((centerY + height / (2 * scale)) / TILE);
        if (a1 - a0 > 8 || b1 - b0 > 8) return false;
        boolean hasTile = false;
        double tileSize = TILE * scale;
        RectF rect = new RectF();
        for (int a = a0; a <= a1; a++) for (int b = b0; b <= b1; b++) {
            String id = name(a, b);
            if (!index.contains(id)) continue;
            hasTile = true;
            Bitmap bitmap = TILES.get(id);
            if (bitmap == null) { load(id); continue; }
            float left = (float)((a * TILE - minX) * scale);
            float top = (float)((b * TILE - minY) * scale);
            // A half pixel overlap prevents antialiased seams between offline images.
            rect.set(left, top, (float)(left + tileSize + .5d), (float)(top + tileSize + .5d));
            canvas.drawBitmap(bitmap, null, rect, paint);
        }
        return hasTile;
    }

    private void load(String name) {
        if (PENDING.size() >= 24 || !PENDING.add(name)) return;
        WORK.execute(() -> {
            Bitmap decoded = null;
            try (InputStream in = assets.open(ROOT + name)) {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inPreferredConfig = Bitmap.Config.RGB_565;
                decoded = BitmapFactory.decodeStream(in, null, options);
            } catch (Exception unavailable) { /* Offline assets are optional on outline builds. */ }
            final Bitmap result = decoded;
            main.post(() -> {
                PENDING.remove(name);
                if (result != null && result.getWidth() == TILE && result.getHeight() == TILE) {
                    TILES.put(name, result);
                    redraw.run();
                }
            });
        });
    }
}
