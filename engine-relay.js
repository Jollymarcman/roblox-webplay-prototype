import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const prefix = '/api/engine-file/';
const maxBytes = 160 * 1024 * 1024;
const allowedFile = /^[A-Za-z0-9_@ .()+-]+(?:\/[A-Za-z0-9_@ .()+-]+)*$/;

export function engineFileTarget(pathname) {
  if (!pathname.startsWith(prefix)) return null;
  let relative;
  try { relative = decodeURIComponent(pathname.slice(prefix.length)); }
  catch { return false; }
  const match = /^version-([a-f0-9]{16})-RobloxWebClient\/(.+)$/.exec(relative);
  if (!match || !allowedFile.test(match[2]) || match[2].split('/').some(part => part === '.' || part === '..')) return false;
  return `https://setup.rbxcdn.com/webclient/version-${match[1]}-RobloxWebClient/${match[2].split('/').map(encodeURIComponent).join('/')}`;
}

export function createEngineRelay(fetchImpl = fetch, hasSession = () => false) {
  let active = 0;
  return async function relay(req, res, url) {
    const target = engineFileTarget(url.pathname);
    if (target === null) return false;
    if (target === false || url.search || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end('Unsupported engine file');
      return true;
    }
    if (!hasSession(req)) { res.writeHead(401).end('Disposable alt session required'); return true; }
    if (active >= 4) { res.writeHead(503).end('Engine relay busy'); return true; }
    active++;
    try {
      const headers = { 'Accept-Encoding': 'identity' };
      if (typeof req.headers.range === 'string' && /^bytes=\d+-\d*$/.test(req.headers.range)) headers.Range = req.headers.range;
      const upstream = await fetchImpl(target, { method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(120000) });
      if (![200, 206, 304, 416].includes(upstream.status)) {
        await upstream.body?.cancel();
        res.writeHead(502).end(`Roblox CDN HTTP ${upstream.status}`);
        return true;
      }
      const length = Number(upstream.headers.get('content-length'));
      if (Number.isFinite(length) && length > maxBytes) {
        await upstream.body?.cancel();
        res.writeHead(502).end('Engine file exceeds relay limit');
        return true;
      }
      const resultHeaders = {
        'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400',
        'Cross-Origin-Resource-Policy': 'same-origin'
      };
      const encoded = upstream.headers.get('content-encoding') && upstream.headers.get('content-encoding') !== 'identity';
      for (const name of ['content-range', 'accept-ranges', 'etag', 'last-modified', ...(encoded ? [] : ['content-length'])]) {
        const value = upstream.headers.get(name);
        if (value) resultHeaders[name] = value;
      }
      if (target.endsWith('/WasmPlayer.js') && upstream.status === 200 && req.method === 'GET') {
        const source = await upstream.text();
        const marker = 'e=="stub.js"&&Se==t';
        if (source.length > 1024 * 1024 || source.split(marker).length !== 2) {
          res.writeHead(502).end('Unsupported Roblox worker loader version');
          return true;
        }
        const patched = source.replace(marker, 'e=="stub.js"&&!1');
        delete resultHeaders['content-length'];
        delete resultHeaders.etag;
        res.writeHead(200, resultHeaders).end(patched);
        return true;
      }
      res.writeHead(upstream.status, resultHeaders);
      if (req.method === 'HEAD' || !upstream.body) { await upstream.body?.cancel(); res.end(); return true; }
      let count = 0;
      const limit = new Transform({ transform(chunk, _encoding, callback) {
        count += chunk.length;
        callback(count > maxBytes ? new Error('Engine relay limit exceeded') : null, chunk);
      } });
      await pipeline(Readable.fromWeb(upstream.body), limit, res);
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end('Roblox CDN request failed');
    } finally { active--; }
    return true;
  };
}
