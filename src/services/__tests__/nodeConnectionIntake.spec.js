import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offerNodeConnection, takeNodeConnection } from '../nodeConnectionIntake.js';

test("a node's connection code goes to its setup page, handed over once and never in the route", () => {
  const pushes = [];
  const router = { push(to) { pushes.push(to); return Promise.resolve(); } };
  const code = 'lndconnect://node.home:8080?macaroon=AgED';
  assert.equal(offerNodeConnection(`  ${code} `, router), true);
  assert.deepEqual(pushes, ['/lnd-setup']);
  assert.equal(takeNodeConnection(), code);
  assert.equal(takeNodeConnection(), '', 'only once');
  for (const other of ['lightning:lnbc1', 'maria@mybuho.de', '', null]) assert.equal(offerNodeConnection(other, router), false);
  assert.equal(pushes.length, 1);
});
