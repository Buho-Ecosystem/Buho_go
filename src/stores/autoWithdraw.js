/**
 * Auto-Transfer: rules that move money out of a wallet once it holds more
 * than an amount. The rule itself (its shape, routes, amounts, destination
 * checks, status) lives in utils/autoTransfer.js; this store keeps the
 * rules, runs them on every network-verified balance (wallet store,
 * applyBalance) and records what happened.
 *
 * Rules run while the app runs: there is no background service. A rule
 * that could not run while the app was closed runs on the first verified
 * balance after it opens again.
 */
import { unquotedFeeLimitSats } from '../utils/payingWallets.js'
import { MIN_TRANSFER_SATS } from '../utils/autoTransfer.js'
import { maxNodePayment } from '../utils/nodeChannels.js'
import { defineStore } from 'pinia'
import { useTransactionMetadataStore } from './transactionMetadata'
import { WALLET_TYPES } from '../providers/WalletFactory'
import { fetchAddressPayRequest, lightningAddressUrl, payRequestLimits, requestPayInvoice } from '../utils/lnurlPay.js'
import { migratePocketConfigKeys, settleRulesForWallets } from '../utils/autoWithdrawKeys.js'
import { payWithNwc } from '../services/nwcPayment.js'
import { useOpenSendsStore } from './openSends'
import { describeSend } from '../utils/openSends.js'
import { sentHistoryId } from '../utils/paymentDestination.js'
import { openSendFactsOf } from '../utils/nwcWallet.js'
import { isUnconfirmedPayment, PAYMENT_BALANCE_NOT_READY, PAYMENT_FAILED } from '../utils/paymentOutcome.js'
import { fiatRatesService } from '../utils/fiatRates.js'
import { diagnoseConnection } from '../utils/connectivity.js'
import {
  DESTINATION_KIND,
  MAX_RATE_AGE_MINUTES,
  OUTCOME,
  PAUSED,
  PAUSE_AFTER_FAILURES,
  ROUTE,
  addEvent,
  amountLimit,
  amountSats,
  destinationName,
  destinationProblem,
  failureReason,
  invoiceWithinReserve,
  normalizeRule,
  onchainLimits,
  routeFor,
  ruleStatus,
  serverHoldsFee,
  transferAmount,
} from '../utils/autoTransfer.js'

const STORAGE_KEY = 'buhoGO_auto_withdraw'
// Rules save the on-chain speed as low/medium/high; the Spark fee quote is
// keyed slow/medium/fast.
const FEE_SPEED_TO_QUOTE_KEY = { low: 'slow', medium: 'medium', high: 'fast' }
const COOLDOWN_MS = 60_000 // between transfers of one rule
// A failure retries sooner than the success cooldown: most are blips (a
// dropped connection, an address that did not answer once).
const FAILURE_RETRY_MS = 15_000
// A payment whose outcome is unknown (utils/paymentOutcome, whichever wallet
// said so) may have gone out. Retrying would pay again, so the rule rests
// long enough for the balance to show what happened.
const UNCONFIRMED_HOLD_MS = 10 * 60_000
// A Spark balance counts as confirmed when a network sync of that wallet
// finished this recently. The run is usually triggered by exactly such a
// sync; starting a second full sync right behind it is what the operators
// rate-limit or let time out on a funded wallet (#430).
const RECENT_SYNC_MS = 60_000
// What a Lightning address takes is asked again after this long: a service
// can change its limits. Until then a rule that waits for the minimum, on
// every balance, asks nobody.
const LIMITS_FRESH_MS = 10 * 60_000

// Outside Pinia state on purpose: bookkeeping, not something to render.
const _running = new Set()
const _lastTriggerTime = new Map()
// walletId → { address, minSats, maxSats, readAt } (_limitsOf)
const _addressLimits = new Map()
// walletId → what could leave the wallet the last time that was too little
// for its server's fee reserve. Finding that out costs an invoice at the
// destination, so it is not asked again until more than that can leave.
const _reserveWaits = new Map()

/**
 * Why a balance check failed, short enough to keep with the entry: the
 * provider's error code (BREEZ_SYNC_TIMEOUT, BREEZ_SYNC_UNVERIFIED, …) when
 * it has one, otherwise the start of the message.
 */
function verifyFailureDetail(error) {
  const code = String(error?.code || '')
  if (/^[A-Z][A-Z0-9_]{2,63}$/.test(code)) return code
  const message = String(error?.message || error || '').trim()
  return message ? message.slice(0, 120) : null
}

export const useAutoWithdrawStore = defineStore('autoWithdraw', {
  state: () => ({
    // walletId → rule (utils/autoTransfer.js normalizeRule)
    configs: {},
    // The newest transfer, for Home's toast: { walletId, amount, destinationName }
    lastResult: null,
  }),

  getters: {
    getConfig: (state) => (walletId) => state.configs[walletId] || null,

    /**
     * The rules of these wallets, in the wallets' order, each with its
     * status. Every screen that lists or counts rules reads them here, with
     * the wallets on screen, so a count can never include a rule the
     * Auto-Transfer page does not show.
     */
    rulesOf: (state) => (wallets = []) => wallets
      .filter((wallet) => state.configs[wallet.id])
      .map((wallet) => {
        const rule = state.configs[wallet.id]
        return { walletId: wallet.id, wallet, rule, status: ruleStatus(rule) }
      }),
  },

  actions: {
    /**
     * Load the saved rules in today's shape. With the device's wallets,
     * rules saved for a former Spark "pocket" move to the wallet that holds
     * that account now (utils/autoWithdrawKeys.js). With the ids of every
     * wallet the device holds (also those set aside), rules left behind by a
     * wallet that is gone are settled as its removal would have.
     */
    async initialize({ wallets = null, heldWalletIds = null } = {}) {
      let raw = {}
      try {
        raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}').configs || {}
      } catch (error) {
        console.error('[Auto-Transfer] Could not read the saved rules:', error)
      }
      let changed = false
      if (wallets) {
        const { configs, moved, dropped } = migratePocketConfigKeys(raw, wallets)
        if (moved.length || dropped.length) {
          raw = configs
          changed = true
          if (dropped.length) console.warn(`[Auto-Transfer] ${dropped.length} rule(s) for removed accounts dropped`)
        }
      }
      let configs = {}
      for (const [walletId, rule] of Object.entries(raw)) {
        configs[walletId] = normalizeRule(rule)
        if (!rule.destination || rule.payoutType !== undefined) changed = true
      }
      if (heldWalletIds) {
        const settled = settleRulesForWallets(configs, (walletId) => heldWalletIds.has(walletId))
        if (settled.dropped.length || settled.paused.length) {
          configs = settled.configs
          changed = true
          console.info(`[Auto-Transfer] rules of removed wallets: ${settled.dropped.length} dropped, ${settled.paused.length} paused`)
        }
      }
      this.configs = configs
      // Recover a run interrupted between the handover and the event write.
      for (const record of useOpenSendsStore().live) {
        if (record.context !== 'auto-transfer' || record.state !== 'unknown') continue
        const rule = configs[record.walletId]
        if (!rule || rule.events.some(event => event.sendId === record.id)) continue
        const previous = rule.events[0]
        if (previous?.outcome === OUTCOME.FAILED && previous.reason === 'unconfirmed'
          && previous.amount === record.amountSats && previous.at >= record.createdAt) {
          rule.events.shift()
          rule.failureStreak = Math.max(0, rule.failureStreak - 1)
        }
        rule.events = addEvent(rule.events, { at: record.createdAt, amount: record.amountSats, outcome: OUTCOME.UNKNOWN, sendId: record.id })
        changed = true
      }
      if (changed) this.persistConfigs()
    },

    /**
     * Create or change a wallet's rule and switch it on. Recent activity
     * stays; a pause the app made is lifted, since the person just looked.
     */
    async saveRule(walletId, { threshold, keep = null, destination, feeSpeed = 'medium' }) {
      const previous = this.configs[walletId]
      this.configs[walletId] = normalizeRule({
        ...previous,
        threshold,
        keep,
        destination,
        feeSpeed,
        enabled: true,
        pausedReason: null,
        failureStreak: 0,
      })
      _lastTriggerTime.delete(walletId)
      await this.persistConfigs()
    },

    /** The switch on the rule's page: takes effect at once. */
    async setEnabled(walletId, enabled) {
      const rule = this.configs[walletId]
      if (!rule) return
      this.configs[walletId] = { ...rule, enabled, pausedReason: null, failureStreak: enabled ? 0 : rule.failureStreak }
      if (enabled) _lastTriggerTime.delete(walletId)
      await this.persistConfigs()
    },

    async removeConfig(walletId) {
      delete this.configs[walletId]
      _running.delete(walletId)
      _lastTriggerTime.delete(walletId)
      _addressLimits.delete(walletId)
      _reserveWaits.delete(walletId)
      await this.persistConfigs()
    },

    /**
     * A wallet left this phone: its own rule goes, and rules that sent to
     * it pause and say why, rather than failing at every balance tick.
     */
    async forgetWallet(walletId) {
      this.configs = settleRulesForWallets(this.configs, (id) => id !== walletId).configs
      _running.delete(walletId)
      _lastTriggerTime.delete(walletId)
      _addressLimits.delete(walletId)
      _reserveWaits.delete(walletId)
      await this.persistConfigs()
    },

    async clearAll() {
      this.configs = {}
      this.lastResult = null
      _running.clear()
      _lastTriggerTime.clear()
      _addressLimits.clear()
      _reserveWaits.clear()
      localStorage.removeItem(STORAGE_KEY)
    },

    async persistConfigs() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ configs: this.configs }))
      } catch (error) {
        console.error('[Auto-Transfer] Could not save the rules:', error)
      }
    },

    /**
     * "Try Again": run the rule now on the wallet's current balance, past
     * its cooldown and with the destination's limits read anew. A rule
     * paused after failures is switched back on first.
     */
    async tryNow(walletId, walletStore) {
      const rule = this.configs[walletId]
      if (!rule) return
      if (!rule.enabled) await this.setEnabled(walletId, true)
      _lastTriggerTime.delete(walletId)
      _addressLimits.delete(walletId)
      _reserveWaits.delete(walletId)
      const balance = walletStore.getDisplayBalance?.(walletId)?.balance ?? walletStore.balances?.[walletId] ?? 0
      await this.checkAndExecute(walletId, balance, walletStore)
    },

    /**
     * Run a wallet's rule on a balance the network just confirmed. Called
     * after every accepted fresh balance; most calls end at the threshold.
     */
    async checkAndExecute(walletId, balanceSats, walletStore) {
      const rule = this.configs[walletId]
      if (!rule?.enabled || !rule.threshold || !rule.destination) return
      const balance = Number(balanceSats)
      if (!Number.isFinite(balance) || balance <= 0) return
      // A sats threshold can be checked before anything else; a fiat one
      // needs the rate, read below once the rule has a reason to run.
      if (rule.threshold.sats != null && balance <= rule.threshold.sats) return
      if (_running.has(walletId)) return
      if (Date.now() - (_lastTriggerTime.get(walletId) || 0) < COOLDOWN_MS) return

      _running.add(walletId)
      // An earlier run whose answer never came may have moved the money: the
      // rule waits until the wallet has said how it ended (saved, so it also
      // holds after a restart). Nobody is here to decide, so nothing is sent.
      if (await this._earlierRunOpen(walletId, walletStore)) {
        _running.delete(walletId)
        return
      }
      let amount = 0
      // What could leave the wallet when the server's reserve was asked for.
      let heldAgainstReserve = null
      let paying = false
      try {
        const wallet = walletStore.wallets.find((w) => w.id === walletId)
        if (!wallet) return
        // A wallet whose emergency exit is under way sends nothing until that
        // is done: the rule waits, and says why. Not a failed run.
        if (walletStore.exitingWalletIds?.includes(walletId)) {
          this._skip(walletId, 'exit_running')
          return
        }
        const walletType = wallet.type

        const rates = await this._ratesFor(rule)
        if (this.configs[walletId] !== rule) return
        const thresholdSats = amountSats(rule.threshold, rates)
        const keepSats = amountSats(rule.keep, rates)
        if (thresholdSats == null || keepSats == null) {
          this._skip(walletId, 'no_rate')
          return
        }
        if (balance <= thresholdSats) return

        // A Spark figure handed in may be a cached read. Money moves only on
        // a balance the network just confirmed: re-read it fresh.
        let verified = balance
        if (walletType === WALLET_TYPES.SPARK) {
          const provider = walletStore.providers?.[walletId]
          if (typeof provider?.getBalance !== 'function') return
          const epoch = walletStore.walletEpoch?.(walletId)
          let fresh
          try {
            fresh = await this._confirmedSparkBalance(provider)
          } catch (error) {
            console.warn('[Auto-Transfer] Skipped: the balance could not be checked:', error?.message || error)
            _lastTriggerTime.set(walletId, Date.now() - COOLDOWN_MS + FAILURE_RETRY_MS)
            // The cause is kept with the entry, so it can be read afterwards.
            this._skip(walletId, 'balance_unverified', { detail: verifyFailureDetail(error) })
            return
          }
          // The read can take seconds: the rule may have changed, the wallet
          // left or its connection been rebuilt meanwhile.
          if (this.configs[walletId] !== rule || !walletStore.wallets.includes(wallet)
            || walletStore.walletEpoch?.(walletId) !== epoch
            || walletStore.providers?.[walletId] !== provider) return
          verified = Number(fresh?.balance)
          if (!Number.isFinite(verified) || verified <= thresholdSats) return
        }

        const problem = destinationProblem({ source: wallet, destination: rule.destination, wallets: walletStore.wallets, rules: this.configs })
        if (problem) {
          this._skip(walletId, problem)
          return
        }
        const target = rule.destination.kind === DESTINATION_KIND.WALLET
          ? walletStore.wallets.find((w) => w.id === rule.destination.walletId)
          : null
        const route = routeFor(walletType, rule.destination, target)

        // An address paid on-chain has a smallest amount. With less than that
        // to move, no fee is asked for: the rule waits, and nothing failed.
        const onchain = onchainLimits(rule.destination)
        if (onchain && verified - keepSats < onchain.minSats) {
          this._skip(walletId, 'below_minimum')
          return
        }
        let quote = null
        if (route === ROUTE.BITCOIN) quote = await this.bitcoinQuote(walletStore, walletId, rule, verified - keepSats, onchain.minSats)
        amount = transferAmount({ balanceSats: verified, thresholdSats, keepSats, route, feeSats: quote?.totalFee ?? null })
        if (walletType === 'lnd' && route === ROUTE.LIGHTNING && verified > thresholdSats) {
          const provider = await walletStore.ensureLndConnected(walletId)
          const limits = await provider.channelLimits()
          if (this.configs[walletId] !== rule || !rule.enabled || !walletStore.wallets.includes(wallet)) return
          amount = maxNodePayment(Math.max(0, Math.min(verified - keepSats, limits?.send ?? verified)))
          if (amount < MIN_TRANSFER_SATS) amount = 0
        }
        if (!amount) {
          this._skip(walletId, 'below_minimum')
          return
        }
        // A Lightning address takes amounts within its own limits. They are
        // read before any invoice is asked for, and held against what the
        // rule would move, after its fee reserve. On-chain the fee is known
        // only now, so what it leaves is held against the smallest amount.
        const limits = rule.destination.kind === DESTINATION_KIND.LIGHTNING
          ? await this._limitsOf(walletId, rule.destination.address)
          : onchain
        const limit = amountLimit(amount, limits)
        if (this.configs[walletId] !== rule || !rule.enabled) return
        if (limit) {
          this._stopAtLimit(walletId, amount, limit)
          return
        }
        const name = destinationName(rule.destination, walletStore.wallets)
        // A wallet whose server holds the fee wants that server's reserve
        // left, not the route's: the amount follows the invoice it will pay.
        // Still before the cooldown: a lower amount that is too little, for
        // the wallet or for the address, is a wait like any other.
        let invoice = null
        if (serverHoldsFee(walletType, route)) {
          const canLeave = verified - keepSats
          // Too little for the reserve last time, and no more can leave now:
          // the wait stands, and no further invoice is left at the destination.
          if (_reserveWaits.get(walletId) >= canLeave) return
          heldAgainstReserve = canLeave;
          ({ amountSats: amount, invoice } = await this._invoiceWithinServerReserve(walletStore, wallet, rule, target, amount, canLeave))
          if (this.configs[walletId] !== rule || !rule.enabled) return
          if (!invoice) {
            _reserveWaits.set(walletId, canLeave)
            this._skip(walletId, 'below_minimum')
            return
          }
        }
        // From here money moves: the cooldown starts now, not on every
        // check, so a rule just below its threshold still runs on the next
        // balance that passes it.
        _lastTriggerTime.set(walletId, Date.now())
        paying = true
        const result = target
          ? await walletStore.transferBetweenWallets(walletId, target.id, amount, '', { source: 'auto-transfer', label: name, ...(invoice ? { invoice } : {}) })
          : await this._sendToAddress(walletStore, wallet, walletType, rule, amount, quote, invoice)
        const txId = target ? result?.transactionId : result?.id
        await this._stampTransaction(txId, walletId, name)

        _reserveWaits.delete(walletId)
        this._record(walletId, { at: Date.now(), outcome: OUTCOME.SENT, amount, txId: txId || null }, { success: true })
        this.lastResult = { walletId, amount, destinationName: name }
      } catch (error) {
        // The next run reads the destination's limits anew: they may be why.
        _addressLimits.delete(walletId)
        // The address turned the amount down when its invoice was asked for:
        // its limits changed after they were read. That ends the same way.
        const refused = error?.code === 'LNURL_AMOUNT_OUT_OF_RANGE' ? amountLimit(error.amountSats, error) : null
        if (refused) {
          // Too little for the address is a wait, whenever it turns out: no
          // payment was tried, so no cooldown is left behind either.
          if (refused.reason === 'below_minimum') {
            _lastTriggerTime.delete(walletId)
            // The amount lowered for the server's reserve was too little for
            // the address: the same wait, until more can leave.
            if (heldAgainstReserve !== null) _reserveWaits.set(walletId, heldAgainstReserve)
          }
          this._stopAtLimit(walletId, error.amountSats, refused)
          return
        }
        if (error?.code === 'PAYMENT_REVIEW_CLOSED' || error?.code === 'PAYMENT_ALREADY_SENDING') return
        // Passes by itself: a wait, which must not count towards the pause
        // after failures. The cooldown spaces the tries.
        if (error?.code === PAYMENT_BALANCE_NOT_READY) {
          this._skip(walletId, 'balance_not_ready')
          return
        }
        if (isUnconfirmedPayment(error)) {
          _lastTriggerTime.set(walletId, Date.now() - COOLDOWN_MS + UNCONFIRMED_HOLD_MS)
          this._record(walletId, { at: Date.now(), outcome: OUTCOME.UNKNOWN, amount, sendId: error.sendId })
          return
        }
        const reason = await this._reasonOf(error, paying)
        _lastTriggerTime.set(walletId, Date.now() - COOLDOWN_MS + FAILURE_RETRY_MS)
        // Nothing is wrong with the rule: it waits for a connection, and
        // says so when that takes too long (utils/autoTransfer.js isStuckWait).
        if (reason === 'offline') {
          this._skip(walletId, reason)
          return
        }
        console.error('[Auto-Transfer] Failed:', error?.message || error)
        this._record(walletId, { at: Date.now(), outcome: OUTCOME.FAILED, amount, reason })
      } finally {
        _running.delete(walletId)
      }
    },

    /**
     * A Spark balance the network confirmed: the wallet's local figure when a
     * sync of it completed within RECENT_SYNC_MS (the SDK's state is what that
     * sync left, plus this phone's own payments since), otherwise the result
     * of a fresh sync. A figure that is lower in truth only makes the payment
     * fail; it never sends money that is not there.
     */
    async _confirmedSparkBalance(provider) {
      const syncedAt = Number(provider.lastSyncedAt?.())
      if (syncedAt && Date.now() - syncedAt <= RECENT_SYNC_MS && typeof provider.getCachedBalance === 'function') {
        return provider.getCachedBalance()
      }
      return provider.getBalance({ requireFresh: true })
    },

    /**
     * An amount outside what the destination takes (utils/autoTransfer.js
     * amountLimit). Below its minimum the rule waits until enough can move:
     * nothing failed, and the failure count stays. Above its maximum the
     * transfer fails and its entry names the limit; it is never sent in parts.
     */
    _stopAtLimit(walletId, amount, limit) {
      if (limit.reason === 'below_minimum') {
        this._skip(walletId, limit.reason)
        return
      }
      _lastTriggerTime.set(walletId, Date.now() - COOLDOWN_MS + FAILURE_RETRY_MS)
      this._record(walletId, { at: Date.now(), outcome: OUTCOME.FAILED, amount, reason: limit.reason, detail: limit.limitSats })
    },

    /**
     * Why a run ended (utils/autoTransfer.js failureReason), where 'offline'
     * is a wait and everything else a failure. Before the payment, an error
     * that speaks of a lost connection is one. While `paying`, or when the
     * destination did not answer, it is one only if this phone has no
     * internet: a wallet's refusal can speak of a timeout too, and a rule
     * that is refused every time has to pause.
     */
    async _reasonOf(error, paying) {
      const reason = failureReason(error)
      if (reason !== 'offline' && reason !== 'unreachable') return reason
      if (reason === 'offline' && !paying) return reason
      if (await diagnoseConnection() !== 'service') return 'offline'
      return reason === 'offline' ? 'other' : reason
    },

    /**
     * What a Lightning address takes, in whole sats: `{ minSats, maxSats }`
     * from its pay request (utils/lnurlPay.js), the same limits the payment
     * itself is held to. Kept for LIMITS_FRESH_MS per wallet and address.
     */
    async _limitsOf(walletId, address) {
      const kept = _addressLimits.get(walletId)
      if (kept?.address === address && Date.now() - kept.readAt < LIMITS_FRESH_MS) return kept
      if (!lightningAddressUrl(address)) throw new Error('Could not resolve Lightning address')
      const { payRequest } = await fetchAddressPayRequest(address)
      const limits = { address, ...payRequestLimits(payRequest), readAt: Date.now() }
      _addressLimits.set(walletId, limits)
      return limits
    },

    /**
     * Fiat per bitcoin for the rule's currencies, as a lookup. A rule in
     * sats needs none; a rate older than an hour counts as none, so a fiat
     * amount waits rather than converting at an old price.
     */
    async _ratesFor(rule) {
      const needed = [rule.threshold, rule.keep].some((amount) => amount?.fiat != null)
      if (!needed) return () => 0
      let rates = null
      try {
        rates = await fiatRatesService.getRates()
      } catch { /* treated as no rate */ }
      const age = fiatRatesService.getRateAge()
      const usable = rates && fiatRatesService.areRatesAvailable() && age != null && age <= MAX_RATE_AGE_MINUTES
      return (currency) => (usable ? Number(rates[currency]) || 0 : 0)
    },

    /**
     * The on-chain fee at the rule's speed. Quoting is a real prepare, which
     * refuses an amount that leaves nothing for the fee, so half of what is
     * available is quoted, but never less than the address takes (`minSats`);
     * the fee depends on the transaction, not the amount. The withdrawal then
     * includes its fee (see _payAddress). The rule's sheet asks here too, so
     * what it says would move is what the rule moves.
     */
    async bitcoinQuote(walletStore, walletId, rule, availableSats, minSats) {
      const provider = walletStore.getProvider(walletId)
      if (!provider?.getWithdrawalFeeQuote) throw new Error('Wallet provider not available')
      const tiers = await provider.getWithdrawalFeeQuote(Math.max(minSats, Math.floor(availableSats / 2)), rule.destination.address)
      const key = FEE_SPEED_TO_QUOTE_KEY[rule.feeSpeed] || 'medium'
      const quote = tiers[key] || tiers.medium
      return { ...quote, speed: key }
    },

    /**
     * The invoice an LNbits wallet pays for this transfer, and its amount:
     * `amount`, or less where the wallet's server reserves more for the fee
     * than the route's own reserve left (utils/autoTransfer.js
     * invoiceWithinReserve). `withinSats` is what may leave the wallet in
     * all. The invoice comes from where the transfer goes: the destination
     * wallet on this phone, or the address.
     */
    async _invoiceWithinServerReserve(walletStore, wallet, rule, target, amount, withinSats) {
      // ensureLNBitsConnected heals a connection a 401 marked as lost.
      const provider = await walletStore.ensureLNBitsConnected(wallet.id)
      return invoiceWithinReserve({
        amountSats: amount,
        withinSats,
        invoiceFor: target
          // The memo transferBetweenWallets gives the invoices it asks for.
          ? (sats) => walletStore.createInvoiceOnWallet(target.id, sats, `Transfer from ${wallet.name}`)
          : (sats) => this._addressInvoice(rule.destination.address, sats),
        reserveOf: (invoice) => provider.getFeeReserveSats(invoice),
      })
    },

    /** Whether a run of this wallet's rule is still without an answer, after asking the wallet once more. */
    async _earlierRunOpen(walletId, walletStore) {
      const open = useOpenSendsStore()
      if (!open.hasOpen(walletId, 'auto-transfer')) return false
      await Promise.resolve(walletStore.settleOpenSends?.()).catch(() => {})
      // Even if it settled, this balance predates that answer. Wait for a
      // new verified balance instead of running the rule with stale money.
      return true
    },

    /**
     * A rule's payment to an address, handed over through the tracked send
     * (services/trackedSend): written down before the wallet is asked.
     * `invoice`: the one already asked for (_invoiceWithinServerReserve), if any.
     */
    async _sendToAddress(walletStore, wallet, walletType, rule, amount, quote, invoice = null) {
      const { kind, address } = rule.destination
      const field = kind === DESTINATION_KIND.SPARK ? 'sparkAddress'
        : routeFor(walletType, rule.destination) === ROUTE.BITCOIN ? 'bitcoinAddress'
          : walletType === WALLET_TYPES.ARKADE ? 'arkadeAddress' : 'lightningAddress'
      const openSend = describeSend({ payment: { [field]: address }, walletId: wallet.id, walletType, amountSats: amount, context: 'auto-transfer' })
      const result = await walletStore.trackedSend(openSend, (hand) => this._payAddress(walletStore, wallet, walletType, rule, amount, quote, invoice, hand))
      if (result?.status === 'failed') throw Object.assign(new Error('Transfer failed'), { code: PAYMENT_FAILED })
      // A run that ended with an earlier payment carries that payment's hash.
      return result && result.id === undefined ? { id: result.paymentHash || null } : result
    },

    async _payAddress(walletStore, wallet, walletType, rule, amount, quote, invoice, hand) {
      const { kind, address } = rule.destination
      if (walletType === WALLET_TYPES.SPARK) {
        const provider = walletStore.getProvider(wallet.id)
        if (!provider) throw new Error('Wallet provider not available')
        if (kind === DESTINATION_KIND.SPARK) return provider.transferToSparkAddress(address, amount, { idempotencyKey: hand.key })
        if (routeFor(walletType, rule.destination) === ROUTE.BITCOIN) {
          // `amount` is what arrives; the fee comes out of the withdrawal,
          // and is refused if it rose above the quote.
          const result = await provider.withdrawToL1({
            amountSats: amount + quote.totalFee,
            destinationAddress: address,
            speed: quote.speed,
            feeQuoteId: quote.feeQuoteId,
            feeAmountSats: quote.totalFee,
            deductFeeFromWithdrawalAmount: true,
            idempotencyKey: hand.key,
          })
          // Accepted is sent: it confirms on the network's own time. Only the
          // wallet's own "failed" is passed on.
          return { id: result.requestId, ...(result.status === 'failed' ? { status: 'failed' } : {}) }
        }
        return provider.payLightningAddress(address, amount, '', null, { idempotencyKey: hand.key })
      }
      if (walletType === WALLET_TYPES.ARKADE) {
        const provider = await walletStore.ensureArkadeConnected(wallet.id)
        return provider.transferToArkadeAddress({ arkadeAddress: address, amount })
      }
      const toPay = invoice || await this._addressInvoice(address, amount)
      // What the payment is looked up by later, should no answer come.
      hand.noteInvoice(openSendFactsOf(toPay))
      return this._payLightningAddress(walletStore, wallet.id, walletType, toPay, amount)
    },

    /** The invoice a Lightning address gives for `amount`. */
    async _addressInvoice(address, amount) {
      if (!lightningAddressUrl(address)) throw new Error('Could not resolve Lightning address')
      // The same request every send makes (utils/lnurlPay.js). Nobody is
      // watching here, so its check matters most: an invoice for any other
      // amount than the rule's is refused before anything is paid.
      const { payRequest } = await fetchAddressPayRequest(address)
      // A LUD-09 successAction is ignored: nobody is there to read it.
      const { pr: invoice } = await requestPayInvoice(payRequest, { amountSats: amount })
      return invoice
    },

    /** A Lightning address's invoice paid from an NWC or LNbits wallet. */
    async _payLightningAddress(walletStore, walletId, walletType, invoice, amountSats) {
      if (walletType === WALLET_TYPES.LND) {
        const provider = await walletStore.ensureLndConnected(walletId);
        const result = await provider.payInvoice({ invoice, amountSats, feeLimitSats: unquotedFeeLimitSats(amountSats, 'lnd') });
        // Listed in history under its own id, which the result carries.
        return { id: result.id };
      }
      if (walletType === WALLET_TYPES.LNBITS) {
        // ensureLNBitsConnected heals a connection a 401 marked as lost.
        const provider = await walletStore.ensureLNBitsConnected(walletId)
        const result = await provider.payInvoice({ invoice })
        return { id: result.paymentHash || result.payment_hash || result.id || null, status: result.status }
      }
      if (walletType !== WALLET_TYPES.NWC) throw new Error('Unsupported wallet type')
      // The wallet's one connection, rebuilt if it was dropped (#395).
      const nwc = await walletStore.nwcConnection(walletId)
      const result = await payWithNwc(nwc, invoice, walletStore.nwcPayOptions(walletId))
      return { id: result.payment_hash || result.paymentHash || result.preimage || null }
    },

    /** Update this run exactly once, including after relaunch or an edit. */
    settleRun(record, state) {
      const { walletId, id, walletType, paymentHash } = record
      const rule = this.configs[walletId]
      const event = rule?.events.find(item => item.sendId === id && item.outcome === OUTCOME.UNKNOWN)
      if (!event || !['settled', 'failed'].includes(state)) return
      const success = state === 'settled'
      const txId = sentHistoryId(walletType, { id, paymentHash })
      const final = success
        ? { ...event, outcome: OUTCOME.SENT, txId }
        : { ...event, outcome: OUTCOME.FAILED, reason: 'other' }
      const events = rule.events.map(item => item === event ? final : item)
      this._record(walletId, final, { success, events })
      _lastTriggerTime.set(walletId, success ? Date.now() : Date.now() - COOLDOWN_MS + FAILURE_RETRY_MS)
    },

    /** History names the row after the destination ("To Savings") by this source. */
    async _stampTransaction(txId, walletId, name) {
      if (!txId) return
      try {
        const meta = useTransactionMetadataStore()
        await meta.addTagToTransaction(txId, walletId, 'auto-withdraw')
        await meta.setSourceForTransaction(txId, walletId, 'auto-transfer')
        await meta.setLabelForTransaction(txId, walletId, name)
      } catch {
        // History falls back to "Auto-Transfer"; the money moved either way.
      }
    },

    _skip(walletId, reason, extra = {}) {
      this._record(walletId, { at: Date.now(), outcome: OUTCOME.SKIPPED, reason, ...extra })
    },

    /**
     * Add an event to the wallet's rule as it is now (it may have been
     * edited while the transfer ran). Failures in a row pause the rule.
     */
    _record(walletId, event, { success = false, events = null } = {}) {
      const rule = this.configs[walletId]
      if (!rule) return
      const next = { ...rule, events: events || addEvent(rule.events, event) }
      if (success) {
        next.failureStreak = 0
        next.lastTriggeredAt = event.at
      } else if (event.outcome === OUTCOME.FAILED) {
        next.failureStreak = (rule.failureStreak || 0) + 1
        if (next.failureStreak >= PAUSE_AFTER_FAILURES) {
          next.enabled = false
          next.pausedReason = PAUSED.FAILURES
        }
      }
      this.configs[walletId] = next
      this.persistConfigs()
    },
  },
})
