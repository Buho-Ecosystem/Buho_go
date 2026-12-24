# Breez SDK: the pin, upgrades and the partner fee

Every Spark wallet runs on `@breeztech/breez-sdk-spark`, pinned to one exact version in `package.json` and `package-lock.json`. Now: **0.32.0**.

## Where the SDK is touched

| File | What it holds |
|---|---|
| `src/services/breezSdk.js` | Loading the WASM, both configurations (`walletConfig`, `addressLookupConfig`), one instance per wallet |
| `src/providers/BreezSparkWalletProvider.js` | Every call a wallet makes |
| `src/utils/breezPayments.js` | Request and answer shapes of payments and deposits |
| `src/utils/breezExit.js` | The emergency exit's figures in this app's names (the SDK calls it "recover funds") |
| `src/services/sparkChainService.js` | Where the SDK reads the Bitcoin chain |

The rest of the app speaks this app's own names, so an SDK rename ends in these files.

## Two things to know about it

- **A request the SDK cannot read gets no answer.** The call neither resolves nor throws. A field that changed its shape looks like a hanging app, and a spec with a scripted SDK stays green. `src/services/__tests__/breezSdkContract.spec.js` therefore builds the real SDK offline and has the provider make each of its requests. A new SDK call belongs there too.
- **Errors carry a `kind`.** Use it before the text. `networkError` means Spark could not be reached and says nothing about a payment. What the service itself refuses comes as `sparkError`, with the reason only in the text.

## Upgrading

1. Read the release notes and compare the type definitions of both versions, then the source where a meaning could have moved. Types do not show changed defaults.
2. Change the pin and `package-lock.json`. Only the SDK's own lines should change.
3. Run `npm test`. A changed shape shows up in the contract spec.
4. Compare the texts the app reads: `src/utils/userErrors.js` (out of reach, expired) and `claimErrorKind`.
5. Pay with real money on a phone: Lightning and Spark both ways, a deposit, a withdrawal, a restore. Start once offline.
6. Update over an existing install, not only on a fresh one.

**The upgrade is one-way.** 0.32 moves each wallet's IndexedDB from version 22 to 25 (its leaves from 5 to 6). Balance and history show at once; the history is read from Spark again in the background. An older BuhoGO cannot open that database afterwards. The money does not depend on it: the recovery phrase restores the wallet in any version.

## Partner fee

BuhoGO takes no fee of its own. Breez can add a partner fee to some payments and share it with the app. What to know before anyone wants that:

- The fee is set in the Breez partner portal, for the partner account an API key belongs to. The SDK has no setting for it, so the app has none either.
- The build picks the partner account with the key in `VITE_BREEZ_API_KEY`. That is the one variable that decides whether a build carries a fee.
- It applies to token payments, bridges and conversions (USDC, USDT, USDB). BuhoGO sends Bitcoin only: Lightning, Spark and on-chain payments carry no partner fee.
- `btc.mybuho.de`, the domain of every Lightning address, is registered for the key in use. Set a fee on that same account. Another account's key needs the domain moved to it first.
- The fee is part of the SDK's quote. A screen that sends such a payment has to show it before the person confirms.
