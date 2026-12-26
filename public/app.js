const LIMIT_BYTES = 15_000_000;
const SHARE_TTL = 10 * 60 * 1000;
const KEEP_VERSIONS = 3;
const STATE_KEY = "campusdrive.practice.state.v1";
const DB_NAME = "campusdrive-practice-files";
const ALLOWED = {
  pdf: { mime: "application/pdf", label: "PDF" },
  png: { mime: "image/png", label: "PNG" },
  jpg: { mime: "image/jpeg", label: "JPG" },
  jpeg: { mime: "image/jpeg", label: "JPG" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "DOCX" }
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const modal = $("#modal");
const modalBody = $("#modalBody");
let state = loadState();
let dbPromise;
let view = "files";
let typeMode = "all";

function makeTenant(name) {
  return { id: crypto.randomUUID(), name, inviteCode: randomCode(), createdAt: Date.now(), files: [], shares: [], activities: [] };
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  return [...bytes].map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATE_KEY));
    if (parsed?.tenants?.length) return parsed;
  } catch { /* start with the practice sample */ }
  const first = makeTenant("Robotics Club");
  const second = makeTenant("Design Department");
  return { currentTenantId: first.id, tenants: [first, second] };
}

function saveState() { localStorage.setItem(STATE_KEY, JSON.stringify(state)); }
function tenant() { return state.tenants.find(t => t.id === state.currentTenantId) || state.tenants[0]; }
function allFileVersions(t = tenant()) { return t.files.flatMap(f => f.versions || []); }
function usedBytes(t = tenant()) { return allFileVersions(t).reduce((total, version) => total + version.size, 0); }
function fmtBytes(bytes) { return bytes <= 0 ? "0 KB" : bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")} MB`; }
function fileExt(name) { return (name.split(".").pop() || "").toLowerCase(); }
function displayType(name) { return ALLOWED[fileExt(name)]?.label || "FILE"; }
function friendlyTime(value) {
  const date = new Date(value);
  const now = Date.now();
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function longTime(value) { return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
function esc(value) { return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
function currentFile(id) { return tenant().files.find(f => f.id === id); }

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("blobs", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function blobStore(method, record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("blobs", "readwrite");
    const store = tx.objectStore("blobs");
    const request = method === "put" ? store.put(record) : method === "get" ? store.get(record) : store.delete(record);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function logAction(action, fileName, detail = "") {
  const t = tenant();
  t.activities.unshift({ id: crypto.randomUUID(), action, fileName, detail, actor: "Demo member", at: Date.now() });
  t.activities = t.activities.slice(0, 120);
  saveState();
}

function toast(title, message = "", isError = false) {
  const node = document.createElement("div");
  node.className = `toast${isError ? " error" : ""}`;
  node.innerHTML = `<strong>${esc(title)}</strong>${message ? `<small>${esc(message)}</small>` : ""}`;
  $("#toastRegion").append(node);
  setTimeout(() => node.remove(), 4000);
}

function render() {
  renderTenantPicker();
  renderQuota();
  renderFiles();
  renderShared();
  renderActivity();
  renderView();
}

function renderTenantPicker() {
  const select = $("#tenantSelect");
  select.innerHTML = state.tenants.map(t => `<option value="${t.id}" ${t.id === state.currentTenantId ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  const name = tenant().name;
  $("#tenantInitial").textContent = name.trim().charAt(0).toUpperCase() || "W";
  $("#tenantNameFoot").textContent = name;
}

function renderQuota() {
  const used = usedBytes();
  const percent = Math.min(100, Math.round(used / LIMIT_BYTES * 100));
  $("#quotaPercent").textContent = `${percent}%`;
  $("#quotaBar").style.width = `${percent}%`;
  $("#quotaCaption").textContent = `${fmtBytes(used)} of 15 MB used`;
  $("#fileCount").textContent = tenant().files.length;
  $("#sectionCount").textContent = tenant().files.length;
}

function renderFiles() {
  const query = $("#searchInput").value.trim().toLowerCase();
  const files = [...tenant().files].filter(file => {
    const nameMatches = file.name.toLowerCase().includes(query);
    const ext = fileExt(file.name);
    const typeMatches = typeMode === "all" || (typeMode === "image" ? ["png", "jpg", "jpeg"].includes(ext) : ext === typeMode);
    return nameMatches && typeMatches;
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  $("#fileRows").innerHTML = files.map(file => {
    const latest = file.versions[file.versions.length - 1];
    const type = displayType(file.name).toLowerCase();
    const totalSize = file.versions.reduce((n, version) => n + version.size, 0);
    return `<div class="file-row">
      <div class="file-main"><span class="file-type-icon ${type}">${displayType(file.name)}</span><div class="file-title"><strong title="${esc(file.name)}">${esc(file.name)}</strong><small>In ${esc(tenant().name)}</small></div></div>
      <div class="file-cell">${friendlyTime(file.updatedAt)}</div>
      <div class="file-cell"><span class="version-pill">${fmtBytes(totalSize)} · ${file.versions.length} version${file.versions.length === 1 ? "" : "s"}</span></div>
      <div class="file-owner"><span class="owner-mini">U</span> You</div>
      <button class="row-menu" data-action="menu" data-id="${file.id}" aria-label="Actions for ${esc(file.name)}">···</button>
    </div>`;
  }).join("");
  const empty = files.length === 0;
  $("#emptyState").classList.toggle("visible", empty);
  $("#fileRows").classList.toggle("hidden", empty);
  $("#tableSummary").textContent = `${tenant().files.length} file${tenant().files.length === 1 ? "" : "s"}`;
  $("#sectionTitle").innerHTML = `Your files <span id="sectionCount">${tenant().files.length}</span>`;
}

function renderShared() {
  const active = tenant().shares.filter(share => share.expiresAt > Date.now());
  $("#activeShares").textContent = `${active.length} active`;
  $("#sharedEmpty").style.display = active.length ? "none" : "block";
  $("#sharedRows").innerHTML = active.map(share => `<div class="shared-item"><span class="share-symbol">↗</span><div class="shared-meta"><strong>${esc(share.fileName)}</strong><small>Created ${friendlyTime(share.createdAt)}</small></div><span class="shared-expiry">Expires in ${Math.max(1, Math.ceil((share.expiresAt - Date.now()) / 60000))} min</span><button class="row-menu" data-action="copyShare" data-id="${share.id}" aria-label="Copy share link">↗</button></div>`).join("");
}

function renderActivity() {
  const events = tenant().activities;
  $("#activityEmpty").style.display = events.length ? "none" : "block";
  const symbols = { upload: "↑", download: "↓", share: "↗", restore: "↶", delete: "×", tenant: "✳" };
  const past = { upload: "uploaded", download: "downloaded", share: "shared", restore: "restored", delete: "deleted", tenant: "created" };
  $("#activityRows").innerHTML = events.map(event => `<div class="activity-item"><span class="activity-symbol">${symbols[event.action] || "•"}</span><div class="activity-meta"><strong>${esc(event.actor)} ${past[event.action] || event.action} ${esc(event.fileName || "a workspace")}</strong><small>${esc(event.detail || tenant().name)}</small></div><span class="activity-time">${longTime(event.at)}</span></div>`).join("");
}

function renderView() {
  $("#filesView").classList.toggle("hidden", view !== "files");
  $("#filesSectionHead").classList.toggle("hidden", view !== "files");
  $("#dropzone").classList.toggle("hidden", view !== "files");
  $("#fileListWrap").classList.toggle("hidden", view !== "files");
  $("#tableFoot").classList.toggle("hidden", view !== "files");
  $("#sharedView").classList.toggle("hidden", view !== "shared");
  $("#activityView").classList.toggle("hidden", view !== "activity");
  const labels = { files: "All files", shared: "Shared links", activity: "Activity log" };
  $("#crumbView").textContent = labels[view];
  $$(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === view));
}

function showModal(title, description, content, buttons = []) {
  modalBody.innerHTML = `<div class="modal-head"><div><h2>${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ""}</div><button class="modal-close" data-close aria-label="Close">×</button></div>${content}${buttons.length ? `<div class="modal-actions">${buttons.map(button => `<button class="${button.className || "secondary-button"}" data-modal-action="${button.action}">${esc(button.label)}</button>`).join("")}</div>` : ""}`;
  if (!modal.open) modal.showModal();
}

function closeModal() { if (modal.open) modal.close(); }

function extensionAllowed(file) {
  const ext = fileExt(file.name);
  if (!ALLOWED[ext]) return false;
  const expected = ALLOWED[ext].mime;
  return !file.type || file.type === expected || (ext === "jpg" && file.type === "image/pjpeg") || (ext === "jpeg" && file.type === "image/pjpeg");
}

function matchingFile(name) { return tenant().files.find(file => file.name.toLowerCase() === name.toLowerCase()); }

async function uploadFiles(fileList) {
  const files = [...fileList];
  for (const file of files) {
    if (!extensionAllowed(file)) {
      toast("That file type is not allowed", "CampusDrive accepts PDF, PNG, JPG, and DOCX files.", true);
      continue;
    }
    const existing = matchingFile(file.name);
    const versions = existing?.versions || [];
    const pruneBytes = versions.length >= KEEP_VERSIONS ? versions[0].size : 0;
    const projected = usedBytes() + file.size - pruneBytes;
    if (projected > LIMIT_BYTES) {
      const left = Math.max(0, LIMIT_BYTES - usedBytes());
      toast("Workspace quota reached", `This upload needs ${fmtBytes(file.size)}; ${fmtBytes(left)} remains in the 15 MB quota.`, true);
      continue;
    }
    const blobId = crypto.randomUUID();
    await blobStore("put", { id: blobId, blob: file, name: file.name, type: file.type || ALLOWED[fileExt(file.name)].mime });
    const version = { id: crypto.randomUUID(), blobId, size: file.size, type: file.type || ALLOWED[fileExt(file.name)].mime, createdAt: Date.now() };
    if (existing) {
      existing.versions.push(version);
      existing.updatedAt = version.createdAt;
      while (existing.versions.length > KEEP_VERSIONS) {
        const oldest = existing.versions.shift();
        await blobStore("delete", oldest.blobId);
      }
    } else {
      tenant().files.push({ id: crypto.randomUUID(), name: file.name, createdAt: version.createdAt, updatedAt: version.createdAt, versions: [version] });
    }
    saveState();
    logAction("upload", file.name, `Stored ${fmtBytes(file.size)} as version ${existing ? existing.versions.length : 1}`);
    toast(existing ? "New version saved" : "File added", file.name);
  }
  render();
}

async function downloadVersion(file, version, viaShare = false) {
  const record = await blobStore("get", version.blobId);
  if (!record?.blob) {
    toast("This local file is missing", "Browser data may have been cleared. Upload it again for this practice demo.", true);
    return;
  }
  const href = URL.createObjectURL(record.blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = file.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
  if (!viaShare) logAction("download", file.name, `Downloaded version ${file.versions.indexOf(version) + 1}`);
  render();
}

function openFileMenu(id) {
  const file = currentFile(id);
  if (!file) return;
  showModal(file.name, `${file.versions.length} stored version${file.versions.length === 1 ? "" : "s"} · ${fmtBytes(file.versions.reduce((a, v) => a + v.size, 0))} counted against quota`, `<div class="stat-grid"><div><small>Latest version</small><strong>${longTime(file.updatedAt)}</strong></div><div><small>File type</small><strong>${displayType(file.name)}</strong></div><div><small>Workspace</small><strong>${esc(tenant().name)}</strong></div></div><div class="modal-actions" style="justify-content:flex-start;margin-top:14px"><button class="secondary-button" data-action="download" data-id="${file.id}">↓ Download</button><button class="secondary-button" data-action="versions" data-id="${file.id}">◷ Versions</button><button class="secondary-button" data-action="share" data-id="${file.id}">↗ Share</button><button class="secondary-button danger-button" data-action="delete" data-id="${file.id}">× Delete</button></div><p class="modal-note">This is local practice data. No file leaves this browser.</p>`);
}

function openVersions(id) {
  const file = currentFile(id);
  if (!file) return;
  const rows = [...file.versions].reverse().map((version, index) => {
    const actualIndex = file.versions.length - index - 1;
    const isCurrent = actualIndex === file.versions.length - 1;
    return `<div class="version-card ${isCurrent ? "current" : ""}"><span class="file-type-icon ${displayType(file.name).toLowerCase()}">${displayType(file.name)}</span><div><strong>Version ${actualIndex + 1}${isCurrent ? " · current" : ""}</strong><small>${longTime(version.createdAt)} · ${fmtBytes(version.size)}</small></div>${isCurrent ? `<button data-action="download" data-id="${file.id}" data-version="${version.id}">Download</button>` : `<button data-action="restore" data-id="${file.id}" data-version="${version.id}">Restore</button>`}</div>`;
  }).join("");
  showModal("Version history", `${file.name} · older versions count toward the workspace quota`, `<div class="version-list">${rows}</div><p class="modal-note">Only the newest three versions are kept. A restore adds a new version and may remove the oldest one.</p>`);
}

function shareUrl(token) { return `${location.origin}${location.pathname}#share=${encodeURIComponent(token)}`; }

function createShare(id) {
  const file = currentFile(id);
  if (!file) return;
  const token = [...crypto.getRandomValues(new Uint8Array(18))].map(x => x.toString(16).padStart(2, "0")).join("");
  const share = { id: crypto.randomUUID(), token, fileId: file.id, fileName: file.name, tenantId: tenant().id, createdAt: Date.now(), expiresAt: Date.now() + SHARE_TTL };
  tenant().shares.unshift(share);
  logAction("share", file.name, "Created a link that expires in 10 minutes");
  saveState();
  showModal("A small window to this file", "This practice link expires in ten minutes and works only in this browser profile.", `<div class="modal-field"><label for="shareUrlField">Temporary link</label><div class="copy-field"><input id="shareUrlField" readonly value="${esc(shareUrl(token))}"><button class="secondary-button" id="copyShareButton">Copy</button></div></div><div class="info-box"><strong>Expires at ${longTime(share.expiresAt)}.</strong><br>In a cloud build, the server must validate the token and return a short-lived object-storage URL.</div>`);
  render();
}

async function restoreVersion(fileId, versionId) {
  const file = currentFile(fileId);
  const source = file?.versions.find(version => version.id === versionId);
  if (!file || !source) return;
  const pruneBytes = file.versions.length >= KEEP_VERSIONS ? file.versions[0].size : 0;
  const projected = usedBytes() + source.size - pruneBytes;
  if (projected > LIMIT_BYTES) {
    toast("Restore would exceed quota", `The restored version needs ${fmtBytes(source.size)}; the 15 MB workspace limit would be crossed.`, true);
    return;
  }
  const stored = await blobStore("get", source.blobId);
  if (!stored?.blob) { toast("This version is missing", "Browser data may have been cleared.", true); return; }
  const newBlobId = crypto.randomUUID();
  await blobStore("put", { id: newBlobId, blob: stored.blob, name: file.name, type: source.type });
  file.versions.push({ id: crypto.randomUUID(), blobId: newBlobId, size: source.size, type: source.type, createdAt: Date.now() });
  file.updatedAt = Date.now();
  while (file.versions.length > KEEP_VERSIONS) {
    const oldest = file.versions.shift();
    await blobStore("delete", oldest.blobId);
  }
  logAction("restore", file.name, `Restored an earlier version as version ${file.versions.length}`);
  saveState();
  closeModal();
  render();
  toast("Version restored", "The restored content is now the newest version.");
}

async function deleteFile(id) {
  const file = currentFile(id);
  if (!file) return;
  showModal("Remove this file?", "This removes every retained version from this local practice workspace.", `<div class="info-box"><strong>${esc(file.name)}</strong><br>${file.versions.length} version${file.versions.length === 1 ? "" : "s"} · ${fmtBytes(file.versions.reduce((n, version) => n + version.size, 0))}</div>`, [{ label: "Keep file", action: "close" }, { label: "Remove file", action: "confirmDelete", className: "secondary-button danger-button" }]);
  modal.dataset.deleteId = id;
}

async function confirmDelete(id) {
  const file = currentFile(id);
  if (!file) return;
  const name = file.name;
  for (const version of file.versions) await blobStore("delete", version.blobId);
  tenant().files = tenant().files.filter(item => item.id !== id);
  tenant().shares = tenant().shares.filter(share => share.fileId !== id);
  logAction("delete", name, "Removed all retained versions");
  saveState();
  closeModal();
  render();
  toast("File removed", name);
}

function inviteMember() {
  showModal("Invite someone in", "Share this code with a member of your club or department.", `<div class="invite-code">${esc(tenant().inviteCode)}</div><div class="info-box"><strong>Owner + member roles.</strong><br>This local demo shows the invite flow. A cloud version must redeem codes on the server and store membership in the database.</div><div class="modal-actions"><button class="secondary-button" id="copyInviteButton">Copy code</button></div>`);
}

function createTenant() {
  showModal("Create a workspace", "Each tenant gets a private 15 MB quota in the problem statement.", `<div class="modal-field"><label for="newTenantName">Club or department</label><input id="newTenantName" maxlength="48" placeholder="For example, Robotics Club"></div>`, [{ label: "Cancel", action: "close" }, { label: "Create workspace", action: "createTenant", className: "primary-button" }]);
}

function joinTenant() {
  showModal("Join a workspace", "Enter the invite code shared by its owner.", `<div class="modal-field"><label for="inviteCodeInput">Invite code</label><input id="inviteCodeInput" maxlength="6" placeholder="A1B2C3" autocomplete="off"></div><p class="modal-note">This simulated code is stored in this browser only.</p>`, [{ label: "Cancel", action: "close" }, { label: "Join workspace", action: "joinTenant", className: "primary-button" }]);
}

function aboutDemo() {
  showModal("About this practice demo", "A local learning reference for the CampusDrive problem statement.", `<div class="info-box"><strong>Local only.</strong> File bytes are stored in this browser's IndexedDB. Tenant membership and activity are local demo records. The expiring link works in the same browser profile only.<br><br><strong>Cloud requirements.</strong> A real build needs authenticated REST APIs, tenant checks on every request, a cloud object store, database row-level security, and server-validated expiring links.<br><br>This practice copy was made after the form deadline. It is not a deployed or valid hackathon submission.</div>`, [{ label: "Got it", action: "close", className: "primary-button" }]);
}

async function resolveShare() {
  const token = new URLSearchParams(location.hash.slice(1)).get("share");
  if (!token) return;
  const share = state.tenants.flatMap(t => t.shares.map(s => ({ ...s, tenant: t }))).find(item => item.token === token);
  history.replaceState(null, "", location.pathname);
  if (!share || share.expiresAt <= Date.now()) {
    showModal("This link has expired", "The temporary link can no longer open this file.", `<div class="info-box">Share links expire ten minutes after they are created.</div>`, [{ label: "Close", action: "close", className: "primary-button" }]);
    return;
  }
  const file = share.tenant.files.find(item => item.id === share.fileId);
  const latest = file?.versions.at(-1);
  if (!file || !latest) {
    showModal("This file is no longer available", "It may have been removed from its workspace.", "", [{ label: "Close", action: "close", className: "primary-button" }]);
    return;
  }
  const previous = state.currentTenantId;
  state.currentTenantId = share.tenant.id;
  saveState();
  await downloadVersion(file, latest, true);
  state.currentTenantId = previous;
  saveState();
  render();
  showModal("File downloaded", "This local share was valid and the latest version was downloaded.", `<div class="info-box"><strong>${esc(file.name)}</strong><br>Link expiry: ${longTime(share.expiresAt)}</div>`, [{ label: "Close", action: "close", className: "primary-button" }]);
}

$("#tenantSelect").addEventListener("change", event => {
  state.currentTenantId = event.target.value;
  saveState();
  render();
  toast("Workspace changed", `Now viewing ${tenant().name}.`);
});

$("#tenantMenu").addEventListener("click", () => showModal("Workspace options", "Keep each club and department in its own tenant space.", `<div class="modal-actions" style="justify-content:flex-start;margin-top:0"><button class="secondary-button" id="createTenantChoice">＋ Create workspace</button><button class="secondary-button" id="joinTenantChoice">↗ Join with invite code</button></div><p class="modal-note">A cloud implementation must enforce membership in the API and database, not only in the interface.</p>`));
$("#inviteButton").addEventListener("click", inviteMember);
$("#quotaDetails").addEventListener("click", () => showModal("How the quota works", "The problem statement says every stored version counts.", `<div class="info-box"><strong>15 MB per tenant.</strong> The demo uses 15,000,000 bytes as the hard cap.<br><br>When a fourth version is saved, the oldest version is removed and its bytes stop counting. A new file or restore is rejected if the projected retained storage would go over the cap.</div>`));
$("#helpButton").addEventListener("click", aboutDemo);
$("#aboutLink").addEventListener("click", event => { event.preventDefault(); aboutDemo(); });
$("#uploadButton").addEventListener("click", () => $("#fileInput").click());
$("#browseButton").addEventListener("click", () => $("#fileInput").click());
$("#emptyUpload").addEventListener("click", () => $("#fileInput").click());
$("#fileInput").addEventListener("change", async event => { await uploadFiles(event.target.files); event.target.value = ""; });
$("#searchInput").addEventListener("input", renderFiles);
$("#typeFilter").addEventListener("click", event => {
  const modes = ["all", "pdf", "image", "docx"];
  typeMode = modes[(modes.indexOf(typeMode) + 1) % modes.length];
  const labels = { all: "All types", pdf: "PDF files", image: "Images", docx: "DOCX files" };
  event.currentTarget.innerHTML = `${labels[typeMode]} <span>⌄</span>`;
  renderFiles();
});

$("#dropzone").addEventListener("dragover", event => { event.preventDefault(); event.currentTarget.classList.add("dragging"); });
$("#dropzone").addEventListener("dragleave", event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove("dragging"); });
$("#dropzone").addEventListener("drop", async event => { event.preventDefault(); event.currentTarget.classList.remove("dragging"); await uploadFiles(event.dataTransfer.files); });

$$(".nav-item").forEach(button => button.addEventListener("click", () => { view = button.dataset.view; renderView(); }));

document.addEventListener("click", async event => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;
  if (action === "menu") openFileMenu(id);
  if (action === "download") {
    const file = currentFile(id);
    const version = file?.versions.find(item => item.id === target.dataset.version) || file?.versions.at(-1);
    closeModal();
    if (file && version) await downloadVersion(file, version);
  }
  if (action === "versions") openVersions(id);
  if (action === "share") createShare(id);
  if (action === "restore") await restoreVersion(id, target.dataset.version);
  if (action === "delete") await deleteFile(id);
  if (action === "copyShare") {
    const share = tenant().shares.find(item => item.id === id);
    if (share) { await navigator.clipboard?.writeText(shareUrl(share.token)); toast("Link copied", "It expires ten minutes after it was created."); }
  }
});

modal.addEventListener("click", async event => {
  if (event.target === modal || event.target.closest("[data-close]")) { closeModal(); return; }
  const actionButton = event.target.closest("[data-modal-action]");
  if (actionButton) {
    const action = actionButton.dataset.modalAction;
    if (action === "close") closeModal();
    if (action === "confirmDelete") await confirmDelete(modal.dataset.deleteId);
    if (action === "createTenant") {
      const name = $("#newTenantName")?.value.trim();
      if (!name) { toast("Give the workspace a name", "A club or department name is required.", true); return; }
      const created = makeTenant(name);
      state.tenants.push(created);
      state.currentTenantId = created.id;
      logAction("tenant", name, "Created a private workspace");
      saveState(); closeModal(); render(); toast("Workspace created", `Invite code: ${created.inviteCode}`);
    }
    if (action === "joinTenant") {
      const code = $("#inviteCodeInput")?.value.trim().toUpperCase();
      const found = state.tenants.find(item => item.inviteCode === code);
      if (!found) { toast("Invite code not found", "This practice code must exist in this browser profile.", true); return; }
      state.currentTenantId = found.id; saveState(); closeModal(); render(); toast("Workspace joined", found.name);
    }
  }
  if (event.target.closest("#copyShareButton")) {
    const field = $("#shareUrlField");
    try { await navigator.clipboard.writeText(field.value); toast("Link copied", "It expires ten minutes after creation."); }
    catch { field.select(); document.execCommand("copy"); toast("Link copied", "It expires ten minutes after creation."); }
  }
  if (event.target.closest("#copyInviteButton")) {
    try { await navigator.clipboard.writeText(tenant().inviteCode); toast("Invite code copied"); }
    catch { toast("Invite code", tenant().inviteCode); }
  }
  if (event.target.closest("#createTenantChoice")) { closeModal(); createTenant(); }
  if (event.target.closest("#joinTenantChoice")) { closeModal(); joinTenant(); }
});

document.addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });

render();
resolveShare();
