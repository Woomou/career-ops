#!/usr/bin/env node

import http from "node:http";
import { copyFile, readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import yaml from "js-yaml";

const ROOT = resolve(new URL(".", import.meta.url).pathname);
const PORT = Number(process.env.PORT || process.env.CAREER_OPS_PREVIEW_PORT || 4177);
const LANGS = new Set(["zh", "en"]);

const USER_FILES = {
  cv: "cv.md",
  profile: "config/profile.yml",
  custom: "modes/_profile.md",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function sendJson(res, status, payload) {
  send(res, status, JSON.stringify(payload), {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
}

function isSafeProfileName(name) {
  return /^[a-zA-Z0-9_-]+$/.test(name);
}

async function readMaybe(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

function parseYaml(text) {
  if (!text.trim()) return {};
  try {
    return yaml.load(text) || {};
  } catch (error) {
    return { __parseError: error.message };
  }
}

function labelForProfile(name) {
  const labels = {
    "vision-robotics": "视觉/机器人工程师",
    "ai-algorithm-application": "AI/算法/应用工程师",
    "product-manager": "产品经理",
    "trade-business-manager": "商贸经理",
  };
  return labels[name] ?? name.split(/[-_]/g).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ");
}

async function isActiveProfile(name, lang = "zh") {
  const activeProfile = await readMaybe(join(ROOT, USER_FILES.profile));
  const activeCv = await readMaybe(join(ROOT, USER_FILES.cv));
  const candidateProfile = await readMaybe(join(ROOT, "profiles", name, "profile.yml"));
  const candidateCv = await readMaybe(join(ROOT, "profiles", name, `cv.${lang}.md`));
  return Boolean(activeProfile && candidateProfile && activeProfile === candidateProfile && activeCv === candidateCv);
}

async function listProfiles() {
  const dir = join(ROOT, "profiles");
  const entries = await readdir(dir, { withFileTypes: true });
  const profiles = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (!isSafeProfileName(name)) continue;

    const profilePath = join(dir, name, "profile.yml");
    const customPath = join(dir, name, "_profile.md");
    const zhPath = join(dir, name, "cv.zh.md");
    const enPath = join(dir, name, "cv.en.md");
    if (!existsSync(profilePath) || !existsSync(customPath) || !existsSync(zhPath) || !existsSync(enPath)) continue;

    const profileRaw = await readMaybe(profilePath);
    const profile = parseYaml(profileRaw);
    profiles.push({
      name,
      label: labelForProfile(name),
      headline: profile?.narrative?.headline || "",
      targetRoles: profile?.target_roles?.primary || [],
      activeZh: await isActiveProfile(name, "zh"),
      activeEn: await isActiveProfile(name, "en"),
    });
  }

  const order = ["vision-robotics", "ai-algorithm-application", "product-manager", "trade-business-manager"];
  return profiles.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

async function getProfilePayload(name, lang = "zh") {
  if (!isSafeProfileName(name)) {
    const error = new Error("Invalid profile name");
    error.status = 400;
    throw error;
  }
  if (!LANGS.has(lang)) {
    const error = new Error("Invalid language");
    error.status = 400;
    throw error;
  }

  const profileDir = join(ROOT, "profiles", name);
  const info = await stat(profileDir).catch(() => null);
  if (!info?.isDirectory()) {
    const error = new Error(`Profile not found: ${name}`);
    error.status = 404;
    throw error;
  }

  const cvRaw = await readMaybe(join(profileDir, `cv.${lang}.md`));
  const profileRaw = await readMaybe(join(profileDir, "profile.yml"));
  const customRaw = await readMaybe(join(profileDir, "_profile.md"));
  const sourceRaw = await readMaybe(join(profileDir, "source-notes.md"));
  const profile = parseYaml(profileRaw);

  return {
    name,
    lang,
    label: labelForProfile(name),
    active: await isActiveProfile(name, lang),
    profile,
    profileRaw,
    customRaw,
    sourceRaw,
    sourceHtml: renderMarkdown(sourceRaw),
    cvRaw,
    cvHtml: renderMarkdown(cvRaw),
  };
}

async function activateProfile(name, lang = "zh") {
  const payload = await getProfilePayload(name, lang);
  const src = join(ROOT, "profiles", name);

  await copyFile(join(src, `cv.${lang}.md`), join(ROOT, USER_FILES.cv));
  await copyFile(join(src, "profile.yml"), join(ROOT, USER_FILES.profile));
  await copyFile(join(src, "_profile.md"), join(ROOT, USER_FILES.custom));

  return { ok: true, active: name, lang, label: payload.label };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function inlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

function renderMarkdown(markdown) {
  const lines = markdown.split(/\r?\n/);
  const html = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      closeList();
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = Math.min(heading[1].length + 1, 4);
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${inlineMarkdown(bullet[1])}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${inlineMarkdown(trimmed)}</p>`);
  }

  closeList();
  return html.join("\n");
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function pageHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>career-ops preview</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f7f8;
      --panel: #ffffff;
      --panel-soft: #f9fafb;
      --text: #17202a;
      --muted: #697586;
      --line: #dce2e8;
      --blue: #2563eb;
      --green: #16845b;
      --amber: #9a6700;
      --shadow: 0 1px 2px rgba(16, 24, 40, .06);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      line-height: 1.45;
    }
    button { font: inherit; }
    .shell { min-height: 100vh; display: grid; grid-template-columns: 320px minmax(0, 1fr); }
    aside { border-right: 1px solid var(--line); background: var(--panel); padding: 20px; position: sticky; top: 0; height: 100vh; overflow: auto; }
    main { padding: 22px; min-width: 0; }
    .brand { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
    .brand h1 { font-size: 18px; margin: 0; letter-spacing: 0; }
    .status { border: 1px solid var(--line); border-radius: 999px; color: var(--green); padding: 3px 9px; font-size: 12px; white-space: nowrap; background: #f1fbf6; }
    .profile-list { display: grid; gap: 8px; }
    .profile-button { width: 100%; text-align: left; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); padding: 11px; cursor: pointer; min-height: 76px; transition: border-color .12s ease, background .12s ease; }
    .profile-button:hover { border-color: #a8b3c2; background: #fbfcfd; }
    .profile-button.active { border-color: var(--blue); background: #f3f7ff; }
    .profile-name { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 650; margin-bottom: 5px; }
    .active-pill { color: var(--blue); font-size: 11px; font-weight: 650; white-space: nowrap; }
    .profile-headline { color: var(--muted); font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
    .title-block { min-width: 0; }
    .title-block h2 { font-size: 22px; margin: 0 0 4px; letter-spacing: 0; }
    .title-block p { margin: 0; color: var(--muted); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
    .button { border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 8px; padding: 8px 11px; cursor: pointer; min-height: 36px; }
    .button.primary { background: var(--blue); border-color: var(--blue); color: white; }
    .button.segment.active { background: #eaf1ff; border-color: var(--blue); color: var(--blue); font-weight: 650; }
    .button:disabled { opacity: .6; cursor: not-allowed; }
    .tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--line); margin-bottom: 16px; overflow-x: auto; }
    .tab { border: 0; background: transparent; color: var(--muted); padding: 10px 12px; cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
    .tab.active { color: var(--blue); border-bottom-color: var(--blue); font-weight: 650; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
    .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow); min-width: 0; }
    .panel-header { padding: 13px 15px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 12px; align-items: center; }
    .panel-header h3 { margin: 0; font-size: 14px; letter-spacing: 0; }
    .panel-body { padding: 15px; }
    .cv { max-width: 900px; background: #fff; }
    .cv h2 { font-size: 19px; margin: 18px 0 8px; }
    .cv h3 { font-size: 15px; margin: 18px 0 7px; border-bottom: 1px solid var(--line); padding-bottom: 5px; }
    .cv h4 { font-size: 13px; margin: 14px 0 5px; }
    .cv p, .cv li { font-size: 13px; }
    .cv p { margin: 7px 0; }
    .cv ul { padding-left: 18px; margin: 7px 0 12px; }
    .cv li + li { margin-top: 5px; }
    .meta-grid { display: grid; gap: 12px; }
    .meta-section { border-bottom: 1px solid var(--line); padding-bottom: 12px; }
    .meta-section:last-child { border-bottom: 0; padding-bottom: 0; }
    .meta-section h4 { margin: 0 0 8px; font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { border: 1px solid var(--line); background: var(--panel-soft); border-radius: 999px; padding: 4px 8px; font-size: 12px; color: #334155; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid var(--line); padding: 8px 6px; vertical-align: top; text-align: left; }
    th { color: var(--muted); font-weight: 650; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.5; color: #243041; }
    .notice { color: var(--amber); font-size: 12px; min-height: 18px; }
    .empty { color: var(--muted); padding: 28px; text-align: center; }
    @media (max-width: 980px) {
      .shell { grid-template-columns: 1fr; }
      aside { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--line); }
      .layout { grid-template-columns: 1fr; }
      .toolbar { align-items: flex-start; flex-direction: column; }
      .actions { justify-content: flex-start; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <aside>
      <div class="brand">
        <h1>career-ops preview</h1>
        <span class="status">local</span>
      </div>
      <div id="profileList" class="profile-list"></div>
    </aside>

    <main>
      <div class="toolbar">
        <div class="title-block">
          <h2 id="profileTitle">Loading</h2>
          <p id="profileSubtitle"></p>
        </div>
        <div class="actions">
          <button data-lang="zh" class="button segment active" type="button">中文</button>
          <button data-lang="en" class="button segment" type="button">English</button>
          <button id="refreshButton" class="button" type="button">Refresh</button>
          <button id="activateButton" class="button primary" type="button">Activate</button>
        </div>
      </div>
      <div id="notice" class="notice"></div>

      <div class="tabs">
        <button class="tab active" data-tab="cv" type="button">CV</button>
        <button class="tab" data-tab="profile" type="button">Profile</button>
        <button class="tab" data-tab="source" type="button">Sources</button>
        <button class="tab" data-tab="raw" type="button">Raw</button>
      </div>

      <div id="content"></div>
    </main>
  </div>

  <script>
    const state = { profiles: [], currentName: "", current: null, tab: "cv", lang: "zh" };
    const profileList = document.querySelector("#profileList");
    const profileTitle = document.querySelector("#profileTitle");
    const profileSubtitle = document.querySelector("#profileSubtitle");
    const activateButton = document.querySelector("#activateButton");
    const refreshButton = document.querySelector("#refreshButton");
    const content = document.querySelector("#content");
    const notice = document.querySelector("#notice");

    function escapeHtml(value) {
      return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
    }

    async function api(path, options) {
      const response = await fetch(path, { headers: { "content-type": "application/json" }, ...options });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || response.statusText);
      return payload;
    }

    async function loadProfiles(preferredName = state.currentName) {
      state.profiles = await api("/api/profiles");
      const active = state.profiles.find((profile) => state.lang === "zh" ? profile.activeZh : profile.activeEn);
      const selected = state.profiles.find((profile) => profile.name === preferredName) || active || state.profiles[0];
      renderProfileList();
      if (selected) await loadProfile(selected.name);
    }

    async function loadProfile(name) {
      state.currentName = name;
      state.current = await api("/api/profile/" + encodeURIComponent(name) + "?lang=" + encodeURIComponent(state.lang));
      profileTitle.textContent = state.current.label;
      profileSubtitle.textContent = state.current.profile?.narrative?.headline || "";
      activateButton.disabled = Boolean(state.current.active);
      activateButton.textContent = state.current.active ? "Active" : "Activate";
      renderProfileList();
      renderContent();
    }

    function renderProfileList() {
      profileList.innerHTML = state.profiles.map((profile) => {
        const active = state.lang === "zh" ? profile.activeZh : profile.activeEn;
        const activePill = active ? '<span class="active-pill">active</span>' : "";
        return '<button class="profile-button ' + (profile.name === state.currentName ? "active" : "") + '" data-profile="' + escapeHtml(profile.name) + '" type="button">' +
          '<div class="profile-name"><span>' + escapeHtml(profile.label) + '</span>' + activePill + '</div>' +
          '<div class="profile-headline">' + escapeHtml(profile.headline || profile.targetRoles.join(", ")) + '</div>' +
        '</button>';
      }).join("");

      profileList.querySelectorAll("[data-profile]").forEach((button) => {
        button.addEventListener("click", () => loadProfile(button.dataset.profile));
      });
    }

    function renderContent() {
      if (!state.current) {
        content.innerHTML = '<div class="panel empty">No profile loaded</div>';
        return;
      }
      if (state.tab === "profile") renderProfileTab();
      else if (state.tab === "source") renderSourceTab();
      else if (state.tab === "raw") renderRawTab();
      else renderCvTab();
    }

    function renderCvTab() {
      content.innerHTML = '<div class="layout">' +
        '<section class="panel"><div class="panel-header"><h3>CV</h3><span>' + escapeHtml(state.current.name + " / " + state.lang) + '</span></div><div class="panel-body cv">' + state.current.cvHtml + '</div></section>' +
        '<aside class="panel"><div class="panel-header"><h3>Signals</h3></div><div class="panel-body">' + renderSignals() + '</div></aside>' +
      '</div>';
    }

    function renderProfileTab() {
      const profile = state.current.profile || {};
      const archetypes = profile.target_roles?.archetypes || [];
      const proofPoints = profile.narrative?.proof_points || [];
      content.innerHTML = '<div class="layout">' +
        '<section class="panel"><div class="panel-header"><h3>Archetypes</h3></div><div class="panel-body">' +
          '<table><thead><tr><th>Name</th><th>Fit</th><th>Track</th><th>Sell when</th></tr></thead><tbody>' +
          archetypes.map((item) => '<tr><td>' + escapeHtml(item.name) + '</td><td>' + escapeHtml(item.fit) + '</td><td>' + escapeHtml(item.track || "") + '</td><td>' + escapeHtml(item.sell_when || "") + '</td></tr>').join("") +
          '</tbody></table>' +
        '</div></section>' +
        '<aside class="panel"><div class="panel-header"><h3>Proof points</h3></div><div class="panel-body">' +
          proofPoints.map((item) => '<div class="meta-section"><h4>' + escapeHtml(item.track || "proof") + '</h4><strong>' + escapeHtml(item.name) + '</strong><p>' + escapeHtml(item.hero_metric || "") + '</p></div>').join("") +
        '</div></aside>' +
      '</div>';
    }

    function renderSourceTab() {
      content.innerHTML = '<section class="panel"><div class="panel-header"><h3>Source notes</h3><span>LinkedIn + 猎聘</span></div><div class="panel-body cv">' + state.current.sourceHtml + '</div></section>';
    }

    function renderRawTab() {
      content.innerHTML = '<div class="layout">' +
        '<section class="panel"><div class="panel-header"><h3>profile.yml</h3></div><div class="panel-body"><pre>' + escapeHtml(state.current.profileRaw) + '</pre></div></section>' +
        '<aside class="panel"><div class="panel-header"><h3>_profile.md</h3></div><div class="panel-body"><pre>' + escapeHtml(state.current.customRaw) + '</pre></div></aside>' +
      '</div>';
    }

    function renderSignals() {
      const profile = state.current.profile || {};
      const roles = profile.target_roles?.primary || [];
      const superpowers = profile.narrative?.superpowers || [];
      const comp = profile.compensation || {};
      return '<div class="meta-grid">' +
        '<div class="meta-section"><h4>Target roles</h4><div class="chips">' + roles.map((role) => '<span class="chip">' + escapeHtml(role) + '</span>').join("") + '</div></div>' +
        '<div class="meta-section"><h4>Superpowers</h4><div class="chips">' + superpowers.map((item) => '<span class="chip">' + escapeHtml(item) + '</span>').join("") + '</div></div>' +
        '<div class="meta-section"><h4>Comp</h4><p>' + escapeHtml(comp.target_range || "") + '</p><p>' + escapeHtml(comp.location_flexibility || "") + '</p></div>' +
      '</div>';
    }

    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.tab = tab.dataset.tab;
        document.querySelectorAll(".tab").forEach((node) => node.classList.toggle("active", node === tab));
        renderContent();
      });
    });

    document.querySelectorAll("[data-lang]").forEach((button) => {
      button.addEventListener("click", async () => {
        state.lang = button.dataset.lang;
        document.querySelectorAll("[data-lang]").forEach((node) => node.classList.toggle("active", node === button));
        await loadProfiles(state.currentName);
      });
    });

    activateButton.addEventListener("click", async () => {
      if (!state.currentName) return;
      activateButton.disabled = true;
      notice.textContent = "";
      try {
        const result = await api("/api/activate", {
          method: "POST",
          body: JSON.stringify({ name: state.currentName, lang: state.lang }),
        });
        notice.textContent = "Activated: " + result.label + " (" + result.lang + ")";
        await loadProfiles(state.currentName);
      } catch (error) {
        notice.textContent = error.message;
        activateButton.disabled = false;
      }
    });

    refreshButton.addEventListener("click", () => loadProfiles(state.currentName));

    loadProfiles().catch((error) => {
      profileTitle.textContent = "Preview error";
      content.innerHTML = '<div class="panel empty">' + escapeHtml(error.message) + '</div>';
    });
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const method = req.method || "GET";

    if (method === "GET" && url.pathname === "/") {
      return send(res, 200, pageHtml(), {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
    }

    if (method === "GET" && url.pathname === "/api/profiles") {
      return sendJson(res, 200, await listProfiles());
    }

    if (method === "GET" && url.pathname.startsWith("/api/profile/")) {
      const name = decodeURIComponent(basename(url.pathname));
      const lang = url.searchParams.get("lang") || "zh";
      return sendJson(res, 200, await getProfilePayload(name, lang));
    }

    if (method === "POST" && url.pathname === "/api/activate") {
      const body = await readBody(req);
      return sendJson(res, 200, await activateProfile(String(body.name || ""), String(body.lang || "zh")));
    }

    if (method === "GET" && url.pathname === "/healthz") {
      return send(res, 200, "ok", { "content-type": "text/plain; charset=utf-8" });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`career-ops preview running at http://localhost:${PORT}`);
});
