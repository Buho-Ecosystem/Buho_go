import AppIntents
import SwiftUI

/// The system owns placement. Explain the steps that apply to this device
/// and use Apple's link to the app's shortcuts instead of claiming to pin one.
struct QuickAccessGuide: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    let hasWallet: Bool
    let kiosk: Bool
    let appLock: Bool

    var body: some View {
        NavigationView {
            List {
                if kiosk {
                    Text("Quick access is off while kiosk mode is on.")
                } else if !hasWallet {
                    Text("Set up a wallet to use Quick access.")
                } else {
                    destinations
                }
            }
            .navigationTitle("Quick access")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .navigationViewStyle(.stack)
        .tint(colorScheme == .dark ? Color(red: 0.53, green: 0.94, blue: 0.69)
                                  : Color(red: 0, green: 0.41, blue: 0.31))
    }

    @ViewBuilder private var destinations: some View {
        Section {
            DisclosureGroup {
                Text("Touch and hold the BuhoGO icon for Scan QR, Receive and Send.")
                if appLock {
                    Text("App lock hides the last person you paid.")
                } else {
                    Text("The last contact you paid can appear here. Turn on App lock to hide their name.")
                }
            } label: {
                Label("App icon", systemImage: "hand.tap")
            }

            if #available(iOS 16, *) {
                DisclosureGroup {
                    Text("Try saying one of these phrases in your Siri language.")
                    Text("Open BuhoGO")
                    Text("Scan a QR code with BuhoGO")
                    Text("Open Send in BuhoGO")
                    Text("Open Receive in BuhoGO")
                    Text("Open contacts in BuhoGO")
                } label: {
                    Label("Siri", systemImage: "mic")
                }
                DisclosureGroup {
                    Text("In Shortcuts, create a shortcut using Scan QR, Send, Receive or Contacts from BuhoGO. Open its details and choose Add to Home Screen.")
                    ShortcutsLink()
                } label: {
                    Label("Home Screen", systemImage: "square.grid.2x2")
                }
            }
            if #available(iOS 18, *) {
                DisclosureGroup {
                    Text("Open Control Center. Touch and hold an empty space, tap Add a Control and search for BuhoGO. Choose Scan QR, Send or Receive.")
                } label: {
                    Label("Control Center", systemImage: "switch.2")
                }
                if UIDevice.current.userInterfaceIdiom == .phone {
                    DisclosureGroup {
                        Text("Touch and hold the Lock Screen. Tap Customize, then Lock Screen. Remove a bottom control, tap the plus and search for BuhoGO.")
                    } label: {
                        Label("Lock Screen", systemImage: "lock")
                    }
                }
            }
            if #available(iOS 17, *), UIDevice.current.userInterfaceIdiom == .phone {
                DisclosureGroup {
                    Text("If your iPhone has an Action button, open Settings and choose Action Button. Select Shortcut, then choose a BuhoGO action.")
                } label: {
                    Label("Action button", systemImage: "iphone")
                }
            }
        } header: {
            Text("Where would you like to start?")
        } footer: {
            Text("Shortcuts open a screen. You still review and confirm payments in BuhoGO.")
        }
    }
}
