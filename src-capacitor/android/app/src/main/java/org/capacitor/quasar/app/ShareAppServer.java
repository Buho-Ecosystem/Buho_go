package org.capacitor.quasar.app;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * ShareAppServer: the small web server behind "Direct Wi-Fi" (ShareAppPlugin).
 * A friend's phone on this phone's own Wi-Fi opens the page and downloads
 * BuhoGO's installed file.
 *
 * It knows a fixed set of addresses (the page, the page's files, the app) and
 * answers nothing else, so no request can reach another file. It listens only
 * on the address it is given, which is the one of that Wi-Fi.
 *
 * Plain Java, so ShareAppServerTest runs it without a phone.
 */
final class ShareAppServer implements Closeable {

    /** Called from the server's threads. */
    interface Listener {
        /** The newest download has handed over `sent` of `total` bytes. */
        void onProgress(long sent, long total);
        /** The friend's phone took the whole file and closed the download. */
        void onArrived();
        /** The newest download ended early, and no new one is running. */
        void onInterrupted();
    }

    static final class Resource {
        final String type;
        final byte[] body;

        Resource(String type, byte[] body) {
            this.type = type;
            this.body = body;
        }
    }

    private static final int PREFERRED_PORT = 8080;
    private static final int MAX_REQUEST_BYTES = 8 * 1024;
    private static final int MAX_CONNECTIONS = 8;
    private static final int IDLE_TIMEOUT_MS = 20_000;
    private static final int PROGRESS_EVERY_MS = 100;
    private static final String APK_TYPE = "application/vnd.android.package-archive";

    private final ServerSocket socket;
    private final Map<String, Resource> resources;
    private final File app;
    private final String appName;
    private final Listener listener;
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(
        0, MAX_CONNECTIONS, 30, TimeUnit.SECONDS, new SynchronousQueue<>());

    /** Counts downloads: a browser may drop one and start another, and only the newest is reported. */
    private int newest;

    /**
     * @param resources what each path answers; "/" is the page
     * @param appName   the file's name on the friend's phone, also its path
     */
    ShareAppServer(InetAddress address, Map<String, Resource> resources, File app, String appName, Listener listener) throws IOException {
        this.resources = resources;
        this.app = app;
        this.appName = appName;
        this.listener = listener;
        this.socket = listen(address);
        Thread accept = new Thread(this::accept, "ShareApp-accept");
        accept.setDaemon(true);
        accept.start();
    }

    private static ServerSocket listen(InetAddress address) throws IOException {
        try {
            return new ServerSocket(PREFERRED_PORT, MAX_CONNECTIONS, address);
        } catch (IOException taken) {
            return new ServerSocket(0, MAX_CONNECTIONS, address);
        }
    }

    String url() {
        return "http://" + socket.getInetAddress().getHostAddress() + ":" + socket.getLocalPort();
    }

    @Override
    public void close() throws IOException {
        synchronized (this) {
            newest++; // what still runs is no longer reported
        }
        socket.close();
        pool.shutdownNow();
    }

    private void accept() {
        while (!socket.isClosed()) {
            Socket client;
            try {
                client = socket.accept();
            } catch (IOException closed) {
                return;
            }
            try {
                pool.execute(() -> serve(client));
            } catch (RejectedExecutionException busy) {
                closeQuietly(client);
            }
        }
    }

    private void serve(Socket client) {
        try {
            client.setSoTimeout(IDLE_TIMEOUT_MS);
            String[] request = readRequestLine(client.getInputStream());
            OutputStream out = new BufferedOutputStream(client.getOutputStream(), 64 * 1024);
            if (request == null) {
                head(out, "400 Bad Request", "text/plain", 0, "");
            } else if (!request[0].equals("GET") && !request[0].equals("HEAD")) {
                head(out, "405 Method Not Allowed", "text/plain", 0, "Allow: GET, HEAD\r\n");
            } else {
                answer(client, out, request[1], request[0].equals("HEAD"));
            }
            out.flush();
        } catch (IOException gone) {
            // The other phone left; a download reports that itself.
        } finally {
            closeQuietly(client);
        }
    }

    private void answer(Socket client, OutputStream out, String path, boolean headOnly) throws IOException {
        if (path.equals("/" + appName)) {
            // No ranges: browsers would split the file into several downloads,
            // and over this distance starting again costs seconds.
            head(out, "200 OK", APK_TYPE, app.length(),
                "Content-Disposition: attachment; filename=\"" + appName + "\"\r\nAccept-Ranges: none\r\n");
            if (!headOnly) sendApp(client, out);
            return;
        }
        Resource resource = resources.get(path);
        if (resource == null) {
            head(out, "404 Not Found", "text/plain", 0, "");
            return;
        }
        head(out, "200 OK", resource.type, resource.body.length, "");
        if (!headOnly) out.write(resource.body);
    }

    private void sendApp(Socket client, OutputStream out) throws IOException {
        int id;
        synchronized (this) {
            id = ++newest;
        }
        long total = app.length();
        try {
            report(id, 0, total);
            try (InputStream in = new FileInputStream(app)) {
                byte[] buffer = new byte[64 * 1024];
                long sent = 0;
                long reportedAt = System.nanoTime();
                int count;
                while ((count = in.read(buffer)) != -1) {
                    out.write(buffer, 0, count);
                    sent += count;
                    if (System.nanoTime() - reportedAt >= TimeUnit.MILLISECONDS.toNanos(PROGRESS_EVERY_MS)) {
                        report(id, sent, total);
                        reportedAt = System.nanoTime();
                    }
                }
            }
            out.flush();
            // Written is not received: the last bytes may still be on their
            // way. The other phone closes its side once it has them all.
            client.shutdownOutput();
            InputStream rest = client.getInputStream();
            while (rest.read() != -1) { /* nothing more is expected */ }
        } catch (IOException broken) {
            if (isNewest(id)) listener.onInterrupted();
            throw broken;
        }
        if (isNewest(id)) {
            listener.onProgress(total, total);
            listener.onArrived();
        }
    }

    private void report(int id, long sent, long total) {
        if (isNewest(id)) listener.onProgress(sent, total);
    }

    private synchronized boolean isNewest(int id) {
        return id == newest;
    }

    /** Method and path without its query, or null for anything that is not a plain HTTP request. */
    private static String[] readRequestLine(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int matched = 0;
        // The headers end with an empty line; none of them matters here.
        while (matched < 4) {
            int next = in.read();
            if (next == -1 || bytes.size() >= MAX_REQUEST_BYTES) return null;
            bytes.write(next);
            matched = next == (matched % 2 == 0 ? '\r' : '\n') ? matched + 1 : (next == '\r' ? 1 : 0);
        }
        String text = new String(bytes.toByteArray(), StandardCharsets.ISO_8859_1);
        String[] parts = text.substring(0, text.indexOf('\r')).split(" ");
        if (parts.length != 3 || !parts[2].startsWith("HTTP/1.")) return null;
        int query = parts[1].indexOf('?');
        return new String[] { parts[0], query == -1 ? parts[1] : parts[1].substring(0, query) };
    }

    private static void head(OutputStream out, String status, String type, long length, String extra) throws IOException {
        String head = "HTTP/1.1 " + status + "\r\n"
            + "Content-Type: " + type + "\r\n"
            + "Content-Length: " + length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Connection: close\r\n"
            + extra + "\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void closeQuietly(Socket client) {
        try {
            client.close();
        } catch (IOException ignored) {
            // Already gone.
        }
    }
}
