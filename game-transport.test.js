import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('browser shim sends game frames to this site and keeps Roblox route inside the bridge', async () => {
  class FakeSocket {
    constructor(url) { this.url = url; this.sent = []; this.events = new Map(); FakeSocket.instance = this; }
    addEventListener(name, handler) { this.events.set(name, handler); }
    emit(name, data) { this.events.get(name)?.({ data }); }
    send(data) { this.sent.push(data); }
    close() { this.emit('close'); }
  }
  const scope = { location: { protocol: 'https:', host: 'webplay.example.com' }, WebSocket: FakeSocket,
    ReadableStream, WritableStream, Uint8Array, DataView, btoa, console };
  scope.globalThis = scope;
  vm.runInNewContext(readFileSync(new URL('./game-transport.js', import.meta.url), 'utf8'), scope);
  const transport = new scope.WebTransport('https://game.qdmux.roblox.com/wt', { serverCertificateHashes: [{ algorithm: 'sha-256', value: Uint8Array.from({ length: 32 }, () => 7) }] });
  assert.equal(FakeSocket.instance.url, 'wss://webplay.example.com/api/game-ws');
  FakeSocket.instance.emit('open');
  const opening = JSON.parse(FakeSocket.instance.sent[0]);
  assert.equal(opening.url, 'https://game.qdmux.roblox.com/wt');
  assert.equal(opening.hashes.length, 1);
  FakeSocket.instance.emit('message', JSON.stringify({ type: 'ready', maxDatagramSize: 1200 }));
  await transport.ready;
  const writer = transport.datagrams.writable.getWriter();
  await writer.write(Uint8Array.of(65));
  assert.deepEqual([...FakeSocket.instance.sent[1]], [1, 65]);
  const stream = await transport.createUnidirectionalStream();
  const streamWriter = stream.getWriter();
  await streamWriter.write(Uint8Array.of(66));
  await streamWriter.close();
  assert.deepEqual(FakeSocket.instance.sent.slice(2).map(item => item[0]), [5, 6, 7]);
  transport.close();
});

test('worker stub permits a local relayed engine and installs the opt-in game shim', () => {
  const imports = [];
  const location = { href: 'https://webplay.example.com/stub.js?relayGame=1&src=https%3A%2F%2Fwebplay.example.com%2Fapi%2Fengine-file%2Fversion-1ef59424f70d4932-RobloxWebClient%2FWebClient.js', origin: 'https://webplay.example.com' };
  vm.runInNewContext(readFileSync(new URL('./stub.js', import.meta.url), 'utf8'), { location, URL, importScripts: (...urls) => imports.push(...urls) });
  assert.equal(imports[3], '/game-transport.js');
  assert.equal(imports[4], 'https://webplay.example.com/api/engine-file/version-1ef59424f70d4932-RobloxWebClient/WebClient.js');
});
