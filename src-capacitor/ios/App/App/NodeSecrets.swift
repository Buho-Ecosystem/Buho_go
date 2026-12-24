import Capacitor
import Foundation
import Security

@objc(NodeSecrets)
public final class NodeSecrets: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NodeSecrets"
    public let jsName = "NodeSecrets"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private static let queue = DispatchQueue(label: "mybuho.buhogo.node-secrets")
    private static let service: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: "mybuho.buhogo.node-secrets",
        kSecAttrSynchronizable: false
    ]
    // Entries from builds predating the installation marker cannot be attributed to this install.
    private static let managed = Data("installation-managed-v1".utf8)

    public override func load() {
        Self.queue.async { try? Self.prepareInstallation() }
    }

    private static func prepareInstallation() throws {
        let files = FileManager.default
        let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let directory = support.appendingPathComponent("NodeSecretsInstallation", isDirectory: true)
        let marker = directory.appendingPathComponent("state")
        let pending = Data("pending-v1".utf8), ready = Data("ready-v1".utf8)
        let protection: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]

        // Only a successful directory listing establishes absence. An existing damaged or
        // inaccessible marker must never be treated as a first install.
        if !(try files.contentsOfDirectory(atPath: support.path)).contains(directory.lastPathComponent) {
            var staging = support.appendingPathComponent("NodeSecrets-" + UUID().uuidString, isDirectory: true)
            try files.createDirectory(at: staging, withIntermediateDirectories: false)
            defer { try? files.removeItem(at: staging) }
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try staging.setResourceValues(values)
            try pending.write(to: staging.appendingPathComponent("state"), options: protection)
            try files.moveItem(at: staging, to: directory)
        }
        let flags = try directory.resourceValues(forKeys: [.isDirectoryKey, .isExcludedFromBackupKey])
        guard flags.isDirectory == true, flags.isExcludedFromBackup == true else { throw CocoaError(.fileReadUnknown) }
        let state = try Data(contentsOf: marker)
        if state == ready { return }
        guard state == pending else { throw CocoaError(.fileReadCorruptFile) }

        var oldEntries = service
        oldEntries[kSecAttrGeneric] = managed
        let status = SecItemDelete(oldEntries as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw CocoaError(.fileWriteUnknown) }
        // No new secret can be used until this succeeds. A crash before it only retries the cleanup.
        try ready.write(to: marker, options: protection)
    }

    private func withInstallation(_ call: CAPPluginCall, _ operation: @escaping () -> Void) {
        Self.queue.async {
            do { try Self.prepareInstallation() }
            catch {
                call.reject("Node secret storage is unavailable.", "NODE_SECRET_UNAVAILABLE")
                return
            }
            operation()
        }
    }

    static func validMacaroon(_ value: String) -> Bool {
        let bytes = value.utf8
        return (2...131072).contains(bytes.count) && bytes.count.isMultiple(of: 2)
            && bytes.allSatisfy { (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }
    }

    static func validID(_ id: String) -> Bool {
        (1...128).contains(id.utf8.count) && id.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
        }
    }

    private func query(_ call: CAPPluginCall) -> [CFString: Any]? {
        guard let id = call.getString("id"), Self.validID(id) else {
            call.reject("Invalid node secret ID.", "NODE_INVALID_ARGUMENT")
            return nil
        }
        var query = Self.service
        query[kSecAttrAccount] = id
        return query
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let query = query(call) else { return }
        guard let value = call.getString("value"), Self.validMacaroon(value) else {
            call.reject("Invalid node secret.", "NODE_INVALID_ARGUMENT")
            return
        }
        withInstallation(call) {
            let attributes: [CFString: Any] = [
                kSecValueData: Data(value.utf8), kSecAttrGeneric: Self.managed,
                kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            ]
            var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                let item = query.merging(attributes) { _, new in new }
                status = SecItemAdd(item as CFDictionary, nil)
                if status == errSecDuplicateItem {
                    status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
                }
            }
            guard status == errSecSuccess else {
                call.reject("Could not save node secret.", "NODE_SECRET_WRITE_FAILED")
                return
            }
            call.resolve()
        }
    }

    @objc func get(_ call: CAPPluginCall) {
        guard var query = query(call) else { return }
        query[kSecAttrGeneric] = Self.managed
        query[kSecMatchLimit] = kSecMatchLimitOne
        query[kSecReturnData] = true
        let search = query as CFDictionary
        withInstallation(call) {
            var result: CFTypeRef?
            let status = SecItemCopyMatching(search, &result)
            if status == errSecItemNotFound {
                call.resolve(["value": NSNull()])
                return
            }
            guard status == errSecSuccess, let data = result as? Data,
                  let value = String(data: data, encoding: .utf8), Self.validMacaroon(value) else {
                call.reject("Could not read node secret.", "NODE_SECRET_UNREADABLE")
                return
            }
            call.resolve(["value": value])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let query = query(call) else { return }
        withInstallation(call) {
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                call.reject("Could not remove node secret.", "NODE_SECRET_REMOVE_FAILED")
                return
            }
            call.resolve()
        }
    }
}
