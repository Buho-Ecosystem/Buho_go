package org.capacitor.quasar.app;

import android.util.Base64;
import android.util.JsonReader;
import android.util.JsonToken;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.StringReader;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertPathValidatorException;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

import okhttp3.Authenticator;
import okhttp3.Call;
import okhttp3.ConnectionPool;
import okhttp3.CookieJar;
import okhttp3.EventListener;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.BufferedSink;
import okio.BufferedSource;

@CapacitorPlugin(name = "NodeHttp")
public class NodeHttpPlugin extends Plugin {
    private static final int CONNECT_MS = 10000;
    private static final int BYTE_LIMIT = 8 * 1024 * 1024;
    private static final Pattern TRACK_PATH = Pattern.compile("/v2/router/track/[^/]+/?");
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(4, 4, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32));
    private final OkHttpClient system = new OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY).cookieJar(CookieJar.NO_COOKIES).cache(null)
            .authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .protocols(Collections.singletonList(Protocol.HTTP_1_1))
            .connectionPool(new ConnectionPool(0, 1, TimeUnit.SECONDS))
            .connectTimeout(CONNECT_MS, TimeUnit.MILLISECONDS).build();

    @FunctionalInterface
    private interface Operation {
        JSObject run() throws Exception;
    }

    private static final class Refusal extends IOException {
        final String code;
        Refusal(String code) { this.code = code; }
    }

    private static final class PendingCall implements Runnable {
        private final PluginCall call;
        private final Operation operation;

        PendingCall(PluginCall call, Operation operation) {
            this.call = call;
            this.operation = operation;
        }

        void rejectUnavailable() {
            call.reject("Node request unavailable", "NODE_NETWORK_ERROR");
        }

        @Override public void run() {
            try {
                call.resolve(operation.run());
            } catch (Refusal e) {
                call.reject("Node request refused", e.code);
            } catch (IllegalArgumentException e) {
                call.reject("Invalid node request", "NODE_INVALID_ARGUMENT");
            } catch (InterruptedIOException e) {
                call.reject("Node request timed out", "NODE_TIMEOUT");
            } catch (CharacterCodingException e) {
                call.reject("Invalid node response", "NODE_INVALID_RESPONSE");
            } catch (Throwable e) {
                // Errors too (a class stripped from a release build, memory): the caller
                // must always get an answer. The exchange may already have reached the
                // node, so this is an unknown outcome and is never repeated here.
                call.reject("Node request could not be completed", "NODE_NETWORK_ERROR");
            }
        }
    }

    private void run(PluginCall call, Operation operation) {
        PendingCall pending = new PendingCall(call, operation);
        try {
            workers.execute(pending);
        } catch (RejectedExecutionException e) {
            pending.rejectUnavailable();
        }
    }

    @Override
    protected void handleOnDestroy() {
        for (Runnable queued : workers.shutdownNow()) {
            ((PendingCall) queued).rejectUnavailable();
        }
        system.dispatcher().cancelAll();
    }

    @PluginMethod
    public void request(PluginCall call) {
        run(call, () -> exchange(call));
    }

    @PluginMethod
    public void peekCertificate(PluginCall call) {
        run(call, () -> peek(host(call.getString("host")), number(call, "port", 65535)));
    }

    private static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException();
    }

    private static int number(PluginCall call, String key, int max) {
        Integer value = call.getInt(key);
        require(value != null && value >= 1 && value <= max);
        return value;
    }

    private static String host(String raw) {
        require(raw != null && !raw.isEmpty() && !raw.contains("%"));
        String canonical = new HttpUrl.Builder().scheme("https").host(raw).build().host();
        if (canonical.endsWith(".")) canonical = canonical.substring(0, canonical.length() - 1);
        if (!canonical.contains(":")) {
            require(canonical.length() <= 253 && !canonical.equals("onion") && !canonical.endsWith(".onion"));
            for (String label : canonical.split("\\.", -1)) require(label.matches("[a-z0-9_-]{1,63}"));
        }
        return canonical;
    }

    private static HttpUrl endpoint(String raw) {
        require(raw != null);
        URI uri = URI.create(raw);
        String authority = uri.getRawAuthority();
        require("https".equalsIgnoreCase(uri.getScheme()) && authority != null && !authority.isEmpty()
                && !authority.contains("@") && !authority.contains("%") && !authority.endsWith(":")
                && uri.getRawFragment() == null);
        HttpUrl url = HttpUrl.get(raw);
        host(url.host());
        for (String name : url.queryParameterNames()) require(!name.toLowerCase(Locale.ROOT).contains("macaroon"));
        return url;
    }

    // OkHttp checks the chain, pin and hostname before starting the request headers.
    // A TLS failure after that point can be the loss of an already-dispatched payment.
    static final class Dispatch extends EventListener {
        private boolean headersStarted;

        @Override public void requestHeadersStart(Call call) { headersStarted = true; }

        boolean rejectedCertificate(SSLException error) {
            return !headersStarted && certificateFailure(error);
        }
    }

    private static boolean certificateFailure(SSLException error) {
        if (error instanceof SSLPeerUnverifiedException) return true;
        if (!(error instanceof SSLHandshakeException)) return false;
        for (Throwable cause = error.getCause(); cause != null; cause = cause.getCause()) {
            if (cause instanceof CertificateException || cause instanceof CertPathValidatorException) return true;
        }
        return false;
    }

    private JSObject exchange(PluginCall call) throws Exception {
        HttpUrl url = endpoint(call.getString("url"));
        String method = call.getString("method");
        require("GET".equals(method) || "POST".equals(method));
        int timeout = number(call, "timeoutMs", 120000);
        Dispatch dispatch = new Dispatch();
        OkHttpClient.Builder client = system.newBuilder().eventListener(dispatch)
                .readTimeout(timeout, TimeUnit.MILLISECONDS).writeTimeout(timeout, TimeUnit.MILLISECONDS)
                .callTimeout(CONNECT_MS + timeout, TimeUnit.MILLISECONDS);
        JSObject trust = call.getObject("trust");
        require(trust != null);
        if ("pin".equals(trust.opt("mode"))) {
            Object value = trust.opt("sha256");
            require(value instanceof String && ((String) value).matches("[0-9a-fA-F]{64}"));
            LeafCheck pin = new LeafCheck(((String) value).toLowerCase(Locale.ROOT));
            client.sslSocketFactory(factory(pin), pin).hostnameVerifier((name, session) -> {
                try {
                    return pin.matches(session.getPeerCertificates()[0]);
                } catch (GeneralSecurityException | SSLException e) {
                    return false;
                }
            });
        } else {
            require("system".equals(trust.opt("mode")) && !trust.has("sha256"));
        }
        Request.Builder request = new Request.Builder().url(url);
        JSObject headers = call.getObject("headers");
        require(headers != null || !call.getData().has("headers"));
        if (headers != null) {
            Set<String> seen = new HashSet<>();
            for (Iterator<String> it = headers.keys(); it.hasNext();) {
                String key = it.next();
                String name = key.toLowerCase(Locale.ROOT);
                Object value = headers.opt(key);
                require(seen.add(name) && value instanceof String);
                require(("grpc-metadata-macaroon".equals(name) && NodeSecretsPlugin.validMacaroon((String) value))
                        || (("accept".equals(name) || "content-type".equals(name)) && "application/json".equals(value)));
                request.header(name, (String) value);
            }
        }
        String body = call.getString("body");
        require(!call.getData().has("body") || (body != null && "POST".equals(method) && body.length() <= BYTE_LIMIT));
        if ("POST".equals(method)) {
            byte[] bytes = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
            require(bytes.length <= BYTE_LIMIT);
            request.post(new RequestBody() {
                @Override public boolean isOneShot() { return true; }
                @Override public long contentLength() { return bytes.length; }
                @Override public MediaType contentType() { return null; }
                @Override public void writeTo(BufferedSink sink) throws IOException { sink.write(bytes); }
            });
        }
        Call exchange = client.build().newCall(request.build());
        try (Response response = exchange.execute()) {
            if (response.code() >= 300 && response.code() < 400) throw new Refusal("NODE_REDIRECT");
            JSObject resultHeaders = new JSObject();
            for (String key : response.headers().names()) {
                String name = key.toLowerCase(Locale.ROOT);
                if (!name.equals("set-cookie") && !name.equals("set-cookie2") && !name.equals("authorization")
                        && !name.equals("proxy-authorization") && !name.equals("grpc-metadata-macaroon")) {
                    resultHeaders.put(name, response.header(key));
                }
            }
            boolean track = response.code() == 200 && "GET".equals(method)
                    && TRACK_PATH.matcher(url.uri().getPath()).matches();
            String text;
            if (track) {
                try {
                    text = firstTrackRecord(response.body());
                } finally {
                    exchange.cancel();
                }
            } else {
                text = read(response.body());
            }
            return new JSObject().put("status", response.code()).put("headers", resultHeaders).put("body", text);
        } catch (SSLException e) {
            if (dispatch.rejectedCertificate(e)) throw new Refusal("NODE_TLS_ERROR");
            throw e;
        }
    }

    private static String read(ResponseBody body) throws IOException {
        if (body == null) return "";
        if (body.contentLength() > BYTE_LIMIT) throw new Refusal("NODE_RESPONSE_TOO_LARGE");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        try (InputStream stream = body.byteStream()) {
            for (int n; (n = stream.read(buffer)) != -1;) {
                if (n > BYTE_LIMIT - bytes.size()) throw new Refusal("NODE_RESPONSE_TOO_LARGE");
                bytes.write(buffer, 0, n);
            }
        }
        return decode(bytes.toByteArray());
    }

    // The tracker can stay open after reporting IN_FLIGHT. Only its first record
    // belongs to this lookup. A final record at EOF may omit its line terminator.
    private static String firstTrackRecord(ResponseBody body) throws IOException {
        if (body == null) throw new Refusal("NODE_INVALID_RESPONSE");
        BufferedSource source = body.source();
        long remaining = BYTE_LIMIT;
        while (remaining > 0) {
            long end = source.indexOf((byte) '\n', 0L, remaining + 1);
            if (end < 0 && source.request(remaining + 1)) throw new Refusal("NODE_RESPONSE_TOO_LARGE");
            String line = decode(end < 0 ? source.readByteArray() : source.readByteArray(end));
            if (end >= 0) source.skip(1);
            if (line.trim().isEmpty() && end >= 0) {
                remaining -= end + 1;
                continue;
            }
            try (JsonReader json = new JsonReader(new StringReader(line))) {
                if (json.peek() == JsonToken.BEGIN_OBJECT) {
                    json.skipValue();
                    if (json.peek() == JsonToken.END_DOCUMENT) return line;
                }
            } catch (IOException ignored) {
                // A truncated or malformed record cannot establish a payment status.
            }
            throw new Refusal("NODE_INVALID_RESPONSE");
        }
        throw new Refusal("NODE_RESPONSE_TOO_LARGE");
    }

    private static String decode(byte[] bytes) throws CharacterCodingException {
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
    }

    private static String fingerprint(byte[] der) throws GeneralSecurityException {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(der);
        StringBuilder text = new StringBuilder(64);
        for (byte b : hash) {
            text.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
        }
        return text.toString();
    }

    private static final class LeafCheck implements X509TrustManager {
        final String pin;
        byte[] leaf;

        LeafCheck(String pin) { this.pin = pin; }

        boolean matches(Certificate cert) throws GeneralSecurityException {
            return pin != null && pin.equals(fingerprint(cert.getEncoded()));
        }

        @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException();
            if (pin == null) {
                leaf = chain[0].getEncoded();
                throw new CertificateException("Certificate inspection complete");
            }
            try {
                if (matches(chain[0])) return;
            } catch (GeneralSecurityException e) {
                throw new CertificateException("Could not check certificate");
            }
            throw new CertificateException("Node certificate changed");
        }

        @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException();
        }

        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    private static SSLSocketFactory factory(X509TrustManager trust) throws GeneralSecurityException {
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(new KeyManager[0], new TrustManager[]{trust}, null);
        return context.getSocketFactory();
    }

    // The system resolver has no deadline of its own. A name that never answers would
    // otherwise hold a worker and the setup screen for as long as the resolver waits.
    private static InetSocketAddress resolve(String host, int port) throws IOException {
        FutureTask<InetAddress> lookup = new FutureTask<>(() -> InetAddress.getByName(host));
        Thread thread = new Thread(lookup, "node-name-lookup");
        thread.setDaemon(true);
        thread.start();
        try {
            return new InetSocketAddress(lookup.get(CONNECT_MS, TimeUnit.MILLISECONDS), port);
        } catch (TimeoutException e) {
            lookup.cancel(true);
            throw new SocketTimeoutException("Name lookup timed out");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof IOException) throw (IOException) e.getCause();
            throw new IOException("Name lookup failed");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("Name lookup interrupted");
        }
    }

    private static SSLSocket connect(SSLSocketFactory factory, String host, int port) throws IOException {
        InetSocketAddress address = resolve(host, port);
        Socket tcp = new Socket(Proxy.NO_PROXY);
        try {
            tcp.connect(address, CONNECT_MS);
            tcp.setSoTimeout(CONNECT_MS);
            return (SSLSocket) factory.createSocket(tcp, host, port, true);
        } catch (IOException | RuntimeException e) {
            tcp.close();
            throw e;
        }
    }

    private JSObject peek(String host, int port) throws Exception {
        byte[] der;
        boolean trusted;
        try (SSLSocket tls = connect(system.sslSocketFactory(), host, port)) {
            tls.startHandshake();
            SSLSession session = tls.getSession();
            der = session.getPeerCertificates()[0].getEncoded();
            trusted = system.hostnameVerifier().verify(host, session);
        } catch (SSLHandshakeException rejected) {
            if (!certificateFailure(rejected)) throw rejected;
            // A failed system handshake hides the chain. Capture the presented leaf
            // in a new handshake whose trust manager always aborts before application data.
            LeafCheck capture = new LeafCheck(null);
            try (SSLSocket tls = connect(factory(capture), host, port)) {
                try {
                    tls.startHandshake();
                } catch (SSLException expected) {
                    if (capture.leaf == null) throw expected;
                }
            }
            if (capture.leaf == null) throw rejected;
            der = capture.leaf;
            trusted = false;
        }
        return new JSObject().put("der", Base64.encodeToString(der, Base64.NO_WRAP))
                .put("sha256", fingerprint(der)).put("trustedBySystem", trusted);
    }
}
