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

    private let queue = DispatchQueue(label: "mybuho.buhogo.node-secrets")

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
        return [kSecClass: kSecClassGenericPassword, kSecAttrService: "mybuho.buhogo.node-secrets",
                kSecAttrAccount: id, kSecAttrSynchronizable: false]
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let query = query(call) else { return }
        guard let value = call.getString("value"), Self.validMacaroon(value) else {
            call.reject("Invalid node secret.", "NODE_INVALID_ARGUMENT")
            return
        }
        queue.async {
            let attributes: [CFString: Any] = [
                kSecValueData: Data(value.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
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
        query[kSecMatchLimit] = kSecMatchLimitOne
        query[kSecReturnData] = true
        let search = query as CFDictionary
        queue.async {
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
        queue.async {
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                call.reject("Could not remove node secret.", "NODE_SECRET_REMOVE_FAILED")
                return
            }
            call.resolve()
        }
    }
}
