# Security and access

This is an experimental local prototype. Use a disposable Roblox alt account and a browser profile that has never accessed your main account.

- The Node server listens on loopback (`127.0.0.1`) only. It keeps the alt's Roblox session cookie in process memory for up to 60 minutes idle. The browser stores only an opaque HttpOnly SameSite=Strict cookie scoped to `/api`.
- The alt cookie is sent to Roblox's authenticated-user check, fixed game-join paths, one private-playtester read, and fixed friends actions/read paths. Public search, chart, thumbnails, username lookup, and asset-batch routes do not receive the alt cookie.
- The proxy rejects arbitrary upstream URLs and limits request/response sizes on gameplay content routes. POSTs require the local origin. The browser never sends the alt cookie to GitHub or GitHub Pages.
- The Pages site is static and has **no cookie form, gameplay client, analytics, or telemetry**. It only contains project and startup information.
- The WebClient engine is loaded from Roblox's CDN at runtime. The known event and screenshot upload paths are blocked locally, but other engine traffic may exist. Review browser network traffic if you require a complete privacy guarantee.
- Roblox's website endpoints used for friends, search, and charts can change or be restricted. The browser join method is experimental and may carry account enforcement risk.

Never commit cookies, copied browser profiles, diagnostics containing secrets, or account data. Do not put a real session cookie in an issue report.
