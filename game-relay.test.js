import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { attachGameRelay, validateGameTarget } from './game-relay.js';

const route = 'https://00112233445566778899aabbccddeeff-0a010203-01bb.0a000022.qdmux.roblox.com:443/wt?X-Rbx-Capabilities=abc';
const hash = Buffer.alloc(32, 7).toString('base64');
test('native HTTP/3 WebTransport library loads on this host', async () => {
  const native = await import('@fails-components/webtransport-transport-http3-quiche');
  assert.equal(typeof native.Http3WebTransportClient, 'function');
});
test('game relay accepts only Roblox qdmux WebTransport routes', () => {
  assert.equal(validateGameTarget(route, [hash]).serverCertificateHashes[0].value.length, 32);
  for (const target of [route.replace('qdmux.roblox.com', 'example.com'), 'https://evil.example/wt', route.replace('/wt', '/other'), route + '&next=https://evil.example']) {
    assert.throws(() => validateGameTarget(target, [hash]));
  }
  assert.throws(() => validateGameTarget(route, ['not-a-hash']));
});

test('WebSocket bridge transfers game datagrams and one-way streams', async () => {
  let datagramController;
  let incomingController;
  const received = [];
  const server = http.createServer((_req, res) => res.end('ok'));
  attachGameRelay(server, { hasValidatedSession: () => true }, null, async (url, options) => {
    assert.equal(url, new URL(route).href);
    assert.equal(options.serverCertificateHashes[0].value.length, 32);
    return {
      ready: Promise.resolve(), closed: new Promise(() => {}), close() {},
      datagrams: {
        maxDatagramSize: 1200,
        readable: new ReadableStream({ start: controller => { datagramController = controller; } }),
        writable: new WritableStream({ write: bytes => received.push(['datagram', Buffer.from(bytes).toString()]) })
      },
      incomingUnidirectionalStreams: new ReadableStream({ start: controller => { incomingController = controller; } }),
      createUnidirectionalStream: async () => new WritableStream({
        write: bytes => received.push(['stream', Buffer.from(bytes).toString()]),
        close: () => received.push(['fin'])
      })
    };
  });
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/game-ws`, { headers: { Origin: origin } });
  try {
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({ url: route, hashes: [hash] }));
    const ready = await new Promise(resolve => ws.once('message', data => resolve(JSON.parse(data.toString()))));
    assert.equal(ready.type, 'ready');
    ws.send(Buffer.from([1, 65]));
    const open = Buffer.alloc(5); open[0] = 5; open.writeUInt32LE(3, 1); ws.send(open);
    const write = Buffer.alloc(6); write[0] = 6; write.writeUInt32LE(3, 1); write[5] = 66; ws.send(write);
    const fin = Buffer.alloc(5); fin[0] = 7; fin.writeUInt32LE(3, 1); ws.send(fin);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(received, [['datagram', 'A'], ['stream', 'B'], ['fin']]);
    const next = new Promise(resolve => ws.once('message', data => resolve(Buffer.from(data))));
    datagramController.enqueue(Uint8Array.of(67));
    assert.deepEqual([...await next], [1, 67]);
    const messages = [];
    const onMessage = data => messages.push(Buffer.from(data));
    ws.on('message', onMessage);
    incomingController.enqueue(new ReadableStream({ start(controller) { controller.enqueue(Uint8Array.of(68)); controller.close(); } }));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual(messages.map(item => item[0]), [2, 3, 4]);
    ws.off('message', onMessage);
  } finally {
    ws.close();
    await new Promise(resolve => ws.once('close', resolve));
    server.close();
  }
});

test('game WebSocket rejects a session Roblox has not validated', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  attachGameRelay(server, { hasValidatedSession: () => false }, null, async () => { throw new Error('should not connect'); });
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/game-ws`, { headers: { Origin: origin } });
  ws.on('error', () => {});
  try {
    const response = await new Promise(resolve => ws.once('unexpected-response', (_request, reply) => resolve(reply)));
    assert.equal(response.statusCode, 403);
    response.destroy();
  } finally { server.closeAllConnections(); server.close(); }
});
