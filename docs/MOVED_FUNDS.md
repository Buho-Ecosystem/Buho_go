# Money that took a detour

Part 3 of [#486](https://github.com/Buho-Ecosystem/Buho_go/issues/486). [← Feature records](README.md)

## What happens

To protect a balance, Spark's operators sometimes move a piece of it to the Bitcoin network. The piece leaves the balance and Spark can no longer spend it. Nobody took it and no payment went wrong, but the person sees a lower balance. The operators co-sign one transaction per piece that pays it out. BuhoGO sends it to the wallet's own deposit address, so it returns to the balance the way any Bitcoin sent to the wallet does. The fee comes off the amount; no fee money is needed.

It is rare. The words are chosen for someone who never heard of any of this: "This Bitcoin is yours", "It took a detour", "Your payments are not affected". Why it happened and the exact figures wait behind "What happened?".

## When it asks

| Situation | What Home says | What happens |
|---|---|---|
| "Auto-add Bitcoin deposits" is on and the fee is at most ₿ 3,000 and 5% (each piece, and all together) | "About … is coming back" | It comes back by itself |
| A higher fee, or the setting is off | "Get about … back" | One tap brings it back |
| Bringing it back costs more than it is worth today, but not at the lowest fee | "About … waits for lower fees" | Asked again every hour while the app is open |
| Too small at any fee | Nothing | Nothing is promised |

The limits are `AUTO_CLAIM_THRESHOLDS`, the ones that decide about any deposit. Once a return is sent, the deposit it makes is added without a second question, also with the setting off: the question was answered when it was sent. If adding it costs more than the limits by then, it becomes "Ready to claim" like any deposit.

"About" is there because adding a deposit costs a small fee that is only known at the end. When the money is back, the receipt, the toast, the notification, Home's last transaction, History and Transaction details all say "Back in your balance" instead of "Bitcoin received".

## How it is built

- `services/movedFunds.js` alone decides: `look` (after every Spark sync; one local read when nothing was moved) quotes, sends what may go by itself and offers the rest; `bringBack` sends what the person accepted, at the fees shown; `follow` runs every five minutes and on return to the app.
- `stores/movedFunds.js` holds the offers, what waits, and the returns under way. Returns are saved before they are sent, so a closed app never loses one. `land()` ends a return when its receipt is delivered.
- `BreezSparkWalletProvider.js` and `utils/breezExit.js` translate the SDK's recovery calls. The SDK signs and never broadcasts.
- `HomeStatusLine.vue` is the one quiet line on Home, shared with the Spark, emergency exit and Auto-Transfer lines. `MovedFundsLine.vue` decides what it says, `MovedFundsSheet.vue` says more.

## Rules that keep it right

- One transaction per piece: a piece that fails holds up no other.
- Nobody is paid twice and nothing is lost by sending again: every transaction for a piece spends the same output, so only one can pay out.
- No answer from the network is not a failure: the transaction is kept and sent again. Only a refusal drops it.
- A transaction in no block after a day is let go and the piece is quoted again at today's fee.
- Nothing happens during an emergency exit, whose own money counts as moved while it runs.
- Kiosk mode shows no line; the money still comes back.

## Validation

- `services/__tests__/movedFunds.spec.js` runs the driver over the real store. `stores/__tests__/bitcoinDeposits.spec.js` and `services/__tests__/paymentReceiptsApp.spec.js` cover adding it and saying what it is.
- `npm run check:moved-funds` drives the app with a stand-in wallet and network through every row of the table above, from Home to the receipt and History, in light and dark, German and Spanish.

## Limits

- Not tried with money Spark really moved: only the operators can cause that.
- While the app is closed nothing is sent; the next start continues.
- A return sent from another phone with the same recovery words arrives as an ordinary deposit here.
