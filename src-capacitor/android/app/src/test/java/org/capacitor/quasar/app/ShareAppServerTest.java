package org.capacitor.quasar.app;

import static org.junit.Assert.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Real connections to the server behind "Direct Wi-Fi", on this computer. */
public class ShareAppServerTest {

    private static final int APP_BYTES = 12 * 1024 * 1024; // more than the network buffers hold

    private final CountDownLatch arrived = new CountDownLatch(1);
    private final CountDownLatch interrupted = new CountDownLatch(1);
    private final AtomicLong sent = new AtomicLong(-1);
    private final byte[] bytes = new byte[APP_BYTES];
    private File app;
    private ShareAppServer server;

    @Before
    public void start() throws IOException {
        new Random(1).nextBytes(bytes);
        app = File.createTempFile("app", ".apk");
        Files.write(app.toPath(), bytes);
        server = new ShareAppServer(InetAddress.getLoopbackAddress(),
            Map.of("/", new ShareAppServer.Resource("text/html", "hello".getBytes(StandardCharsets.UTF_8))),
            app, "BuhoGO.apk", new ShareAppServer.Listener() {
                @Override public void onProgress(long done, long total) {
                    assertEquals(APP_BYTES, total);
                    sent.set(done);
                }
                @Override public void onArrived() { arrived.countDown(); }
                @Override public void onInterrupted() { interrupted.countDown(); }
            });
    }

    @After
    public void stop() throws IOException {
        server.close();
        app.delete();
    }

    @Test
    public void handsOverTheWholeAppAndSaysSo() throws Exception {
        try (Socket phone = request("GET /BuhoGO.apk HTTP/1.1")) {
            byte[] answer = readAll(phone.getInputStream());
            int body = answer.length - APP_BYTES;
            String head = new String(answer, 0, body, StandardCharsets.ISO_8859_1);
            assertTrue(head, head.startsWith("HTTP/1.1 200 OK\r\n") && head.contains("Content-Length: " + APP_BYTES));
            assertArrayEquals(bytes, Arrays.copyOfRange(answer, body, answer.length));
            assertEquals("not arrived while the phone still holds the download", 1, arrived.getCount());
        }
        assertTrue(arrived.await(5, TimeUnit.SECONDS));
        assertEquals(APP_BYTES, sent.get());
        assertEquals(1, interrupted.getCount());
    }

    @Test
    public void aBrokenDownloadHasNotArrived() throws Exception {
        try (Socket phone = request("GET /BuhoGO.apk HTTP/1.1")) {
            assertTrue(phone.getInputStream().read(new byte[1024]) > 0);
        }
        assertTrue(interrupted.await(5, TimeUnit.SECONDS));
        assertEquals(1, arrived.getCount());
    }

    @Test
    public void answersNothingButThePageAndTheApp() throws Exception {
        assertTrue(answerTo("GET /?again HTTP/1.1").endsWith("\r\n\r\nhello"));
        assertTrue(answerTo("GET /../app.apk HTTP/1.1").startsWith("HTTP/1.1 404"));
        assertTrue(answerTo("GET //etc/hosts HTTP/1.1").startsWith("HTTP/1.1 404"));
        assertTrue(answerTo("POST / HTTP/1.1").startsWith("HTTP/1.1 405"));
        assertTrue(answerTo("hello").startsWith("HTTP/1.1 400"));
        assertTrue(answerTo("HEAD /BuhoGO.apk HTTP/1.1").endsWith("\r\n\r\n"));
        assertEquals("asking about the file is not a download", -1, sent.get());
    }

    private String answerTo(String line) throws IOException {
        try (Socket phone = request(line)) {
            return new String(readAll(phone.getInputStream()), StandardCharsets.ISO_8859_1);
        }
    }

    private Socket request(String line) throws IOException {
        String url = server.url();
        Socket phone = new Socket(InetAddress.getLoopbackAddress(), Integer.parseInt(url.substring(url.lastIndexOf(':') + 1)));
        phone.setSoTimeout(5000);
        phone.getOutputStream().write((line + "\r\nHost: phone\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        return phone;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        int count;
        while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
        return out.toByteArray();
    }
}
