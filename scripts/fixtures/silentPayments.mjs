/** Silent payment addresses for specs and checks: two public keys nobody pays to, in every form. */
import { bech32m } from 'bech32';
import { secp256k1 } from '@noble/curves/secp256k1.js';

const publicKey = (byte) => secp256k1.getPublicKey(new Uint8Array(32).fill(byte), true);
const KEYS = Uint8Array.from([...publicKey(0x11), ...publicKey(0x22)]);

export const silentPaymentAddress = ({ prefix = 'sp', version = 0, bytes = KEYS } = {}) =>
  bech32m.encode(prefix, [version, ...bech32m.toWords(bytes)], 1023);

export const SILENT_ADDRESS = silentPaymentAddress();
/** The spelling the Spark SDK uses on its own test network. */
export const SILENT_ADDRESS_REGTEST = silentPaymentAddress({ prefix: 'sprt' });
/** A version no wallet can pay yet, with more data after the keys, as the BIP allows. */
export const SILENT_ADDRESS_LATER = silentPaymentAddress({ version: 1, bytes: Uint8Array.from([...KEYS, 7, 7]) });
