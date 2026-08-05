/* ============================================================
   TeleHub — статическая панель управления Telegram
   Чистый JS, без сборки. Демо работает офлайн; Live — через
   локальный/серверный прокси (обход CORS к api.telegram.org).
   ============================================================ */
(() => {
  "use strict";

  const STORE_KEY = "telehub.state.v1";
  const THEME_KEY = "telehub.theme";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- Демо-данные ---------- */
  function seed() {
    return {
      mode: "demo",                 // "demo" | "live"
      bot: null,
      token: "",
      apiBase: "",
      channels: [
        { id: -1002709171672, name: "Всё о Marvel • DC • Доктор Кто", handle: "@mcu_news_rus",
          subs: 3, growth: 0, posts: 118, views: 4120, type: "channel" },
        { id: -1002893864180, name: "Обсуждение MCU News", handle: "@mcu_news_chat",
          subs: 5, growth: 1, posts: 64, views: 980, type: "group" },
        { id: -1002012345678, name: "AI Hot Daily", handle: "@ai_hot_daily",
          subs: 142, growth: 12, posts: 233, views: 18900, type: "channel" },
      ],
      bots: [
        { id: 8681641287, name: "HOTMAKER_BOT", handle: "@HOTMAKER_BOT", username: "HOTMAKER_BOT",
          token: null, status: "active", lastSeen: Date.now() - 1000 * 60 * 3 },
        { id: 7770000001, name: "NewsForwarder", handle: "@news_fwd_bot", username: "news_fwd_bot",
          token: null, status: "idle", lastSeen: Date.now() - 1000 * 60 * 60 * 26 },
      ],
      posts: [
        { channel: "@mcu_news_rus", text: "🔥 Подтверждено: новый трейлер уже на подходе.", at: Date.now() - 1000 * 60 * 42, views: 312 },
        { channel: "@ai_hot_daily", text: "📌 Топ ИИ-новостей за день собран в дайджест.", at: Date.now() - 1000 * 60 * 120, views: 1280 },
        { channel: "@mcu_news_rus", text: "🎬 Detective Comics #1111 — обзор вышел.", at: Date.now() - 1000 * 60 * 300, views: 540 },
      ],
      activity: [
        { text: "Опубликован пост в @mcu_news_rus", at: Date.now() - 1000 * 60 * 42 },
        { text: "Бот @HOTMAKER_BOT проверил канал", at: Date.now() - 1000 * 60 * 60 },
        { text: "Новый подписчик в @ai_hot_daily (+12)", at: Date.now() - 1000 * 60 * 90 },
      ],
      media: [],
      members: {},                // { groupId: [ {name, handle, role} ] }
      subsHistory: {},            // channelId -> [{ ts, subs }]
    };
  }

  let state = load();
  let apiAvailable = false;
  let analyticsFocus = null;      // id канала, выбранного кнопкой «Стата»

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return sanitize(Object.assign(seed(), JSON.parse(raw)));
    } catch (e) { /* ignore */ }
    return seed();
  }
  // Защита от повреждённых/устаревших данных в localStorage.
  function sanitize(s) {
    if (!Array.isArray(s.channels)) s.channels = [];
    if (!Array.isArray(s.bots)) s.bots = [];
    if (!Array.isArray(s.posts)) s.posts = [];
    if (!Array.isArray(s.activity)) s.activity = [];
    if (!Array.isArray(s.media)) s.media = [];
    if (!s.members || typeof s.members !== "object") s.members = {};
    if (!s.subsHistory || typeof s.subsHistory !== "object") s.subsHistory = {};
    s.mode = s.mode === "live" ? "live" : "demo";
    return s;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  /* ---------- Утилиты ---------- */
  function fmtNum(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
    return String(n);
  }
  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return s < 0 ? "только что" : s + " с назад";
    const m = Math.floor(s / 60); if (m < 60) return m + " мин назад";
    const h = Math.floor(m / 60); if (h < 24) return h + " ч назад";
    const d = Math.floor(h / 24); return d + " дн назад";
  }
  function dayKey(ts) {
    const d = new Date(ts);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2800);
  }
  function apiUrl(p) { return (state.apiBase || "").replace(/\/$/, "") + p; }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }
  function updateBadge() {
    const badge = $("#conn-status");
    if (state.mode === "live") { badge.textContent = "Live"; badge.className = "badge badge-live"; }
    else { badge.textContent = "Демо"; badge.className = "badge badge-demo"; }
  }

  /* ---------- Тема (тёмная/светлая) ---------- */
  function applyTheme() {
    let t = "dark";
    try { t = localStorage.getItem(THEME_KEY) || "dark"; } catch (e) {}
    document.body.dataset.theme = t === "light" ? "light" : "dark";
  }
  function toggleTheme() {
    const next = document.body.dataset.theme === "light" ? "dark" : "light";
    document.body.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  }

  /* ---------- Адаптация к среде (доступность Live API) ---------- */
  async function detectApi() {
    try {
      const res = await fetch(apiUrl("/api/connect"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "x" }),
      });
      const txt = await res.text();
      try { JSON.parse(txt); return true; } catch (e) { return false; }
    } catch (e) { return false; }
  }
  function updateApiBanner() {
    const el = $("#api-banner");
    if (!apiAvailable && !state.apiBase) {
      el.classList.remove("hidden");
      el.innerHTML = "⚠️ Live API недоступен на этом хостинге (нет сервера). Для публикации в Telegram укажите <b>API base</b> (локальный прокси) в Настройках или задеплойте на Netlify. <button id=\"banner-close\" class=\"btn btn-ghost btn-sm\">Понятно</button>";
      const c = $("#banner-close"); if (c) c.onclick = () => el.classList.add("hidden");
    } else {
      el.classList.add("hidden");
    }
  }

  /* ---------- Telegram API через прокси ---------- */
  async function tgConnect(token) {
    if (!apiAvailable && !state.apiBase) {
      return { ok: false, error: "Live API недоступен — укажите API base в Настройках" };
    }
    try {
      const res = await fetch(apiUrl("/api/connect"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      return await res.json();
    } catch (e) { return { ok: false, error: e.message }; }
  }
  async function tgApi(method, params = {}) {
    if (!apiAvailable && !state.apiBase) {
      return { ok: false, error: "Live API недоступен — укажите API base в Настройках" };
    }
    try {
      const res = await fetch(apiUrl("/api/" + method), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ token: state.token }, params)),
      });
      return await res.json();
    } catch (e) { return { ok: false, error: e.message }; }
  }

  /* ---------- Каталог ботов (несколько ботов) ---------- */
  function upsertBot(info, token) {
    let b = state.bots.find(x => x.username === info.username);
    if (!b) {
      b = { id: info.id, handle: "@" + info.username, username: info.username,
            name: info.first_name || info.username, token: null, status: "active",
            lastSeen: Date.now() };
      state.bots.push(b);
    }
    b.token = token; b.status = "active"; b.lastSeen = Date.now();
    b.name = info.first_name || b.name;
    return b;
  }

  /* ---------- История подписчиков ---------- */
  function seedSubsHistory() {
    const today = Date.now();
    state.channels.forEach(c => {
      if (state.subsHistory[c.id] && state.subsHistory[c.id].length) return;
      const arr = [];
      let v = Math.max(0, c.subs - 7 * (1 + (Math.abs(c.id) % 3)));
      for (let i = 13; i >= 0; i--) {
        const ts = today - i * 86400000;
        const step = Math.max(0, Math.round((c.subs - v) / (i + 1)));
        v = Math.min(c.subs, v + step + ((Math.abs(c.id) + i) % 2));
        arr.push({ ts, subs: v });
      }
      arr[arr.length - 1].subs = c.subs;
      state.subsHistory[c.id] = arr;
    });
  }
  function takeSnapshot() {
    const today = dayKey(Date.now());
    state.channels.forEach(c => {
      if (!state.subsHistory[c.id]) state.subsHistory[c.id] = [];
      const h = state.subsHistory[c.id];
      if (!h.length || dayKey(h[h.length - 1].ts) !== today) {
        h.push({ ts: Date.now(), subs: c.subs });
        if (h.length > 60) h.shift();
      }
    });
    save();
  }

  /* ---------- Роутинг ---------- */
  function route() {
    const known = ["dashboard", "channels", "bots", "composer", "analytics", "media", "members", "console", "settings"];
    const hash = location.hash.replace("#", "") || "dashboard";
    const current = known.includes(hash) ? hash : "dashboard";
    $$(".view").forEach(v => v.classList.add("hidden"));
    $$(".nav-item").forEach(a => a.classList.remove("active"));
    const view = document.getElementById("view-" + current);
    if (view) view.classList.remove("hidden");
    $$(".nav-item").forEach(a => { if (a.getAttribute("href") === "#" + current) a.classList.add("active"); });
    if (current === "dashboard") renderDashboard();
    if (current === "channels") renderChannels();
    if (current === "bots") renderBots();
    if (current === "composer") renderComposerTargets();
    if (current === "analytics") renderAnalytics();
    if (current === "media") renderMedia();
    if (current === "members") renderMembers();
    if (current === "console") renderConsole();
  }

  /* ---------- Дашборд ---------- */
  function weeklyGrowth() {
    let delta = 0, has = false;
    const weekAgo = Date.now() - 7 * 86400000;
    state.channels.forEach(c => {
      const h = state.subsHistory[c.id] || [];
      if (!h.length) return;
      has = true;
      const last = h[h.length - 1].subs;
      let prev = h[0].subs;
      for (let i = h.length - 1; i >= 0; i--) {
        if (h[i].ts <= weekAgo) { prev = h[i].subs; break; }
      }
      delta += last - prev;
    });
    return { delta, has };
  }
  function renderDashboard() {
    const totalSubs = state.channels.reduce((a, c) => a + c.subs, 0);
    const totalPosts = state.posts.length + state.channels.reduce((a, c) => a + c.posts, 0);
    const totalViews = state.channels.reduce((a, c) => a + c.views, 0);
    const g = weeklyGrowth();
    $("#dash-summary").textContent =
      `${state.channels.length} каналов · ${state.bots.length} ботов · режим: ${state.mode === "live" ? "живой" : "демо"}`;
    $("#btn-refresh").classList.toggle("hidden", state.mode !== "live");

    const cards = [
      { label: "Подписчики (всего)", value: fmtNum(totalSubs),
        delta: g.has ? (g.delta >= 0 ? "+" : "") + fmtNum(g.delta) + " за неделю" : "нет данных за 7 дней",
        up: g.delta >= 0 },
      { label: "Постов", value: fmtNum(totalPosts), delta: "всего опубликовано", up: true },
      { label: "Просмотры", value: fmtNum(totalViews), delta: "за всё время", up: true },
      { label: "Боты онлайн", value: state.bots.filter(b => b.status === "active").length + "/" + state.bots.length, delta: "активны", up: true },
    ];
    $("#stat-cards").innerHTML = cards.map(c => `
      <div class="stat">
        <div class="label">${c.label}</div>
        <div class="value">${c.value}</div>
        <div class="delta ${c.up ? "up" : "down"}">${c.delta}</div>
      </div>`).join("");

    $("#activity-list").innerHTML = state.activity.map(a => `
      <li><span class="dot"></span><span>${escapeHtml(a.text)}</span><span class="when">${timeAgo(a.at)}</span></li>`).join("");
  }

  /* ---------- Каналы ---------- */
  function renderChannels() {
    $("#channels-grid").innerHTML = state.channels.map(c => `
      <div class="tcard">
        <h4>${escapeHtml(c.name)}</h4>
        <div class="meta">${escapeHtml(c.handle)} · ${c.type === "group" ? "группа" : "канал"}</div>
        <div class="row"><span>Подписчики</span><b>${fmtNum(c.subs)}</b></div>
        <div class="row"><span>Рост</span><b style="color:${c.growth >= 0 ? "var(--ok)" : "var(--danger)"}">${c.growth >= 0 ? "+" : ""}${c.growth}</b></div>
        <div class="row"><span>Постов</span><b>${c.posts}</b></div>
        <div class="row"><span>Просмотры</span><b>${fmtNum(c.views)}</b></div>
        <div class="actions">
          <button class="btn btn-primary btn-sm" data-post="${escapeHtml(c.handle)}">✍️ Пост</button>
          <button class="btn btn-ghost btn-sm" data-stat="${c.id}">📈 Стата</button>
        </div>
      </div>`).join("");

    $$("#channels-grid [data-post]").forEach(b =>
      b.addEventListener("click", () => { location.hash = "composer"; renderComposerTargets(b.dataset.post); }));
    $$("#channels-grid [data-stat]").forEach(b =>
      b.addEventListener("click", () => {
        analyticsFocus = Number(b.dataset.stat);
        if (location.hash === "#analytics") route(); else location.hash = "analytics";
      }));
  }

  /* ---------- Боты (несколько, переключение) ---------- */
  function renderBots() {
    $("#bots-grid").innerHTML = state.bots.map(b => {
      const isActive = b.token && b.token === state.token;
      const canActivate = !!b.token;
      return `<div class="tcard">
        <h4>${escapeHtml(b.name)}</h4>
        <div class="meta">${escapeHtml(b.handle)}</div>
        <div class="row"><span>Статус</span><b style="color:${b.status === "active" ? "var(--ok)" : "var(--muted)"}">${b.status === "active" ? "активен" : "ожидание"}</b></div>
        <div class="row"><span>Токен</span><b>${b.token ? "✅ задан" : "—"}</b></div>
        <div class="row"><span>Роль</span><b>${isActive ? "⭐ активный" : (canActivate ? "подключён" : "не подключён")}</b></div>
        <div class="row"><span>Активность</span><b>${b.lastSeen ? timeAgo(b.lastSeen) : "—"}</b></div>
        <div class="actions">
          ${canActivate ? `<button class="btn btn-primary btn-sm" data-activate="${b.id}">${isActive ? "Активен" : "Сделать активным"}</button>` : ""}
          <button class="btn btn-ghost btn-sm" data-ping="${b.id}">🏓 Пинг</button>
        </div>
      </div>`;
    }).join("");

    $$("#bots-grid [data-activate]").forEach(btn => btn.addEventListener("click", () => {
      const id = Number(btn.dataset.activate);
      const b = state.bots.find(x => x.id === id);
      if (b && b.token) {
        state.token = b.token; state.bot = { id: b.id, username: b.username, name: b.name };
        state.mode = "live"; save();
        toast("Активен: @" + b.username); updateBadge(); renderBots(); renderDashboard();
      }
    }));
    $$("#bots-grid [data-ping]").forEach(btn => btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.ping);
      const b = state.bots.find(x => x.id === id);
      if (!b) return;
      if (state.mode === "live" && b.token) {
        const prevToken = state.token;
        state.token = b.token;
        const r = await tgApi("getMe");
        state.token = prevToken;
        if (r.ok) {
          b.status = "active"; b.lastSeen = Date.now(); save();
          toast("✅ @" + b.username + " отвечает (ping ok)");
        } else {
          toast("⛔ @" + b.username + ": " + (r.description || r.error || "нет ответа"));
        }
      } else {
        toast("Пинг бота #" + id + " — ок (демо)");
      }
      renderBots();
    }));
  }

  /* ---------- Композер ---------- */
  function renderComposerTargets(preselect) {
    const sel = $("#composer-target");
    sel.innerHTML = state.channels.map(c =>
      `<option value="${escapeHtml(c.handle)}">${escapeHtml(c.name)} (${escapeHtml(c.handle)})</option>`).join("");
    if (preselect) sel.value = preselect;
  }

  /* ---------- Аналитика (SVG) ---------- */
  function trendSeries(end, days, seed) {
    const arr = new Array(days).fill(end);
    for (let i = days - 2; i >= 0; i--) {
      const step = Math.max(1, Math.round(end * 0.04)) + ((seed + i) % 3);
      arr[i] = Math.max(0, arr[i + 1] - step);
    }
    return arr;
  }
  function barChart(values, labels, color) {
    if (!values.length) return `<p class="muted">Нет данных для графика.</p>`;
    const w = 600, h = 220, pad = 34;
    const max = Math.max(...values, 1);
    const n = values.length;
    const gap = (w - pad * 2) / n;
    const bw = gap * 0.6;
    let s = "";
    values.forEach((v, i) => {
      const bh = (v / max) * (h - pad * 2);
      const x = pad + i * gap + (gap - bw) / 2;
      const y = h - pad - bh;
      s += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" style="fill:${color}"></rect>`;
      s += `<text class="bar-label" x="${(x + bw / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${fmtNum(v)}</text>`;
      s += `<text class="bar-label" x="${(x + bw / 2).toFixed(1)}" y="${(h - 10).toFixed(1)}" text-anchor="middle">${labels[i]}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">${s}</svg>`;
  }
  function lineChart(values, labels) {
    const w = 600, h = 220, pad = 34;
    if (!values.length) return `<p class="muted">Нет данных для графика.</p>`;
    if (values.length === 1) {
      const cx = (w / 2).toFixed(1), cy = ((h - pad) / 2).toFixed(1);
      return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
        <circle cx="${cx}" cy="${cy}" r="4" style="fill:var(--ok)"></circle>
        <text class="bar-label" x="${cx}" y="${(h - 10).toFixed(1)}" text-anchor="middle">${labels[0] || ""}</text>
        <text class="bar-label" x="${cx}" y="${((h - pad) / 2 - 10).toFixed(1)}" text-anchor="middle">${fmtNum(values[0])}</text>
      </svg>`;
    }
    const max = Math.max(...values, 1), min = Math.min(...values, 0);
    const range = (max - min) || 1;
    const n = values.length;
    const stepX = (w - pad * 2) / (n - 1);
    const pts = values.map((v, i) => [pad + i * stepX, h - pad - ((v - min) / range) * (h - pad * 2)]);
    const path = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    let dots = "";
    pts.forEach((p, i) => {
      dots += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" style="fill:var(--ok)"></circle>`;
      dots += `<text class="bar-label" x="${p[0].toFixed(1)}" y="${(h - 10).toFixed(1)}" text-anchor="middle">${labels[i]}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet"><path class="line" d="${path}"></path>${dots}</svg>`;
  }
  function renderAnalytics() {
    const sel = $("#analytics-channel");
    sel.innerHTML = state.channels.map(c =>
      `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.handle)})</option>`).join("");
    if (analyticsFocus != null) {
      const exists = [...sel.options].some(o => Number(o.value) === analyticsFocus);
      if (exists) sel.value = String(analyticsFocus);
      analyticsFocus = null;
    }
    const drawHist = () => {
      const id = Number(sel.value);
      const h = state.subsHistory[id] || [];
      if (!h.length) {
        $("#analytics-history").innerHTML = `<p class="muted">Нет данных. В Live-режиме снимки подписчиков копятся ежедневно автоматически.</p>`;
        return;
      }
      const labels = h.map(p => dayKey(p.ts).slice(5));
      $("#analytics-history").innerHTML = lineChart(h.map(p => p.subs), labels) +
        `<div class="legend"><span><i style="background:var(--ok)"></i>подписчики (всего ${fmtNum(h[h.length - 1].subs)})</span></div>`;
    };
    sel.onchange = drawHist;
    drawHist();

    const days = 7;
    const labels = [];
    for (let i = days - 1; i >= 0; i--) labels.push(i === 0 ? "сейчас" : "-" + i);
    const totalNow = state.channels.reduce((a, c) => a + c.subs, 0);
    const series = trendSeries(totalNow, days, 3);
    $("#analytics-subs").innerHTML = lineChart(series, labels) +
      `<div class="legend"><span><i style="background:var(--ok)"></i>всего подписчиков</span></div>`;
    const views = state.channels.map(c => c.views);
    const vlabels = state.channels.map(c => c.handle.replace("@", ""));
    $("#analytics-views").innerHTML = barChart(views, vlabels, "var(--primary)") +
      `<div class="legend"><span><i style="background:var(--primary)"></i>просмотры</span></div>`;
  }

  /* ---------- Медиа ---------- */
  function openDataUrl(dataUrl) {
    // data: URL нельзя открыть window.open — конвертируем в blob-URL.
    fetch(dataUrl)
      .then(r => r.blob())
      .then(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.target = "_blank"; a.rel = "noopener";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      })
      .catch(() => toast("Не удалось открыть изображение"));
  }
  function renderMedia() {
    const grid = $("#media-grid");
    if (!state.media.length) {
      grid.innerHTML = `<div class="media-empty">Пока пусто. Нажмите «Загрузить», чтобы добавить изображения.</div>`;
      return;
    }
    grid.innerHTML = state.media.map(m => `
      <div class="media-item">
        <img src="${m.dataUrl}" alt="${escapeHtml(m.name)}" data-id="${m.id}" />
        <div class="cap"><span>${escapeHtml(m.name)}</span><button class="del" data-del="${m.id}">✕</button></div>
      </div>`).join("");
    $$("#media-grid img").forEach(img =>
      img.addEventListener("click", () => openDataUrl(img.src)));
    $$("#media-grid [data-del]").forEach(b =>
      b.addEventListener("click", () => {
        state.media = state.media.filter(x => x.id != b.dataset.del);
        save(); renderMedia(); toast("Удалено");
      }));
  }

  /* ---------- Участники ---------- */
  function seedMembers() {
    const groups = state.channels.filter(c => c.type === "group");
    groups.forEach((g, gi) => {
      if (!state.members[g.id]) {
        state.members[g.id] = [
          { name: "Админ Канала", handle: "@admin" + gi, role: "admin" },
          { name: "Модератор", handle: "@mod" + gi, role: "member" },
          { name: "Участник Один", handle: "@user1_" + gi, role: "member" },
          { name: "Участник Два", handle: "@user2_" + gi, role: "member" },
        ];
      }
    });
  }
  function renderMembers() {
    seedMembers();
    const groups = state.channels.filter(c => c.type === "group");
    const sel = $("#members-group");
    sel.innerHTML = groups.map(g => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join("");
    if (!groups.length) { $("#members-list").innerHTML = `<p class="muted">Нет групп для отображения.</p>`; return; }
    const draw = (gid) => {
      const list = state.members[gid] || [];
      $("#members-list").innerHTML = list.map((m, i) => `
        <div class="member">
          <div class="avatar">${escapeHtml((m.name || "?")[0])}</div>
          <div class="info"><b>${escapeHtml(m.name)}</b><span>${escapeHtml(m.handle)}</span></div>
          <span class="role ${m.role}">${m.role === "admin" ? "админ" : "участник"}</span>
          <div class="m-actions">
            <button class="btn btn-ghost btn-sm" data-role="${gid}:${i}">${m.role === "admin" ? "снять" : "в админы"}</button>
            <button class="btn btn-danger btn-sm" data-rm="${gid}:${i}">✕</button>
          </div>
        </div>`).join("");
      $$("#members-list [data-role]").forEach(b => b.addEventListener("click", () => {
        const [gid, i] = b.dataset.role.split(":");
        const m = state.members[gid][i];
        m.role = m.role === "admin" ? "member" : "admin";
        save(); draw(gid);
      }));
      $$("#members-list [data-rm]").forEach(b => b.addEventListener("click", () => {
        const [gid, i] = b.dataset.rm.split(":");
        state.members[gid].splice(i, 1); save(); draw(gid); toast("Участник удалён");
      }));
    };
    sel.onchange = () => draw(sel.value);
    draw(sel.value);
  }

  /* ---------- Консоль Bot API ---------- */
  function renderConsole() { /* данные берутся из полей при клике */ }
  function showConsole(resp, isErr) {
    const el = $("#console-response");
    el.classList.remove("hidden");
    el.classList.toggle("err", !!isErr);
    el.innerHTML = "<pre>" + escapeHtml(JSON.stringify(resp, null, 2)) + "</pre>";
  }

  /* ---------- Вход / выход ---------- */
  function enterApp() {
    $("#login").classList.add("hidden");
    $("#app").classList.remove("hidden");
    updateBadge();
    route();
  }
  function logout() {
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
  }

  /* ---------- Живая синхронизация ---------- */
  async function refreshFromTelegram() {
    if (state.mode !== "live" || !state.token) return;
    toast("Обновляем из Telegram…");
    for (const c of state.channels) {
      // getChat не отдаёт member_count для каналов — используем getChatMemberCount.
      const r = await tgApi("getChatMemberCount", { chat_id: c.id });
      if (r.ok && typeof r.result === "number") {
        c.subs = r.result;
      }
    }
    takeSnapshot();
    save(); renderDashboard(); renderChannels(); renderAnalytics();
    toast("Данные обновлены из Telegram ✅");
  }

  /* ---------- Авто-подключение по токену из server/bot_token.json ---------- */
  async function autoToken() {
    // Новый способ: прокси отдаёт токен через GET /api/token (сам файл
    // статикой не раздаётся, чтобы не светить токен в сети).
    try {
      const r = await fetch(apiUrl("/api/token"));
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok && j.token) return j.token;
      }
    } catch (e) { /* ignore */ }
    // Старый способ (локальный прокси): файл server/bot_token.json.
    try {
      const r = await fetch("server/bot_token.json");
      if (r.ok) {
        const j = await r.json();
        if (j && j.token) return j.token;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ---------- События ---------- */
  function bind() {
    $("#btn-demo").addEventListener("click", () => { state.mode = "demo"; save(); enterApp(); toast("Демо-режим активирован"); });
    $("#btn-login-tg").addEventListener("click", () =>
      toast("В статике используйте демо-режим или подключите бота в настройках (живой режим)"));
    $("#btn-logout").addEventListener("click", logout);
    $("#btn-refresh").addEventListener("click", refreshFromTelegram);
    $("#btn-theme").addEventListener("click", toggleTheme);
    window.addEventListener("hashchange", route);

    // Композер
    $("#composer-schedule").addEventListener("change", e => { $("#composer-when").disabled = !e.target.checked; });
    $("#btn-preview").addEventListener("click", () => {
      const t = $("#composer-text").value.trim();
      const p = $("#composer-preview");
      if (!t) { toast("Введите текст поста"); return; }
      p.textContent = t; p.classList.remove("hidden");
    });
    $("#btn-publish").addEventListener("click", async () => {
      const text = $("#composer-text").value.trim();
      const target = $("#composer-target").value;
      if (!text) { toast("Введите текст поста"); return; }
      if (!target) { toast("Нет доступных каналов — добавьте канал"); return; }
      const scheduled = $("#composer-schedule").checked;
      const when = $("#composer-when").value;
      const ch = state.channels.find(c => c.handle === target);

      let scheduleDate = null;
      if (scheduled) {
        if (!when) { toast("Укажите время публикации"); return; }
        scheduleDate = Math.floor(new Date(when).getTime() / 1000);
        if (!Number.isFinite(scheduleDate) || scheduleDate < Math.floor(Date.now() / 1000) + 10) {
          toast("Время должно быть минимум через 10 секунд в будущем"); return;
        }
      }

      if (state.mode === "live" && state.token && ch) {
        const params = { chat_id: ch.id, text };
        if (scheduleDate) params.schedule_date = scheduleDate; // планирование в Telegram (каналы)
        const r = await tgApi("sendMessage", params);
        if (!r.ok) { toast("Ошибка Telegram: " + (r.description || r.error || "неизвестно")); return; }
        toast(scheduleDate ? "Пост запланирован в Telegram ✅" : "Опубликовано в Telegram ✅");
      } else {
        toast(scheduled ? "Пост запланирован (демо)" : "Опубликован (демо)");
      }
      state.posts.unshift({ channel: target, text, at: Date.now(), views: 0 });
      state.activity.unshift({ text: (scheduled ? "Запланирован пост в " : "Опубликован пост в ") + target + (scheduled && when ? " на " + when : ""), at: Date.now() });
      if (ch) ch.posts += 1;
      save();
      $("#composer-text").value = ""; $("#composer-preview").classList.add("hidden");
      $("#composer-schedule").checked = false; $("#composer-when").value = ""; $("#composer-when").disabled = true;
      renderDashboard();
    });

    // Медиа
    $("#media-input").addEventListener("change", e => {
      const files = [...e.target.files];
      files.forEach(f => {
        const reader = new FileReader();
        reader.onload = () => {
          state.media.push({ id: Date.now() + "_" + Math.random().toString(36).slice(2, 7), name: f.name, dataUrl: reader.result, at: Date.now() });
          save(); renderMedia();
        };
        reader.readAsDataURL(f);
      });
      e.target.value = "";
    });

    // Боты: webhook
    const showWebhook = (r) => {
      const el = $("#webhook-resp");
      el.className = "msg " + (r.ok ? "ok" : "err");
      el.textContent = r.ok ? "OK: " + JSON.stringify(r.result || r) : "Ошибка: " + (r.description || r.error);
    };
    $("#btn-webhook-set").addEventListener("click", async () => {
      if (!state.token) { toast("Нужен Live-режим"); return; }
      const url = $("#webhook-url").value.trim();
      if (!url) { toast("Введите URL"); return; }
      showWebhook(await tgApi("setWebhook", { url }));
    });
    $("#btn-webhook-get").addEventListener("click", async () => {
      if (!state.token) { toast("Нужен Live-режим"); return; }
      showWebhook(await tgApi("getWebhookInfo"));
    });
    $("#btn-webhook-del").addEventListener("click", async () => {
      if (!state.token) { toast("Нужен Live-режим"); return; }
      showWebhook(await tgApi("deleteWebhook", { drop_pending_updates: true }));
    });

    // Консоль
    $("#btn-console-send").addEventListener("click", async () => {
      if (!state.token) { toast("Сначала подключите бота (Live-режим)"); return; }
      const method = $("#console-method").value.trim();
      if (!method) { toast("Укажите метод"); return; }
      let params = {};
      const raw = $("#console-params").value.trim();
      if (raw) { try { params = JSON.parse(raw); } catch (e) { toast("Ошибка JSON в параметрах"); return; } }
      const r = await tgApi(method, params);
      showConsole(r, !r.ok);
    });
    $("#btn-console-clear").addEventListener("click", () => {
      $("#console-params").value = ""; $("#console-response").classList.add("hidden");
    });
    $("#btn-console-cmd").addEventListener("click", async () => {
      if (!state.token || !state.bot) { toast("Сначала подключите бота (Live-режим)"); return; }
      const cmd = $("#console-cmd").value.trim();
      if (!cmd) { toast("Введите команду"); return; }
      const r = await tgApi("sendMessage", { chat_id: state.bot.id, text: cmd });
      showConsole(r, !r.ok);
      toast(r.ok ? "Команда отправлена боту" : "Ошибка: " + (r.description || r.error));
    });

    // Настройки
    $("#settings-token").value = state.token || "";
    $("#settings-api").value = state.apiBase || "";
    $("#btn-connect").addEventListener("click", async () => {
      const token = $("#settings-token").value.trim();
      const msg = $("#settings-msg");
      if (!apiAvailable && !state.apiBase) {
        msg.className = "msg err";
        msg.textContent = "API недоступен на этом хостинге. Укажите API base (локальный прокси) в Настройках или задеплойте на Netlify.";
        return;
      }
      if (!token) { msg.className = "msg err"; msg.textContent = "Введите токен."; return; }
      msg.className = "msg"; msg.textContent = "Проверяем токен через прокси…";
      const r = await tgConnect(token);
      if (r.ok && r.result && r.result.username) {
        upsertBot(r.result, token);
        state.token = token; state.bot = { id: r.result.id, username: r.result.username, name: r.result.first_name };
        state.mode = "live"; save();
        msg.className = "msg ok"; msg.textContent = "Бот подключён: @" + r.result.username;
        updateBadge(); renderBots(); renderDashboard();
      } else {
        msg.className = "msg err";
        msg.textContent = "Не удалось проверить токен (" + (r.description || r.error) + "). Проверьте токен и что сайт открыт через прокси/Netlify (путь /api).";
      }
    });
    $("#btn-disconnect").addEventListener("click", () => {
      state.token = ""; state.bot = null; state.mode = "demo"; save();
      $("#settings-token").value = ""; $("#settings-msg").textContent = "";
      updateBadge(); toast("Бот отключён, режим — демо"); renderBots(); renderDashboard();
    });
    $("#btn-save-api").addEventListener("click", () => {
      state.apiBase = $("#settings-api").value.trim(); save();
      toast("API base сохранён: " + (state.apiBase || "относительный /api"));
    });
    $("#btn-reset").addEventListener("click", () => {
      state = seed(); save();
      $("#settings-token").value = ""; $("#settings-msg").textContent = "";
      updateBadge(); toast("Демо-данные сброшены"); route();
    });
  }

  /* ---------- Старт ---------- */
  applyTheme();
  bind();
  // Сид-история подписчиков (для красивого графика сразу) + снимок за сегодня.
  if (!state.subsHistory || !Object.keys(state.subsHistory).length) seedSubsHistory();
  takeSnapshot();
  // Адаптация к среде: определяем, доступен ли Live API (локальный прокси /
  // Netlify-функция / иной хостинг). На GitHub Pages сервера нет -> показываем баннер.
  (async () => {
    apiAvailable = state.apiBase ? true : await detectApi();
    updateApiBanner();
    // Авто-подключение бота при открытии: токен берётся через /api/token
    // (или server/bot_token.json на старом прокси). Только если API доступен.
    if (!state.token && apiAvailable) {
      autoToken().then(token => {
        if (token) {
          $("#settings-token").value = token;
          $("#btn-connect").click();
          enterApp();
        }
      });
    }
    if (state.mode === "live") enterApp();
  })();
})();
