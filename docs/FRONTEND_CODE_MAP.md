# Frontend code map

Plain-English inventory of the React frontend. It covers the tech stack, every
source file under `src/`, and the exact retry/backoff/jitter behaviour.

Counts: **44 source files** under `src/`, 9 landing/layout component groups,
10 page files, 7 hooks, 4 library/type files, 1 provider, 1 CSS design system.

---

## 1. Tech stack

| Area | Package | Version |
|---|---|---|
| Framework | `react`, `react-dom` | `^19.1.1` |
| Build tool | `vite` | `^7.1.7` |
| Vite plugins | `@vitejs/plugin-react`, `@tailwindcss/vite` | `^5.0.4`, `^4.1.13` |
| Language | `typescript` | `~5.9.3` |
| CSS | `tailwindcss` v4 | `^4.1.13` |
| Routing | `react-router-dom` | `^7.9.1` |
| Server state | `@tanstack/react-query` | `^5.90.2` |
| Client state | `zustand` | `^5.0.8` (installed but unused) |
| Forms | `react-hook-form` | `^7.63.0` |
| Validation | `zod`, `@hookform/resolvers` | `^4.1.11`, `^5.2.2` |
| WebSocket | `@stomp/stompjs`, `sockjs-client` | `^7.1.1`, `^1.6.1` |
| Toasts | `sonner` | `^2.0.7` |
| Icons | `lucide-react` | `^0.544.0` |
| Carousel | `embla-carousel-react` | `^8.6.0` |
| Helpers | `clsx`, `tailwind-merge`, `date-fns` | `^2.1.1`, `^3.3.1`, `^4.1.0` |
| Lint | `eslint` 9 + typescript-eslint + react-hooks/react-refresh plugins | `^9.36.0` |
| Tests | **none** | no Jest/Vitest/Playwright script or files |

Commands:

```bash
npm run dev        # Vite dev server, port 3000, proxies /api, /oauth2, /ws
npm run build      # tsc -b && vite build
npm run preview    # serve dist/
npm run lint       # eslint .
npm run typecheck  # tsc -b --noEmit
```

There is no frontend test runner. Verification is typecheck + lint + build
plus browser smoke checks.

---

## 2. Entry, routing and providers

| File | Purpose |
|---|---|
| `src/main.tsx` | Mounts `<App />` in `StrictMode` and imports global CSS. |
| `src/App.tsx` | Provider nesting (`BrowserRouter` → `QueryClientProvider` → `AuthProvider` → `Toaster`) and all routes. |
| `src/providers/AuthProvider.tsx` | Bootstraps session via refresh + `/me`, fetches credits, exposes login/register/logout/refresh, clears state on expiry. |
| `src/hooks/authContext.ts` | Defines `AuthContextValue` and the nullable React context. |
| `src/hooks/useAuth.ts` | Guarded `useContext` hook; throws when used outside `AuthProvider`. |
| `src/hooks/useAccessToken.ts` | Mirrors the in-memory access token into React state for the STOMP client. |

Routes:

- Public: `/`, `/login`, `/register`, `/forgot-password`, `/reset-password`,
  `/verify-email`, `/auth/callback`, `*`.
- Protected inside `AppShell`: `/app`, `/app/documents`, `/app/documents/:id`,
  `/app/billing`, `/app/settings`, `/app/health`.

---

## 3. Library and types

| File | Purpose |
|---|---|
| `src/lib/api.ts` | Typed `fetch` wrapper: origin/WS URL derivation, `ApiError`, in-memory bearer token, CSRF bootstrap, single-flight refresh, one 401 retry, `Idempotency-Key`, `qs()`. |
| `src/lib/queryClient.ts` | Global `QueryClient` defaults and the central `queryKeys` registry. |
| `src/lib/schemas.ts` | Zod schemas for login, register, forgot/reset password and the shared password policy. |
| `src/lib/utils.ts` | `cn()` (clsx + tailwind-merge), number/byte/date/initials formatting and `money(minorUnits, currency)` for currency-aware prices. |
| `src/types/api.ts` | All backend DTOs/enums: auth, documents, profile, subscription, credits, payments, health and WebSocket messages. |
| `src/vite-env.d.ts` | Types the supported `VITE_*` environment variables. |

Important `api.ts` details:

- Cookies are primary: every request uses `credentials: 'include'`.
- The access token is kept **in memory only** (never localStorage/sessionStorage)
  because STOMP needs a bearer header but cannot read HttpOnly cookies.
- CSRF token is fetched once from `GET /api/auth/csrf`, cached in a module
  variable, with cookie fallback, and sent as `X-XSRF-TOKEN` on mutations.
- `newIdempotencyKey()` returns `crypto.randomUUID()`; used for upload, checkout
  initialization and manual credit grants.
- On 401, one shared refresh promise runs; on success the same request is
  replayed once with `retryOn401: false`; on failure session expiry is broadcast.
- `downloadAnalysisReport()` uses a raw fetch so the browser saves the generated report blob directly;
  it does not go through the CSRF/401 wrapper.

---

## 4. Hooks

| File | Purpose |
|---|---|
| `src/hooks/useDocuments.ts` | Document list/search/stats/detail/status queries, upload/delete/retry mutations, polling status and analysis report download. |
| `src/hooks/useDocumentProgress.ts` | STOMP-over-SockJS subscription to `/user/queue/documents` with bearer connect header, heartbeats and fixed reconnect delay. |
| `src/hooks/useBilling.ts` | Subscription, tiers, credit ledger, payment status/history, initialize/verify and admin credit grants. |
| `src/hooks/useProfile.ts` | Profile query/update, avatar upload/delete and password-change mutation. |
| `src/hooks/useHealth.ts` | Health summary (30 s polling) and per-check history. |

Query client defaults:

- `staleTime: 30s`, `gcTime: 10m`, `refetchOnWindowFocus: false`.
- Queries retry only for network errors, 5xx and 429; all other 4xx stop immediately.
- Mutations **never** auto-retry, which avoids duplicate side effects.
- Session and provider queries use `staleTime: Infinity`; payment status uses 5 minutes.

---

## 5. UI components

### Primitives

| File | Purpose |
|---|---|
| `src/components/ui/Button.tsx` | Button variants (`primary`, `outline`, `ghost`, `danger`), 4 sizes and loading spinner. |
| `src/components/ui/Card.tsx` | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`. |
| `src/components/ui/Feedback.tsx` | `Spinner`, `PageLoader`, `Skeleton`, `EmptyState`, tone-based `Badge`. |
| `src/components/ui/Field.tsx` | Labeled `Field`, `Input`, `Select`, `Textarea` with invalid styling and error/hint text. |
| `src/components/shared/Logo.tsx` | Yellow-accented brand mark and wordmark. |
| `src/components/shared/Status.tsx` | `StatusBadge`, `ProgressBar`, `SentimentBadge` for document/analysis state. |

### Layout

| File | Purpose |
|---|---|
| `src/components/layout/AppShell.tsx` | Authenticated sidebar/topbar, navigation, credit widget, logout, `PageHeader`, `EmptyAction`. |
| `src/components/layout/AuthLayout.tsx` | Shared centered card with decorative grid/glow layer for all auth screens. |
| `src/components/documents/UploadCard.tsx` | Drag-and-drop/file-picker upload for PDF/TXT/DOCX/PPTX with optional description. |

### Landing page

| File | Purpose |
|---|---|
| `src/components/landing/LandingNavbar.tsx` | Sticky navbar with anchors, auth CTAs and mobile menu. |
| `src/components/landing/Hero.tsx` | Hero headline, gradient text and sign-up CTA. |
| `src/components/landing/ProductCarousel.tsx` | Embla loop carousel, arrows/dots, 5.2 s auto-rotate, pauses on hover, overflow clipped. |
| `src/components/landing/ProductMockups.tsx` | Static CSS mockups of dashboard, analysis and billing screens. |
| `src/components/landing/Features.tsx` | Six-card feature grid. |
| `src/components/landing/HowItWorks.tsx` | Three-step upload → process → insight section. |
| `src/components/landing/Pricing.tsx` | Pack names/features are static; prices come from `/api/payments/status` (NGN by default). |
| `src/components/landing/CallToAction.tsx` | Closing sign-up banner. |
| `src/components/landing/LandingFooter.tsx` | Footer with product/account links and tech-stack note. |

---

## 6. Pages

| File | Purpose |
|---|---|
| `src/pages/LandingPage.tsx` | Composes all landing sections. |
| `src/pages/NotFoundPage.tsx` | Static 404 with link home. |
| `src/pages/auth/LoginPage.tsx` | Username/password form, conditional Google button, redirect to `/app`. |
| `src/pages/auth/RegisterPage.tsx` | Zod-validated sign-up and "check your email" success state. |
| `src/pages/auth/ForgotPasswordPage.tsx` | Requests a password-reset email. |
| `src/pages/auth/ResetPasswordPage.tsx` | Reads `?token=`, validates and submits new password. |
| `src/pages/auth/VerifyEmailPage.tsx` | One-shot GET of `/api/auth/verify-email?token=...`. |
| `src/pages/auth/AuthCallbackPage.tsx` | Handles Google `?status=...&reason=...` redirect, refreshes session, maps errors. |
| `src/pages/dashboard/DashboardPage.tsx` | Overview cards, recent documents, compact uploader and main WebSocket progress/toast handler. |
| `src/pages/dashboard/DocumentsPage.tsx` | Searchable/filterable paginated document table with retry/report download/delete. |
| `src/pages/dashboard/DocumentDetailPage.tsx` | Single-document analysis, progress bar, topics/sentiment/metadata, retry/report download. |
| `src/pages/dashboard/BillingPage.tsx` | Currency-aware credit packs, Paystack checkout, `?reference=` verification, ledger and payment history. |
| `src/pages/dashboard/SettingsPage.tsx` | Profile, avatar upload/delete, password change and "sign out everywhere". |
| `src/pages/dashboard/HealthPage.tsx` | Backend health, resource cards, component list and 7-day history chart. |

---

## 7. Styling and design system

`src/index.css` is the Tailwind v4 entry point:

- `@theme` tokens: near-black `ink-950…ink-500`, signal yellow
  `signal-50…signal-700`, `shadow-glow`, `float`/`shimmer` animations.
- Fonts: Space Grotesk for display, DM Sans for body, loaded in `index.html`.
- Reusable classes: `surface`, `btn`, `field`, `chip`, `skeleton`, `grid-bg`,
  `text-gradient`, `container-page`.
- Base layer: dark background, yellow focus ring/selection, styled scrollbars,
  `html/body` horizontal overflow clipped.
- Sonner toasts are themed with the same ink classes.

`AuthLayout.tsx` keeps the grid in an absolute background layer so the form
card stays opaque and its yellow border is visible.

---

## 8. Cross-cutting flows

### Auth

1. `AuthProvider` calls `POST /api/auth/refresh`, then `GET /api/auth/me`.
2. Access token is stored in memory; cookies carry the real session.
3. Login/register use `auth: false`; login clears the CSRF cache and seeds the session.
4. Google button appears only when `GET /api/auth/providers` reports `google: true`.
5. Callback page refreshes the session then navigates to `/app`.
6. Logout calls `/api/auth/logout`, clears token and `queryClient.clear()`.
7. "Sign out everywhere" first calls `/api/auth/invalidate-tokens`.

### Payments (NGN default, USD when enabled)

1. `GET /api/payments/status` returns `configured`, `testMode`, the active
   `currency` (NGN by default) and packs in that currency's minor unit.
2. `money(minorUnits, currency)` renders `₦2,000`/`₦8,000`/`₦16,000` from
   `200000`/`800000`/`1600000`, or `$2.00`/`$8.00`/`$16.00` from `200`/`800`/`1600`
   when `PAYMENTS_CURRENCY=USD`.
3. Buy sends `POST /api/payments/initialize` with an idempotency key, then
   redirects to the returned Paystack `checkoutUrl`.
4. Returning to `/app/billing?reference=...` triggers one
   `GET /api/payments/verify?reference=...`, then invalidates billing/session.
5. There is no Paystack inline JS; the hosted checkout URL is used. The public
   key is returned by the API but not consumed by the UI.

### Document progress

1. Upload sends `Idempotency-Key` and invalidates document queries.
2. `useDocumentProgress` connects to `/ws/documents` with the in-memory bearer
   token and subscribes to `/user/queue/documents`.
3. Frames invalidate document + subscription queries; Dashboard also toasts on
   completion/failure.
4. `useDocumentStatus` polls `/api/documents/{id}/status` every 4 s only while
   the document is `UPLOADED` or `PROCESSING`; the REST status endpoint is the
   authoritative fallback if WebSocket drops.

---

## 9. Retry, exponential backoff and jitter — exact truth

| Place | Behaviour |
|---|---|
| Query retries | `queryClient.ts` retries at most 2 times for network errors, 5xx and 429; 4xx (except 429) stop immediately. |
| Query delay | No `retryDelay` is configured, so TanStack Query v5 applies its default `min(1000 * 2 ** failureCount, 30000)` ms. That means ~1 s then ~2 s. This is exponential backoff, but deterministic. |
| Jitter | **Not implemented anywhere.** No `Math.random()`/jitter in delay paths. |
| Mutations | `retry: false` — deliberately retried only by explicit user action. |
| Auth session | Explicit `retry: false`; bootstrap refresh happens once per query execution. |
| API 401 path | One immediate replay after a successful shared refresh; no sleep, no backoff, no jitter. |
| WebSocket reconnect | Fixed 5 s `reconnectDelay`; no exponential backoff, no jitter. |
| Status polling | Fixed 4 s while processing; health polling fixed 30 s. |
| 429 handling | Retried with the default delays; `Retry-After` is not parsed. |

So: **retry yes, default exponential delay on queries yes, jitter no.** Jitter
is not required for correctness here because mutations are non-retrying and
document/payment side effects are idempotent; it would only reduce synchronized
retry waves after a broad outage. It can be added later with one `retryDelay`
function if desired.

---

## 10. Config files

| File | Purpose |
|---|---|
| `package.json` | Scripts and dependency versions above. |
| `vite.config.ts` | React + Tailwind plugins, `envPrefix: ['VITE_', 'NEXT_PUBLIC_']`, `@` alias, dev server port 3000 with `/api`, `/oauth2`, `/ws` proxies, manual chunks. |
| `tsconfig.json` | Solution file referencing app/node configs. |
| `tsconfig.app.json` | Strict app compiler options (ES2022, bundler resolution, `verbatimModuleSyntax`, `@/*` alias). |
| `tsconfig.node.json` | Node-side config for `vite.config.ts`. |
| `eslint.config.js` | Flat ESLint 9 config with react-hooks and react-refresh rules. |
| `index.html` | Dark HTML shell, Google fonts, favicon and `window.global = window` shim required by SockJS. |
| `.env.example` | Documents `VITE_API_URL`, `VITE_WS_URL`, `VITE_PAYSTACK_PUBLIC_KEY`, `VITE_GOOGLE_OAUTH_URL`. |
| `README.md` | Quick start, design system, architecture overview and env table. |

Known unused dependencies/settings: `zustand`, `date-fns`,
`@tanstack/react-query-devtools`, `VITE_WS_URL`/`WS_URL` and
`VITE_PAYSTACK_PUBLIC_KEY` are declared but not consumed in `src`.
