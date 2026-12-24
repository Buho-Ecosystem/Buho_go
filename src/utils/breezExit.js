/**
 * The Breez SDK's exit figures in this app's own names (SDK >= 0.32 calls an
 * exit "recover funds"). Everything after the provider, and every exit already
 * saved on a phone, speaks these names. Pure: no SDK, no network.
 */

const sats = (value) => Number(value ?? 0);

/**
 * Leaves that leave through their own pre-signed transactions. The others sit
 * where only the operators can sign for them, so an exit without the operators
 * cannot take them.
 */
export function ownExitLeafIds(response) {
  return (response?.leaves || []).filter(leaf => leaf.method === 'unilateral').map(leaf => leaf.leafId);
}

/**
 * What a quote or a signed set moves and costs. The fees are paid from two
 * places and never mix: `fromAmountSat` comes off the money that leaves,
 * `fromFeeMoneySat` out of the Bitcoin the person sent for it. Fee money
 * beyond that is not a fee: it arrives together with the amount.
 */
function exitFigures(response) {
  return {
    recoverableValueSat: sats(response.recoverableValueSats),
    totalFeeSat: sats(response.totalFeeSats),
    fromAmountSat: sats(response.cooperativeFeeSats) + sats(response.refundFeeSats) + sats(response.sweepFeeSats),
    fromFeeMoneySat: sats(response.cpfpFeeSats) + sats(response.fanoutFeeSats),
    leaves: (response.leaves || []).map(leaf => ({ leafId: leaf.leafId, value: sats(leaf.valueSats) })),
  };
}

/** A quote. `prepared` is the SDK's own answer, which it wants back unchanged to sign. */
export function exitQuoteFrom(prepared) {
  return {
    ...exitFigures(prepared),
    // Unset when no step needs fee money.
    singleUtxoFundingSat: sats(prepared.funding?.singleUtxoSats),
    feeRateSatPerVbyte: sats(prepared.feeRateSatPerVbyte),
    destination: prepared.destination,
    prepared,
  };
}

/** Leaves the operators moved on-chain: only a transaction they co-sign pays them out. */
export function movedLeafIds(response) {
  return (response?.leaves || []).filter(leaf => leaf.method === 'cooperative').map(leaf => leaf.leafId);
}

/** What paying out one such leaf moves and costs, its fees taken from the amount. Null when it cannot be paid out now. */
export function movedFundsQuoteFrom(prepared) {
  const [leafId] = movedLeafIds(prepared);
  if (!leafId) return null;
  const amountSat = sats(prepared.recoverableValueSats);
  const feeSat = sats(prepared.cooperativeFeeSats);
  return { leafId, amountSat, feeSat, arrivesSat: amountSat - feeSat, prepared };
}

/** Several such pieces as one amount. */
export function movedFundsTotal(pieces) {
  const sum = (field) => pieces.reduce((total, piece) => total + piece[field], 0);
  return { amountSat: sum('amountSat'), feeSat: sum('feeSat'), arrivesSat: sum('arrivesSat') };
}

/** An output as the transaction spending it names it: the txid's bytes reversed, then the index. */
function outpointHex({ txid, vout }) {
  const index = [0, 8, 16, 24].map(shift => ((vout >>> shift) & 255).toString(16).padStart(2, '0'));
  return [...txid.toLowerCase().match(/../g).reverse(), ...index].join('');
}

/**
 * The signed set, its transactions in broadcast order. `feeMoneySat` is the
 * fee money they spend: the SDK leaves an input it was given on its address
 * when the others pay for every step.
 */
export function exitBuildFrom(response) {
  const transactions = response.transactions || [];
  const signed = transactions.flatMap(tx => [tx.txHex, tx.cpfpTxHex || '']).join(' ').toLowerCase();
  return {
    ...exitFigures(response),
    feeMoneySat: (response.fundingInputs || []).filter(input => signed.includes(outpointHex(input)))
      .reduce((sum, input) => sum + sats(input.valueSats), 0),
    transactions,
  };
}
