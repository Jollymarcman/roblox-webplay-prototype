// Route only known WebClient game joins to this loopback server.
(() => {
  const scope = globalThis;
  const allowed = new Set(['/v1/join-game', '/v1/join-game-instance', '/v1/join-reserved-game', '/v1/join-private-game']);
  const proto = scope.XMLHttpRequest?.prototype;
  if (!proto) return;
  const nativeOpen = proto.open;
  const nativeSend = proto.send;
  const routed = new WeakMap();
  proto.open = function(method, url, ...rest) {
    let path = null;
    try {
      const target = new URL(String(url), scope.location.href);
      if (String(method).toUpperCase() === 'POST' && target.origin === 'https://gamejoin.roblox.com' && allowed.has(target.pathname)) path = target.pathname;
    } catch { /* native open will report malformed URLs */ }
    if (!path) return nativeOpen.call(this, method, url, ...rest);
    routed.set(this, path);
    return nativeOpen.call(this, method, `${scope.location.origin}/api/join${path}`, ...rest);
  };
  proto.send = function(body) {
    const path = routed.get(this);
    if (path) this.addEventListener('loadend', () => {
      const message = `Local join proxy ${path}: HTTP ${this.status || 'network error'}`;
      console.warn(`[join-proxy] ${message}`);
      if (typeof CustomEvent === 'function') scope.dispatchEvent(new CustomEvent('probe-network', { detail: message }));
    }, { once: true });
    return nativeSend.call(this, body);
  };
})();
