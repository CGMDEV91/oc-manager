/** The relay's own pages: the token form, "offline" and the same-site bounce. No scripts at all. */

const CSS = `:root{color-scheme:dark}*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:20px;color:#e7eaf3;font:14px/1.55 Inter,"Segoe UI",system-ui,sans-serif;
background:radial-gradient(60vw 60vw at 0 0,rgba(124,92,255,.28),transparent 65%),radial-gradient(50vw 50vw at 100% 100%,rgba(34,211,238,.16),transparent 65%),#060912}
main{width:min(420px,100%);padding:28px;border:1px solid rgba(148,163,184,.18);border-radius:18px;background:rgba(17,23,38,.75)}
h1{font-size:20px;margin-bottom:8px}p{color:#8890a4;margin-bottom:14px}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;padding:11px 12px;border-radius:10px;border:1px solid rgba(148,163,184,.3);background:#0b1020;color:inherit;font:13px ui-monospace,Consolas,monospace}
button{margin-top:14px;width:100%;padding:11px;border:0;border-radius:10px;font-weight:700;cursor:pointer;color:#0b0d18;background:linear-gradient(90deg,#8b7bff,#22d3ee)}
code{font-family:ui-monospace,Consolas,monospace;color:#c3c9d7}.err{color:#f2797a}a{color:#8b7bff}`

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function page(title: string, body: string, status: number, headers: Record<string, string> = {}, head = '') {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">${head}<title>${title}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
      ...headers,
    },
  })
}

export const loginPage = (error = '', status = 401, headers: Record<string, string> = {}) => page('Connect to your OC Manager',
  `<h1>Connect to your OC Manager</h1><p>Paste the tunnel token of your computer. Show it with <code>oc-manager tunnel token</code>.</p>
${error ? `<p class="err" role="alert">${escape(error)}</p>` : ''}
<form method="post" action="/__ocm/login" autocomplete="off"><label for="t">Tunnel token</label>
<input id="t" name="token" type="password" required maxlength="64" autofocus><button type="submit">Connect</button></form>`, status, headers)

export const offlinePage = (id: string) => page('Your OC Manager is offline',
  `<h1>Your OC Manager is not online</h1><p>No computer is connected to tunnel <code>${escape(id)}</code>. On that computer, run
<code>oc-manager start</code> and <code>oc-manager tunnel start</code>, then reload this page.</p>
<p><a href="/__ocm/logout">Use another token</a></p>`, 503)

/** A link from another site does not carry a SameSite=Strict cookie. Reloading from our own page does. */
export const bouncePage = (to: string) => page('One moment', '<p>Loading…</p>', 200, {},
  `<meta http-equiv="refresh" content="0;url=${escape(to)}">`)

export const plain = (message: string, status: number) => page(message, `<h1>${escape(message)}</h1><p><a href="/">Back</a></p>`, status)
