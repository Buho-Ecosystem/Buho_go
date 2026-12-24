// Fixed messages keep arbitrary node errors out of connection screens, payment
// errors and support reports. One table, read by both.
const NODE_PROBLEMS = Object.freeze({
  NODE_CERT_CHANGED: 'Your node looks different',
  NODE_TLS_ERROR: "This phone does not trust your node's certificate",
  NODE_ADDRESS_REFUSED: "This iPhone does not accept your node's own certificate at this address. Use the node's IP address or its .local name.",
  NODE_HTTPS_ONLY: 'Use an https address for your node',
  NODE_PORT_MISMATCH: 'The address and the port field name different ports',
  NODE_RPC_ERROR: 'Your node sent an answer BuhoGO cannot read',
  NODE_INVALID_RESPONSE: 'Your node sent an answer BuhoGO cannot read',
  NODE_INVALID_CHANNELS: 'Your node sent an answer BuhoGO cannot read',
  NODE_INVALID_HISTORY: 'Your node sent an answer BuhoGO cannot read',
  NODE_INVALID_HASH: 'Your node sent an answer BuhoGO cannot read',
  NODE_INVALID_INTEGER: 'Your node sent an answer BuhoGO cannot read',
  NODE_AMOUNT_OUT_OF_RANGE: 'Your node sent an answer BuhoGO cannot read',
  NODE_REDIRECT: 'Your node sent an answer BuhoGO cannot read',
  NODE_RESPONSE_TOO_LARGE: 'Your node sent an answer BuhoGO cannot read',
  NODE_SECRET_WRITE_FAILED: 'This phone could not open its secure storage. Try again.',
  NODE_SECRET_UNAVAILABLE: 'This phone could not open its secure storage. Try again.',
  NODE_ACCESS_DENIED: 'Connect your key again',
  NODE_RECONNECT: 'Connect your key again',
  NODE_SECRET_UNREADABLE: 'Connect your key again',
  NODE_KEY_EXPIRED: 'This key has expired',
  NODE_METHOD_DENIED: 'This key does not allow that action',
  NODE_BUSY: 'Wait for the current payment or key change',
  NODE_NOT_READY: 'Your node is getting ready',
  NODE_UPDATE_REQUIRED: 'Update your node to LND 0.20 or later',
  NODE_INSUFFICIENT_ACCESS: 'This key is not enough',
  NODE_ONION_UNSUPPORTED: 'Use a local or VPN address for this node',
  NODE_DIFFERENT_NODE: 'Use a code from the same node',
  NODE_INVALID_AMOUNT: 'The amount does not match the invoice.',
  NODE_INVALID_INVOICE: 'Check the payment request.',
  NODE_INVALID_ARGUMENT: 'Check the connection code or node details',
  NODE_INVALID_CONNECTION: 'Check the connection code or node details',
  NODE_INVALID_TRUST: 'Check the connection code or node details',
  NODE_INVALID_BASE64: 'Check the connection code or node details',
  NODE_INVALID_MACAROON: 'Check the connection code or node details',
});

/** The line for a node problem this app names, or null for any other error. */
export function lndProblem(error) {
  const code = error?.code || error?.message || error;
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(NODE_PROBLEMS, code) ? NODE_PROBLEMS[code] : null;
}

/** The line for a node connection: an unnamed failure is one of reach. */
export function lndAttention(error) {
  if ((error?.code || error?.message || error) === 'WALLET_ALREADY_CONNECTED') return 'This node is already connected';
  return lndProblem(error) || 'Your node is not reachable';
}
