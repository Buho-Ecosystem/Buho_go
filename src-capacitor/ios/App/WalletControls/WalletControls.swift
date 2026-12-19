import AppIntents
import SwiftUI
import WidgetKit

@main
struct WalletControls: WidgetBundle {
    var body: some Widget {
        ScanControl()
        SendControl()
        ReceiveControl()
    }
}

private struct ScanControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        walletButton(.scan, title: "Scan QR", symbol: "BuhoScan")
    }
}

private struct SendControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        walletButton(.send, title: "Send", symbol: "BuhoSend")
    }
}

private struct ReceiveControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        walletButton(.receive, title: "Receive", symbol: "BuhoReceive")
    }
}

// Stateless buttons only. No account data, URLs, network or camera access.
@MainActor
private func walletButton(_ destination: WalletControlDestination,
                          title: LocalizedStringResource, symbol: String) -> some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "de.mybuho.buhogo." + destination.rawValue) {
        ControlWidgetButton(action: OpenWalletControl(destination)) {
            Label {
                Text(title)
            } icon: {
                Image(symbol)
            }
        }
    }
    .displayName(title)
}
