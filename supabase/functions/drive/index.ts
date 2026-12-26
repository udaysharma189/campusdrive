import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";

function environmentKey(legacyName: string, namedMap: string) {
  const legacy = Deno.env.get(legacyName)?.trim();
  if (legacy) return legacy;
  try {
    const values = JSON.parse(Deno.env.get(namedMap) || "{}");
    if (typeof values.default === "string") return values.default;
    const first = Object.values(values).find(value => typeof value === "string");
    return typeof first === "string" ? first : "";
  } catch {
    return "";
  }
}

const SUPABASE_ANON_KEY = environmentKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
const SERVICE_ROLE_KEY = environmentKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
const BUCKET = "campusdrive-files";
const LIMIT_BYTES = 15_000_000;
const KEEP_VERSIONS = 3;
const SHARE_TTL_SECONDS = 10 * 60;
const ALLOWED: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": Deno.env.get("APP_ORIGIN") || "*",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    },
  });
}

function fail(message: string, status = 400) {
  return response({ error: message }, status);
}

function adminClient() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("Supabase function keys are missing");
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function requireUser(request: Request) {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) throw new Error("AUTH_REQUIRED");
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error("AUTH_REQUIRED");
  return data.user;
}

async function verifyMember(db: ReturnType<typeof adminClient>, tenantId: string, userId: string) {
  const { data, error } = await db.from("tenant_members")
    .select("role").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("TENANT_ACCESS_DENIED");
  return data.role as string;
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes = 24) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, "0")).join("");
}

async function logEvent(db: ReturnType<typeof adminClient>, event: {
  tenant_id: string; user_id: string | null; action: string; file_id?: string | null;
  file_name?: string | null; details?: Record<string, unknown>;
}) {
  const { error } = await db.from("activity_events").insert({
    tenant_id: event.tenant_id,
    user_id: event.user_id,
    action: event.action,
    file_id: event.file_id || null,
    file_name: event.file_name || null,
    details: event.details || {},
  });
  if (error) throw error;
}

async function tenantUsage(db: ReturnType<typeof adminClient>, tenantId: string) {
  const { data, error } = await db.from("file_versions").select("size_bytes").eq("tenant_id", tenantId);
  if (error) throw error;
  return (data || []).reduce((total: number, row: { size_bytes: number | string }) => total + Number(row.size_bytes), 0);
}

async function removeObjects(db: ReturnType<typeof adminClient>, paths: string[]) {
  const clean = [...new Set(paths.filter(Boolean))];
  if (!clean.length) return;
  const { error } = await db.storage.from(BUCKET).remove(clean);
  if (error) console.error("Object cleanup failed", error.message);
}

async function uploadObject(db: ReturnType<typeof adminClient>, tenantId: string, file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const contentType = ALLOWED[extension];
  if (!contentType || (file.type && file.type !== contentType)) throw new Error("FILE_TYPE_REJECTED");
  if (!file.size) throw new Error("EMPTY_FILE_REJECTED");
  if (file.size > LIMIT_BYTES) throw new Error(`FILE_TOO_LARGE: ${LIMIT_BYTES} bytes maximum`);
  if (file.name.includes("/") || file.name.includes("\\") || file.name.length > 180) throw new Error("INVALID_FILE_NAME");
  const objectPath = `${tenantId}/${crypto.randomUUID()}.${extension}`;
  const { error } = await db.storage.from(BUCKET).upload(objectPath, file, {
    contentType,
    upsert: false,
    cacheControl: "60",
  });
  if (error) throw error;
  return { objectPath, contentType };
}

async function commitVersion(db: ReturnType<typeof adminClient>, input: {
  tenantId: string; userId: string; name: string; path: string; size: number; type: string;
}) {
  const { data, error } = await db.rpc("commit_file_version", {
    p_tenant_id: input.tenantId,
    p_user_id: input.userId,
    p_file_name: input.name,
    p_object_path: input.path,
    p_size_bytes: input.size,
    p_content_type: input.type,
  });
  if (error) {
    await removeObjects(db, [input.path]);
    throw new Error(error.message);
  }
  await removeObjects(db, Array.isArray(data?.deleted_object_paths) ? data.deleted_object_paths : []);
  return data;
}

async function handle(request: Request) {
  if (request.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": Deno.env.get("APP_ORIGIN") || "*",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    },
  });

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "";
  const db = adminClient();

  if (action === "share-resolve" && request.method === "GET") {
    const token = url.searchParams.get("token") || "";
    if (token.length < 32 || token.length > 128) return fail("SHARE_INVALID", 410);
    const tokenHash = await digest(token);
    const { data: share, error } = await db.from("share_links")
      .select("id,tenant_id,file_id,expires_at,revoked_at")
      .eq("token_hash", tokenHash).maybeSingle();
    if (error) throw error;
    if (!share || share.revoked_at || Date.parse(share.expires_at) <= Date.now()) return fail("SHARE_EXPIRED", 410);
    const { data: versions, error: versionError } = await db.from("file_versions")
      .select("id,object_path,size_bytes,content_type,version_no")
      .eq("tenant_id", share.tenant_id).eq("file_id", share.file_id)
      .order("version_no", { ascending: false }).limit(1);
    if (versionError) throw versionError;
    const latest = versions?.[0];
    const { data: file, error: fileError } = await db.from("files").select("name")
      .eq("id", share.file_id).eq("tenant_id", share.tenant_id).maybeSingle();
    if (fileError) throw fileError;
    if (!latest || !file) return fail("FILE_UNAVAILABLE", 404);
    const { data: signed, error: signedError } = await db.storage.from(BUCKET).createSignedUrl(latest.object_path, 60, { download: file.name });
    if (signedError) throw signedError;
    await logEvent(db, { tenant_id: share.tenant_id, user_id: null, action: "download", file_id: share.file_id, file_name: file.name, details: { via_share: true } });
    return response({ file_name: file.name, signed_url: signed.signedUrl, expires_at: share.expires_at });
  }

  let user;
  try { user = await requireUser(request); }
  catch { return fail("Please sign in again.", 401); }

  if (action === "tenants" && request.method === "GET") {
    const { data, error } = await db.from("tenant_members")
      .select("tenant_id,role,tenants(id,name,created_at)").eq("user_id", user.id);
    if (error) throw error;
    return response({ tenants: data || [] });
  }

  if (action === "create-tenant" && request.method === "POST") {
    const body = await request.json();
    const name = String(body.name || "").trim();
    if (name.length < 2 || name.length > 80) return fail("Workspace name must be 2 to 80 characters.");
    const inviteCode = randomHex(6).toUpperCase();
    const { data: created, error: createError } = await db.from("tenants")
      .insert({ name, invite_code_hash: await digest(inviteCode), quota_bytes: LIMIT_BYTES }).select("id,name").single();
    if (createError) throw createError;
    const { error: memberError } = await db.from("tenant_members").insert({ tenant_id: created.id, user_id: user.id, role: "owner" });
    if (memberError) {
      await db.from("tenants").delete().eq("id", created.id);
      throw memberError;
    }
    await logEvent(db, { tenant_id: created.id, user_id: user.id, action: "invite", details: { event: "workspace_created" } });
    return response({ tenant: created, role: "owner", invite_code: inviteCode });
  }

  if (action === "join-tenant" && request.method === "POST") {
    const body = await request.json();
    const code = String(body.invite_code || "").trim().toUpperCase();
    const { data: found, error } = await db.from("tenants").select("id,name")
      .eq("invite_code_hash", await digest(code)).maybeSingle();
    if (error) throw error;
    if (!found) return fail("Invite code not found.", 404);
    const { error: memberError } = await db.from("tenant_members")
      .upsert({ tenant_id: found.id, user_id: user.id, role: "member" }, { onConflict: "tenant_id,user_id", ignoreDuplicates: true });
    if (memberError) throw memberError;
    await logEvent(db, { tenant_id: found.id, user_id: user.id, action: "join", details: {} });
    return response({ tenant: found, role: "member" });
  }

  const tenantId = url.searchParams.get("tenant_id") || "";
  if (!tenantId) return fail("tenant_id is required.");
  try { await verifyMember(db, tenantId, user.id); }
  catch { return fail("You are not a member of this workspace.", 403); }

  if (action === "files" && request.method === "GET") {
    const { data: files, error } = await db.from("files").select("id,tenant_id,name,created_at,updated_at")
      .eq("tenant_id", tenantId).order("updated_at", { ascending: false });
    if (error) throw error;
    const ids = (files || []).map(file => file.id);
    const { data: versions, error: versionError } = ids.length
      ? await db.from("file_versions").select("id,file_id,version_no,size_bytes,content_type,created_at").eq("tenant_id", tenantId).in("file_id", ids).order("version_no", { ascending: true })
      : { data: [], error: null };
    if (versionError) throw versionError;
    const used = (versions || []).reduce((sum, version) => sum + Number(version.size_bytes), 0);
    return response({ files: (files || []).map(file => ({ ...file, versions: (versions || []).filter(version => version.file_id === file.id) })), usage: { used_bytes: used, quota_bytes: LIMIT_BYTES, remaining_bytes: Math.max(0, LIMIT_BYTES - used) } });
  }

  if (action === "upload" && request.method === "POST") {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return fail("A file is required.");
    try {
      const uploaded = await uploadObject(db, tenantId, file);
      const result = await commitVersion(db, { tenantId, userId: user.id, name: file.name, path: uploaded.objectPath, size: file.size, type: uploaded.contentType });
      return response({ ok: true, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed.";
      return fail(message, message.includes("QUOTA_EXCEEDED") ? 413 : 400);
    }
  }

  if (action === "download" && request.method === "GET") {
    const versionId = url.searchParams.get("version_id") || "";
    const { data: version, error } = await db.from("file_versions").select("id,file_id,object_path,version_no")
      .eq("id", versionId).eq("tenant_id", tenantId).maybeSingle();
    if (error) throw error;
    if (!version) return fail("Version not found.", 404);
    const { data: file, error: fileError } = await db.from("files").select("name").eq("id", version.file_id).eq("tenant_id", tenantId).single();
    if (fileError) throw fileError;
    const { data: signed, error: signedError } = await db.storage.from(BUCKET).createSignedUrl(version.object_path, 60, { download: file.name });
    if (signedError) throw signedError;
    await logEvent(db, { tenant_id: tenantId, user_id: user.id, action: "download", file_id: version.file_id, file_name: file.name, details: { version_no: version.version_no } });
    return response({ signed_url: signed.signedUrl, expires_in: 60 });
  }

  if (action === "restore" && request.method === "POST") {
    const body = await request.json();
    const fileId = String(body.file_id || "");
    const versionId = String(body.version_id || "");
    const { data: source, error: sourceError } = await db.from("file_versions")
      .select("id,file_id,object_path,size_bytes,content_type").eq("id", versionId).eq("file_id", fileId).eq("tenant_id", tenantId).maybeSingle();
    if (sourceError) throw sourceError;
    if (!source) return fail("Version not found.", 404);
    const { data: file, error: fileError } = await db.from("files").select("name").eq("id", fileId).eq("tenant_id", tenantId).single();
    if (fileError) throw fileError;
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const newPath = `${tenantId}/${crypto.randomUUID()}.${ext}`;
    const { error: copyError } = await db.storage.from(BUCKET).copy(source.object_path, newPath);
    if (copyError) throw copyError;
    try {
      const result = await commitVersion(db, { tenantId, userId: user.id, name: file.name, path: newPath, size: Number(source.size_bytes), type: source.content_type });
      await logEvent(db, { tenant_id: tenantId, user_id: user.id, action: "restore", file_id: fileId, file_name: file.name, details: { restored_version_id: versionId } });
      return response({ ok: true, result });
    } catch (error) {
      await removeObjects(db, [newPath]);
      throw error;
    }
  }

  if (action === "delete" && request.method === "DELETE") {
    const fileId = url.searchParams.get("file_id") || "";
    const { data: file, error: fileError } = await db.from("files").select("id,name")
      .eq("id", fileId).eq("tenant_id", tenantId).maybeSingle();
    if (fileError) throw fileError;
    if (!file) return fail("File not found.", 404);
    const { data: versions, error: versionsError } = await db.from("file_versions").select("object_path")
      .eq("file_id", fileId).eq("tenant_id", tenantId);
    if (versionsError) throw versionsError;
    await logEvent(db, { tenant_id: tenantId, user_id: user.id, action: "delete", file_id: file.id, file_name: file.name, details: { version_count: versions?.length || 0 } });
    const { error: deleteError } = await db.from("files").delete().eq("id", fileId).eq("tenant_id", tenantId);
    if (deleteError) throw deleteError;
    await removeObjects(db, (versions || []).map(version => version.object_path));
    return response({ ok: true });
  }

  if (action === "create-share" && request.method === "POST") {
    const body = await request.json();
    const fileId = String(body.file_id || "");
    const { data: file, error: fileError } = await db.from("files").select("id,name")
      .eq("id", fileId).eq("tenant_id", tenantId).maybeSingle();
    if (fileError) throw fileError;
    if (!file) return fail("File not found.", 404);
    const token = randomHex(24);
    const expiresAt = new Date(Date.now() + SHARE_TTL_SECONDS * 1000).toISOString();
    const { data: share, error: shareError } = await db.from("share_links").insert({
      tenant_id: tenantId, file_id: fileId, token_hash: await digest(token), created_by: user.id, expires_at: expiresAt,
    }).select("id,expires_at").single();
    if (shareError) throw shareError;
    await logEvent(db, { tenant_id: tenantId, user_id: user.id, action: "share", file_id: fileId, file_name: file.name, details: { expires_at: expiresAt } });
    const base = Deno.env.get("APP_ORIGIN") || request.headers.get("origin") || "";
    const link = base ? `${base.replace(/\/$/, "")}/cloud.html?share=${token}` : `cloud.html?share=${token}`;
    return response({ share_url: link, expires_at: share.expires_at });
  }

  if (action === "activity" && request.method === "GET") {
    const { data, error } = await db.from("activity_events").select("id,action,file_name,details,created_at,user_id")
      .eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    return response({ events: data || [] });
  }

  if (action === "shares" && request.method === "GET") {
    const { data: shares, error } = await db.from("share_links")
      .select("id,file_id,created_at,expires_at,revoked_at")
      .eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(100);
    if (error) throw error;
    const ids = (shares || []).map(share => share.file_id);
    const { data: files, error: filesError } = ids.length
      ? await db.from("files").select("id,name").in("id", ids)
      : { data: [], error: null };
    if (filesError) throw filesError;
    return response({ shares: (shares || []).map(share => ({
      ...share,
      file_name: (files || []).find(file => file.id === share.file_id)?.name || "Removed file",
      active: !share.revoked_at && Date.parse(share.expires_at) > Date.now(),
    })) });
  }

  return fail("Unknown action.", 404);
}

Deno.serve(async request => {
  try { return await handle(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    console.error("CampusDrive API error", message);
    if (message === "AUTH_REQUIRED") return fail("Please sign in again.", 401);
    if (message === "TENANT_ACCESS_DENIED") return fail("Workspace access denied.", 403);
    return fail(message, 500);
  }
});
