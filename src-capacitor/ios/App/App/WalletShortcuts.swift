import AppIntents

// No parameters, donated recipients or background payment operations. Each
// shortcut brings the app forward and opens one screen after device unlock.
@available(iOS 16, *)
struct ScanShortcut: AppIntent {
    static let title: LocalizedStringResource = "Open Scan QR"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        QuickAccessInbox.open("scan")
        return .result()
    }
}

@available(iOS 16, *)
struct SendShortcut: AppIntent {
    static let title: LocalizedStringResource = "Open Send"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        QuickAccessInbox.open("send")
        return .result()
    }
}

@available(iOS 16, *)
struct ReceiveShortcut: AppIntent {
    static let title: LocalizedStringResource = "Open Receive"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        QuickAccessInbox.open("receive")
        return .result()
    }
}

@available(iOS 16, *)
struct ContactsShortcut: AppIntent {
    static let title: LocalizedStringResource = "Open Contacts"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    static let openAppWhenRun = true

    @MainActor func perform() async throws -> some IntentResult {
        QuickAccessInbox.open("contacts")
        return .result()
    }
}

@available(iOS 16, *)
struct WalletShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ScanShortcut(),
            phrases: ["Scan a QR code with \(.applicationName)", "Open the scanner in \(.applicationName)"],
            shortTitle: "Scan QR", systemImageName: "qrcode.viewfinder"
        )
        AppShortcut(
            intent: SendShortcut(),
            phrases: ["Open Send in \(.applicationName)", "Start a payment in \(.applicationName)"],
            shortTitle: "Send", systemImageName: "arrow.up.right"
        )
        AppShortcut(
            intent: ReceiveShortcut(),
            phrases: ["Open Receive in \(.applicationName)", "Receive money with \(.applicationName)"],
            shortTitle: "Receive", systemImageName: "arrow.down.left"
        )
        AppShortcut(
            intent: ContactsShortcut(),
            phrases: ["Open contacts in \(.applicationName)", "Show my contacts in \(.applicationName)"],
            shortTitle: "Contacts", systemImageName: "person.2"
        )
    }
}
