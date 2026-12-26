# CampusDrive

CampusDrive is a multi-tenant file vault for ABES clubs and departments. The project includes a cloud app built for Vercel + Supabase and a separate browser-only practice demo.

## Current setup status

The cloud app is deployed on the free Vercel and Supabase plans. Open the [CampusDrive cloud app](https://campusdrive-beta.vercel.app/cloud.html) or its [health endpoint](https://campusdrive-beta.vercel.app/health). The separate local practice demo below remains browser-only and does not connect to cloud services.

## Cloud features

- Email/password sign-in and tenant workspaces with invite codes.
- Private Supabase Storage bucket; files are accessed through short-lived signed URLs.
- 15,000,000-byte quota per tenant; all retained versions count toward usage.
- PDF, PNG, JPG, and DOCX uploads; up to three versions per file.
- Ten-minute share tokens; only token hashes are stored in Postgres.
- Tenant-scoped activity history and version restore.
- A read-only `/health` response with roll number, problem number, and deployment commit.

## Deploy

Follow [the cloud deployment steps](docs/cloud-deploy-steps.md). The order matters: create the Supabase project, run the schema, create the private bucket, deploy the Edge Function, then connect the public GitHub repository to Vercel Hobby.

The browser bundle needs only a Supabase project URL and a public anon/publishable key. Never put a Supabase secret/service-role key in browser code, a repository, or a screenshot. The function reads its elevated key from the Supabase Edge Function environment.

## Local practice demo

Requirements: Node.js 18 or newer.

```powershell
node server.mjs
```

Open `http://localhost:4173`. It returns practice-only values from `/health` and stores demo files in the current browser profile. It does not connect to Supabase or object storage.

## Assessment references

- [Architecture](docs/cloud-architecture.md)
- [Database schema](docs/schema.sql)
- [API contract](docs/api-contract.md)
- [Demo script](docs/demo-script.md)
- [README submission template](docs/README-template.md)
- [Architecture diagram](docs/architecture.svg)
- [Architecture diagram (PNG)](docs/architecture.png)

The supplied Problem 3 statement gives the same parameters to every participant: 15 MB, ten-minute share links, three versions, and four allowed file types. It does not calculate a personal variant from roll-number digits.

## AI use

This starter was produced with AI assistance. Before submitting, review and understand the implementation, test the deployed features yourself, disclose the AI assistance in the form, and follow the faculty's own-work declaration exactly. Do not state that you wrote or verified parts you have not personally reviewed.
