# Architecture & Recon — SpeakUp Payatas

- **Audit commit:** `a7f461113193e8b6e152b6950ce21f37256e295d` (`main`)
- **Date:** 2026-12-08
- **Mode / Profile:** Full audit (`standard` profile)
- **Framework playbooks loaded:** Next.js (`next@16.4.6` + `next.config.ts` + `proxy.ts`), Supabase (`@supabase/supabase-js`, `@supabase/ssr`, `sql/*.sql`), Firebase (`firebase`, `firebase-admin`, phone auth only — no Firestore/Storage/RTDB/Functions rules in repo).

## Product & stack

SpeakUp Payatas is an anonymous community incident-reporting and barangay operations web application for Barangay Payatas, Quezon City (District 2).

- **Web app:** Next.js `16.4.6` (App Router, Turbopack), React `19.2.4`, TypeScript 5, Tailwind CSS 4, Serwist PWA (`app/sw.ts`). Deployed on **Vercel** (`https://speakupayatas.com`).
- **Database & storage:** Supabase Postgres (PostGIS) accessed server-side with `SUPABASE_SERVICE_ROLE_KEY` (`lib/supabase-server.ts`) and client-side with `NEXT_PUBLIC_SUPABASE_ANON_KEY` (`lib/supabase.ts`). Schema lives in `sql/001`–`sql/013`.
- **Auth stack (dual):**
  1. Custom cookie session (`speakup_auth`, signed SHA-256 token in `lib/auth.ts`) backed by `app_users` table.
  2. Better Auth (`better-auth@1.7.14`, `lib/better-auth.ts`, `app/api/auth/[...all]/route.ts`) active only when `DATABASE_URL` is configured.
  3. Auxiliary auth flows: SMS OTP (`lib/sms-otp.ts`), Email OTP (`lib/password-reset.ts`), Google OAuth (`lib/google-oauth.ts`), Firebase Phone Auth (`lib/firebase-admin.ts`), Supabase Email/Phone OTP (`lib/supabase-otp.ts`).
- **Companion AI microservice:** FastAPI + Gradio Random Forest classifier in `hf-space/app.py` (Python, Hugging Face Spaces), called by `app/api/classify/route.ts` via `HF_SPACE_URL`.
- **Third-party paid/external integrations:** Vonage SMS, Brevo Email/SMS, Semaphore SMS, MessageBird, TextBee, TextBelt, Google Maps/OAuth, Hugging Face Inference/Space, PostHog.

## Build, test, and run

- Build: `npm run build` (ran and succeeded on `a7f4611`: 68 routes + Proxy compiled).
- Unit tests: `npm test` (`node --test tests/*.test.mjs`; 10/10 passed).
- Lint: `npm run lint` (`eslint`).
- Supply-chain audit: `npm audit --omit=dev --json` (ran: 53 vulns — 3 critical, 23 high, 24 moderate, 3 low).

## Principals & controls

| Principal | Auth / Authz Controls (`file:line`) |
|---|---|
| Anonymous internet visitor | `proxy.ts:31-72` (page redirects only; explicitly skips `/api` at `:34`); per-route `rateLimit()` (`lib/rate-limit.ts`) where used; Supabase RLS (`sql/001`, `sql/003`, `sql/004`, `sql/005`, `sql/007`, `sql/010`, `sql/011`) |
| Resident (`user` role) | `speakup_auth` cookie verified in `lib/auth.ts:45-68` and `lib/api-session.ts:5-38`; Better Auth session via `auth.api.getSession`; `getCurrentReporterHash()` in `lib/reporter-identity.ts` |
| Barangay Staff (`staff` role) | `proxy.ts:62-68` (pages); `requireStaffSession()` in `lib/api-session.ts:58-70` (API routes) |
| Barangay Admin (`admin` role) | `proxy.ts:62-68` (pages); `requireAdminSession()` in `lib/api-session.ts:40-52` (API routes) |
| Unauthenticated HF Space caller | None (`hf-space/app.py:118-168`: public FastAPI + Gradio endpoints) |

## Entry surfaces

- **Proxy / Middleware:** `proxy.ts` (`matcher` excludes `_next/static`, `_next/image`, `favicon.ico`; handler skips `/api`, `/_next`, paths containing `.`).
- **Next.js App Router pages:** 29 pages (`app/**/page.tsx`), 0 `'use server'` server actions, 0 `pages/api` routes, 0 `unstable_cache`/`'use cache'` handlers.
- **35 API route handlers (`app/api/**/route.ts`):**
  - *Auth & identity (14):* `auth/[...all]`, `auth/login`, `auth/logout`, `auth/me`, `auth/account`, `auth/sms-otp`, `auth/forgot-password`, `auth/email-otp-target`, `auth/google`, `auth/google/callback`, `auth/google/signup`, `auth/firebase-phone`, `auth/supabase-email`, `auth/supabase-phone`.
  - *Reports & citizen workflows (11):* `reports` (GET/POST/PATCH/DELETE), `reports/my`, `reports/notes`, `reports/intake`, `reports/intake/sms`, `reports/log`, `reports/export`, `reports/log/export`, `reports/log/import`, `track`, `transparency`.
  - *Engagement, analytics, AI & admin (10):* `upvote`, `feedback`, `notifications`, `classify`, `clusters`, `analytics`, `summary`, `spam-blocks`, `users`, `users/suspend`.
- **Supabase Data API (PostgREST via public anon key):** Tables in `sql/`: `reports`, `report_confirmations`, `internal_notes`, `spam_blocks`, `notifications`, `feedback`, `app_users`, `sms_otp_sessions`, `report_intake_details`, Better Auth tables (`user`, `session`, `account`, `verification`, `twoFactor`), plus `is_within_payatas` RPC function.
- **Companion service:** `hf-space/app.py` (`/api/health`, `/api/model-info`, `/api/predict`, `/api/batch`, Gradio `/`).

## Trust boundaries

1. Anonymous visitor -> Auth/session issuance (login, OTP, OAuth, password reset, Better Auth).
2. Anonymous visitor / Resident -> Report & engagement APIs (`reports`, `track`, `transparency`, `upvote`, `feedback`, `notifications`, `classify`, `clusters`, `analytics`, `summary`).
3. Anonymous visitor / Resident -> Staff & Admin operations (`reports` PATCH/DELETE, `reports/notes`, `reports/intake`, `reports/log`, exports/imports, `spam-blocks`, `users`, `users/suspend`).
4. Anonymous visitor with public `NEXT_PUBLIC_SUPABASE_ANON_KEY` -> Direct Supabase PostgREST / Storage access bypassing Next.js API routes.
5. Client browser -> Third-party / paid external calls (SMS, email, AI classifier, Excel import/export).

## High-risk sinks

- **DB writes (service role bypassing RLS):** `getSupabaseAdmin()` across API routes and `lib/app-users.ts`, `lib/sms-otp.ts`, `lib/logbook.ts`.
- **Paid outbound SMS / Email / AI HTTP:** `lib/vonage-sms.ts`, `lib/brevo-email.ts`, `lib/brevo-sms.ts`, `lib/semaphore.ts`, `lib/textbee-sms.ts`, `lib/textbelt-sms.ts`, `lib/messagebird-sms.ts`, `lib/huggingface.ts`, `app/api/classify/route.ts`.
- **File & spreadsheet parsing / generation:** `xlsx` (`lib/logbook-import.ts`, `app/api/reports/log/import/route.ts`), `exceljs` (`lib/reports-excel.ts`), photo uploads / base64 `photo_url`.
- **Redirects & cookies:** `app/api/auth/google/*`, `proxy.ts`, `lib/safe-next-path.ts`, `lib/auth.ts`.
- **Client rendering:** `components/**` and `app/**/page.tsx` (React JSX, Maps, browser `localStorage`/IndexedDB, uncompiled Service Worker `app/sw.ts`).
- **Committed data & model artifacts:** `data/trained_ai_model.json` (imported by `lib/classification.ts`), `data/trained_ai_model.joblib`, `hf-space/model/*.joblib` (regenerated by `hf-space/Dockerfile`), `data/database_reports.json` (UAT snapshot), `reference/payatas-speak-up-logbook.xlsx` (blank lookup template).

## Deployed vs local

- Deployed on Vercel (`https://speakupayatas.com`) with remote Supabase project and external HF Space (`HF_SPACE_URL`).
- Live Supabase RLS policies, storage bucket policies, Vercel env var presence (`BETTER_AUTH_SECRET`, `DATABASE_URL`, `ADMIN_PASSWORD`, `STAFF_PASSWORD`), and upstream WAF/rate limits live outside the repo and become `needs_validation` blockers where decisive.

## Out of scope

- `tests/`, `scripts/` (load-test k6 scripts, seed scripts, local dev helpers), `.cursor/skills/` (agent tooling), and `.next/` generated output — excluded by Stage 1 fixed exclusion rules (unless imported by production code).
- Live destructive testing or credential stuffing against production `speakupayatas.com`.
