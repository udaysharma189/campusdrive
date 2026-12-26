# Cloud architecture

The cloud implementation in `public/cloud.html`, `public/cloud-app.js`, `api/health.js`, and `supabase/functions/drive/index.ts` is deployed at [campusdrive-beta.vercel.app](https://campusdrive-beta.vercel.app/cloud.html). The frontend and health endpoint run on Vercel; Supabase provides Auth, Postgres, private Storage, and the stateless Edge Function.

```mermaid
flowchart LR
  B[Browser UI<br/>Vercel] -->|HTTPS + user JWT| E[Supabase Edge Function<br/>stateless API]
  E -->|membership, quota, versions| P[(Supabase Postgres<br/>RLS + metadata)]
  E -->|file bytes + signed URLs| O[(Supabase Storage<br/>private bucket)]
  B -->|sign in / sign up| A[Supabase Auth]
  A -->|JWT| B
  H[GET /health<br/>Vercel Function] -->|roll_no, problem, commit| B
```

## Service models and responsibilities

- **Vercel frontend + health function:** managed application platform (PaaS). It serves the UI and the stateless `/health` function.
- **Supabase Auth, Postgres, Storage, and Edge Functions:** managed application platform services (PaaS). The browser is a SaaS client for club members.
- **Postgres:** tenant membership, file metadata, versions, share-token hashes, and append-only activity events.
- **Supabase Storage:** private object bytes only. Object paths start with the tenant UUID. No app-server disk is used.
- **Edge Functions:** validate the signed-in user and tenant membership, enforce upload quota and version retention, record activity, and issue temporary signed object URLs.

## Request flow

1. A member signs in through Supabase Auth. The UI receives a short-lived user JWT.
2. Every tenant-scoped request goes to an Edge Function with that JWT. The function validates it with Supabase Auth and checks `tenant_members` before reading or changing data.
3. An upload is validated for extension, content type, and size. The function uploads bytes to the private bucket, then calls the transaction `commit_file_version`. That transaction locks the tenant row, calculates the projected usage, rejects an over-quota upload, inserts the version, and returns any old object path to delete. The function removes the newly uploaded object if the database call fails and removes pruned objects after it succeeds.
4. A download is logged before the function returns a short-lived signed URL. A share link contains a random bearer token; only its SHA-256 hash is stored in Postgres. Link resolution checks the expiry and returns a signed URL that lasts 60 seconds. The share itself expires ten minutes after creation and then returns HTTP 410.
5. A restore copies the selected old object to a new object path and records it as a new version. This keeps version history and quota accounting consistent.

## Secret handling

The browser gets only the Supabase project URL and public anon/publishable key. The elevated secret/service-role key stays in the Supabase Edge Function environment. The Edge Function supports the current `SUPABASE_SECRET_KEYS` JSON map and legacy `SUPABASE_SERVICE_ROLE_KEY` environment variable. Never put an elevated key in frontend code, a public repository, or a screenshot.

## Scaling discussion for 800 users

- Vercel serves the static frontend through its CDN. Supabase Edge Functions are stateless: each request carries a user JWT, and no local file or session state is needed on a particular function instance.
- Supabase Auth handles identity; Postgres stores tenant metadata and membership; Storage stores file bytes. The UI does not send files through a Vercel function.
- Indexes support membership lookup by user, file-version listing by tenant, share listing by tenant, and activity history by tenant/time. RLS remains enabled as defense in depth for direct authenticated reads.
- Quota updates lock only the affected tenant row, so writes to different tenants can proceed separately. Uploads within one tenant serialize at the quota transaction to prevent concurrent requests from exceeding the 15 MB limit.
- This is an architecture argument, not a claim that 800 simultaneous users have been load-tested. Monitor the free-plan database, storage, and function usage; measure before claiming a production capacity number.

## Free-plan notes

The statement permits Vercel Hobby and Supabase Free, and requires zero cost. Supabase may pause a Free project after too little activity for a week; Vercel Hobby can pause features after free usage limits are reached. Check the current dashboard usage and never upgrade or add billing details.
