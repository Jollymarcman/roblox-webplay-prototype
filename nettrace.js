// Logs only host/path/status. Never records query strings, headers, or bodies.
(() => {
  const scope = globalThis;
  const allowed = new Set(['gamejoin.roblox.com', 'users.roblox.com', 'locale.roblox.com', 'economy.roblox.com', 'apis.roblox.com', 'assetdelivery.roblox.com', 'contentstore.roblox.com', 'assetgame.roblox.com']);
  const workerChannel = !scope.document && typeof BroadcastChannel === 'function' ? new BroadcastChannel('webplay-network') : null;
  function label(raw) {
    try {
      const url = new URL(String(raw?.url || raw), scope.location.href);
      if (url.hostname.endsWith('.rbxcdn.com')) return url.hostname;
      if (!allowed.has(url.hostname)) return null;
      return `${url.hostname}${url.pathname}`;
    } catch { return null; }
  }
  function isObservedUpload(method, raw) {
    if (String(method).toUpperCase() !== 'POST') return false;
    try {
      const url = new URL(String(raw?.url || raw), scope.location.href);
      return url.origin === 'https://apis.roblox.com' &&
        (url.pathname === '/experience-signals-public/v1/events/single' || url.pathname === '/rm3-evidence-filter/v1/upload-screenshot');
    } catch { return false; }
  }
  function emit(method, target, status) {
    if (!target || (status >= 200 && status < 400 && !target.startsWith('gamejoin.roblox.com'))) return;
    const message = `Network ${method} ${target}: HTTP ${status || 'blocked/network error'}`;
    console.warn(`[probe-net] ${message}`);
    workerChannel?.postMessage(message);
    if (typeof CustomEvent === 'function') scope.dispatchEvent(new CustomEvent('probe-network', { detail: message }));
  }
  const nativeFetch = scope.fetch;
  scope.fetch = function(input, init) {
    const target = label(input);
    const method = String(init?.method || input?.method || 'GET').toUpperCase();
    if (isObservedUpload(method, input)) return Promise.resolve(new Response(null, { status: 204 }));
    return nativeFetch.apply(this, arguments).then(
      response => { emit(method, target, response.status); return response; },
      error => { emit(method, target, 0); throw error; }
    );
  };
  const proto = scope.XMLHttpRequest?.prototype;
  if (!proto) return;
  const nativeOpen = proto.open;
  const nativeSend = proto.send;
  const requests = new WeakMap();
  proto.open = function(method, url, ...rest) {
    if (isObservedUpload(method, url)) url = `${scope.location.origin}/api/proxy/discard`;
    requests.set(this, { method: String(method).toUpperCase(), target: label(url) });
    return nativeOpen.call(this, method, url, ...rest);
  };
  proto.send = function(body) {
    const request = requests.get(this);
    if (request) this.addEventListener('loadend', () => emit(request.method, request.target, this.status), { once: true });
    return nativeSend.call(this, body);
  };
})();
