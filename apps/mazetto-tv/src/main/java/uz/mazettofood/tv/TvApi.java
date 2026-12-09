package uz.mazettofood.tv;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Redirects are deliberately disabled: credentials are only for the configured HTTPS origin. */
final class TvApi {
    private static final String BASE = "https://pos.mazettofood.uz/api/v1/tv-devices";

    static final class Reply {
        final int status;
        final JSONObject json;
        final long serverTimeMillis;
        Reply(int status, JSONObject json, long serverTimeMillis) {
            this.status = status;
            this.json = json;
            this.serverTimeMillis = serverTimeMillis;
        }
    }

    static Reply request(String path, JSONObject data, String deviceToken) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(BASE + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            if (deviceToken != null) connection.setRequestProperty("Authorization", "Bearer " + deviceToken);
            if (data != null) {
                byte[] bytes = data.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setDoOutput(true);
                try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            }
            int status = connection.getResponseCode();
            long serverDate = connection.getDate();
            if (status < 200 || status >= 300 || status == 204) return new Reply(status, null, serverDate);
            try (InputStream input = connection.getInputStream();
                 ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096];
                for (int n; (n = input.read(buffer)) != -1;) {
                    if (output.size() + n > 256 * 1024) throw new IOException("Board response too large");
                    output.write(buffer, 0, n);
                }
                return new Reply(status, unwrapResponse(output.toString("UTF-8")), serverDate);
            }
        } finally {
            connection.disconnect();
        }
    }

    /** Mazetto REST wraps every successful result in {success:true,data:{...}}. */
    static JSONObject unwrapResponse(String payload) throws Exception {
        JSONObject envelope = new JSONObject(payload);
        if (!Boolean.TRUE.equals(envelope.opt("success"))) {
            throw new IOException("Mazetto TV API did not return success");
        }
        return envelope.getJSONObject("data");
    }

    private TvApi() {}
}
