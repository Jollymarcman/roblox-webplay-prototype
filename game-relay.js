import { WebSocketServer, WebSocket } from 'ws';

const maxConnections = 8;
const maxFrame = 64 * 1024;
const maxBuffered = 2 * 1024 * 1024;
const hostnamePattern = /^[a-f0-9]{32}-[a-f0-9]{8}-[a-f0-9]{4}\.[a-f0-9]{8}\.qdmux\.roblox\.com$/i;

export function validateGameTarget(raw, hashes) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Invalid game route'); }
  if (url.protocol !== 'https:' || !hostnamePattern.test(url.hostname) || url.pathname !== '/wt' || url.username || url.password || url.hash) throw new Error('Unsupported game route');
  if (url.port && (!/^\d+$/.test(url.port) || Number(url.port) < 1 || Number(url.port) > 65535)) throw new Error('Invalid game port');
  if (url.search.length > 1024 || [...url.searchParams.keys()].some(key => !['X-Rbx-Capabilities', 'X-Rbx-Close-Reason'].includes(key))) throw new Error('Invalid game query');
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 4) throw new Error('Missing game certificate hash');
  const serverCertificateHashes = hashes.map(value => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Invalid game certificate hash');
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length !== 32) throw new Error('Invalid game certificate hash');
    return { algorithm: 'sha-256', value: bytes };
  });
  return { url: url.href, serverCertificateHashes };
}

function frame(kind, id = 0, bytes = Buffer.alloc(0)) {
  const head = Buffer.alloc(kind === 1 ? 1 : 5);
  head[0] = kind;
  if (kind !== 1) head.writeUInt32LE(id, 1);
  return Buffer.concat([head, bytes]);
}

export function attachGameRelay(server, sessionProxy, publicOrigin, transportFactory = async (url, options) => {
  const { WebTransport, quicheLoaded } = await import('@fails-components/webtransport');
  await quicheLoaded;
  return new WebTransport(url, { ...options, requireUnreliable: true, quicConnectTimeout: 12000, webTransportConnectTimeout: 12000 });
}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxFrame, perMessageDeflate: false });
  let active = 0;
  server.on('upgrade', (req, socket, head) => {
    const origin = publicOrigin || `http://127.0.0.1:${req.socket.localPort}`;
    let path;
    try { path = new URL(req.url, origin).pathname; } catch { path = ''; }
    if (path !== '/api/game-ws' || req.headers.origin !== origin || !sessionProxy.hasValidatedSession?.(req) || active >= maxConnections) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });
  wss.on('connection', ws => {
    active++;
    let transport = null;
    let started = false;
    let closed = false;
    let datagramWriter = null;
    const outgoing = new Map();
    const send = data => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount >= maxBuffered) { ws.close(1013); return; }
      ws.send(data);
    };
    const fail = () => { if (ws.readyState === WebSocket.OPEN) send(JSON.stringify({ type: 'error', reason: 'Game transport failed' })); ws.close(1011); };
    async function incomingStreams() {
      const reader = transport.incomingUnidirectionalStreams.getReader();
      let id = 1;
      try {
        for (;;) {
          const { value: stream, done } = await reader.read();
          if (done || closed) return;
          const streamId = id++;
          send(frame(2, streamId));
          void (async () => {
            try {
              const chunks = stream.getReader();
              for (;;) {
                const { value, done } = await chunks.read();
                if (done || closed) break;
                const bytes = Buffer.from(value);
                for (let offset = 0; offset < bytes.length; offset += maxFrame - 5) send(frame(3, streamId, bytes.subarray(offset, offset + maxFrame - 5)));
              }
              send(frame(4, streamId));
            } catch { fail(); }
          })();
        }
      } catch { if (!closed) fail(); }
    }
    async function incomingDatagrams() {
      try {
        const reader = transport.datagrams.readable.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done || closed) return;
          send(frame(1, 0, Buffer.from(value)));
        }
      } catch { if (!closed) fail(); }
    }
    async function open(message) {
      const route = validateGameTarget(message.url, message.hashes);
      transport = await transportFactory(route.url, { serverCertificateHashes: route.serverCertificateHashes });
      await transport.ready;
      if (closed) { transport.close(); return; }
      datagramWriter = transport.datagrams.writable.getWriter();
      send(JSON.stringify({ type: 'ready', maxDatagramSize: Math.min(transport.datagrams.maxDatagramSize || 1200, maxFrame - 1) }));
      void incomingDatagrams();
      void incomingStreams();
      transport.closed.then(() => { if (!closed) ws.close(1000); }, () => { if (!closed) fail(); });
    }
    ws.on('message', (data, binary) => {
      if (!started) {
        if (binary || data.length > 2048) { fail(); return; }
        started = true;
        try { void open(JSON.parse(data.toString())).catch(fail); } catch { fail(); }
        return;
      }
      if (!binary || !transport || !datagramWriter) { fail(); return; }
      const bytes = Buffer.from(data);
      const kind = bytes[0];
      if (kind === 1) { void datagramWriter.write(bytes.subarray(1)).catch(fail); return; }
      if (bytes.length < 5) { fail(); return; }
      const id = bytes.readUInt32LE(1);
      if (kind === 5) {
        if (outgoing.has(id) || outgoing.size >= 32) { fail(); return; }
        outgoing.set(id, { chain: transport.createUnidirectionalStream().then(stream => stream.getWriter()) });
        return;
      }
      const state = outgoing.get(id);
      if (!state) { fail(); return; }
      if (kind === 6) state.chain = state.chain.then(writer => writer.write(bytes.subarray(5)).then(() => writer));
      else if (kind === 7) { state.chain = state.chain.then(writer => writer.close()); outgoing.delete(id); }
      else { fail(); return; }
      void state.chain.catch(fail);
    });
    ws.on('close', () => {
      closed = true; active--;
      try { transport?.close({ closeCode: 0, reason: '' }); } catch { /* already closed */ }
    });
    ws.on('error', () => { /* close event cleans up */ });
  });
  return wss;
}
