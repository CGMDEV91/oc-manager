# Plan: install the dashboard as an app (PWA)

Goal: on a phone, open the dashboard through Remote (opencodeharbor.dev) and add it to the home screen. It gets the
OpenCode Harbor icon, opens full screen without the browser bar, and is still the web page loaded through the relay
(the way Xbox Cloud Gaming installs itself). The local dashboard (`och.localhost`) can be installed the same way on a
desktop.

## How the relay serves the dashboard today
- Worker (repo `../oc-manager-web`, `worker/index.ts`): `/` is the public landing page (static `dist/`, built from `public/`
  and `index.html`). The token form posts to `/__ocm/login`, which sets the cookie `__Host-ocm_relay` (12 h,
  `SameSite=Strict`, `Path=/`) and redirects to `/dashboard/`.
- `/dashboard/*` is sent through the tunnel to the local dashboard, without the `/dashboard` prefix, **only with a valid
  cookie**. With no valid cookie, a request that is not a page load gets an error (`ended(false)`), and a page load gets
  the "ended"/bounce page. When the computer is offline, the Worker shows its own page (0.28.7).
- So a manifest or icon served by the local dashboard is missing whenever there is no session or the computer is off.
  The browser also fetches the manifest without cookies unless told otherwise. **Decision: through the relay, the
  Worker serves the manifest and icons itself, from its public assets. They are always there and need no session.**

## Decisions
- No service worker. Chrome (Android and desktop) and Safari (iOS 16.4+) install a page with a valid manifest over
  HTTPS without one. A service worker under `/dashboard/` would sit between the page and the relay's session handling
  for no gain: the offline case is already handled by the Worker.
- No new dependency. The PNG icons are generated once from `favicon.svg` with `sharp`, which is already in
  `oc-manager-web/node_modules`, through a throwaway script, and committed as files. The script is not kept in the
  repos and nothing is added to any `package.json`.
- Two manifests with the same name, colours and icons:
  - **Local** (`frontend/public/manifest.webmanifest`): `start_url` `./`, `scope` `./`, `id` `./`. It works at
    `och.localhost/`.
  - **Relay** (`oc-manager-web/public/app.webmanifest`): `start_url` `/dashboard/`, `scope` `/`, `id` `/dashboard/`.
    The scope is `/` so that the landing's token form (after the 12 h session expires) opens inside the app and not
    in a browser tab. The Worker answers `/dashboard/manifest.webmanifest` with this file, **before** the session check.
- Colours: `theme_color` and `background_color` are the dashboard's dark background. Read it from the frontend's
  Tailwind/CSS theme, do not invent one.
- `display: "standalone"`. On iOS: `apple-mobile-web-app-capable` and `apple-mobile-web-app-status-bar-style`
  `black-translucent` only if the layout already respects the safe area; otherwise `default`. Do not add
  `viewport-fit=cover`.

## Phase 1: icons (both repos)
1. From `frontend/public/favicon.svg`, render these PNGs into `frontend/public/pwa/`:
   - `icon-192.png` (192×192) and `icon-512.png` (512×512): the SVG as it is (its rounded square).
   - `icon-maskable-512.png` (512×512): a full square filled with the gradient, with the glyph inside the central 80 %
     safe zone. This means a separate small SVG, written in the script, that keeps the same gradient and paths.
   - `apple-touch-icon.png` (180×180): a full square (iOS rounds the corners itself), same as the maskable one.
2. Copy the same four files to `oc-manager-web/public/pwa/`.

## Phase 2: dashboard (`opencode-accounts-manager`)
1. `frontend/public/manifest.webmanifest` (local manifest, above). `name` "OpenCode Harbor", `short_name` "Harbor",
   `description` one short English line, `lang` "en", icons with `purpose` `any` (192, 512) and `maskable` (512).
2. `frontend/index.html`: `<link rel="manifest" href="./manifest.webmanifest">`, `<meta name="theme-color">`,
   `<link rel="apple-touch-icon" href="./pwa/apple-touch-icon.png">`, `<meta name="apple-mobile-web-app-capable">`,
   `<meta name="mobile-web-app-capable">`, `<meta name="apple-mobile-web-app-title" content="Harbor">`. Relative paths,
   because the build uses `base: './'` and runs under `/dashboard/` through the relay.
3. `frontend/nginx.conf.template`: make sure `.webmanifest` is served as `application/manifest+json`. Check the
   default `mime.types` first and add a `types` entry only if it is missing. Check that the CSP (nginx and
   `backend/app/security/headers.py`) does not block the manifest (`manifest-src`, or `default-src 'self'`).
4. Remote page (`frontend/src/pages/Remote.tsx`): a short line in the card that shows the site, saying that on a phone
   the dashboard can be added to the home screen (Android: browser menu, Install app; iPhone: Share, Add to Home Screen).
   UI text in English. Keep it to one or two lines, in the style of the page.
5. Help or Guides (if there is a Remote section), README (Remote section) and `CHANGELOG.md` (new section 0.28.8),
   `frontend/package.json` version 0.28.8.
6. Tests: a frontend test only if the project already tests `index.html` or static assets. Otherwise none. Run the
   frontend build and the existing test gate (`.ai/skills/run-tests/SKILL.md`).

## Phase 3: Worker (`../oc-manager-web`)
1. `public/app.webmanifest` (relay manifest, above), icons pointing to `/pwa/...`.
2. `worker/index.ts`: before the `${DASHBOARD}/` session check, answer `GET /dashboard/manifest.webmanifest` with
   `env.ASSETS.fetch` of `/app.webmanifest`, and `GET /dashboard/pwa/*` with the same file under `/pwa/*`. Answer
   only those exact paths and only `GET`/`HEAD`, and add `content-type: application/manifest+json` to the manifest.
   Nothing else under `/dashboard/` changes.
3. `index.html` (landing): `<link rel="manifest" href="/app.webmanifest">`, plus theme-color and apple-touch-icon,
   so the site can also be installed from the landing.
4. `public/_headers`: the CSP already allows `'self'`; add `manifest-src 'self'` only if needed.
5. Worker test in `worker/test/`, following the existing tests: the manifest and an icon are served under
   `/dashboard/` **without a cookie**, and `/dashboard/` itself still needs the session. Run the repo's tests and build.
6. Do not deploy (`npm run deploy`) and do not commit: that is for the user.

## Verification
- Build both. Serve `frontend/dist` locally (or the running `och-frontend` after a rebuild, only if the user asks)
  and check in Chrome DevTools > Application > Manifest that the manifest has no errors and is installable.
- Worker: `wrangler dev` (if it works offline) or the unit test: `/dashboard/manifest.webmanifest` returns 200 JSON
  without a cookie.
- On a real phone, after the Worker is deployed: install it from opencodeharbor.dev. That step is the user's.

## Out of scope
- Push notifications, offline cache, an installed app that works without the computer on.
- Keeping the relay session longer than 12 h (today the token is asked again after that, inside the app).
