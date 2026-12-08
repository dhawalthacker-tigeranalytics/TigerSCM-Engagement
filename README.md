# Would You Rather – The Office Edition

A real-time multiplayer team activity built for 50–60 concurrent participants during a 5–10 minute online connect. Players open a link, type a display name and 6-character room code, and vote immediately—with **no Google login, no email addresses, no accounts, and no passwords**.

Designed from the ground up to run **100% on the Cloudflare Free plan** with zero external databases or paid add-ons.

---

## Architecture (Zero-Cost Cloudflare Stack)

```text
Participants / Host (Browser)
   ├── Static React SPA ─────────► Cloudflare Pages (Free)
   └── HTTPS API + WSS Socket ───► Cloudflare Worker (Free)
                                      └── Durable Object: GameRoom
                                            ├── SQLite storage (new_sqlite_classes)
                                            ├── WebSocket Hibernation API
                                            └── Auto-expiry alarm() cleanup
```

- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS (`dist/` with `public/_redirects` for SPA routing).
- **Backend:** Cloudflare Worker (`worker/index.ts`, configured by `wrangler.jsonc`).
- **Real-time State:** Cloudflare Durable Object (`worker/gameRoom.ts`) using **SQLite storage** (`new_sqlite_classes: ["GameRoom"]`) and the **WebSocket Hibernation API** (`ctx.acceptWebSocket`, `serializeAttachment`, `webSocketMessage`, and `setWebSocketAutoResponse('ping', 'pong')`).
- **Zero External Services:** No Firebase, no Supabase, no PostgreSQL, no third-party auth or analytics.
- **No Continuous Polling:** One WebSocket per active participant; heartbeats use plain-text `ping` / `pong` auto-responses that do **not** wake the hibernating Durable Object.

---

## Key Project Files

| Path | Purpose |
| --- | --- |
| `src/` | React frontend (`JoinScreen`, `ParticipantView`, `HostDashboard`, `ResultsChart`, `RoomSocketClient`). |
| `shared/questions.ts` | The 5 Office Edition rounds and percentage calculator. |
| `shared/protocol.ts` | Room code generator, duplicate-name disambiguation, Zod message validation schemas, TTL constants. |
| `shared/types.ts` | Shared TypeScript interfaces for rooms, game state, host views, and WebSocket payloads. |
| `worker/index.ts` | Cloudflare Worker router (`/api/health`, `/api/rooms`, `/api/session`, `/api/leave`, `/api/rooms/:code/*`). |
| `worker/gameRoom.ts` | `GameRoom` SQLite Durable Object with WebSocket Hibernation API and `alarm()` auto-expiry. |
| `worker/crypto.ts` | Web Crypto token generation, SHA-256 hashing, constant-time verification, quota error detection. |
| `worker/cors.ts` | Strict `ALLOWED_ORIGINS` CORS allowlist and `HttpOnly` cookie helpers. |
| `wrangler.jsonc` | Cloudflare Workers Free-plan deployment config (`new_sqlite_classes`). |
| `public/_redirects` | Cloudflare Pages SPA fallback (`/* /index.html 200`). |
| `server.ts` | Local Express + `ws` mirror of the Worker protocol for single-port preview (`npm run dev`). |

---

## Local Development

### Option 1: Single-port local preview (fastest, no Cloudflare login required)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The local Express + `ws` server mirrors the exact Cloudflare Worker HTTP and WebSocket protocol.

### Option 2: Test locally against the real Wrangler Durable Object runtime

Terminal 1 (Worker + SQLite Durable Object on port `8787`):

```bash
npm run worker:dev
```

Terminal 2 (Vite frontend pointed at local Worker):

```bash
VITE_API_BASE_URL=http://localhost:8787 npx vite --port 3000
```

Open `http://localhost:3000`.

### Build & Type-Check

```bash
npm run lint     # Checks both frontend (tsconfig.json) and Worker (tsconfig.worker.json)
npm run build    # Outputs static SPA bundle into dist/
```

---

## Step-by-Step Deployment Instructions (Cloudflare Free Plan)

### Prerequisites

1. A free [Cloudflare](https://dash.cloudflare.com/sign-up) account (no paid Workers plan required).
2. Node.js 20+ installed locally.
3. This repository pushed to GitHub (recommended for automatic Cloudflare Pages deploys) or deployed directly with Wrangler CLI.

---

### Step 1: Deploy the Cloudflare Worker & SQLite Durable Object

1. Install dependencies:
   ```bash
   npm install
   ```
2. Authenticate Wrangler with your free Cloudflare account:
   ```bash
   npx wrangler login
   ```
3. Dry-run verify the bundle (optional):
   ```bash
   npx wrangler deploy --dry-run
   ```
4. Deploy the Worker and run the initial SQLite Durable Object migration (`new_sqlite_classes: ["GameRoom"]`):
   ```bash
   npm run worker:deploy
   ```
5. Copy the deployed Worker URL printed in your terminal, for example:
   ```text
   https://would-you-rather-api.<your-subdomain>.workers.dev
   ```
6. Confirm the backend is live:
   ```bash
   curl https://would-you-rather-api.<your-subdomain>.workers.dev/api/health
   ```
   You should receive `{"ok":true,...}`.

---

### Step 2: Deploy the React Frontend to Cloudflare Pages (Free)

#### Option A: Via GitHub (recommended)

1. Open the [Cloudflare Dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select your repository and branch (`main`).
3. Configure the build settings:
   - **Framework preset:** `Vite` (or `None`)
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Under **Environment variables (advanced)**, add:
   - **Variable name:** `VITE_API_BASE_URL`
   - **Value:** `https://would-you-rather-api.<your-subdomain>.workers.dev` *(no trailing slash)*
5. Click **Save and Deploy**.
6. Note your assigned Pages URL, e.g.:
   ```text
   https://would-you-rather-office.pages.dev
   ```

#### Option B: Direct upload via Wrangler CLI

```bash
VITE_API_BASE_URL=https://would-you-rather-api.<your-subdomain>.workers.dev npm run build
npx wrangler pages deploy dist --project-name would-you-rather-office
```

---

### Step 3: Connect Cloudflare Pages to the Worker (CORS & Cookies)

The Worker rejects cross-origin requests that are not explicitly allowlisted (no wildcard `*` CORS). After you have your Pages URL:

1. Open `wrangler.jsonc` and update `vars.ALLOWED_ORIGINS` with your exact Pages origin(s), comma-separated and **without trailing slashes**:
   ```jsonc
   "vars": {
     "ALLOWED_ORIGINS": "https://would-you-rather-office.pages.dev"
   }
   ```
   *(If you also attach a custom domain or preview domain, add it separated by a comma, e.g. `"https://would-you-rather-office.pages.dev,https://game.example.com"`.)*
2. Redeploy the Worker so the updated allowlist takes effect:
   ```bash
   npm run worker:deploy
   ```
3. Confirm in **Pages → Settings → Environment variables** that `VITE_API_BASE_URL` is set for **Production** (and **Preview**, if desired) to your exact Worker URL (no trailing slash). If you change `VITE_API_BASE_URL` later, trigger a new Pages deployment because Vite bakes `VITE_*` variables into the bundle at build time.
4. **How cross-origin reconnects work:** Over HTTPS, the Worker issues `HttpOnly; Secure; SameSite=None; Partitioned` session cookies so refreshing a tab resumes the same host or participant session cleanly across `*.pages.dev` → `*.workers.dev`. Authentication tokens for WebSockets are sent in the **first encrypted WebSocket message**, never in URL query strings and never stored in `localStorage` or `sessionStorage`.

> **Tip (optional custom domain):** If you host both the frontend (`game.yourdomain.com`) and Worker route (`game.yourdomain.com/api/*`) on the same Cloudflare zone, you can leave `VITE_API_BASE_URL` blank so all API and WebSocket traffic runs first-party same-origin.

---

## How to Verify You Are Running Entirely on the Free Plan

Follow these checks after deployment to be 100% certain no paid Cloudflare features are active:

1. **Check the Durable Objects migration type in `wrangler.jsonc`:**
   - Verify it specifies `"new_sqlite_classes": ["GameRoom"]` (**included on Workers Free**).
   - It must **not** use `"new_classes"` (key-value storage backend requires Workers Paid).
2. **Check your Cloudflare account plan:**
   - In the Cloudflare Dashboard, go to **Workers & Pages → Plans** and confirm your active tier is **Workers Free**.
   - Go to **Manage Account → Billing → Subscriptions** and confirm there is no paid Workers, D1, R2, or Pages subscription.
   - *(Note: Cloudflare Pages Free includes unlimited static requests and bandwidth.)*
3. **Check Worker & Durable Objects usage quotas:**
   - Open **Workers & Pages → `would-you-rather-api` → Metrics** and review **Durable Objects** metrics after a test session.
   - Compare against standard Cloudflare Free-tier limits:
     | Resource | Free-Plan Allowance | Typical 60-Player, 10-Min Session |
     | --- | --- | --- |
     | Worker HTTP / WS requests | 100,000 / day | ~180 requests |
     | Durable Object requests | 100,000 / day | ~600–1,000 requests |
     | Durable Object duration | 13,000 GB-s / day | < 50 GB-s (thanks to hibernation) |
     | SQLite rows read | 5,000,000 / day | ~5,000 rows |
     | SQLite rows written | 100,000 / day | ~400 rows |
     | SQLite total storage | 5 GB | < 50 KB per room (auto-deleted) |
4. **Verify zero continuous polling in the browser:**
   - Open your deployed Pages URL in Chrome/Edge → **DevTools (F12) → Network**.
   - Join a room and watch the **Fetch/XHR** filter: there should be **zero repeated requests** while the game is idle or running.
   - Switch to the **WS** filter: you should see a single `101 Switching Protocols` connection to `/api/rooms/<CODE>/ws`.
5. **Verify WebSocket Hibernation heartbeats:**
   - Inside **DevTools → Network → WS → Messages**, you will see tiny `ping` (sent every 45s) and `pong` responses. Because the Durable Object configures `setWebSocketAutoResponse('ping', 'pong')`, Cloudflare responds at the edge **without waking your Durable Object** from hibernation or charging active duration.
6. **Verify automatic cleanup & room deletion:**
   - From the Host Console, click **Delete Room** at the end of your team session to immediately wipe all temporary SQLite rows (`storage.deleteAll()`) and close connected sockets.
   - Even if the host closes their tab without deleting, the Durable Object `alarm()` automatically wipes the room **30 minutes after ending** or **2 hours after inactivity**.

---

## Cost-Control & Quota Protection Built In

- **Regex pre-check before DO instantiation:** Invalid room codes fail at the Worker edge (`400`) without ever touching or creating a Durable Object.
- **No room lookup for bogus links:** Non-existent 6-character rooms fail gracefully without persisting state.
- **Compact delta broadcasts:** Live join/leave updates emit tiny count frames (~48 bytes), and in-progress vote updates are sent only to hosts while results are hidden.
- **Debounced expiry alarms:** The auto-cleanup alarm is rescheduled at most once every 5 minutes during active play.
- **Graceful quota handling:** If a free-tier limit is ever reached, the backend returns `429` / `503` with a `QUOTA_EXCEEDED` error code and the frontend surfaces a friendly retry message instead of tight retry loops (reconnections use jittered exponential backoff).

---

## Security & Privacy Summary

- **Zero personal data collected:** Only an ephemeral display name per session—no emails, no OAuth, no passwords.
- **Cryptographic host control token:** Creating a room mints a 256-bit random token stored strictly as a SHA-256 hash and verified with constant-time comparison on the server for every host command.
- **Single immutable vote per round:** Enforced by SQLite `UNIQUE (question_id, participant_id)` constraints and server-side round/status checks (`active` + `votingOpen`).
- **Private by default:** Other participants never see individual names or choices. Even when the host toggles **Reveal Names**, only the host receives display names and participation status—individual A/B choices are never linked to names in any API or WebSocket payload.
- **Validated messages & safe queries:** Every WebSocket payload is size-capped (2 KB) and parsed with strict Zod schemas; all SQLite queries are parameterized.
