# Two-to-three minute cloud demo outline

Record your own screen after deployment and explain the work in your own words. This outline is not a demo video. Disclose AI assistance as required by the form.

**0:00–0:20 — Scope and architecture**

“CampusDrive is a multi-tenant file vault. The frontend is hosted on Vercel. Supabase provides authentication, Postgres metadata, private object storage, and stateless API functions.”

**0:20–0:45 — Tenant isolation**

Create or select a file in one workspace, then switch to another and show separate files and quota. Explain that the API checks membership on each request; hiding another tenant in the UI is not security.

**0:45–1:15 — Upload, quota, and versioning**

Upload a PDF or image, then upload another file with the same name. Open version history. Explain that the 15 MB quota counts all retained versions and that the oldest version is deleted when a fourth is added.

**1:15–1:35 — Restore and activity**

Restore an earlier version, then open the activity log. Point out that the restore becomes a new latest version and the log records the actor and time.

**1:35–1:55 — Expiring share**

Create a share link and open it in a private window. Explain that the token hash is stored server-side and the function returns a 60-second signed URL until the ten-minute share expiry.

**1:55–2:00 — Health endpoint**

Open `/health` and explain its `roll_no`, `problem`, and `commit` fields. Show that the `commit` value matches the deployed GitHub revision.
