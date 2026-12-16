package uz.mazettofood.staff.nativeapp;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

public final class NativeSessionStore {
    private static final String KEY = "mazetto-native-staff-v1";
    private final SharedPreferences prefs;

    public NativeSessionStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences("staff-auth-v1", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore storage = KeyStore.getInstance("AndroidKeyStore");
        storage.load(null);
        SecretKey existing = (SecretKey) storage.getKey(KEY, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    synchronized JSONObject read() {
        String raw = prefs.getString("auth", null);
        if (raw == null) return null;
        try {
            JSONObject box = new JSONObject(raw);
            SecretKey secret = key(false);
            if (secret == null) throw new IllegalStateException("Missing local key");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, Base64.decode(box.getString("iv"), Base64.NO_WRAP)));
            byte[] plain = cipher.doFinal(Base64.decode(box.getString("ciphertext"), Base64.NO_WRAP));
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            clear();
            return null;
        }
    }

    synchronized void write(JSONObject tokens) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] ciphertext = cipher.doFinal(tokens.toString().getBytes(StandardCharsets.UTF_8));
        JSONObject box = new JSONObject()
                .put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
        if (!prefs.edit().putString("auth", box.toString()).commit())
            throw new IllegalStateException("Session storage unavailable");
    }

    synchronized void clear() {
        prefs.edit().remove("auth").commit();
    }
}
