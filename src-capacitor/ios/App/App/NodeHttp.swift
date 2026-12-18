import Capacitor
import CryptoKit
import Foundation
import Network
import Security

@objc(NodeHttp)
public final class NodeHttp: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NodeHttp"
    public let jsName = "NodeHttp"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "peekCertificate", returnType: CAPPluginReturnPromise)
    ]

    @objc func request(_ call: CAPPluginCall) {
        guard let input = NodeRequest(call) else {
            call.reject("Invalid node request.", "NODE_INVALID_ARGUMENT")
            return
        }
        NodeExchange(input, call).start()
    }

    @objc func peekCertificate(_ call: CAPPluginCall) {
        guard let raw = call.getString("host"), let host = NodeRequest.host(raw),
              let port = NodeRequest.integer(call.options["port"], in: 1...65535) else {
            call.reject("Invalid node endpoint.", "NODE_INVALID_ARGUMENT")
            return
        }
        CertificatePeek(host: host, port: UInt16(port), call: call).start()
    }
}

private enum NodeTrust {
    case system, pin(String)

    init?(_ raw: Any?) {
        guard let trust = raw as? [String: Any], let mode = trust["mode"] as? String else { return nil }
        switch mode {
        case "system" where trust["sha256"] == nil:
            self = .system
        case "pin":
            guard let pin = trust["sha256"] as? String, pin.utf8.count == 64,
                  NodeSecrets.validMacaroon(pin) else { return nil }
            self = .pin(pin.lowercased())
        default:
            return nil
        }
    }

    static func leaf(_ trust: SecTrust) -> Data? {
        guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf = chain.first else { return nil }
        return SecCertificateCopyData(leaf) as Data
    }

    static func fingerprint(_ der: Data) -> String {
        SHA256.hash(data: der).map { String(format: "%02x", $0) }.joined()
    }

    enum Decision { case accept, pinMismatch, reject }

    func check(_ trust: SecTrust) -> Decision {
        switch self {
        case .system:
            // The session supplied its SSL policy for the requested host.
            return SecTrustEvaluateWithError(trust, nil) ? .accept : .reject
        case .pin(let expected):
            SecTrustSetNetworkFetchAllowed(trust, false)
            guard let leaf = Self.leaf(trust) else { return .reject }
            return Self.fingerprint(leaf) == expected ? .accept : .pinMismatch
        }
    }
}

private struct NodeRequest {
    let request: URLRequest
    let host: String
    let port: Int
    let trust: NodeTrust
    static let connectSeconds: TimeInterval = 10
    static let byteLimit = 8 * 1024 * 1024

    static func integer(_ raw: Any?, in range: ClosedRange<Int>) -> Int? {
        guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let value = Int(exactly: number.doubleValue), range.contains(value) else { return nil }
        return value
    }

    static func host(_ raw: String) -> String? {
        var name = raw.lowercased()
        if name.hasPrefix("[") && name.hasSuffix("]") {
            name = String(name.dropFirst().dropLast())
            guard name.contains(":") else { return nil }
        }
        if name.contains(":") {
            guard !name.contains("%"), IPv6Address(name) != nil else { return nil }
            return name
        }
        if name.hasSuffix(".") { name.removeLast() }
        guard !name.isEmpty, name.utf8.count <= 253, name != "onion", !name.hasSuffix(".onion"),
              name.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ label in
                  (1...63).contains(label.utf8.count) && label.utf8.allSatisfy {
                      (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
                  }
              }) else { return nil }
        return name
    }

    init?(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), raw.lowercased().hasPrefix("https://"),
              !raw.contains("\\"), raw.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil,
              let parts = URLComponents(string: raw), parts.user == nil, parts.password == nil, parts.fragment == nil,
              let rawHost = parts.percentEncodedHost, let host = Self.host(rawHost),
              !(parts.queryItems ?? []).contains(where: { $0.name.lowercased().contains("macaroon") }),
              let url = parts.url, let method = call.getString("method"), ["GET", "POST"].contains(method),
              let timeout = Self.integer(call.options["timeoutMs"], in: 1...120000),
              let trust = NodeTrust(call.options["trust"]) else { return nil }

        // Check the authority itself; an invalid explicit port must never fall back to 443.
        let authority = raw.dropFirst(8).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        let authorityHost = host.contains(":") && !rawHost.hasPrefix("[") ? "[\(rawHost)]" : rawHost
        let port = parts.port ?? 443
        guard (1...65535).contains(port),
              authority.caseInsensitiveCompare(authorityHost) == .orderedSame ||
                (authority.lowercased().hasPrefix(authorityHost.lowercased() + ":") &&
                 Int(authority.dropFirst(authorityHost.utf8.count + 1)) == port && parts.port != nil)
        else { return nil }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: Double(timeout) / 1000)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        if let headers = call.options["headers"] {
            guard let headers = headers as? [String: String] else { return nil }
            var names = Set<String>()
            for (key, value) in headers {
                let name = key.lowercased()
                guard names.insert(name).inserted else { return nil }
                switch name {
                case "grpc-metadata-macaroon" where NodeSecrets.validMacaroon(value),
                     "accept" where value == "application/json", "content-type" where value == "application/json":
                    request.setValue(value, forHTTPHeaderField: name)
                default:
                    return nil
                }
            }
        }
        if let body = call.options["body"] {
            guard method == "POST", let body = body as? String, body.utf8.count <= Self.byteLimit else { return nil }
            request.httpBody = Data(body.utf8)
        }
        self.request = request
        self.host = host
        self.port = port
        self.trust = trust
    }
}

private struct NodeResponseBody {
    let firstRecordOnly: Bool
    private(set) var data = Data()
    private var bytesRead = 0

    init(request: URLRequest, status: Int) {
        let prefix = "/v2/router/track/"
        let path = request.url?.path ?? ""
        let hash = path.dropFirst(prefix.count)
        firstRecordOnly = request.httpMethod == "GET" && status == 200 && path.hasPrefix(prefix)
            && !hash.isEmpty && !hash.contains("/")
    }

    enum Failure: Error { case tooLarge, invalidRecord }

    mutating func append(_ chunk: Data) throws -> Bool {
        var remainder = chunk[...]
        while !remainder.isEmpty {
            let newline = firstRecordOnly ? remainder.firstIndex(of: 10) : nil
            let end = newline.map { remainder.index(after: $0) } ?? remainder.endIndex
            let part = remainder[..<end]
            guard part.count <= NodeRequest.byteLimit - bytesRead else { throw Failure.tooLarge }
            bytesRead += part.count
            data.append(contentsOf: part)
            guard newline != nil else { return false }
            if !data.allSatisfy({ [9, 10, 13, 32].contains($0) }) {
                try validateRecord()
                return true
            }
            data.removeAll(keepingCapacity: true)
            remainder = remainder[end...]
        }
        return false
    }

    func validateRecord() throws {
        guard !firstRecordOnly || (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else {
            throw Failure.invalidRecord
        }
    }
}

// One session, one task and one serial delegate queue per call. The session retains its
// delegate until invalidation. All callbacks, including the connect deadline, run on the queue.
private final class NodeExchange: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let input: NodeRequest
    private var call: CAPPluginCall?
    private let queue = DispatchQueue(label: "mybuho.buhogo.node-request")
    private var deadline: DispatchWorkItem?
    private var verified = false
    private var initialPinMismatch = false
    private var noHTTPRequestSent = false
    private var response: HTTPURLResponse?
    private var body: NodeResponseBody!

    init(_ input: NodeRequest, _ call: CAPPluginCall) {
        self.input = input
        self.call = call
    }

    func start() {
        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [:]
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = input.request.timeoutInterval
        config.timeoutIntervalForResource = NodeRequest.connectSeconds + input.request.timeoutInterval
        let delegates = OperationQueue()
        delegates.maxConcurrentOperationCount = 1
        delegates.underlyingQueue = queue
        let session = URLSession(configuration: config, delegate: self, delegateQueue: delegates)
        let timer = DispatchWorkItem { [weak session, weak self] in
            if let session { self?.fail(session, "NODE_TIMEOUT") }
        }
        deadline = timer
        queue.asyncAfter(deadline: .now() + NodeRequest.connectSeconds, execute: timer)
        session.dataTask(with: input.request).resume()
    }

    private func fail(_ session: URLSession, _ code: String = "NODE_NETWORK_ERROR") {
        guard let call else { return }
        self.call = nil
        deadline?.cancel()
        session.invalidateAndCancel()
        call.reject("Node request could not be completed.", code)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust else {
            completionHandler(.rejectProtectionSpace, nil)
            return
        }
        guard call != nil, !space.isProxy(), NodeRequest.host(space.host) == input.host, space.port == input.port,
              let trust = space.serverTrust else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        let decision = input.trust.check(trust)
        guard decision == .accept else {
            initialPinMismatch = decision == .pinMismatch && !verified && challenge.previousFailureCount == 0
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        verified = true
        deadline?.cancel()
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
        fail(session, "NODE_REDIRECT")
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard verified, let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            fail(session)
            return
        }
        body = NodeResponseBody(request: input.request, status: http.statusCode)
        guard body.firstRecordOnly || response.expectedContentLength <= Int64(NodeRequest.byteLimit) else {
            completionHandler(.cancel)
            fail(session, "NODE_RESPONSE_TOO_LARGE")
            return
        }
        self.response = http
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard call != nil, response != nil else { return }
        do {
            if try body.append(data) { succeed(session) }
        } catch NodeResponseBody.Failure.tooLarge {
            fail(session, "NODE_RESPONSE_TOO_LARGE")
        } catch {
            fail(session, "NODE_INVALID_RESPONSE")
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        // Include every transaction in case the transport opened another connection.
        let transactions = metrics.transactionMetrics
        noHTTPRequestSent = !transactions.isEmpty && transactions.allSatisfy {
            $0.requestStartDate == nil && $0.countOfRequestHeaderBytesSent == 0 && $0.countOfRequestBodyBytesSent == 0
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard call != nil else { return }
        if initialPinMismatch {
            fail(session, noHTTPRequestSent ? "NODE_TLS_ERROR" : "NODE_NETWORK_ERROR")
            return
        }
        if let error {
            fail(session, (error as? URLError)?.code == .timedOut ? "NODE_TIMEOUT" : "NODE_NETWORK_ERROR")
            return
        }
        // A server may close immediately after a valid final JSON object without a newline.
        if let body, (try? body.validateRecord()) == nil {
            fail(session, "NODE_INVALID_RESPONSE")
            return
        }
        succeed(session)
    }

    private func succeed(_ session: URLSession) {
        guard let call else { return }
        guard verified, let response, let body else {
            fail(session)
            return
        }
        guard let text = String(data: body.data, encoding: .utf8) else {
            fail(session, "NODE_INVALID_RESPONSE")
            return
        }
        var headers = [String: String]()
        for (key, value) in response.allHeaderFields {
            guard let name = (key as? String)?.lowercased(), let value = value as? String,
                  !["set-cookie", "set-cookie2", "grpc-metadata-macaroon", "authorization", "proxy-authorization"].contains(name)
            else { continue }
            headers[name] = value
        }
        self.call = nil
        deadline?.cancel()
        session.invalidateAndCancel()
        call.resolve(["status": response.statusCode, "headers": headers, "body": text])
    }
}

// Obtain the peer certificate in the handshake itself. This connection has no HTTP
// request, application-data writer, credential storage, or caller-supplied headers.
private final class CertificatePeek {
    private let queue = DispatchQueue(label: "mybuho.buhogo.node-certificate")
    private let host: String
    private let port: UInt16
    private var call: CAPPluginCall?
    private var connection: NWConnection?

    init(host: String, port: UInt16, call: CAPPluginCall) {
        self.host = host
        self.port = port
        self.call = call
    }

    func start() {
        let tls = NWProtocolTLS.Options()
        let options = tls.securityProtocolOptions
        sec_protocol_options_set_tls_resumption_enabled(options, false)
        sec_protocol_options_set_tls_tickets_enabled(options, false)
        sec_protocol_options_set_verify_block(options, { [weak self] _, peer, complete in
            guard let self, self.call != nil else { complete(false); return }
            let trust = sec_trust_copy_ref(peer).takeRetainedValue()
            let policy = SecPolicyCreateSSL(true, self.host as CFString)
            let configured = SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess &&
                SecTrustSetPolicies(trust, policy) == errSecSuccess
            let trusted = configured && SecTrustEvaluateWithError(trust, nil)
            let leaf = NodeTrust.leaf(trust)
            complete(false)
            guard let leaf else { self.finish(); return }
            self.finish(["sha256": NodeTrust.fingerprint(leaf), "der": leaf.base64EncodedString(), "trustedBySystem": trusted])
        }, queue)
        let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        parameters.preferNoProxies = true
        let connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port)!, using: parameters)
        self.connection = connection
        connection.stateUpdateHandler = { state in
            switch state {
            case .failed, .cancelled, .ready: self.finish()
            default: break
            }
        }
        queue.asyncAfter(deadline: .now() + NodeRequest.connectSeconds) { [weak self] in self?.finish(timeout: true) }
        connection.start(queue: queue)
    }

    private func finish(_ result: [String: Any]? = nil, timeout: Bool = false) {
        guard let call else { return }
        self.call = nil
        connection?.stateUpdateHandler = nil
        connection?.cancel()
        connection = nil
        if let result { call.resolve(result) }
        else { call.reject("Could not read node certificate.", timeout ? "NODE_TIMEOUT" : "NODE_TLS_ERROR") }
    }
}
