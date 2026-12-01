// Opt-in WebTransport shape used by WebClient.js. Browser traffic goes only to this site's WebSocket.
(() => {
  const scope = globalThis;
  if (scope.__webPlayGameTransportInstalled) return;
  scope.__webPlayGameTransportInstalled = true;
  const endpoint = `${scope.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${scope.location.host}/api/game-ws`;
  function frame(kind, id = 0, data = new Uint8Array()) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const head = kind === 1 ? 1 : 5;
    const out = new Uint8Array(head + bytes.length);
    const view = new DataView(out.buffer);
    out[0] = kind;
    if (head === 5) view.setUint32(1, id, true);
    out.set(bytes, head);
    return out;
  }
  class RelayedWebTransport {
    constructor(url, options = {}) {
      this.socket = new WebSocket(endpoint);
      this.socket.binaryType = 'arraybuffer';
      this.streams = new Map();
      this.nextId = 1;
      this.state = 'connecting';
      this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
      this.closed = new Promise((resolve, reject) => { this.resolveClosed = resolve; this.rejectClosed = reject; });
      this.closed.catch(() => {});
      this.datagrams = {
        maxDatagramSize: 1200,
        readable: new ReadableStream({ start: controller => { this.datagramController = controller; } }),
        writable: new WritableStream({ write: async bytes => { await this.ready; this.socket.send(frame(1, 0, bytes)); } })
      };
      this.incomingUnidirectionalStreams = new ReadableStream({ start: controller => { this.incomingController = controller; } });
      this.socket.addEventListener('open', () => {
        const hashes = (options.serverCertificateHashes || []).map(hash => {
          if (hash.algorithm !== 'sha-256') throw new Error('Unsupported certificate hash');
          const bytes = new Uint8Array(hash.value);
          return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        });
        this.socket.send(JSON.stringify({ url: String(url), hashes }));
      });
      this.socket.addEventListener('message', event => {
        if (typeof event.data === 'string') {
          let message;
          try { message = JSON.parse(event.data); } catch { return; }
          if (message.type === 'ready' && this.state === 'connecting') {
            this.state = 'ready';
            this.datagrams.maxDatagramSize = Math.max(1, Number(message.maxDatagramSize) || 1200);
            this.resolveReady();
          } else if (message.type === 'error') this.fail(new Error(message.reason || 'Game relay failed'));
          return;
        }
        const bytes = new Uint8Array(event.data);
        const kind = bytes[0];
        if (kind === 1) { this.datagramController.enqueue(bytes.subarray(1)); return; }
        if (bytes.length < 5) return;
        const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1, true);
        if (kind === 2) {
          let controller;
          const stream = new ReadableStream({ start: value => { controller = value; } });
          this.streams.set(id, controller);
          this.incomingController.enqueue(stream);
        } else if (kind === 3) this.streams.get(id)?.enqueue(bytes.subarray(5));
        else if (kind === 4) { this.streams.get(id)?.close(); this.streams.delete(id); }
      });
      this.socket.addEventListener('error', () => this.fail(new Error('Render game WebSocket failed')));
      this.socket.addEventListener('close', () => {
        if (this.state === 'connecting') this.fail(new Error('Render game WebSocket closed before connecting'));
        else if (this.state === 'ready') { this.state = 'closed'; this.resolveClosed({ closeCode: 0, reason: '' }); }
        for (const controller of this.streams.values()) { try { controller.close(); } catch { /* closed */ } }
        this.streams.clear();
        try { this.datagramController.close(); } catch { /* closed */ }
        try { this.incomingController.close(); } catch { /* closed */ }
      });
    }
    fail(error) {
      if (this.state === 'closed') return;
      if (this.state === 'connecting') this.rejectReady(error);
      this.state = 'closed';
      this.rejectClosed(error);
      this.socket.close();
    }
    async createUnidirectionalStream() {
      await this.ready;
      const id = this.nextId++;
      this.socket.send(frame(5, id));
      return new WritableStream({
        write: bytes => this.socket.send(frame(6, id, bytes)),
        close: () => this.socket.send(frame(7, id)),
        abort: () => this.socket.send(frame(7, id))
      });
    }
    close(info = {}) {
      if (this.state === 'connecting') this.fail(new Error('Game transport closed'));
      else if (this.state === 'ready') { this.state = 'closed'; this.resolveClosed({ closeCode: info.closeCode || 0, reason: info.reason || '' }); this.socket.close(); }
    }
  }
  scope.WebTransport = RelayedWebTransport;
})();
