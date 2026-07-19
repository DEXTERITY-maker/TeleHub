/* ============================================================
   TeleHub — статическая панель управления Telegram
   Чистый JS, без сборки. Демо работает офлайн; Live — через
   локальный/серверный прокси (обход CORS к api.telegram.org).
   ============================================================ */
(() => {
  "use strict";

  const STORE_KEY = "telehub.state.v1";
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

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return Object.assign(seed(), JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return seed();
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
    if (s < 60) return s + " с назад";
    const m = Math.floor(s / 60); if (m < 60) return m + " мин назад";
    const h = Math.floor(m / 60); if (h < 24) return h + " ч назад";
    const d = Math.floor(h / 24); return d + " дн назад";
  }
  function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2800);
  }
  function apiUrl(p) { return (state.apiBase || "").replace(/\/$/, "") + p; }
  function escapeHtml(s) { return String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
  function updateBadge() {
    const badge = $("#conn-status");
    if (state.mode === "live") { badge.textContent = "Live"; badge.className = "badge badge-live"; }
    else { badge.textContent = "Демо"; badge.className = "badge badge-demo"; }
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
    try {
      const res = await fetch(apiUrl("/api/connect"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      return await res.json();
    } catch (e) { return { ok: false, error: e.message }; }
  }
  async function tgApi(method, params = {}) {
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
    const hash = location.hash.replace("#", "") || "dashboard";
    $$(".view").forEach(v => v.classList.add("hidden"));
    $$(".nav-item").forEach(a => a.classList.remove("active"));
    const view = $("#view-" + hash);
    if (view) view.classList.remove("hidden");
    const nav = $(`.nav-item[href="#${hash}"]`);
    if (nav) nav.classList.add("active");
    if (hash === "dashboard") renderDashboard();
    if (hash === "channels") renderChannels();
    if (hash === "bots") renderBots();
    if (hash === "composer") renderComposerTargets();
    if (hash === "analytics") renderAnalytics();
    if (hash === "media") renderMedia();
    if (hash === "members") renderMembers();
    if (hash === "console") renderConsole();
  }

  /* ---------- Дашборд ---------- */
  function renderDashboard() {
    const totalSubs = state.channels.reduce((a, c) => a + c.subs, 0);
    const totalPosts = state.posts.length + state.channels.reduce((a, c) => a + c.posts, 0);
    const totalViews = state.channels.reduce((a, c) => a + c.views, 0);
    $("#dash-summary").textContent =
      `${state.channels.length} каналов · ${state.bots.length} ботов · режим: ${state.mode === "live" ? "живой" : "демо"}`;
    $("#btn-refresh").classList.toggle("hidden", state.mode !== "live");

    const cards = [
      { label: "Подписчики (всего)", value: fmtNum(totalSubs), delta: "+13 за неделю", up: true },
      { label: "Постов", value: fmtNum(totalPosts), delta: "всего опубликовано", up: true },
      { label: "Просмотры", value: fmtNum(totalViews), delta: "+4.2K за неделю", up: true },
      { label: "Боты онлайн", value: state.bots.filter(b => b.status === "active").length + "/" + state.bots.length, delta: "активны", up: true },
    ];
    $("#stat-cards").innerHTML = cards.map(c => `
      <div class="stat">
        <div class="label">${c.label}</div>
        <div class="value">${c.value}</div>
        <div class="delta ${c.up ? "up" : "down"}">${c.delta}</div>
      </div>`).join("");

    $("#activity-list").innerHTML = state.activity.map(a => `
      <li><span class="dot"></span><span>${a.text}</span><span class="when">${timeAgo(a.at)}</span></li>`).join("");
  }

  /* ---------- Каналы ---------- */
  function renderChannels() {
    $("#channels-grid").innerHTML = state.channels.map(c => `
      <div class="tcard">
        <h4>${c.name}</h4>
        <div class="meta">${c.handle} · ${c.type === "group" ? "группа" : "канал"}</div>
        <div class="row"><span>Подписчики</span><b>${fmtNum(c.subs)}</b></div>
        <div class="row"><span>Рост</span><b style="color:${c.growth >= 0 ? "var(--ok)" : "var(--danger)"}">${c.growth >= 0 ? "+" : ""}${c.growth}</b></div>
        <div class="row"><span>Постов</span><b>${c.posts}</b></div>
        <div class="row"><span>Просмотры</span><b>${fmtNum(c.views)}</b></div>
        <div class="actions">
          <button class="btn btn-primary btn-sm" data-post="${c.handle}">✍️ Пост</button>
          <button class="btn btn-ghost btn-sm" data-stat="${c.handle}">📈 Стата</button>
        </div>
      </div>`).join("");

    $$("#channels-grid [data-post]").forEach(b =>
      b.addEventListener("click", () => { location.hash = "composer"; renderComposerTargets(b.dataset.post); }));
    $$("#channels-grid [data-stat]").forEach(b =>
      b.addEventListener("click", () => { location.hash = "analytics"; }));
  }

  /* ---------- Боты (несколько, переключение) ---------- */
  function renderBots() {
    $("#bots-grid").innerHTML = state.bots.map(b => {
      const isActive = b.token && b.token === state.token;
      const canActivate = !!b.token;
      return `<div class="tcard">
        <h4>${b.name}</h4>
        <div class="meta">${b.handle}</div>
        <div class="row"><span>Статус</span><b style="color:${b.status === "active" ? "var(--ok)" : "var(--muted)"}">${b.status === "active" ? "активен" : "ожидание"}</b></div>
        <div class="row"><span>Токен</span><b>${b.token ? "✅ задан" : "—"}</b></div>
        <div class="row"><span>Роль</span><b>${isActive ? "⭐ активный" : (canActivate ? "подключён" : "не подключён")}</b></div>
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
    $$("#bots-grid [data-ping]").forEach(b =>
      b.addEventListener("click", () => toast("Пинг бота #" + b.dataset.ping + " — ок (демо)")));
  }

  /* ---------- Композер ---------- */
  function renderComposerTargets(preselect) {
    const sel = $("#composer-target");
    sel.innerHTML = state.channels.map(c => `<option value="${c.handle}">${c.name} (${c.handle})</option>`).join("");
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
    sel.innerHTML = state.channels.map(c => `<option value="${c.id}">${c.name} (${c.handle})</option>`).join("");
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
  function renderMedia() {
    const grid = $("#media-grid");
    if (!state.media.length) {
      grid.innerHTML = `<div class="media-empty">Пока пусто. Нажмите «Загрузить», чтобы добавить изображения.</div>`;
      return;
    }
    grid.innerHTML = state.media.map(m => `
      <div class="media-item">
        <img src="${m.dataUrl}" alt="${m.name}" data-id="${m.id}" />
        <div class="cap"><span>${m.name}</span><button class="del" data-del="${m.id}">✕</button></div>
      </div>`).join("");
    $$("#media-grid img").forEach(img =>
      img.addEventListener("click", () => window.open(img.src, "_blank")));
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
    sel.innerHTML = groups.map(g => `<option value="${g.id}">${g.name}</option>`).join("");
    if (!groups.length) { $("#members-list").innerHTML = `<p class="muted">Нет групп для отображения.</p>`; return; }
    const draw = (gid) => {
      const list = state.members[gid] || [];
      $("#members-list").innerHTML = list.map((m, i) => `
        <div class="member">
          <div class="avatar">${m.name[0]}</div>
          <div class="info"><b>${m.name}</b><span>${m.handle}</span></div>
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
      const r = await tgApi("getChat", { chat_id: c.id });
      if (r.ok && r.result && typeof r.result.member_count === "number") {
        c.subs = r.result.member_count;
      }
    }
    takeSnapshot();
    save(); renderDashboard(); renderChannels(); renderAnalytics();
    toast("Данные обновлены из Telegram ✅");
  }

  /* ---------- События ---------- */
  function bind() {
    $("#btn-demo").addEventListener("click", () => { state.mode = "demo"; save(); enterApp(); toast("Демо-режим активирован"); });
    $("#btn-login-tg").addEventListener("click", () =>
      toast("В статике используйте демо-режим или подключите бота в настройках (живой режим)"));
    $("#btn-logout").addEventListener("click", logout);
    $("#btn-refresh").addEventListener("click", refreshFromTelegram);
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
      const scheduled = $("#composer-schedule").checked;
      const when = $("#composer-when").value;
      const ch = state.channels.find(c => c.handle === target);

      if (state.mode === "live" && state.token && ch) {
        const r = await tgApi("sendMessage", { chat_id: ch.id, text });
        if (!r.ok) { toast("Ошибка Telegram: " + (r.description || r.error || "неизвестно")); return; }
        toast("Опубликовано в Telegram ✅");
      } else {
        toast(scheduled ? "Пост запланирован (демо)" : "Опубликован (демо)");
      }
      state.posts.unshift({ channel: target, text, at: Date.now(), views: 0 });
      state.activity.unshift({ text: (scheduled ? "Запланирован пост в " : "Опубликован пост в ") + target + (scheduled && when ? " на " + when : ""), at: Date.now() });
      if (ch) ch.posts += 1;
      save();
      $("#composer-text").value = ""; $("#composer-preview").classList.add("hidden");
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
      showConsole(await tgApi(method, params), false);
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
      if (r.ok) {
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
      toast("Демо-данные сброшены"); route();
    });
  }

  /* ---------- Старт ---------- */
  bind();
  // Сид-история подписчиков (для красивого графика сразу) + снимок за сегодня.
  if (!state.subsHistory || !Object.keys(state.subsHistory).length) seedSubsHistory();
  takeSnapshot();
  // Адаптация к среде: определяем, доступен ли Live API (локальный прокси /
  // Netlify-функция / иной хостинг). На GitHub Pages сервера нет -> показываем баннер.
  (async () => {
    apiAvailable = state.apiBase ? true : await detectApi();
    updateApiBanner();
    // Авто-подключение бота при открытии: токен берётся с локального прокси из
    // server/bot_token.json (не коммитится в git). Только если API доступен.
    if (!state.token && apiAvailable) {
      fetch("server/bot_token.json")
        .then(r => r.ok ? r.json() : null)
        .then(cfg => {
          if (cfg && cfg.token) {
            $("#settings-token").value = cfg.token;
            $("#btn-connect").click();
            enterApp();
          }
        })
        .catch(() => {});
    }
    if (state.mode === "live") enterApp();
  })();
})();
