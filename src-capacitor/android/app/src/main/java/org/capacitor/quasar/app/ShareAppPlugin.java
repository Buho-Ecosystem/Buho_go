package org.capacitor.quasar.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.location.LocationManager;
import android.net.Uri;
import android.net.wifi.SoftApConfiguration;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowManager;
import androidx.core.content.FileProvider;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * ShareAppPlugin: gives the installed BuhoGO to a phone nearby, without
 * internet (issue #499, docs/SHARE_BUHOGO.md).
 *
 * Three ways, each offered only where it works:
 *   - Quick Share, part of Google's services.
 *   - LocalSend, when the person has installed it.
 *   - Direct Wi-Fi: this phone opens a Wi-Fi of its own and hands the app over
 *     from a small web page (ShareAppServer). Android itself provides it, so
 *     it also works on GrapheneOS and other phones without Google services.
 *
 * Android does not say whether Quick Share or LocalSend delivered the file;
 * send() only resolves when the person is back in BuhoGO. Direct Wi-Fi does
 * know, and reports real progress.
 *
 * What is sent is the file Android installed, signature included. An install
 * made of several files (split APKs) cannot be sent: one of them alone does
 * not install. BuhoGO is built as one file for that reason (build.gradle).
 */
@CapacitorPlugin(
    name = "ShareApp",
    permissions = {
        @Permission(alias = ShareAppPlugin.NEARBY, strings = { "android.permission.NEARBY_WIFI_DEVICES" }),
        @Permission(alias = ShareAppPlugin.LOCATION, strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION })
    }
)
public class ShareAppPlugin extends Plugin {

    static final String NEARBY = "nearby";
    static final String LOCATION = "location";

    private static final String TAG = "BuhoShareApp";
    private static final String APK_TYPE = "application/vnd.android.package-archive";
    private static final String WEB_ASSETS = "public";
    private static final int ADDRESS_ATTEMPTS = 20;
    private static final int ADDRESS_EVERY_MS = 250;

    /** The call waiting for the person to come back from the other app. */
    private PluginCall sending;
    private boolean leftApp;

    private WifiManager.LocalOnlyHotspotReservation wifi;
    private ShareAppServer server;
    /** Counts starts and stops, so a slow start that was cancelled closes itself. */
    private int session;

    @Override
    public void load() {
        // The copy for other apps is kept while they may still read it, and
        // removed the next time BuhoGO starts.
        getBridge().execute(() -> {
            File[] old = copies().listFiles();
            if (old != null) for (File file : old) file.delete();
        });
    }

    // What this phone can do

    @PluginMethod
    public void getWays(PluginCall call) {
        boolean whole = isOneFile();
        JSObject ways = new JSObject();
        ways.put("quickShare", whole && target("quickShare") != null);
        ways.put("localSend", whole && target("localSend") != null);
        ways.put("wifi", whole && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_WIFI));
        call.resolve(ways);
    }

    private boolean isOneFile() {
        String[] splits = getContext().getApplicationInfo().splitSourceDirs;
        return splits == null || splits.length == 0;
    }

    /** The other app's screen that takes a file to send, or null when the phone does not have it. */
    private ComponentName target(String way) {
        Intent send = new Intent(Intent.ACTION_SEND).setType(APK_TYPE);
        List<ResolveInfo> found = getContext().getPackageManager().queryIntentActivities(send, PackageManager.MATCH_DEFAULT_ONLY);
        for (ResolveInfo match : found) {
            ActivityInfo screen = match.activityInfo;
            if (screen.exported && takes(way, screen)) return new ComponentName(screen.packageName, screen.name);
        }
        return null;
    }

    private static boolean takes(String way, ActivityInfo screen) {
        if (way.equals("localSend")) return screen.packageName.equals("org.localsend.localsend_app");
        // Google's services, or Samsung's own Quick Share.
        return (screen.packageName.equals("com.google.android.gms") && screen.name.contains(".nearby.sharing."))
            || screen.packageName.equals("com.samsung.android.app.sharelive");
    }

    // Quick Share and LocalSend

    /** Opens the other app with BuhoGO's file. Resolves when the person is back. */
    @PluginMethod
    public void send(PluginCall call) {
        String way = call.getString("way", "");
        ComponentName target = way.equals("quickShare") || way.equals("localSend") ? target(way) : null;
        if (target == null || !isOneFile()) {
            call.reject("This phone cannot send the app that way", "UNAVAILABLE");
            return;
        }
        getBridge().execute(() -> {
            Uri file;
            try {
                file = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", copyApp());
            } catch (IOException | IllegalArgumentException e) {
                Log.w(TAG, "Could not copy the app", e);
                call.reject("The app could not be prepared", "FAILED", e);
                return;
            }
            getBridge().executeOnMainThread(() -> open(call, target, file));
        });
    }

    private void open(PluginCall call, ComponentName target, Uri file) {
        Intent intent = new Intent(Intent.ACTION_SEND)
            .setComponent(target)
            .setType(APK_TYPE)
            .putExtra(Intent.EXTRA_STREAM, file)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setClipData(ClipData.newRawUri("BuhoGO", file));
        if (sending != null) sending.resolve();
        sending = call;
        leftApp = false;
        try {
            getActivity().startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException e) {
            Log.w(TAG, "Could not open " + target.getPackageName(), e);
            sending = null;
            call.reject("The other app did not open", "FAILED", e);
        }
    }

    @Override
    protected void handleOnPause() {
        leftApp = true;
    }

    @Override
    protected void handleOnResume() {
        if (sending == null || !leftApp) return;
        sending.resolve();
        sending = null;
    }

    private File copies() {
        return new File(getContext().getCacheDir(), "share-app");
    }

    /** The installed file under a name the friend recognises. */
    private File copyApp() throws IOException {
        File app = installedApp();
        File copy = new File(copies(), fileName());
        if (copy.length() == app.length()) return copy;
        if (!copies().isDirectory() && !copies().mkdirs()) throw new IOException("No room for the copy");
        File part = new File(copies(), "copy.part");
        try (InputStream in = new FileInputStream(app); OutputStream out = new FileOutputStream(part)) {
            pipe(in, out);
        }
        if (!part.renameTo(copy)) throw new IOException("The copy could not be named");
        return copy;
    }

    private File installedApp() {
        return new File(getContext().getApplicationInfo().sourceDir);
    }

    private String fileName() {
        try {
            return "BuhoGO-" + getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName + ".apk";
        } catch (PackageManager.NameNotFoundException impossible) {
            return "BuhoGO.apk";
        }
    }

    private static void pipe(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int count;
        while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
    }

    // Direct Wi-Fi

    /**
     * Opens the Wi-Fi and the page on it. Takes `page` (the HTML, in which
     * {app} stands for the download's address) and `files` (path on the page
     * to path in the web app). Resolves { ssid, password, security, url }.
     */
    @PluginMethod
    public void startWifi(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !isOneFile()) {
            call.reject("This phone cannot open its own Wi-Fi", "UNAVAILABLE");
            return;
        }
        if (getPermissionState(wifiPermission()) != PermissionState.GRANTED) {
            requestPermissionForAlias(wifiPermission(), call, "onWifiPermission");
            return;
        }
        openWifi(call);
    }

    /** From Android 13 a permission of its own; before that Android asks for location. */
    private static String wifiPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? NEARBY : LOCATION;
    }

    @PermissionCallback
    private void onWifiPermission(PluginCall call) {
        if (getPermissionState(wifiPermission()) == PermissionState.GRANTED) openWifi(call);
        else call.reject("Permission denied", "PERMISSION");
    }

    @SuppressLint("MissingPermission") // startWifi asked for it
    private void openWifi(PluginCall call) {
        if (wifiPermission().equals(LOCATION) && !LocationManagerCompat.isLocationEnabled(
                (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE))) {
            call.reject("Location is switched off", "LOCATION_OFF");
            return;
        }
        WifiManager manager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        getBridge().executeOnMainThread(() -> {
            closeWifi();
            int mine = session;
            Set<String> before = localAddresses().keySet();
            try {
                manager.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                    @Override
                    public void onStarted(WifiManager.LocalOnlyHotspotReservation reservation) {
                        if (mine != session) {
                            reservation.close();
                            call.reject("Stopped", "STOPPED");
                            return;
                        }
                        wifi = reservation;
                        getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                        getBridge().execute(() -> openPage(call, mine, before));
                    }

                    @Override
                    public void onStopped() {
                        if (mine != session) return;
                        closeWifi();
                        notifyListeners("wifiStopped", new JSObject());
                    }

                    @Override
                    public void onFailed(int reason) {
                        call.reject("Android did not open the Wi-Fi (" + reason + ")",
                            reason == ERROR_INCOMPATIBLE_MODE ? "BUSY" : reason == ERROR_TETHERING_DISALLOWED ? "UNAVAILABLE" : "FAILED");
                    }
                }, new Handler(Looper.getMainLooper()));
            } catch (SecurityException | IllegalStateException e) {
                Log.w(TAG, "Could not open the Wi-Fi", e);
                call.reject("Android did not open the Wi-Fi", "FAILED", e);
            }
        });
    }

    private void openPage(PluginCall call, int mine, Set<String> before) {
        try {
            InetAddress address = wifiAddress(before);
            String name = fileName();
            Map<String, ShareAppServer.Resource> resources = new HashMap<>();
            resources.put("/", new ShareAppServer.Resource("text/html; charset=utf-8",
                call.getString("page", "").replace("{app}", "/" + name).getBytes(StandardCharsets.UTF_8)));
            JSObject files = call.getObject("files", new JSObject());
            for (Iterator<String> paths = files.keys(); paths.hasNext(); ) {
                String path = paths.next();
                resources.put(path, webAsset(files.getString(path)));
            }
            ShareAppServer started = new ShareAppServer(address, resources, installedApp(), name, new ShareAppServer.Listener() {
                @Override
                public void onProgress(long sent, long total) {
                    JSObject event = new JSObject();
                    event.put("sent", sent);
                    event.put("total", total);
                    notifyListeners("progress", event);
                }

                @Override
                public void onArrived() {
                    notifyListeners("arrived", new JSObject());
                }

                @Override
                public void onInterrupted() {
                    notifyListeners("interrupted", new JSObject());
                }
            });
            getBridge().executeOnMainThread(() -> {
                if (mine != session || wifi == null) {
                    closeQuietly(started);
                    call.reject("Stopped", "STOPPED");
                    return;
                }
                server = started;
                JSObject result = access(wifi);
                result.put("url", started.url());
                call.resolve(result);
            });
        } catch (IOException e) {
            Log.w(TAG, "Could not open the page", e);
            getBridge().executeOnMainThread(() -> {
                if (mine == session) closeWifi();
                call.reject("The page could not be opened", "FAILED", e);
            });
        }
    }

    @PluginMethod
    public void stopWifi(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            closeWifi();
            call.resolve();
        });
    }

    /** BuhoGO's page in Android's settings, where a refused permission can be allowed. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        closeWifi();
    }

    /** Main thread only, like everything that touches `wifi`, `server` and `session`. */
    private void closeWifi() {
        session++;
        if (server != null) closeQuietly(server);
        server = null;
        if (wifi != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) wifi.close();
        wifi = null;
        if (getActivity() != null) getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private static void closeQuietly(ShareAppServer server) {
        try {
            server.close();
        } catch (IOException ignored) {
            // Already closed.
        }
    }

    private ShareAppServer.Resource webAsset(String path) throws IOException {
        String type = path.endsWith(".webp") ? "image/webp" : path.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        try (InputStream in = getContext().getAssets().open(WEB_ASSETS + path)) {
            pipe(in, body);
        }
        return new ShareAppServer.Resource(type, body.toByteArray());
    }

    /** What a friend's phone needs to join. Android picks the name and a fresh password each time. */
    @SuppressWarnings("deprecation") // the only source before Android 11
    private static JSObject access(WifiManager.LocalOnlyHotspotReservation reservation) {
        JSObject access = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            SoftApConfiguration config = reservation.getSoftApConfiguration();
            int security = config.getSecurityType();
            access.put("ssid", config.getSsid());
            access.put("password", config.getPassphrase());
            access.put("security", security == SoftApConfiguration.SECURITY_TYPE_OPEN ? "nopass"
                : security == SoftApConfiguration.SECURITY_TYPE_WPA3_SAE ? "SAE" : "WPA");
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WifiConfiguration config = reservation.getWifiConfiguration();
            access.put("ssid", config.SSID);
            access.put("password", config.preSharedKey);
            access.put("security", config.preSharedKey == null ? "nopass" : "WPA");
        }
        return access;
    }

    /** This phone's address on the new Wi-Fi: the one that was not there before. */
    private static InetAddress wifiAddress(Set<String> before) throws IOException {
        for (int attempt = 0; attempt < ADDRESS_ATTEMPTS; attempt++) {
            for (Map.Entry<String, InetAddress> entry : localAddresses().entrySet()) {
                if (!before.contains(entry.getKey())) return entry.getValue();
            }
            try {
                Thread.sleep(ADDRESS_EVERY_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        throw new IOException("The new Wi-Fi has no address");
    }

    private static Map<String, InetAddress> localAddresses() {
        Map<String, InetAddress> found = new HashMap<>();
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InetAddress address : Collections.list(network.getInetAddresses())) {
                    if (address instanceof Inet4Address && address.isSiteLocalAddress()) {
                        found.put(network.getName() + "/" + address.getHostAddress(), address);
                    }
                }
            }
        } catch (IOException | NullPointerException e) {
            Log.w(TAG, "Could not list the phone's networks", e);
        }
        return found;
    }
}
