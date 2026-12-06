// Fixed messages keep arbitrary node errors out of connection screens and support reports.
export function lndAttention(error) {
  const code = error?.code || error?.message || error;
  switch (code) {
    case 'NODE_CERT_CHANGED':
      return 'Your node looks different';
    case 'NODE_TLS_ERROR': return "This phone does not trust your node's certificate";
    case 'NODE_HTTPS_ONLY': return 'Use an https address for your node';
    case 'NODE_PORT_MISMATCH': return 'The address and the port field name different ports';
    case 'NODE_RPC_ERROR': case 'NODE_INVALID_RESPONSE': case 'NODE_INVALID_CHANNELS': case 'NODE_INVALID_HISTORY':
      return 'Your node sent an answer BuhoGO cannot read';
    case 'NODE_ACCESS_DENIED': case 'NODE_RECONNECT': case 'NODE_SECRET_UNREADABLE':
      return 'Connect your key again';
    case 'NODE_KEY_EXPIRED': return 'This key has expired';
    case 'NODE_METHOD_DENIED': return 'This key does not allow that action';
    case 'NODE_BUSY': return 'Wait for the current payment or key change';
    case 'NODE_NOT_READY': return 'Your node is getting ready';
    case 'NODE_UPDATE_REQUIRED': return 'Update your node to LND 0.20 or later';
    case 'NODE_INSUFFICIENT_ACCESS': return 'This key is not enough';
    case 'NODE_ONION_UNSUPPORTED': return 'Use a local or VPN address for this node';
    case 'NODE_DIFFERENT_NODE': return 'Use a code from the same node';
    case 'WALLET_ALREADY_CONNECTED': return 'This node is already connected';
    case 'NODE_INVALID_ARGUMENT': case 'NODE_INVALID_CONNECTION': case 'NODE_INVALID_TRUST':
    case 'NODE_INVALID_BASE64': case 'NODE_INVALID_MACAROON': return 'Check the connection code or node details';
    default: return 'Your node is not reachable';
  }
}
