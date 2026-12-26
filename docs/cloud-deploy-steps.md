# CampusDrive cloud deployment steps

The working deadline supplied in chat is **27 December 2026, 7:00 PM IST**. Check that the faculty's updated Google Form shows the same cutoff before submitting. The original Problem 3 values are 15 MB per tenant, ten-minute share links, three retained versions, and PDF/PNG/JPG/DOCX.

This project uses a static Vercel frontend, one Vercel `/health` function, Supabase Auth, Supabase Postgres, a private Supabase Storage bucket, and a stateless Supabase Edge Function.

## 1. Make the student's own public repository

1. Keep **Problem 3: CampusDrive** as the selected problem before the first commit.
2. In the student's GitHub account, create a new **public** repository named `campusdrive` (or another clear name). Keep the repository empty when creating it.
3. Put this project folder's contents in that repository, then make the first commit under the student's own GitHub account. `public/cloud-config.json` is ignored and must not be committed.
4. The submission requires an individual project and an AI-tools declaration. Review the generated code and document AI help accurately before making the own-work declaration.

## 2. Create the free Supabase project

1. Create a Supabase project on the **Free** plan. Skip paid trials and upgrades; do not enter a card.
2. Keep the database password somewhere private. Do not put it in GitHub or send it in chat.
3. In the Supabase dashboard, open **SQL Editor**, paste the contents of `docs/schema.sql`, and run it once. It creates the tenant, membership, file, version, share, and activity tables, enables row-level security, and adds the quota transaction.
4. Open **Storage → Buckets**. Create a bucket named `campusdrive-files` with **Public bucket off**. Set the maximum file size to **15 MB** and allowed content types to:
   - `application/pdf`
   - `image/png`
   - `image/jpeg`
   - `application/vnd.openxmlformats-officedocument.wordprocessingml.document`
5. Do not add client-side Storage upload policies. The Edge Function performs membership checks and writes through its server key.
6. In **Project Settings → API Keys**, copy the project URL and the public anon/publishable key for Vercel later. Never copy a secret/service-role key into the frontend or Vercel's public build config.

## 3. Deploy the Supabase Edge Function

1. The CLI is installed as a local project dependency. Its npm-based installer requires Node.js 20 or later; this laptop has Node.js 25.6.1. See the [official Windows instructions](https://supabase.com/docs/guides/local-development/cli/getting-started).
2. Open PowerShell in this project folder and run:

   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy drive
   ```

   Find `YOUR_PROJECT_REF` in Supabase **Project Settings → General**. If the CLI asks for the database password, enter it in the CLI prompt only.
3. The `supabase/config.toml` setting disables the platform's automatic JWT gate for this shared function because public share links also call it. The function still verifies a signed-in user's JWT for every private action. Do not remove that code-level check.
4. Current Supabase projects provide the elevated function key through `SUPABASE_SECRET_KEYS`; older projects may also provide `SUPABASE_SERVICE_ROLE_KEY`. This function accepts both forms. Keep the elevated key inside Supabase.

## 4. Deploy the frontend to Vercel Hobby

1. Sign in to Vercel and import the student's public GitHub repository. Choose **Hobby** and **Other** as the framework preset. Do not start a paid trial or add a card.
2. Before deploying, add these environment variables to the Vercel project:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | The project URL from Supabase, such as `https://project-ref.supabase.co` |
   | `SUPABASE_ANON_KEY` | The public anon or publishable key only |
   | `ROLL_NO` | The student's roll number, entered directly in Vercel |

   Vercel supplies `VERCEL_GIT_COMMIT_SHA` for Git deployments. Do not set `SUPABASE_SERVICE_ROLE_KEY` in Vercel.
3. Keep the project build command as `npm run build` and output directory as `public`, then deploy.
4. Open the deployment URL plus `/health`. Confirm the JSON shows the student's roll number, `problem: 3`, and a real commit hash. If it shows `PRACTICE-ONLY` or `local-practice`, the environment or deployment is not ready.
5. In Supabase **Authentication → URL Configuration**, set the Vercel URL as the Site URL and add `https://YOUR-VERCEL-DOMAIN/cloud.html` as an allowed redirect URL.
6. Open `https://YOUR-VERCEL-DOMAIN/cloud.html`, create/sign in to a test account, create a workspace, and keep the invite code. The form requires a test login for evaluators.

## 5. Verify the features and prepare submission

1. Upload a small PDF, then upload another PDF with the same name. Confirm the version count increases.
2. Restore an older version and confirm it appears as the newest version.
3. Create a second workspace and confirm its files and quota are separate. Use another account or a private browser window to join with the invite code.
4. Create a share link, open it in a private window, and confirm it downloads. Wait ten minutes and confirm the same link is rejected.
5. Try an unsupported file type and a file that exceeds the remaining quota. Both should be rejected.
6. Use `docs/architecture.svg` for the architecture diagram. Finish the README and record a 2–3 minute demo that shows the deployed app and `/health`.
7. Fill the form before the updated closing time with the live frontend URL, `/health` URL, public GitHub repo, video, diagram, services by layer, evaluator test login, AI declaration, and own-work declaration. Do not submit a claim you have not checked yourself.

## Cost and free-tier reminders

- Use only the listed free services. Do not add billing details, accept a paid upgrade, or deploy to a personal AWS, Google Cloud, or DigitalOcean account.
- Supabase says free projects can pause after a week with too little activity. Vercel Hobby pauses features after free usage limits are exceeded. Check current usage in both dashboards.
- If anything shows a price, trial, card request, or pay-as-you-go choice, stop at that screen and choose the free option or ask faculty.
