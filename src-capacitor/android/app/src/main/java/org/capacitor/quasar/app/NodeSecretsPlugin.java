package org.capacitor.quasar.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import java.util.Arrays;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NodeSecrets")
public class NodeSecretsPlugin extends Plugin {
    private static final String STORE = "BuhoGoNodeSecrets";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,128}");
    private static final Pattern HEX = Pattern.compile("[A-Fa-f0-9]+");

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    private static String id(PluginCall call) {
        String id = call.getString("id");
        if (id == null || !ID.matcher(id).matches()) {
            call.reject("Invalid node secret id", "NODE_INVALID_ARGUMENT");
            return null;
        }
        return id;
    }

    private static synchronized SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(STORE, null);
        if (existing != null) return existing;
        if (!create) throw new GeneralSecurityException("Key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(STORE,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }

    // The key exists but can never be used again (invalidated or damaged keystore entry).
    // Any other keystore failure can pass, and must not cost the saved connections.
    // Nothing sealed with it can be opened either, so start over: new connections work,
    // existing ones ask for their connection code again.
    private synchronized void resetKey() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        store.deleteEntry(STORE);
        if (!prefs().edit().clear().commit()) throw new GeneralSecurityException("Could not clear sealed records");
    }

    private Cipher encrypter(String id) throws Exception {
        Cipher cipher = Cipher.getInstance(CIPHER);
        try {
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException unusable) {
            resetKey();
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
        }
        cipher.updateAAD(id.getBytes(StandardCharsets.US_ASCII));
        return cipher;
    }

    static boolean validMacaroon(String value) {
        return value != null && value.length() <= 131072 && (value.length() & 1) == 0
                && HEX.matcher(value).matches();
    }

    @PluginMethod
    public void set(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        String value = call.getString("value");
        if (!validMacaroon(value)) {
            call.reject("Invalid node secret", "NODE_INVALID_ARGUMENT");
            return;
        }
        byte[] plain = value.getBytes(StandardCharsets.US_ASCII);
        try {
            Cipher cipher = encrypter(id);
            byte[] iv = cipher.getIV();
            if (iv.length != IV_BYTES) throw new GeneralSecurityException("Invalid IV");
            byte[] packet = Arrays.copyOf(iv, IV_BYTES + cipher.getOutputSize(plain.length));
            cipher.doFinal(plain, 0, plain.length, packet, IV_BYTES);
            if (prefs().edit().putString(id, Base64.encodeToString(packet, Base64.NO_WRAP)).commit()) {
                call.resolve();
            } else {
                call.reject("Could not save node secret", "NODE_SECRET_WRITE_FAILED");
            }
        } catch (Exception e) {
            call.reject("Could not save node secret", "NODE_SECRET_WRITE_FAILED");
        } finally {
            Arrays.fill(plain, (byte) 0);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        byte[] plain = null;
        try {
            String saved = prefs().getString(id, null);
            if (saved == null) {
                call.resolve(new JSObject().put("value", JSONObject.NULL));
                return;
            }
            byte[] packet = Base64.decode(saved, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, packet, 0, IV_BYTES));
            cipher.updateAAD(id.getBytes(StandardCharsets.US_ASCII));
            plain = cipher.doFinal(packet, IV_BYTES, packet.length - IV_BYTES);
            String value = new String(plain, StandardCharsets.US_ASCII);
            if (!validMacaroon(value)) throw new GeneralSecurityException("Invalid stored value");
            call.resolve(new JSObject().put("value", value));
        } catch (Exception e) {
            call.reject("Could not read node secret", "NODE_SECRET_UNREADABLE");
        } finally {
            if (plain != null) Arrays.fill(plain, (byte) 0);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        try {
            if (prefs().edit().remove(id).commit()) {
                call.resolve();
            } else {
                call.reject("Could not remove node secret", "NODE_SECRET_REMOVE_FAILED");
            }
        } catch (Exception e) {
            call.reject("Could not remove node secret", "NODE_SECRET_REMOVE_FAILED");
        }
    }
}
