# Cloud API contract

Routes below are handled by `https://<project-ref>.supabase.co/functions/v1/drive`. Private actions validate the Supabase user JWT and tenant membership. A tenant ID from the browser is a request parameter, never proof of access. The elevated key stays in Supabase Edge Function secrets.

| Method | Query | Body / result | Rules |
|---|---|---|---|
| GET | `?action=tenants` | Current member's workspaces and roles | Returns only memberships for the JWT user. |
| POST | `?action=create-tenant` | `{ "name": "Robotics Club" }` | Creates owner workspace and one-time invite code. |
| POST | `?action=join-tenant` | `{ "invite_code": "…" }` | Redeems code as member; rejects unknown code. |
| GET | `?action=files&tenant_id=<id>` | File rows, three retained versions, usage | Tenant membership required. |
| POST | `?action=upload&tenant_id=<id>` | Multipart body with `file` | PDF/PNG/JPG/DOCX only; quota transaction counts all retained versions. |
| GET | `?action=download&tenant_id=<id>&version_id=<id>` | `{ "signed_url": "…", "expires_in": 60 }` | Membership required; logs download. |
| POST | `?action=restore&tenant_id=<id>` | `{ "file_id": "…", "version_id": "…" }` | Copies prior object into a new version; keeps newest three. |
| DELETE | `?action=delete&tenant_id=<id>&file_id=<id>` | `{ "ok": true }` | Deletes metadata and every object after checking membership. |
| POST | `?action=create-share&tenant_id=<id>` | `{ "share_url": "…", "expires_at": "…" }` | Random bearer token; stores only SHA-256 hash; expires in ten minutes. |
| GET | `?action=share-resolve&token=<token>` | `{ "file_name": "…", "signed_url": "…" }` | Public route; invalid or expired token returns HTTP 410. Signed URL lasts 60 seconds. |
| GET | `?action=shares&tenant_id=<id>` | Share metadata and active/expired status | Membership required. Raw tokens are not stored or returned. |
| GET | `?action=activity&tenant_id=<id>` | Latest tenant events | Membership required; newest first. |

The separate Vercel `GET /health` function returns `{ "roll_no": "…", "problem": 3, "commit": "…" }` without auth. It is read-only deployment metadata.

The supplied assessment document requires `/health` to include `roll_no`, `problem`, and `commit`. Set the student's roll number as a Vercel environment variable and verify the returned values before entering them in the form.
