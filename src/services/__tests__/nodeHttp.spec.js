import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Capacitor } from '@capacitor/core';

const plugin = (name, methods) => ({ name, methods: methods.map(name => ({ name, rtype: 'promise' })) });
Capacitor.PluginHeaders = [plugin('NodeHttp', ['request', 'peekCertificate']), plugin('NodeSecrets', ['set', 'get', 'remove'])];
const { nodeRequest, peekCertificate, setNodeSecret, getNodeSecret, removeNodeSecret } = await import('../nodeHttp.js');
const options = { url: 'https://node.internal:8080/v1/state', trust: { mode: 'system' } };

function native(t, answer = {}) {
  const calls = [];
  t.mock.method(Capacitor, 'isNativePlatform', () => true);
  t.mock.method(Capacitor, 'nativePromise', (api, method, args) => {
    calls.push({ api, method, args });
    return answer;
  });
  return calls;
}
Capacitor.nativePromise ??= () => { throw new Error('unexpected bridge call'); };

test('all node operations refuse web use before handling a credential', async () => {
  for (const action of [() => nodeRequest(options), () => peekCertificate({host:'localhost',port:8080}),
    () => setNodeSecret('wallet', 'aa'), () => getNodeSecret('wallet'), () => removeNodeSecret('wallet')]) {
    await assert.rejects(action, {code:'NODE_NATIVE_ONLY'});
  }
});

test('rejects invalid endpoints, trust modes, credential placement, headers and methods before calling native', async t => {
  const calls = native(t);
  for (const input of [
    {url:'http://localhost:8080'}, {url:'https://key@node'}, {url:'https://node/a#secret'},
    {url:'https://hidden.ONION./'}, {url:'https://node/?%6dacaroon=aa'}, {url:'https://node\\@host/path'},
    {trust:{mode:'pin'}}, {trust:{mode:'pin',sha256:'AA'}}, {trust:{mode:'ignore'}},
    {method:'PUT'}, {method:'GET',body:'{}'}, {timeoutMs:0}, {headers:{Host:'other'}},
    {headers:{'Grpc-Metadata-macaroon':'not hex'}}, {headers:{Accept:'application/json\r\nX: value'}},
  ]) await assert.rejects(nodeRequest({ ...options, ...input }), {code:'NODE_INVALID_ARGUMENT'});
  assert.equal(calls.length, 0);
});

test('sends one native request with explicit trust, timeout and body and preserves the HTTP status', async t => {
  const response = { status:409, headers:{}, body:'{}' };
  const calls = native(t, response);
  const input = { ...options, trust:{mode:'pin',sha256:'AB'.repeat(32)}, method:'POST', body:'{}',
    timeoutMs:75000, headers:{'Grpc-Metadata-macaroon':'aa'} };
  assert.deepEqual(await nodeRequest(input), response);
  assert.deepEqual(calls, [{api:'NodeHttp',method:'request',args:{...input,trust:{mode:'pin',sha256:'ab'.repeat(32)},headers:{'grpc-metadata-macaroon':'aa'}}}]);
});

test('certificate discovery accepts a host and port and passes no credentials', async t => {
  const calls = native(t);
  for (const host of ['https://node', 'user@node', 'hidden.onion', 'node/path', 'node?key=a']) {
    await assert.rejects(peekCertificate({host,port:8080}), /NODE_INVALID_ARGUMENT/);
  }
  await assert.rejects(peekCertificate({host:'node',port:65536}), /NODE_INVALID_ARGUMENT/);
  await peekCertificate({host:'[::1]',port:8080,headers:{'grpc-metadata-macaroon':'aa'}});
  assert.deepEqual(calls, [{api:'NodeHttp',method:'peekCertificate',args:{host:'::1',port:8080}}]);
});

test('secret access uses the wallet id and distinguishes missing keys from unreadable values', async t => {
  const calls = native(t, {value:null});
  await assert.rejects(setNodeSecret('wallet', 'x'), /NODE_INVALID_ARGUMENT/);
  await assert.rejects(getNodeSecret('../wallet'), /NODE_INVALID_ARGUMENT/);
  await setNodeSecret('wallet-1', '00aa');
  assert.equal(await getNodeSecret('wallet-1'), null);
  await removeNodeSecret('wallet-1');
  assert.deepEqual(calls.map(c => [c.api,c.method,c.args]), [
    ['NodeSecrets','set',{id:'wallet-1',value:'00aa'}], ['NodeSecrets','get',{id:'wallet-1'}], ['NodeSecrets','remove',{id:'wallet-1'}]
  ]);
  Capacitor.nativePromise.mock.mockImplementation(() => ({ value:'corrupt' }));
  await assert.rejects(getNodeSecret('wallet-1'), /NODE_SECRET_UNREADABLE/);
});

test('native bridge argument and result logging is disabled in every build', () => {
  const config = JSON.parse(readFileSync(new URL('../../../src-capacitor/capacitor.config.json', import.meta.url)));
  assert.equal(config.loggingBehavior, 'none');
  assert.equal(config.plugins.CapacitorHttp.enabled, false);
});
