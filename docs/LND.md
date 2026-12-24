# Your own node (LND)

How BuhoGO connects to a person's own LND node, pays and receives with it, and what keeps the key and the money safe. Beta, on Android and iPhone. LND 0.20 or later, over its REST interface.

A node is one more wallet kind, `lnd`, next to Spark, Arkade, LNbits and NWC. It is a wallet, not a node manager: channels can be looked at, never opened, closed or changed.

## Where it lives

| Part | Files |
|---|---|
| Wallet kinds, named once for every wallet | `src/utils/walletKinds.js` |
| Setup and channel screens | `src/pages/LndSetupPage.vue`, `src/pages/LndChannelsPage.vue`, `src/components/lnd/` |
| Talking to the node | `src/providers/LndWalletProvider.js` |
| Connection code, key and wire formats | `src/utils/lndConnect.js`, `lndMacaroon.js`, `lndCodec.js`, `lndHistory.js` |
| Channel figures and limits | `src/utils/nodeChannels.js` |
| Requests and secure storage on the phone | `src/services/nodeHttp.js`, `nodeCredentials.js`; `NodeHttpPlugin.java`, `NodeSecretsPlugin.java`; `NodeHttp.swift`, `NodeSecrets.swift` |
| Connecting, changing the key, removing | `src/stores/wallet.js` (`addLndWallet`, `ensureLndConnected`, `replaceLndWalletKey`) |
| Texts | `src/i18n/{en-US,de,es}/lnd.js` |

## Connecting

Scan or paste the `lndconnect://` code, or type the address and choose the key file. Then, in this order:

1. The key is read on the phone (`readMacaroon`): what it allows, until when, and from which network.
2. The certificate is settled. A code that carries one pins it. Without one, BuhoGO asks the node for its certificate, sends no key, and shows the fingerprint to compare unless the phone already trusts it.
3. The node is asked for its state, again without the key. Only then does the key go out.
4. "Node found" shows the name, the balance and what the key allows. Nothing is saved before "Add wallet".

Any key the owner brings is accepted, and the screen says what it allows. A key that can only receive makes a wallet that only receives. A key that can pay but not look up a payment does not count as able to pay, because a lost answer could then never be cleared up. "Which key do I need?" has the command for a pay-and-receive key.

The web app cannot check a node's own certificate, so it shows where to get the phone app instead.

## The key and the certificate

**On the phone.** The key and the pinned certificate are saved together, for one wallet, one address and one way of trusting it (`nodeCredentials.js`).

- Android: encrypted (AES-256-GCM) with a key that never leaves the Android Keystore, and left out of phone backups.
- iPhone: in the Keychain, on this device only, readable after the first unlock, never synced. A reinstall clears what an earlier install left.
- `localStorage` and the encrypted cloud backup hold the address and what the key allows, never the key or the pin. A restored wallet asks for its connection code again.
- Removing the wallet deletes the key from the phone. The key stays valid on the node until its owner revokes it there, and the app says so.

**On the way to the node.** `https` only, checked by the phone's own code before anything is sent:

- A pinned certificate must match exactly (SHA-256 of the certificate); its expiry date is not used. Otherwise the phone's own trust decides.
- A changed certificate stops everything. The person sees both fingerprints and has to agree.
- No redirects, proxies, cookies or reused connections, and answers are capped at 8 MB.
- A payment request is never sent a second time by the network layer.

**In the app.** What a node writes in an error never reaches the screen or a support report: it becomes one of the fixed codes in `src/utils/lndAttention.js`. The plugins do not start while Capacitor's bridge logging is on. A connection code read from the clipboard is wiped from it, and one scanned in Send is handed to the setup screen in memory, once.

## Paying

A payment is written down with its hash before the node is asked, and the shared ledger decides everything after that (`src/services/trackedSend.js`). For a node this means:

- **No record, no payment.** If the phone cannot save the record, the payment does not leave.
- **Paid only on proof.** The hash, the amount and the preimage the node returns must all match the invoice.
- **No answer is not a failure.** The payment stays "not confirmed" until the node says how it ended.
- **"Not started" is not "not sent".** A request can still be on its way. Only when twice the time the app waits for an answer (`NODE_NOT_STARTED_AFTER_MS`) has passed since it stopped waiting does the node's "payment isn't initiated" count as not made, and only then does a retry pay again.
- **A repeat finds the first payment.** The node may confirm a payment while nobody is looking. Within the next hour, paying the same invoice again ends with that payment. Paying the same amount to the same address again stops once at the first receipt; the next try is a new payment. An old payment is never shown as a new one.
- **The fee limit is the app's.** It is shown before paying and sent with every payment (`lndFeeLimit`). The node's own default is never relied on.

What a node can send is what its active channels hold beyond their reserve, less room for the fee. Closing channels never count, also while the node still lists them as open.

## Receiving and history

Invoices are made on the node. "Bitcoin received" follows the same rules as for every wallet ([Incoming payments](INCOMING_PAYMENTS.md)). The node lists payments in and out under one hash when it pays itself, so history rows carry a direction in their id (`nodeRowId`); `sentHistoryId` in `src/utils/paymentDestination.js` is where the rest of the app asks for the id of a sent payment.

## Not in this version

- **Core Lightning.** It shares everything but the client, and comes on its own.
- **Tor addresses.** Refused by name at setup. A local or VPN address works.
- **Closed channels, and opening or closing channels.**
- **LDK nodes.** They connect over NWC.
- **iPhone: a node's own certificate under a domain name.** iOS accepts one for an IP address or a `.local` name only (App Transport Security), and setup says so. A domain name works with a certificate the phone trusts. Allowing more would mean switching that protection off for the whole app.

## Testing

`npm test` covers the rules above. `npm run test:lnd-regtest` runs the provider against real LND 0.20 and 0.21 nodes in Docker: connecting with three kinds of key, paying both ways, a held payment, and a channel that opens and closes ([guide](../scripts/lnd-regtest/README.md)). `node scripts/lnd-regtest/codes.mjs` prints connection codes for an emulator or simulator.
