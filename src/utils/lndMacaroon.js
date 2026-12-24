import { bytesHex, fromBase64, hexBytes } from './lndCodec.js';

const invalid = () => {
  throw new Error('NODE_INVALID_MACAROON');
};
const text = new TextDecoder('utf-8', { fatal: true });

// The v2 packet format and the embedded MacaroonId protobuf both use varint lengths.
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.offset = 0;
  }
  get done() {
    return this.offset === this.bytes.length;
  }
  number() {
    let n = 0;
    for (let shift = 0; shift < 28 && !this.done; shift += 7) {
      const b = this.bytes[this.offset++];
      n += (b & 127) * 2 ** shift;
      if (b < 128) return n;
    }
    invalid();
  }
  value() {
    const size = this.number();
    if (size > this.bytes.length - this.offset) invalid();
    const result = this.bytes.subarray(this.offset, this.offset + size);
    this.offset += size;
    return result;
  }
  section() {
    const fields = new Map();
    for (let type = this.number(); type; type = this.number()) {
      if (fields.has(type)) invalid();
      fields.set(type, this.value());
    }
    return fields;
  }
}

function stringsOfId(bytes) {
  if (bytes?.[0] !== 3) invalid();
  const permissions = new Set();
  const id = new Reader(bytes.subarray(1));
  while (!id.done) {
    const field = id.number();
    if ((field & 7) !== 2) invalid();
    const value = id.value();
    if (field !== 26) continue;
    const op = new Reader(value);
    let entity;
    const actions = [];
    while (!op.done) {
      const tag = op.number();
      if ((tag & 7) !== 2) invalid();
      const entry = text.decode(op.value());
      if (tag === 10) entity = entry;
      if (tag === 18) actions.push(entry);
    }
    if (!entity || !actions.length) invalid();
    for (const action of actions) permissions.add(entity + ':' + action);
  }
  return [...permissions];
}

export function readMacaroon(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > 131072) invalid();
  try {
    const bytes = /^[a-f\d]+$/i.test(encoded) ? hexBytes(encoded) : fromBase64(encoded);
    const r = new Reader(bytes);
    if (r.number() !== 2) invalid();
    const permissions = stringsOfId(r.section().get(2));
    const caveats = { account: false, ipBound: false };
    let expiresAt = null;
    for (let fields = r.section(); fields.size; fields = r.section()) {
      if (!fields.has(2) || fields.has(4)) invalid();
      const caveat = text.decode(fields.get(2));
      if (caveat.startsWith('time-before ')) {
        const deadline = Date.parse(caveat.slice(12));
        if (!Number.isFinite(deadline)) invalid();
        expiresAt = expiresAt === null ? deadline : Math.min(deadline, expiresAt);
      }
      if (/^ipaddr(?:range)? /.test(caveat)) caveats.ipBound = true;
      if (/^lnd-custom account(?: |$)/.test(caveat)) caveats.account = true;
    }
    if (r.number() !== 6 || r.value().length !== 32 || !r.done) invalid();
    return { macaroon: bytesHex(bytes), permissions, caveats, expiresAt };
  } catch {
    invalid();
  }
}

/** What a key allows, as the lines setup and Settings show it. */
export function lndAccessLines(permissions) {
  const access = lndAccess(permissions);
  return [
    ['see', 'See balance and history'], ['receive', 'Receive payments'],
    ['send', 'Send payments'], ['manage', 'Manage the node'],
  ].map(([key, label]) => ({ key, label, answer: access[key] ? 'Yes' : 'No' }));
}

export function lndAccess(permissions = []) {
  const grants = Array.isArray(permissions) ? permissions.filter((p) => typeof p === 'string') : [];
  const has = (rule) => grants.includes(rule);
  return {
    see: has('offchain:read'),
    balance: has('offchain:read'),
    history: has('offchain:read'),
    lookup: has('invoices:read'),
    receive: has('invoices:read') && has('invoices:write'),
    // Paying needs offchain:write, finding out how a payment ended needs offchain:read.
    // A key that can pay but never check would leave a lost answer unresolved for good.
    send: has('offchain:write') && has('offchain:read'),
    manage: grants.some(
      (p) =>
        p === 'macaroon:generate' || p.startsWith('uri:') ||
        (p.endsWith(':write') && !['offchain:write', 'invoices:write'].includes(p)),
    ),
  };
}
