/**
 * The emergency exit ledger: one record per wallet, written the moment an
 * exit is quoted and updated after every step, so the exit survives app
 * restarts and days of waiting. Pure transitions; the store persists, the
 * driver talks to the SDK and the chain.
 *
 * Stages: fund (waiting for fee money) -> ready (funded, needs the person's
 * confirmation) -> send (packages going out) -> unlock (timelock) -> sweep
 * -> done. Cancel is possible only before anything is signed.
 */

import { planStatus, estimateDate, triageFromQuote } from './exitPlan.js';

export const EXIT_STAGES = Object.freeze(['fund', 'ready', 'send', 'unlock', 'sweep', 'done']);
export const ACTIVE_STAGES = Object.freeze(['fund', 'ready', 'send', 'unlock', 'sweep']);
const PHASE_TO_STAGE = { send: 'send', unlock: 'unlock', sweep: 'sweep', done: 'done' };

export function newExit({ walletId, walletName, network, destination, funding, quote, balanceSat, now = Date.now() }) {
  return withQuote({
    v: 1,
    walletId,
    walletName: walletName || '',
    network,
    createdAt: now,
    updatedAt: now,
    stage: 'fund',
    destination: { address: destination.address, source: destination.source || 'derived' },
    funding: { address: funding.address, publicKeyHex: funding.publicKeyHex, path: funding.path, utxos: [], confirmedSat: 0, requiredSat: 0, shortfallSat: 0, confirmedAt: null },
    quote: null,
    triage: null,
    balanceSat: Number(balanceSat || 0),
    built: null,
    statuses: {},
    tipHeight: 0,
    unlock: null,
    lastCheckedAt: null,
    lastError: null,
    attempts: 0,
    sentAt: null,
    doneAt: null,
  }, quote, balanceSat, now);
}

export function isActive(exit) {
  return !!exit && ACTIVE_STAGES.includes(exit.stage);
}

/** Finished but not yet acknowledged: the receipt still needs to be seen. */
export function needsAttention(exit) {
  return isActive(exit) || (!!exit && exit.stage === 'done' && !exit.acknowledgedAt);
}

export function acknowledge(exit, now = Date.now()) {
  if (!exit || exit.stage !== 'done') return exit;
  return { ...exit, acknowledgedAt: exit.acknowledgedAt || now, updatedAt: now };
}

/** What one more fee money input adds to the transaction that spends it (P2WPKH, measured on the SDK). */
const FEE_INPUT_VBYTES = 68;

/**
 * Which confirmed fee money UTXOs to sign: the smallest single one that covers
 * the requirement, else the largest ones until it is covered. The requirement
 * is quoted for one UTXO; every further one pays for its own place in the
 * transaction (`neededSat`), and one worth no more than that is left alone.
 * No inputs at all when no step needs fee money. `shortfallSat` is what the
 * next transfer has to bring, its own place included. `excessSat` is not lost:
 * it arrives together with the money.
 */
export function selectFundingInputs(exit) {
  const { utxos, requiredSat } = exit.funding;
  const perInputSat = Math.ceil(FEE_INPUT_VBYTES * (exit.quote?.feeRateSatPerVbyte || 0));
  const confirmed = (utxos || []).filter(u => u.confirmed);
  const single = requiredSat > 0 && confirmed.filter(u => u.value >= requiredSat).sort((a, b) => a.value - b.value)[0];
  const inputs = single ? [single] : [];
  let totalSat = single ? single.value : 0;
  let neededSat = requiredSat;
  if (!single) {
    for (const utxo of [...confirmed].sort((a, b) => b.value - a.value)) {
      if (utxo.value <= perInputSat || totalSat >= neededSat) break;
      inputs.push(utxo);
      totalSat += utxo.value;
      neededSat = requiredSat + (inputs.length - 1) * perInputSat;
    }
  }
  const enough = totalSat >= neededSat;
  return {
    inputs,
    totalSat,
    excessSat: Math.max(0, totalSat - neededSat),
    shortfallSat: enough ? 0 : requiredSat + inputs.length * perInputSat - totalSat,
    enough,
  };
}

export function canCancel(exit) {
  return !!exit && (exit.stage === 'fund' || exit.stage === 'ready');
}

export function canChangeDestination(exit) {
  return canCancel(exit);
}

/** A fresh quote before anything is signed. Required fee money follows the quote. */
export function withQuote(exit, quote, balanceSat = exit.balanceSat, now = Date.now()) {
  if (!canCancel(exit)) throw new Error('Quote cannot change after signing');
  const triage = triageFromQuote(quote, balanceSat);
  const requiredSat = Number(quote?.singleUtxoFundingSat || 0);
  const next = {
    ...exit,
    quote: {
      recoverableValueSat: Number(quote.recoverableValueSat || 0),
      totalFeeSat: Number(quote.totalFeeSat || 0),
      fromAmountSat: Number(quote.fromAmountSat || 0),
      fromFeeMoneySat: Number(quote.fromFeeMoneySat || 0),
      singleUtxoFundingSat: requiredSat,
      feeRateSatPerVbyte: Number(quote.feeRateSatPerVbyte || 0),
      destination: quote.destination,
      leafIds: (quote.leaves || []).map(leaf => leaf.leafId),
      quotedAt: now,
    },
    triage,
    balanceSat: Number(balanceSat || 0),
    funding: { ...exit.funding, requiredSat },
    updatedAt: now,
  };
  return settleFunding(next, now);
}

export function withDestination(exit, address, source = 'custom', now = Date.now()) {
  if (!canChangeDestination(exit)) throw new Error('Destination cannot change after signing');
  return { ...exit, destination: { address, source }, updatedAt: now };
}

/** The fee money address was checked on chain. */
export function withFunding(exit, utxos, now = Date.now()) {
  if (!canCancel(exit)) return exit;
  const list = (utxos || []).map(u => ({ txid: u.txid, vout: u.vout, value: Number(u.value || 0), confirmed: !!u.confirmed }));
  return settleFunding({ ...exit, funding: { ...exit.funding, utxos: list }, updatedAt: now }, now);
}

function settleFunding(exit, now) {
  const confirmedSat = exit.funding.utxos.filter(u => u.confirmed).reduce((sum, u) => sum + u.value, 0);
  const { enough, shortfallSat } = selectFundingInputs(exit);
  const funded = exit.quote.recoverableValueSat > 0 && enough;
  return {
    ...exit,
    stage: funded ? 'ready' : 'fund',
    funding: {
      ...exit.funding,
      confirmedSat,
      shortfallSat,
      confirmedAt: funded ? (exit.funding.confirmedAt || now) : null,
    },
  };
}

/** The signed transaction set exists. From here the exit only moves forward. */
export function withBuild(exit, response, now = Date.now()) {
  if (exit.stage !== 'ready') throw new Error('Exit is not ready to be signed');
  const transactions = (response.transactions || []).map(tx => ({
    kind: tx.kind, txid: tx.txid, txHex: tx.txHex, cpfpTxHex: tx.cpfpTxHex || null,
    csvTimelockBlocks: tx.csvTimelockBlocks || 0, dependsOn: [...(tx.dependsOn || [])], nodeId: tx.nodeId || null,
  }));
  const statuses = { ...exit.statuses };
  for (const tx of response.transactions || []) {
    if (tx.status?.type === 'confirmed') statuses[tx.txid] = { known: true, confirmed: true, blockHeight: tx.status.blockHeight ?? statuses[tx.txid]?.blockHeight };
  }
  return {
    ...exit,
    stage: 'send',
    built: {
      builtAt: now,
      recoverableValueSat: Number(response.recoverableValueSat || 0),
      totalFeeSat: Number(response.totalFeeSat || 0),
      fromAmountSat: Number(response.fromAmountSat || 0),
      fromFeeMoneySat: Number(response.fromFeeMoneySat || 0),
      feeMoneySat: Number(response.feeMoneySat || 0),
      leafIds: (response.leaves || []).map(leaf => leaf.leafId),
      transactions,
    },
    statuses,
    sentAt: null,
    updatedAt: now,
  };
}

/** Chain facts arrived: derive the stage, the unlock date and progress. */
export function withChain(exit, { statuses = {}, tipHeight, now = Date.now() }) {
  if (!exit.built) return exit;
  const merged = { ...exit.statuses, ...statuses };
  const tip = Number.isInteger(tipHeight) ? tipHeight : exit.tipHeight;
  const plan = planStatus({ transactions: exit.built.transactions, statuses: merged, tipHeight: tip });
  const stage = PHASE_TO_STAGE[plan.phase] || exit.stage;
  const unlock = plan.unlock ? { height: plan.unlock.height, blocksLeft: plan.unlock.blocksLeft, estimatedAt: estimateDate(plan.unlock.blocksLeft, now).getTime() } : exit.unlock;
  return {
    ...exit,
    statuses: merged,
    tipHeight: tip,
    stage,
    unlock,
    progress: { confirmed: plan.confirmed, total: plan.total },
    broadcastable: plan.broadcastable,
    pending: plan.pending,
    sentAt: exit.sentAt || (plan.pending.length || plan.confirmed ? now : null),
    doneAt: stage === 'done' ? (exit.doneAt || now) : exit.doneAt,
    lastCheckedAt: now,
    updatedAt: now,
  };
}

export function withError(exit, error, now = Date.now()) {
  return {
    ...exit,
    lastError: String(error?.message || error || 'unknown').slice(0, 300),
    lastErrorCode: error?.code || null,
    attempts: (exit.attempts || 0) + 1,
    updatedAt: now,
  };
}

export function withoutError(exit, now = Date.now()) {
  return exit.lastError ? { ...exit, lastError: null, lastErrorCode: null, attempts: 0, updatedAt: now } : exit;
}

/*
 * The figures of an exit: the signed set's once there is one, else the
 * quote's. An exit saved before 1.11 has neither split stored and keeps the
 * figures it was shown with.
 */

/** What the last transactions take out of the amount for their own fees. */
export function fromAmountSat(exit) {
  const { quote, built } = exit || {};
  return built?.fromAmountSat ?? quote?.fromAmountSat ?? Math.max(0, (quote?.totalFeeSat || 0) - (quote?.singleUtxoFundingSat || 0));
}

/** The fee money that goes to fees. */
export function feeMoneyUsedSat(exit) {
  const { quote, built } = exit || {};
  return built?.fromFeeMoneySat ?? quote?.fromFeeMoneySat ?? quote?.singleUtxoFundingSat ?? 0;
}

/** What the last transaction pays out: the amount less its fees, and the fee money that was left over. */
export function arrivedSat(exit) {
  const { built } = exit;
  if (!built) return exit.triage?.arrivesSat || 0;
  const feeMoneyLeftSat = Math.max(0, (built.feeMoneySat ?? 0) - (built.fromFeeMoneySat ?? 0));
  return Math.max(0, built.recoverableValueSat - fromAmountSat(exit)) + feeMoneyLeftSat;
}
