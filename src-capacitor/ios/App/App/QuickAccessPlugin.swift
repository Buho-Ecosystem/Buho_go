import Capacitor
import UIKit
import SwiftUI

/// A cold start can deliver a shortcut before the bridge or JS listener exists.
/// Keep only the newest tap in memory. The web view drains it after activation.
@MainActor
enum QuickAccessInbox {
    static weak var plugin: QuickAccessPlugin?
    private static var pending: (url: String, date: Date)?

    static func offer(_ item: UIApplicationShortcutItem) -> Bool {
        guard let action = HomeAction(rawValue: item.type) else { return false }
        let contact = item.userInfo?["contact"] as? String
        guard action != .pay || validKey(contact) else { return false }
        open(action.rawValue, contact: action == .pay ? contact : nil)
        return true
    }

    static func open(_ kind: String, contact: String? = nil) {
        let suffix = contact.map { "&contact=" + $0 } ?? ""
        pending = ("buhogo://open/\(kind)?src=shortcut" + suffix, Date())
        plugin?.notifyListeners("actionAvailable", data: [:])
    }

    static func take() -> JSObject {
        guard UIApplication.shared.applicationState == .active, let action = pending else { return [:] }
        pending = nil
        plugin?.dismissGuide()
        return ["url": action.url, "receivedAt": action.date.timeIntervalSince1970 * 1000]
    }

    static func validKey(_ value: String?) -> Bool {
        value?.range(of: #"^[a-zA-Z0-9_-]{1,128}\z"#, options: .regularExpression) != nil
    }
}

private enum HomeAction: String {
    case scan, receive, send, pay

    var symbol: String {
        switch self {
        case .scan: return "qrcode.viewfinder"
        case .receive: return "arrow.down.left"
        case .send: return "arrow.up.right"
        case .pay: return "person.crop.circle"
        }
    }

    @MainActor static func shortcut(_ entry: JSObject) -> UIApplicationShortcutItem? {
        guard let kind = entry["action"] as? String, let action = HomeAction(rawValue: kind),
              let label = entry["shortLabel"] as? String, !label.isEmpty else { return nil }
        var info: [String: NSSecureCoding]?
        if action == .pay {
            guard let key = entry["contactId"] as? String, QuickAccessInbox.validKey(key) else { return nil }
            info = ["contact": key as NSString]
        }
        return UIApplicationShortcutItem(type: kind, localizedTitle: label, localizedSubtitle: nil,
                                         icon: UIApplicationShortcutIcon(systemImageName: action.symbol),
                                         userInfo: info)
    }
}

@objc(QuickAccessPlugin)
public final class QuickAccessPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "QuickAccessPlugin"
    public let jsName = "QuickAccess"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "applyShortcuts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showGuide", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private weak var guide: UIViewController?

    @MainActor func dismissGuide() {
        guide?.dismiss(animated: false)
    }

    @objc func showGuide(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("Cannot present Quick access")
                return
            }
            let locale = Locale(identifier: call.getString("locale") ?? "en")
            let guide = QuickAccessGuide(hasWallet: call.getBool("hasWallet") == true,
                                         kiosk: call.getBool("kiosk") == true,
                                         appLock: call.getBool("appLock") == true)
                .environment(\.locale, locale)
            let controller = UIHostingController(rootView: guide)
            controller.overrideUserInterfaceStyle = call.getBool("dark") == true ? .dark : .light
            controller.sheetPresentationController?.prefersGrabberVisible = true
            self.guide = controller
            host.present(controller, animated: true) { call.resolve() }
        }
    }

    public override func load() {
        DispatchQueue.main.async { QuickAccessInbox.plugin = self }
    }

    @objc func applyShortcuts(_ call: CAPPluginCall) {
        let menu = call.getArray("menu", JSObject.self) ?? []
        DispatchQueue.main.async {
            UIApplication.shared.shortcutItems = menu.compactMap(HomeAction.shortcut)
            call.resolve()
        }
    }

    @objc func takeAction(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(QuickAccessInbox.take()) }
    }
}
