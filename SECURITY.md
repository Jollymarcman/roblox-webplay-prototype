# Security and access

This is an experimental prototype. Use a disposable Roblox alt account and a browser profile that has never accessed your main account.

- On a hosted deployment, the Roblox cookie travels over HTTPS to the operator's server and remains in its process memory for up to 60 minutes idle. The browser stores only an opaque `Secure`, `HttpOnly`, `SameSite=Strict` cookie scoped to `/api`. The operator and infrastructure provider can access the Roblox credential. This is a change from the original loopback-only trust model.
- On a local deployment, the server binds to `127.0.0.1` by default and uses the same in-memory session design. Stopping the process erases all sessions.
- The Roblox cookie is sent from the server to Roblox's authenticated-user check, fixed game-join paths, one private-playtester read, and fixed friends actions/read paths. Public search, chart, thumbnails, username lookup, and asset-batch routes do not receive it.
- The proxy rejects arbitrary upstream URLs and limits request/response sizes on gameplay content routes. Session-changing requests require the configured exact site origin. Hosted deployments must use HTTPS and set `PUBLIC_ORIGIN` if the public URL differs from Render's default hostname.
- The Pages site remains static and has no cookie form, gameplay client, analytics, or telemetry.
- By default the WebClient engine loads from Roblox's CDN at runtime. The optional engine relay streams CDN files through the site after a local alt session is created. The optional game bridge accepts WebSockets only from the exact site origin after Roblox has validated that alt session. It forwards only strictly shaped `*.qdmux.roblox.com` WebTransport routes and certificate hashes; the Roblox cookie is not sent over the game WebSocket.
- Known event and screenshot upload paths are blocked locally, but other engine traffic may exist. A complete no-telemetry guarantee for Roblox's proprietary engine has not been established. Some game HTTP requests may still go directly to Roblox even with both relay options selected.
- Roblox's website endpoints used for friends, search, and charts can change or be restricted. The browser join method is experimental and may carry account enforcement risk.

Never commit cookies, copied browser profiles, diagnostics containing secrets, or account data. Do not put a real session cookie in an issue report. Do not ask other people to provide a Roblox cookie without clearly explaining who operates the server and how that credential is handled.
