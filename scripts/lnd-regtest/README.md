# LND regtest

From the repository root, run `npm run test:lnd-regtest` with Docker Compose available. It starts Bitcoin Core and two pinned LND releases on a private Compose network. Only the two REST ports are published, on loopback. The preparation step funds both wallets and opens a channel from each node. A second run reuses that chain.

The checks compare the decoded grants with each node's own macaroon inspection, connect with restricted credentials, create and settle invoices in both directions, verify the settlement preimages, track a known and missing send, and page transaction history. The test transport uses local certificate trust and checks the leaf fingerprint. Native transport and device storage are also exercised on the mobile builds.

To connect from the Android emulator or iPhone simulator, run `node scripts/lnd-regtest/codes.mjs` locally. Its output contains short-lived credentials for these regtest wallets. The ordinary test run only prints the test results.

Use `docker compose -f scripts/lnd-regtest/compose.yaml stop` to stop the kit and keep the chain.
