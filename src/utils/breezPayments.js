/**
 * Pure mapping layer between Breez SDK Spark models and BuhoGO's wallet
 * contract shapes. Zero imports by design: BreezSparkWalletProvider
 * delegates here, and the unit suite exercises these functions directly
 * without dragging the provider's runtime import chain (stores, fiat-rate
 * service, LNURL helpers) into plain Node.
 *
 * Ground rules encoded here (see Plans WIP/breez-spark-migration.md):
 *  - `Payment.details` is a FLATTENED tagged union: `{type:'lightning',
 *    htlcDetails, invoice, ...}` — variants are narrowed by discriminant,
 *    never accessed as `details.lightning`.
 *  - Send rows are re-grossed (amount + fee) because BuhoGO's normalizer
 *    treats a Spark row's `amount` as the total debited.
 *  - Status sets pass through verbatim: Breez's closed
 *    completed|pending|failed set equals BuhoGO's.
 */

export const BREEZ_PAYMENT_STATUS = Object.freeze({
  PENDING: 'pending',
  COMPLETED: 'completed',
  FAILED: 'failed',
});

/**
 * Narrow a Breez Payment's details union. Returns the details object when
 * its `type` is one of the requested variants, else null.
 */
export function detailsArm(payment, ...types) {
  const d = payment?.details;
  if (d && types.includes(d.type)) return d;
  return null;
}

/**
 * Payment hash carried by a lightning- or spark-settled payment. A bolt11
 * invoice can settle over either rail, and both arms carry the HTLC details
 * (required on lightning, optional on spark).
 */
export function paymentHashOf(payment) {
  const arm = detailsArm(payment, 'lightning', 'spark');
  return arm?.htlcDetails?.paymentHash || null;
}

/** Preimage from either settling rail, or null. */
export function preimageOf(payment) {
  const arm = detailsArm(payment, 'lightning', 'spark');
  return arm?.htlcDetails?.preimage || null;
}

const RAW_TYPE_BY_METHOD = Object.freeze({
  lightning: 'LIGHTNING',
  spark: 'SPARK_TRANSFER',
  deposit: 'STATIC_DEPOSIT',
  withdraw: 'WITHDRAWAL',
  token: 'TOKEN',
});

/**
 * Map a Breez payment list onto BuhoGO transaction rows.
 *
 * Token payments are dropped, not mapped: `Payment.amount` for a token
 * transfer is in the token's own base units, so rendering the row through
 * the sat-denominated pipeline (history, details, tax report) would state
 * money that was never moved. The wallet has no token surface; when one
 * exists these rows get their own mapping.
 */
export function mapBreezPaymentsToTxList(payments) {
  return (payments || [])
    .filter((p) => p?.method !== 'token')
    .map((p) => mapBreezPaymentToTx(p));
}

/**
 * Map one Breez Payment onto the transaction-row shape BuhoGO's normalizer
 * and transaction UIs consume.
 */
export function mapBreezPaymentToTx(payment) {
  const isSend = payment.paymentType === 'send';
  const fee = Math.max(0, Number(payment.fees ?? 0));
  const net = Number(payment.amount ?? 0);
  const d = payment.details;

  let description = '';
  let bolt11 = null;

  if (d?.type === 'lightning') {
    // LNURL-pay / Lightning-address receives carry the human memo in the
    // sender comment; the bolt11 description there is a LUD-06 hash.
    description = d.lnurlReceiveMetadata?.senderComment || d.description || '';
    bolt11 = d.invoice || null;
  } else if (d?.type === 'spark' || d?.type === 'token') {
    description = d.invoiceDetails?.description || '';
  }

  return {
    id: payment.id,
    type: isSend ? 'send' : 'receive',
    // Fee-inclusive gross in BOTH directions - the Spark row contract feeds
    // computeAmounts('spark'), which subtracts the fee to get recipientSats
    // for sends and receives alike. Breez reports the net amount and the fee
    // separately, so the gross is reconstructed here; a net-only amount
    // would have the fee deducted twice downstream.
    amount: net + fee,
    timestamp: Number(payment.timestamp) || null,
    description,
    status: payment.status || BREEZ_PAYMENT_STATUS.COMPLETED,
    fee,
    sparkTransfer: payment.method === 'spark',
    rawType: RAW_TYPE_BY_METHOD[payment.method] || (isSend ? 'SEND' : 'RECEIVE'),
    paymentHash: paymentHashOf(payment),
    preimage: preimageOf(payment),
    bolt11,
    onchainTxId: (d?.type === 'deposit' || d?.type === 'withdraw') ? d.txId : null,
    // Where an on-chain payment went, as the person entered it. For a silent
    // payment address the transaction itself shows another one.
    destinationAddress: (d?.type === 'withdraw' && d.destinationAddress) || null,
  };
}

/**
 * Map a Breez on-chain SendOnchainFeeQuote onto BuhoGO's withdrawal
 * fee-tier shape: per speed `userFeeSat` is the service fee and
 * `l1BroadcastFeeSat` the network fee. The quote says nothing about how
 * long a speed takes, so a tier carries no time: the cards name the speed.
 */
export function mapWithdrawFeeQuoteToTiers(feeQuote) {
  const tier = (speedQuote) => {
    const serviceFee = Number(speedQuote?.userFeeSat || 0);
    const networkFee = Number(speedQuote?.l1BroadcastFeeSat || 0);
    return {
      serviceFee,
      networkFee,
      totalFee: serviceFee + networkFee,
      feeQuoteId: feeQuote.id,
    };
  };
  return {
    slow: tier(feeQuote.speedSlow),
    medium: tier(feeQuote.speedMedium),
    fast: tier(feeQuote.speedFast),
    expiresAt: Number(feeQuote.expiresAt || 0),
    // The wallet's own word that these fees are an estimate, not a quote.
    isEstimate: feeQuote.isEstimate === true,
  };
}

/**
 * Route choice for a bolt11 send: take the embedded Spark rail when it is
 * available and either explicitly preferred or at least as cheap.
 * @returns {{useSpark: boolean, routeFee: number}}
 */
export function pickBolt11Route({ sparkTransferFeeSats, lightningFeeSats, preferSpark = false }) {
  const sparkFee = sparkTransferFeeSats != null ? Number(sparkTransferFeeSats) : null;
  const lnFee = Number(lightningFeeSats ?? 0);
  const useSpark = sparkFee != null && (preferSpark || sparkFee <= lnFee);
  return { useSpark, routeFee: useSpark ? sparkFee : lnFee };
}

/**
 * The most a deposit may cost to claim, as the SDK takes it: exactly `sats`.
 * Its other two parts (a share of the amount, a sum on top) stay unset, so
 * nothing is added to the fee the person was shown.
 */
export function depositFeeLimit(sats) {
  return { onchain: { type: 'fixed', amount: sats } };
}

/** What the SDK's own name for an error says about a claim (`error.kind`). */
const CLAIM_ERROR_BY_KIND = Object.freeze({
  depositClaimInProgress: 'in_progress',
  depositTooSmall: 'too_small',
  maxDepositClaimFeeExceeded: 'fee_changed',
});

/**
 * Triage a claimDeposit error: by the kind the SDK gives it, else by its text
 * (the service's own refusals arrive as text only).
 * @param {Error & { kind?: string }} error
 * @returns {'in_progress'|'processing'|'too_small'|'confirmations'|'fee_changed'|null}
 *   'in_progress' — another attempt holds the SDK's claim lock, usually its
 *   own background sync, whose auto-claim BuhoGO caps at 0 sats and which
 *   therefore fails. NOT a success: recording it as claimed hid confirmed
 *   deposits forever while their UTXO stayed unclaimed. Callers retry.
 *   'processing' — the claim is already done; callers must treat it as
 *   success and record the txid as claimed.
 */
export function claimErrorKind(error) {
  const known = CLAIM_ERROR_BY_KIND[error?.kind];
  if (known) return known;
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('claim already in progress')) {
    return 'in_progress';
  }
  if (
    msg.includes('already claimed') ||
    msg.includes('already been claimed') ||
    msg.includes('transfer_locked') ||
    (msg.includes('leaf') && msg.includes('locked'))
  ) {
    return 'processing';
  }
  if (msg.includes('dust') || msg.includes('not enough to cover')) {
    return 'too_small';
  }
  if (msg.includes('confirm')) {
    return 'confirmations';
  }
  if (msg.includes('fee')) {
    return 'fee_changed';
  }
  return null;
}

/**
 * What an SDK `claimDeposit` call did. The SDK resolves with
 * one of three outcomes and throws only on errors:
 *   'settled'   — claimed at maturity; the payment rides along.
 *   'submitted' — claimed ahead of maturity; it settles asynchronously.
 *   'deferred'  — NOTHING was claimed (fee ceiling, too shallow, provider
 *                 declined). The SDK keeps trying on its own under the
 *                 recorded ceiling; callers must not record it as claimed.
 * Only the first two are claims. A result without a recognised outcome
 * counts as deferred: an unknown answer never marks a deposit claimed.
 * @returns {{ status: 'settled'|'submitted'|'deferred', payment: object|null, claimId: string|null, reason: object|null }}
 */
export function claimDepositOutcome(result) {
  const outcome = result?.outcome;
  if (outcome?.type === 'settled' && outcome.payment) {
    return { status: 'settled', payment: outcome.payment, claimId: outcome.payment.id || null, reason: null };
  }
  if (outcome?.type === 'submitted') {
    return { status: 'submitted', payment: null, claimId: null, reason: null };
  }
  return { status: 'deferred', payment: null, claimId: null, reason: outcome?.reason || null };
}

/** The error a deferred claim surfaces as: retryable, never a claim. */
export function deferredClaimError(reason) {
  const detail = reason?.type === 'maxFeeExceeded'
    ? `fee ${reason.requiredFeeSats} sats exceeds ${reason.maxFeeSats} sats`
    : reason?.type === 'providerDeclined'
      ? (reason.message || 'provider declined')
      : 'no early claim available yet';
  const err = new Error(`Deposit not claimed yet: ${detail}`);
  err.code = 'DEPOSIT_CLAIM_DEFERRED';
  err.reason = reason || null;
  return err;
}

/**
 * The wait-for-confirmations leg of a claim quote, in the shape the deposit
 * sheet prices next to the instant leg. The SDK marks this leg an estimate
 * while the service will not yet quote the immature deposit; the sheet then
 * shows it as approximate. Null when the quote carried no mature leg.
 */
export function waitQuoteFromMature(mature) {
  if (!mature) return null;
  return {
    creditAmountSats: Number(mature.creditAmountSats || 0),
    feeSats: Number(mature.feeSats || 0),
    isEstimate: mature.isEstimate === true,
    confirmationsRequired: mature.confirmationsRequired,
  };
}

/** Display-only wait for a quoted claim depth; unknown never means ready. */
export function remainingDepositConfirmations(required, current) {
  if (!Number.isInteger(required) || required < 0
    || !Number.isInteger(current) || current < 0) return null;
  return Math.max(0, required - current);
}

/**
 * Deposit classification from a mature claim quote — same thresholds and
 * categories the deposit flow acts on.
 */
export function classifyFromMatureQuote({ depositAmountSats, quote, thresholds }) {
  const amount = Number(depositAmountSats || 0);
  const feeSats = Number(quote?.feeSats) > 0
    ? Number(quote.feeSats)
    : Math.max(0, amount - Number(quote?.creditAmountSats || 0));
  const feeRatio = amount > 0 ? feeSats / amount : 1;

  // 'too_small' is decided by the caller's MIN_DEPOSIT_SATS floor before a
  // quote is ever fetched; a quoted fee at or above the amount classifies as
  // needs_approval (its ratio exceeds the cap) - the approval sheet is
  // where the user learns the fee eats the deposit.
  const withinAbsoluteCap = feeSats <= thresholds.MAX_FEE_SATS;
  const withinRelativeCap = feeRatio <= thresholds.MAX_FEE_RATIO;
  return {
    category: withinAbsoluteCap && withinRelativeCap ? 'eligible' : 'needs_approval',
    feeSats,
    feeRatio,
  };
}

/**
 * Withdrawal status from a Breez Payment. Breez has three payment statuses;
 * 'broadcasting' is synthesized from pending + a known txid, and broadcast
 * with txid is terminal-for-UX (funds left, verifiable on mempool).
 */
export function withdrawalStatusFromPayment(payment, requestId) {
  if (!payment) {
    return {
      id: requestId,
      status: 'pending',
      rawStatus: null,
      txId: null,
      isComplete: false,
      isFailed: false,
    };
  }

  const withdrawArm = detailsArm(payment, 'withdraw');
  const txId = withdrawArm?.txId || null;
  const status = payment.status === BREEZ_PAYMENT_STATUS.COMPLETED
    ? 'completed'
    : payment.status === BREEZ_PAYMENT_STATUS.FAILED
      ? 'failed'
      : txId ? 'broadcasting' : 'pending';

  return {
    id: payment.id,
    status,
    rawStatus: payment.status || null,
    txId,
    isComplete: status === 'completed' || (status === 'broadcasting' && !!txId),
    isFailed: status === 'failed',
  };
}

/**
 * Whether the SDK's own record of a deposit shows a claim already has it:
 * an accepted early claim, or one the service reported as already claimed.
 */
export function sdkDepositClaimed(row) {
  const type = row?.instantClaimStatus?.type;
  return type === 'submitted' || type === 'claimed';
}

/**
 * One pending-deposit list from the block explorer's UTXOs at the current
 * deposit address (`chain`, already in app shape) and the SDK's deposit
 * records (`sdkRows`, `listUnclaimedDeposits().deposits`). Either may be
 * null when its source could not be read.
 *
 * The SDK watches every deposit address it ever issued and keeps a row
 * until the deposit is claimed, so it finds deposits the explorer poll of
 * one address misses. Each deposit the SDK knows carries `sdk`, the facts
 * the claimed-registry reconciliation reads. SDK-only rows that a claim or
 * a refund already has are left out: they are not pending.
 */
export function mergePendingDeposits({ chain, sdkRows, requiredConfirmations }) {
  const key = (txId, vout) => `${txId}:${Number(vout) || 0}`;
  const rows = new Map();
  for (const row of sdkRows || []) {
    if (row?.txid) rows.set(key(row.txid, row.vout), row);
  }
  const annotate = (row) => ({
    isMature: row.isMature === true,
    claimed: sdkDepositClaimed(row),
    claimError: row.claimError?.type || null,
    refunding: !!row.refundTxId,
  });

  const merged = [];
  const seen = new Set();
  for (const deposit of chain || []) {
    const k = key(deposit.txId, deposit.outputIndex);
    seen.add(k);
    const row = rows.get(k);
    merged.push(row ? { ...deposit, sdk: annotate(row) } : deposit);
  }
  for (const [k, row] of rows) {
    if (seen.has(k) || sdkDepositClaimed(row) || row.refundTxId) continue;
    const mature = row.isMature === true;
    merged.push({
      txId: row.txid,
      outputIndex: Number(row.vout) || 0,
      amount: Number(row.amountSats || 0),
      confirmations: mature ? requiredConfirmations : 0,
      confirmed: mature,
      sdk: annotate(row),
    });
  }
  return merged;
}

/**
 * True when the SDK proves a deposit this device recorded as claimed is
 * still unclaimed: it is mature, holds no claim or refund, and the SDK's
 * own attempt on it failed (with BuhoGO's 0-sat automatic ceiling every
 * sync pass fails and records why). A settled claim deletes the SDK row,
 * so such a row cannot belong to a deposit that was claimed.
 */
export function sdkProvesUnclaimed(deposit) {
  const sdk = deposit?.sdk;
  return !!sdk && sdk.isMature && !sdk.claimed && !sdk.refunding && !!sdk.claimError;
}

/**
 * The `bolt11Invoice` receive method for `sdk.receivePayment`. `expirySecs` is
 * sent only for a positive integer, so without one the SDK applies its own
 * default.
 */
export function bolt11ReceiveMethod({ description, amountSats, expiry }) {
  const method = { type: 'bolt11Invoice', description: { type: 'memo', memo: description }, amountSats };
  if (Number.isInteger(expiry) && expiry > 0) method.expirySecs = expiry;
  return method;
}
