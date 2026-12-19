import AppIntents

// Shared with the extension. The only parameter is a public screen name.
@available(iOS 18, *)
enum WalletControlDestination: String, AppEnum {
    case scan, send, receive

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Screen"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .scan: "Scan QR", .send: "Send", .receive: "Receive"
    ]
}

@available(iOS 18, *)
struct OpenWalletControl: OpenIntent {
    static let title: LocalizedStringResource = "Open BuhoGO"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    // Siri and Shortcuts get the four explicit actions in WalletShortcuts.
    static let isDiscoverable = false

    @Parameter(title: "Screen") var target: WalletControlDestination

    init() {}
    init(_ destination: WalletControlDestination) { target = destination }

    #if !WALLET_CONTROLS
    // OpenIntent runs in the containing app. Only the app has a bridge.
    @MainActor func perform() async throws -> some IntentResult {
        QuickAccessInbox.open(target.rawValue)
        return .result()
    }
    #endif
}
