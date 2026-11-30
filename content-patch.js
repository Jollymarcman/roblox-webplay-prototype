// Route observed gameplay reads and asset requests. Drop observed event uploads locally.
(() => {
  const scope = globalThis;
  const routes = new Map([
    ['POST https://assetdelivery.roblox.com/v3/assets/batch', '/api/proxy/asset-batch'],
    ['POST https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles', '/api/proxy/profiles'],
    ['GET https://apis.roblox.com/developer-products/v1/developer-products/batch', '/api/proxy/developer-products'],
    ['POST https://apis.roblox.com/experience-signals-public/v1/events/single', '/api/proxy/discard'],
    ['POST https://apis.roblox.com/rm3-evidence-filter/v1/upload-screenshot', '/api/proxy/discard']
  ]);
  function rewrite(method, raw) {
    try {
      const url = new URL(String(raw), scope.location.href);
      const key = `${String(method).toUpperCase()} ${url.origin}${url.pathname}`;
      let route = routes.get(key);
      if (!route && String(method).toUpperCase() === 'GET' && url.origin === 'https://apis.roblox.com') {
        if (/^\/universes\/v1\/places\/[1-9]\d*\/universe$/.test(url.pathname) ||
            /^\/universes\/v1\/universes\/[1-9]\d*\/is-private-playtester$/.test(url.pathname)) {
          route = `/api/proxy${url.pathname}`;
        }
      }
      return route ? `${scope.location.origin}${route}${url.search}` : null;
    } catch { return null; }
  }
  const proto = scope.XMLHttpRequest?.prototype;
  if (proto) {
    const nativeOpen = proto.open;
    proto.open = function(method, url, ...rest) {
      return nativeOpen.call(this, method, rewrite(method, url) || url, ...rest);
    };
  }
  if (typeof scope.fetch === 'function') {
    const nativeFetch = scope.fetch;
    scope.fetch = function(input, init) {
      const replacement = rewrite(init?.method || input?.method || 'GET', input?.url || input);
      if (!replacement) return nativeFetch.apply(this, arguments);
      if (typeof scope.Request === 'function' && input instanceof scope.Request) {
        return nativeFetch.call(this, new scope.Request(replacement, input), init);
      }
      return nativeFetch.call(this, replacement, init);
    };
  }
})();
