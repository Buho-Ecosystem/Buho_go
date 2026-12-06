export const WALLET_TYPES = Object.freeze({
  SPARK: 'spark',
  ARKADE: 'arkade',
  LNBITS: 'lnbits',
  NWC: 'nwc',
  LND: 'lnd',
});

export const WALLET_TYPE_LABELS = Object.freeze({
  spark: 'Spark',
  arkade: 'Arkade',
  lnbits: 'LNbits',
  nwc: 'NWC',
  lnd: 'LND',
});

/** Preserve an explicit type, including a future type we cannot open. */
export function inferWalletType(wallet) {
  if (!wallet) return null;
  if (wallet.type != null && wallet.type !== '') {
    const normalized = typeof wallet.type === 'string' ? wallet.type.toLowerCase() : null;
    return Object.values(WALLET_TYPES).includes(normalized) ? normalized : wallet.type;
  }
  const connection = wallet.connectionData;
  if (connection?.encryptedMnemonic) return connection.arkServerUrl ? 'arkade' : 'spark';
  if (connection?.serverUrl && connection.walletId && connection.adminKey) return 'lnbits';
  if (wallet.nwcUrl || wallet.sealedNwcUrl) return 'nwc';
  return null;
}

/** Kinds for which this version has a working provider. */
export function supportsWalletType(type) {
  switch (type) {
    case 'spark':
    case 'arkade':
    case 'lnbits':
    case 'nwc':
    case 'lnd':
      return true;
    default:
      return false;
  }
}
