# Content Analytics — Frontend

## What this project is

The browser client for **Content Analytics**, a freemium SaaS that turns
documents into structured AI insight. Users sign in, upload PDFs and Office
files, watch analysis run in real time, and top up credits when the free
allowance runs out.

This repository is the **single-page app**. It talks to the sibling
`content-analytics-backend` API over HTTPS using HttpOnly cookies plus CSRF,
and receives live document-progress events over STOMP WebSocket.

In short: sign in → upload → watch the analysis stream in → buy credits through
Paystack's hosted checkout when needed.

> **Backend:** separate repository (`content-analytics-backend`), expected on
> `http://localhost:8080` during local development.

## Table of contents

1. [Architecture](#architecture)
2. [Stack](#stack)
3. [Quick start](#quick-start)
4. [Environment](#environment)
5. [Authentication](#authentication)
6. [Payments and credits](#payments-and-credits)
7. [Document progress](#document-progress)
8. [Routes and screens](#routes-and-screens)
9. [Design system](#design-system)
10. [Project structure](#project-structure)
11. [Scripts and verification](#scripts-and-verification)
12. [Continuous integration and deployment](#continuous-integration-and-deployment)
13. [Further docs](#further-docs)

---

## Architecture

```mermaid
flowchart LR
  Browser[React SPA] -->|cookies + CSRF| API[Spring Boot API :8080]
  API -->|JSON| Browser
  API -->|STOMP /ws/documents| Browser
  Browser -->|hosted checkout| Paystack[Paystack]
  Paystack -->|redirect ?reference=| Browser
  API -->|server-side verify| Paystack
```

- **No server-side rendering.** Vite builds a static bundle; any static host or
  the backend itself can serve `dist/`.
- **Cookies are the session.** The API sets HttpOnly access/refresh cookies.
  The app never writes tokens to `localStorage` or `sessionStorage`.
- **One typed API client.** Every request goes through `src/lib/api.ts`, which
  owns origin resolution, credentials, CSRF, refresh, and error mapping.
- **Server state, not global state.** TanStack Query caches API data; React
  context only holds the session. No Redux/Zustand usage in `src`.

### Hosting modes

| Mode | `VITE_API_URL` | What happens |
|---|---|---|
| Local dev, split ports | `http://localhost:8080` | Browser calls the API directly; CORS + cookies must allow the SPA origin. |
| Local dev, same origin | `/` | Vite proxies `/api`, `/oauth2` and `/ws` to `localhost:8080`; no CORS. |
| Split production | `https://<backend>.onrender.com` | Static host (e.g. Vercel/Netlify) serves the SPA, API lives elsewhere. |
| Single-service deploy | `/` | Reverse proxy or the backend serves both the SPA and `/api` from one origin. |

## Stack

| Area | Choice |
|---|---|
| Framework | React 19 + TypeScript 5.9 |
| Build tool | Vite 7 |
| Styling | Tailwind CSS v4 (`@theme` tokens, no config file) |
| Routing | React Router 7 |
| Server state | TanStack Query 5 |
| Forms | React Hook Form + Zod |
| Realtime | `@stomp/stompjs` over SockJS |
| UI helpers | Sonner toasts, Lucide icons, Embla carousel |
| Lint | ESLint 9 flat config + typescript-eslint |
| Tests | none — verification is typecheck, lint, build and browser smoke checks |

Runtime target: modern evergreen browsers. CI uses **Node 22**.

---

## Quick start

Prerequisites: Node 22+, npm, and the backend running on port 8080.

```bash
cp .env.example .env     # Windows: copy .env.example .env
npm install
npm run dev              # http://localhost:3000
```

By default `.env.example` points at `http://localhost:8080`. If you prefer the
Vite proxy (same-origin cookies, no CORS), set:

```dotenv
VITE_API_URL=/
```

Sign in with an account created against the backend, or register from
`/register`. Email verification uses the backend's configured mail provider;
check the backend log in development if no mail is delivered.

### Production build

```bash
npm run build            # tsc -b && vite build → dist/
npm run preview          # serve dist/ locally
```

Deploy the contents of `dist/` to any static host. Make sure the host rewrites
unknown paths to `index.html` so client-side routes such as `/app/documents`
survive a refresh.

---

## Environment

All variables are read at build time by Vite.

| Variable | Meaning | Default |
|---|---|---|
| `VITE_API_URL` | Backend origin. `/` uses the current origin (dev proxy or single-service deploy). | `http://localhost:8080` |
| `VITE_WS_URL` | STOMP origin. Leave empty to derive `ws(s)://` from `VITE_API_URL`. | derived |
| `VITE_PAYSTACK_PUBLIC_KEY` | Optional public Paystack key; the current flow uses the hosted checkout URL, so it is not consumed. | empty |
| `VITE_GOOGLE_OAUTH_URL` | Public Google OAuth entry point on the backend. | `/oauth2/authorization/google` |
| `NEXT_PUBLIC_API_URL` | Accepted alias for `VITE_API_URL` (matches the backend contract). | — |

The backend derives allowed CORS origins and the post-OAuth redirect from its
own `FRONTEND_URL`; the two projects must agree on the SPA origin.

---

## Authentication

```mermaid
sequenceDiagram
  participant SPA
  participant API
  participant Google

  SPA->>API: POST /api/auth/refresh (cookies)
  API-->>SPA: access token (memory) + rotated cookies
  SPA->>API: GET /api/auth/me
  API-->>SPA: user
  Note over SPA,API: normal requests send cookies + bearer + X-XSRF-TOKEN
  SPA->>Google: GET /oauth2/authorization/google
  Google-->>API: /login/oauth2/code/google
  API-->>SPA: 302 /auth/callback?status=success
  SPA->>API: POST /api/auth/refresh → GET /api/auth/me
```

- On boot, `AuthProvider` calls `POST /api/auth/refresh`, then `GET /api/auth/me`.
  Failure means "signed out", not an error page.
- Cookies are the real credential. The access token is also kept **in memory**
  so STOMP can send an `Authorization: Bearer` header, which browsers cannot
  read from an HttpOnly cookie.
- CSRF: the token comes from `GET /api/auth/csrf` (with an `XSRF-TOKEN` cookie
  fallback) and is sent as `X-XSRF-TOKEN` on mutations. The backend rotates it
  on state-changing responses, so the client drops its cached copy afterwards.
- A `401` triggers one shared refresh and one replay of the original request.
  An expiring JWT is refreshed slightly before `exp` to avoid a wasted round
  trip. A failed refresh clears the session and routes the user to `/login`.
- Public routes: `/`, `/login`, `/register`, `/forgot-password`,
  `/reset-password`, `/verify-email`, `/auth/callback`, `/payment/callback`,
  `*` (404). Everything under `/app` is guarded.
- Google sign-in appears only when `GET /api/auth/providers` returns
  `{"google": true}`. The callback page maps `status`/`reason` to a message,
  refreshes the session, then navigates to `/app`.
- Logout calls `POST /api/auth/logout`, clears the in-memory token and wipes the
  React Query cache. "Sign out everywhere" first invalidates all token versions.
- Password reset: email link → `/reset-password?token=...`; verification link →
  `/verify-email?token=...` (one-shot call, then a status message).

---

## Payments and credits

Credits are bought in packs; the server is the only authority on price and
settlement.

1. `GET /api/payments/status` returns `configured`, `testMode`, the active
   `currency` (NGN by default) and pack prices in that currency's minor unit.
2. The billing page renders packs with `money(minorUnits, currency)`, e.g.
   `₦2,000`, `₦8,000`, `₦16,000` — or `$2.00`, `$8.00`, `$16.00` when the
   backend runs with `PAYMENTS_CURRENCY=USD`.
3. "Buy" sends `POST /api/payments/initialize` with an `Idempotency-Key`, then
   redirects the browser to the returned Paystack `checkoutUrl`.
4. Paystack returns to `/payment/callback?reference=...`, which forwards the
   reference to `/app/billing?reference=...`.
5. Billing performs exactly one `GET /api/payments/verify?reference=...`, shows
   the outcome, refreshes subscription/session data, then strips the query
   string.
6. The HMAC-verified webhook and the backend's payment reconciler run the same
   guarded settlement path, so a missed browser redirect or webhook still
   credits the purchase exactly once.

There is **no Paystack inline JS** in the current flow; the public key is not
required by the UI. Browser input never mints credits on its own.

---

## Document progress

1. Upload sends multipart form data with an `Idempotency-Key` and refreshes the
   document queries.
2. `useDocumentProgress` connects to `/ws/documents` over SockJS/STOMP with the
   in-memory bearer token and subscribes to `/user/queue/documents`.
3. Progress frames update the cache; the dashboard also toasts completion and
   failure.
4. `useDocumentStatus` polls `/api/documents/{id}/status` every 4 s while a
   document is `UPLOADED` or `PROCESSING`. The REST status endpoint is the
   authoritative fallback if the socket drops.
5. Completed documents expose their analysis and a downloadable report from the
   documents list and detail pages. Failed documents can be retried explicitly.

---

## Routes and screens

| Route | Screen |
|---|---|
| `/` | Marketing landing page with product carousel and pricing |
| `/login`, `/register` | Password auth; Google button when enabled |
| `/forgot-password`, `/reset-password` | Password-reset request and completion |
| `/verify-email` | Email-verification landing |
| `/auth/callback` | Google OAuth result and session bootstrap |
| `/payment/callback` | Forwards the Paystack reference to billing |
| `/app` | Dashboard: credits, recent documents, quick upload |
| `/app/documents` | Search/filter/paginate, retry, report download, delete |
| `/app/documents/:id` | Single-document analysis and progress |
| `/app/billing` | Credit packs, checkout, ledger and payment history |
| `/app/settings` | Profile, avatar, password change, sign out everywhere |
| `/app/health` | Backend health, resource usage and 7-day history |
| `*` | 404 |

---

## Design system

- Near-black `ink-950` → `ink-500` surfaces with thin borders and soft glow.
- Signal yellow `signal-300` → `signal-700` for actions, focus and active state.
- Space Grotesk for display type, DM Sans for body; loaded from Google Fonts in
  `index.html`.
- Tokens live in `src/index.css` under `@theme`; reusable classes include
  `surface`, `btn`, `field`, `chip`, `skeleton`, `grid-bg`, `text-gradient` and
  `container-page`.
- Primitives live in `src/components/ui` (`Button`, `Card`, `Field`, `Feedback`)
  and shared status/logo components in `src/components/shared`.
- Sonner toasts use the same ink palette.

---

## Project structure

```text
src/
  App.tsx                 providers + all routes
  main.tsx                React root
  index.css               Tailwind v4 tokens and global styles
  components/
    documents/            upload card
    landing/              hero, features, pricing, carousel, footer
    layout/               AppShell (sidebar/topbar) and AuthLayout
    shared/               logo, status badges, Google button
    ui/                   Button, Card, Field, Feedback primitives
  hooks/                  auth context, documents, billing, profile, health, STOMP
  lib/
    api.ts                typed fetch client: CSRF, refresh, errors, idempotency
    queryClient.ts        QueryClient defaults + central query keys
    schemas.ts            Zod form schemas and password policy
    utils.ts              cn(), formatting, currency-aware money()
  pages/
    auth/                 login, register, reset, verify, OAuth callback
    dashboard/            dashboard, documents, detail, billing, settings, health
    payment/              Paystack return handler
  providers/              AuthProvider (session bootstrap + mutations)
  types/api.ts            backend DTOs and enums
```

Config files: `vite.config.ts` (port 3000, `/api`, `/oauth2`, `/ws` proxies,
`@` alias, manual chunks), `tsconfig*.json`, `eslint.config.js`, `index.html`,
`.env.example`.

---

## Scripts and verification

```bash
npm run dev        # Vite dev server on http://localhost:3000
npm run build      # type-check + production bundle in dist/
npm run preview    # serve the production bundle
npm run lint       # ESLint
npm run typecheck  # tsc -b --noEmit
```

There is no frontend test runner. A change is considered verified when:

1. `npm run typecheck` passes.
2. `npm run lint` passes.
3. `npm run build` succeeds.
4. The affected flow works in a browser against a running backend
   (sign in, upload, progress, billing return, settings).

`docs/FRONTEND_CODE_MAP.md` is the detailed file-by-file inventory, including
query retry/backoff behaviour.

---

## Continuous integration and deployment

GitHub Actions: [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

1. `npm ci` (lockfile must be in sync).
2. `npm run build` (type-check + Vite build).
3. `npm run lint`.
4. On `main` only, after all checks pass, the workflow POSTs the Render deploy
   hook stored in the `RENDER_DEPLOY_HOOK_URL` repository secret.

Render auto-deploy is intentionally **off**. Production builds must set
`VITE_API_URL` to the backend's absolute HTTPS origin (or `/` for a
single-service deploy) **before** the build runs, because Vite inlines env
values at build time.

Deployment checklist:

- [ ] Backend `FRONTEND_URL` matches this app's public origin (OAuth redirect,
      CORS, cookies).
- [ ] `VITE_API_URL` points at the public backend origin over HTTPS.
- [ ] Static host rewrites unknown paths to `index.html`.
- [ ] Cookies work cross-site if the SPA and API are on different domains
      (`Secure`, `SameSite=None` are backend settings).
- [ ] `RENDER_DEPLOY_HOOK_URL` secret is present for gated deploys.

---

## Further docs

| Doc | Contents |
|---|---|
| [`docs/FRONTEND_CODE_MAP.md`](docs/FRONTEND_CODE_MAP.md) | File-by-file inventory, retry/backoff details |
| Backend `README.md` | API behaviour, auth, payments, deployment |
| Backend `docs/API.md` | Endpoint reference |
| Backend `docs/AUTHENTICATION.md` | Cookies, JWT rotation, Google OAuth |
