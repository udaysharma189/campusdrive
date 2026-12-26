import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = selector => document.querySelector(selector);
const CONFIG_KEY = "campusdrive.cloud.public-config.v1";
let config;
let supabase;
let authMode = "signin";
let workspaces = [];
let selectedWorkspace = null;
let currentFiles = [];
let currentShares = [];
let cloudView = "files";

function note(message, error = false) {
  const element = $("#cloudMessage");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.classList.add("show");
  clearTimeout(note.timer);
  note.timer = setTimeout(() => element.classList.remove("show"), 4200);
}

function visible(id, value) { $(id).classList.toggle("hidden", !value); }
function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes <= 0) return "0 KB";
  return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")} MB`;
}
function when(value) { return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
function ext(name) { return (name.split(".").pop() || "FILE").toUpperCase(); }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }

function validPublicKey(key) {
  if (key.startsWith("sb_publishable_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.role === "anon";
  } catch { return false; }
}

async function readBuildConfig() {
  try {
    const response = await fetch("/cloud-config.json", { cache: "no-store" });
    if (response.ok) {
      const value = await response.json();
      if (value.supabaseUrl && value.supabaseAnonKey) return value;
    }
  } catch { /* local-only setup can be entered below */ }
  try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || "null"); }
  catch { return null; }
}

async function configure(value, persistLocal = false) {
  const url = String(value.supabaseUrl || "").trim().replace(/\/$/, "");
  const key = String(value.supabaseAnonKey || "").trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) throw new Error("Enter the HTTPS URL shown in your Supabase project settings.");
  if (!validPublicKey(key)) throw new Error("Use the public anon/publishable key. A service-role or secret key is not allowed here.");
  config = { supabaseUrl: url, supabaseAnonKey: key };
  if (persistLocal) localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  supabase = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  visible("#setupPanel", false);
  const shareToken = new URLSearchParams(location.search).get("share");
  if (shareToken) await resolvePublicShare(shareToken);
  else await restoreLogin();
}

function initConfigScreen() {
  visible("#setupPanel", true);
  visible("#authPanel", false);
  visible("#dashboardPanel", false);
  const saved = (() => { try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || "null"); } catch { return null; } })();
  if (saved) {
    $("#projectUrl").value = saved.supabaseUrl || "";
    $("#publicKey").value = saved.supabaseAnonKey || "";
  }
}

async function restoreLogin() {
  const { data, error } = await supabase.auth.getSession();
  if (error) note(error.message, true);
  if (data.session) await showDashboard(data.session);
  else { visible("#authPanel", true); visible("#dashboardPanel", false); }
  supabase.auth.onAuthStateChange((_event, session) => {
    if (session) showDashboard(session);
    else { visible("#dashboardPanel", false); visible("#authPanel", true); }
  });
}

async function api(action, { method = "GET", tenantId = "", body = null, file = null, token = "" } = {}) {
  const query = new URLSearchParams({ action });
  if (tenantId) query.set("tenant_id", tenantId);
  if (action === "delete") query.set("file_id", body?.file_id || "");
  if (action === "download") query.set("version_id", body?.version_id || "");
  if (action === "share-resolve") query.set("token", token);
  const headers = { apikey: config.supabaseAnonKey };
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`;
  let requestBody;
  if (file) {
    requestBody = new FormData();
    requestBody.append("file", file);
  } else if (body) {
    headers["content-type"] = "application/json";
    requestBody = JSON.stringify(body);
  }
  const response = await fetch(`${config.supabaseUrl}/functions/v1/drive?${query.toString()}`, { method, headers, body: requestBody });
  let result;
  try { result = await response.json(); } catch { result = {}; }
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("[data-auth-mode]").forEach(button => button.classList.toggle("selected", button.dataset.authMode === mode));
  $("#authSubmit").textContent = mode === "signin" ? "Sign in" : "Create account";
  $("#authPassword").autocomplete = mode === "signin" ? "current-password" : "new-password";
}

async function showDashboard(session) {
  visible("#authPanel", false);
  visible("#dashboardPanel", true);
  visible("#workspaceActionPanel", false);
  visible("#resultCard", false);
  $("#signedInEmail").textContent = session.user.email || "Signed-in member";
  $("#helloTitle").textContent = `Welcome, ${(session.user.email || "member").split("@")[0]}`;
  await loadWorkspaces();
}

async function loadWorkspaces() {
  const result = await api("tenants");
  workspaces = (result.tenants || []).map(row => ({ ...row.tenants, role: row.role })).filter(row => row.id);
  const select = $("#workspaceSelect");
  if (!workspaces.length) {
    select.innerHTML = "<option>No workspace yet</option>";
    selectedWorkspace = null;
    visible("#workspaceActionPanel", true);
    $("#workspaceActionTitle").textContent = "Create your first workspace";
    $("#workspaceActionHint").textContent = "Start a private space for a club or department.";
    $("#workspaceActionLabel").firstChild.textContent = "Workspace name";
    $("#workspaceActionInput").placeholder = "Robotics Club";
    $("#workspaceActionSubmit").textContent = "Create workspace";
    $("#workspaceActionPanel").dataset.mode = "create";
    return;
  }
  select.innerHTML = workspaces.map(item => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("");
  const requestedId = selectedWorkspace && workspaces.some(item => item.id === selectedWorkspace.id) ? selectedWorkspace.id : workspaces[0].id;
  select.value = requestedId;
  selectedWorkspace = workspaces.find(item => item.id === requestedId);
  $("#rolePill").textContent = selectedWorkspace.role;
  visible("#workspaceActionPanel", false);
  await loadWorkspaceData();
}

async function loadWorkspaceData() {
  if (!selectedWorkspace) return;
  const result = await api("files", { tenantId: selectedWorkspace.id });
  currentFiles = result.files || [];
  const usage = result.usage || { used_bytes: 0, quota_bytes: 15_000_000 };
  const percent = Math.min(100, Math.round(Number(usage.used_bytes) / 15_000_000 * 100));
  $("#quotaText").textContent = `${formatBytes(usage.used_bytes)} of 15 MB used`;
  $("#quotaPct").textContent = `${percent}%`;
  $("#quotaFill").style.width = `${percent}%`;
  renderFiles();
  if (cloudView === "shares") await loadShares();
  if (cloudView === "activity") await loadActivity();
}

function renderFiles() {
  const rows = currentFiles.map(file => {
    const versions = file.versions || [];
    const latest = versions.at(-1);
    const total = versions.reduce((sum, version) => sum + Number(version.size_bytes), 0);
    return `<div class="cloud-file-row"><div class="cloud-file-name"><span class="doc-icon">${escapeHtml(ext(file.name))}</span><div><strong>${escapeHtml(file.name)}</strong><small>${versions.length} retained version${versions.length === 1 ? "" : "s"}</small></div></div><span>${when(file.updated_at)}</span><span>${formatBytes(total)} · ${versions.length} ver.</span><div class="file-actions"><button data-action="download" data-version="${latest?.id || ""}">Download</button><button data-action="versions" data-file="${file.id}">Versions</button><button data-action="share" data-file="${file.id}">Share</button><button class="danger" data-action="delete" data-file="${file.id}">Delete</button></div></div>`;
  }).join("");
  $("#cloudFileRows").innerHTML = rows;
  $("#cloudFilesEmpty").classList.toggle("hidden", currentFiles.length > 0);
}

async function loadShares() {
  if (!selectedWorkspace) return;
  const result = await api("shares", { tenantId: selectedWorkspace.id });
  currentShares = result.shares || [];
  $("#cloudShareRows").innerHTML = currentShares.map(share => `<div class="share-row"><div><strong>${escapeHtml(share.file_name)}</strong><small>Created ${when(share.created_at)}</small></div><span>Expires ${when(share.expires_at)}</span><span class="share-status ${share.active ? "" : "expired"}">${share.active ? "ACTIVE" : "EXPIRED"}</span><span class="small-note">Link shown at creation</span></div>`).join("");
  $("#cloudSharesEmpty").classList.toggle("hidden", currentShares.length > 0);
}

async function loadActivity() {
  if (!selectedWorkspace) return;
  const result = await api("activity", { tenantId: selectedWorkspace.id });
  const events = result.events || [];
  $("#cloudActivityRows").innerHTML = events.map(event => `<div class="activity-row"><div><strong>${escapeHtml(event.action)} ${escapeHtml(event.file_name || "workspace")}</strong><small>${escapeHtml(JSON.stringify(event.details || {}))}</small></div><span>${event.user_id === null ? "Share visitor" : "Workspace member"}</span><span>${when(event.created_at)}</span></div>`).join("");
  $("#cloudActivityEmpty").classList.toggle("hidden", events.length > 0);
}

function showCloudView(view) {
  cloudView = view;
  $("#cloudFilesView").classList.toggle("hidden", view !== "files");
  $("#cloudSharesView").classList.toggle("hidden", view !== "shares");
  $("#cloudActivityView").classList.toggle("hidden", view !== "activity");
  document.querySelectorAll("[data-cloud-view]").forEach(button => button.classList.toggle("active", button.dataset.cloudView === view));
  if (view === "shares") loadShares().catch(error => note(error.message, true));
  if (view === "activity") loadActivity().catch(error => note(error.message, true));
}

function showDialog(title, text, content) {
  const dialog = $("#cloudDialog");
  $("#cloudDialogBody").innerHTML = `<div class="dialog-head"><div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(text)}</p></div><button data-close aria-label="Close">×</button></div>${content}`;
  if (!dialog.open) dialog.showModal();
}

async function openVersions(fileId) {
  const file = currentFiles.find(item => item.id === fileId);
  if (!file) return;
  const versions = [...(file.versions || [])].reverse();
  const html = versions.map((version, index) => {
    const isCurrent = index === 0;
    return `<div class="version-item"><div><strong>Version ${version.version_no}${isCurrent ? " · current" : ""}</strong><small>${when(version.created_at)} · ${formatBytes(version.size_bytes)}</small></div>${isCurrent ? `<button data-action="download" data-version="${version.id}">Download</button>` : `<button data-action="restore" data-file="${file.id}" data-version="${version.id}">Restore</button>`}</div>`;
  }).join("");
  showDialog("Version history", `${file.name} · all retained versions count against quota`, html || "<p>No versions.</p>");
}

async function downloadVersion(versionId) {
  const result = await api("download", { tenantId: selectedWorkspace.id, body: { version_id: versionId } });
  const anchor = document.createElement("a");
  anchor.href = result.signed_url;
  anchor.target = "_blank";
  anchor.rel = "noopener";
  anchor.click();
  await loadWorkspaceData();
}

async function shareFile(fileId) {
  const result = await api("create-share", { method: "POST", tenantId: selectedWorkspace.id, body: { file_id: fileId } });
  showDialog("Temporary share link", "This link expires ten minutes after creation.", `<div class="invite-row"><input id="shareLinkValue" readonly value="${escapeHtml(result.share_url)}"><button class="quiet-button" id="copyShareLink">Copy</button></div><p>When opened, the API checks expiry and issues a 60-second signed download URL.</p>`);
}

async function resolvePublicShare(token) {
  visible("#setupPanel", false); visible("#authPanel", false); visible("#dashboardPanel", false); visible("#sharePanel", true);
  try {
    const result = await api("share-resolve", { token });
    $("#shareTitle").textContent = result.file_name;
    $("#shareMessage").textContent = `Valid until ${when(result.expires_at)}. The download URL itself lasts 60 seconds.`;
    $("#shareDownload").href = result.signed_url;
    $("#shareDownload").download = result.file_name;
    visible("#shareDownload", true);
  } catch (error) {
    $("#shareTitle").textContent = "This share link expired or is invalid";
    $("#shareMessage").textContent = error.message;
    visible("#shareDownload", false);
  }
}

$("#configForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await configure({ supabaseUrl: $("#projectUrl").value, supabaseAnonKey: $("#publicKey").value }, true);
    note("Supabase connected. Sign in or create your dedicated evaluator account.");
  } catch (error) { note(error.message, true); }
});

document.querySelectorAll("[data-auth-mode]").forEach(button => button.addEventListener("click", () => setAuthMode(button.dataset.authMode)));
$("#authForm").addEventListener("submit", async event => {
  event.preventDefault();
  const email = $("#authEmail").value.trim();
  const password = $("#authPassword").value;
  try {
    const result = authMode === "signin"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/cloud.html` } });
    if (result.error) throw result.error;
    if (authMode === "signup" && !result.data.session) note("Account created. Check your email, confirm the account, then sign in.");
    else if (result.data.session) await showDashboard(result.data.session);
  } catch (error) { note(error.message || "Sign-in failed.", true); }
});

$("#signOut").addEventListener("click", async () => { await supabase.auth.signOut(); visible("#dashboardPanel", false); visible("#authPanel", true); });
$("#workspaceSelect").addEventListener("change", async event => {
  selectedWorkspace = workspaces.find(item => item.id === event.target.value);
  $("#rolePill").textContent = selectedWorkspace?.role || "Member";
  await loadWorkspaceData();
});

$("#newWorkspace").addEventListener("click", () => {
  visible("#workspaceActionPanel", true); visible("#resultCard", false);
  $("#workspaceActionEyebrow").textContent = "NEW TENANT";
  $("#workspaceActionTitle").textContent = "Create a workspace";
  $("#workspaceActionHint").textContent = "Each club or department receives a private 15 MB quota.";
  $("#workspaceActionLabel").firstChild.textContent = "Workspace name";
  $("#workspaceActionInput").placeholder = "Robotics Club";
  $("#workspaceActionSubmit").textContent = "Create workspace";
  $("#workspaceActionPanel").dataset.mode = "create";
});
$("#joinWorkspace").addEventListener("click", () => {
  visible("#workspaceActionPanel", true); visible("#resultCard", false);
  $("#workspaceActionEyebrow").textContent = "INVITATION";
  $("#workspaceActionTitle").textContent = "Join a workspace";
  $("#workspaceActionHint").textContent = "Enter the invite code shared by the owner.";
  $("#workspaceActionLabel").firstChild.textContent = "Invite code";
  $("#workspaceActionInput").placeholder = "A1B2C3D4E5F6";
  $("#workspaceActionSubmit").textContent = "Join workspace";
  $("#workspaceActionPanel").dataset.mode = "join";
});
$("#cancelWorkspaceAction").addEventListener("click", () => visible("#workspaceActionPanel", false));
$("#workspaceActionForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const value = $("#workspaceActionInput").value.trim();
    const result = $("#workspaceActionPanel").dataset.mode === "create"
      ? await api("create-tenant", { method: "POST", body: { name: value } })
      : await api("join-tenant", { method: "POST", body: { invite_code: value } });
    visible("#workspaceActionPanel", false);
    if (result.invite_code) {
      $("#inviteCodeDisplay").textContent = result.invite_code;
      $("#resultCard").dataset.tenantId = result.tenant.id;
      visible("#resultCard", true);
    } else {
      selectedWorkspace = { ...result.tenant, role: result.role };
      await loadWorkspaces();
      note(`Joined ${result.tenant.name}.`);
    }
  } catch (error) { note(error.message, true); }
});
$("#copyInviteCode").addEventListener("click", async () => { await navigator.clipboard.writeText($("#inviteCodeDisplay").textContent); note("Invite code copied."); });
$("#continueAfterCreate").addEventListener("click", async () => {
  selectedWorkspace = { id: $("#resultCard").dataset.tenantId, role: "owner" };
  visible("#resultCard", false);
  await loadWorkspaces();
});

$("#cloudFileInput").addEventListener("change", async event => {
  const files = [...event.target.files];
  event.target.value = "";
  for (const file of files) {
    try {
      const result = await api("upload", { method: "POST", tenantId: selectedWorkspace.id, file });
      note(`Uploaded ${file.name}.`);
    } catch (error) { note(`${file.name}: ${error.message}`, true); }
  }
  await loadWorkspaceData();
});

document.querySelectorAll("[data-cloud-view]").forEach(button => button.addEventListener("click", () => showCloudView(button.dataset.cloudView)));
document.addEventListener("click", async event => {
  if (event.target.closest("[data-close]")) { $("#cloudDialog").close(); return; }
  if (event.target.closest("#copyShareLink")) {
    await navigator.clipboard.writeText($("#shareLinkValue").value);
    note("Share link copied.");
    return;
  }
  const control = event.target.closest("[data-action]");
  if (!control) return;
  const { action, file, version, share } = control.dataset;
  try {
    if (action === "download") { $("#cloudDialog").open && $("#cloudDialog").close(); await downloadVersion(version); }
    if (action === "versions") await openVersions(file);
    if (action === "share") await shareFile(file);
    if (action === "restore") {
      await api("restore", { method: "POST", tenantId: selectedWorkspace.id, body: { file_id: file, version_id: version } });
      $("#cloudDialog").open && $("#cloudDialog").close();
      note("Older version restored as the newest version.");
      await loadWorkspaceData();
    }
    if (action === "delete") {
      const item = currentFiles.find(row => row.id === file);
      if (!confirm(`Delete ${item?.name || "this file"} and all retained versions?`)) return;
      await api("delete", { method: "DELETE", tenantId: selectedWorkspace.id, body: { file_id: file } });
      note("File and retained versions deleted.");
      await loadWorkspaceData();
    }
  } catch (error) { note(error.message, true); }
});

async function start() {
  const built = await readBuildConfig();
  if (built?.supabaseUrl && built?.supabaseAnonKey) {
    try { await configure(built, false); }
    catch (error) { initConfigScreen(); note(error.message, true); }
  } else initConfigScreen();
}

start();
