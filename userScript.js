(() => {
// Emotki 7TV, BTTV i FFZ. Logika przeniesiona z ../../Web/seventv.js, bez rzeczy, których stary Chromium nie zna.
const Emotes = (() => {
  'use strict';
  const API = 'https://7tv.io/v3';
  const SOURCES = ['7TV', 'BTTV', 'FFZ']; // kolejność decyduje, która wygrywa przy tej samej nazwie
  const empty = () => ({ '7TV': new Map(), BTTV: new Map(), FFZ: new Map() });
  let globals = empty(), channel = empty();
  let socket = null, room = null, animated = true;

  function find(name) {
    for (const set of [channel, globals]) for (const k of SOURCES) {
      const e = set[k].get(name);
      if (e) return e;
    }
    return null;
  }

  // Na telewizorze wystarcza rozmiar 2x. "still" to nieruchoma wersja.
  function toSeven(e) {
    const host = e.data && e.data.host;
    const files = ((host && host.files) || []).filter((f) => /\.webp$/.test(f.name));
    const one = files.find((f) => f.name === '1x.webp');
    if (!one) return null;
    const best = files.find((f) => f.name === '2x.webp') || one;
    const base = `https:${host.url}/`;
    return { name: e.name, overlay: !!(e.flags & 1), height: one.height, src: base + best.name, still: base + (best.static_name || best.name) };
  }
  const OVERLAYS = new Set(['cvHazmat', 'cvMask', 'SoSnowy', 'IceCold', 'SantaHat', 'TopHat', 'ReinDeer', 'CandyCane']);
  function toBttv(e) {
    if (e.modifier) return null;
    const base = `https://cdn.betterttv.net/emote/${e.id}/`;
    return { name: e.code, overlay: OVERLAYS.has(e.code), height: e.height || 28, src: base + '2x.webp', still: base + 'static/2x.webp' };
  }
  function toFfz(e) {
    if (e.modifier) return null;
    const pick = (urls) => urls['2'] || urls['1'];
    return { name: e.name, overlay: false, height: e.height, src: pick(e.animated || e.urls), still: pick(e.urls) };
  }
  const toMap = (list, convert) => new Map((list || []).map(convert).filter(Boolean).map((e) => [e.name, e]));
  const ffzList = (data) => Object.keys((data && data.sets) || {}).reduce((all, k) => all.concat(data.sets[k].emoticons), []);

  // Brak emotek na kanale to 404, a awaria jednej usługi nie może zabrać pozostałych.
  async function json(url) {
    try {
      const r = await fetch(url);
      return r.ok ? await r.json() : null;
    } catch (e) {
      console.warn('[Strumyk] ' + url, e.message);
      return null;
    }
  }

  async function loadGlobals() {
    const [stv, bttv, ffz] = await Promise.all([
      json(`${API}/emote-sets/global`), json('https://api.betterttv.net/3/cached/emotes/global'), json('https://api.frankerfacez.com/v1/set/global'),
    ]);
    const main = new Set(((ffz && ffz.default_sets) || []).map(String));
    const sets = {};
    Object.keys((ffz && ffz.sets) || {}).filter((k) => main.has(k)).forEach((k) => { sets[k] = ffz.sets[k]; });
    globals = { '7TV': toMap(stv && stv.emotes, toSeven), BTTV: toMap(bttv, toBttv), FFZ: toMap(ffzList({ sets }), toFfz) };
  }

  // id: numer kanału na Twitchu, przychodzi z czatu (ROOMSTATE), więc nie trzeba klucza do API Twitcha.
  async function loadChannel(id) {
    if (id === room) return counts();
    leave();
    room = id;
    const [stv, bttv, ffz] = await Promise.all([
      json(`${API}/users/twitch/${id}`), json(`https://api.betterttv.net/3/cached/users/twitch/${id}`), json(`https://api.frankerfacez.com/v1/room/id/${id}`),
    ]);
    if (room !== id) return null; // w międzyczasie zmieniono kanał
    const set = stv && stv.emote_set;
    channel = {
      '7TV': toMap(set && set.emotes, toSeven),
      BTTV: toMap(((bttv && bttv.channelEmotes) || []).concat((bttv && bttv.sharedEmotes) || []), toBttv),
      FFZ: toMap(ffzList(ffz), toFfz),
    };
    if (set && set.id) listen(set.id);
    return counts();
  }
  function leave() {
    room = null;
    channel = empty();
    const old = socket;
    socket = null;
    if (old) old.close();
  }

  // Emotki dodane lub usunięte w trakcie transmisji.
  function listen(setId) {
    const ws = (socket = new WebSocket('wss://events.7tv.io/v3'));
    ws.onopen = () => ws.send(JSON.stringify({ op: 35, d: { type: 'emote_set.update', condition: { object_id: setId } } }));
    ws.onmessage = (m) => {
      const { op, d } = JSON.parse(m.data);
      if (op === 0 && d && d.type === 'emote_set.update' && ws === socket) update(d.body);
    };
    ws.onclose = () => { if (ws === socket) setTimeout(() => { if (ws === socket) listen(setId); }, 10000); };
  }
  function update(b) {
    const map = channel['7TV'];
    (b.pulled || []).concat(b.updated || []).forEach((x) => { if (x.old_value) map.delete(x.old_value.name); });
    (b.pushed || []).concat(b.updated || []).forEach((x) => {
      const e = x.value && x.value.data && toSeven(x.value);
      if (e) map.set(e.name, e);
    });
  }

  function image(e) {
    const img = document.createElement('img');
    img.className = 'emote';
    img.alt = e.name;
    img.decoding = 'async';
    img.src = animated ? e.src : e.still;
    if (e.height) img.style.height = `${Math.min(e.height / 20, 4)}em`; // 32 px to 1,6 wysokości tekstu
    img.onerror = () => { img.onerror = null; if (img.src !== e.src) img.src = e.src; else img.replaceWith(e.name); };
    return img;
  }
  function twitch(id, name) {
    const url = (kind) => `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/${kind}/dark/2.0`;
    return { name, overlay: false, height: 28, src: url('default'), still: url('static') };
  }

  // Zamienia tekst na węzły. "native" to emotki Twitcha: [{ id, from, to }], pozycje liczone w znakach Unicode.
  function render(text, native) {
    const chars = Array.from(text);
    const parts = [];
    let at = 0;
    const words = (s) => s.split(/(\s+)/).forEach((w) => { if (w) parts.push(find(w) || w); });
    (native || []).slice().sort((a, b) => a.from - b.from).forEach((n) => {
      if (n.from < at || n.to >= chars.length) return;
      words(chars.slice(at, n.from).join(''));
      parts.push(twitch(n.id, chars.slice(n.from, n.to + 1).join('')));
      at = n.to + 1;
    });
    words(chars.slice(at).join(''));

    const out = document.createDocumentFragment();
    let last = null; // emotka, na którą można nałożyć nakładkę
    parts.forEach((p) => {
      if (typeof p === 'string') {
        out.append(p);
        if (p.trim()) last = null;
      } else if (p.overlay && last) {
        const img = image(p);
        img.classList.add('over');
        last.append(img);
      } else {
        last = document.createElement('span');
        last.className = 'stack';
        last.append(image(p));
        out.append(last);
      }
    });
    return out;
  }

  const counts = () => SOURCES.map((k) => `${k} ${channel[k].size}`).join(', ');
  return { loadGlobals, loadChannel, leave, render, update, counts, setAnimated: (on) => { animated = on; } };
})();
// Dokłada emotki 7TV, BTTV i FFZ do czatu prawdziwej aplikacji Twitcha na telewizory (tizen.tv.twitch.tv).
// Wygląd i obsługa pilota zostają oryginalne. "Emotes" pochodzi z ../web/emotes.js, skleja je build.sh.
(() => {
  'use strict';
  if (window.__strumykTV || !/(^|\.)tv\.twitch\.tv$/.test(location.hostname)) return;
  window.__strumykTV = Emotes;

  const style = document.createElement('style');
  style.textContent = `
    .strumyk-text { white-space: pre-wrap; }
    .strumyk-text .stack { display: inline-block; position: relative; vertical-align: middle; margin: -4px 0; }
    .strumyk-text .emote { display: inline-block; vertical-align: middle; max-width: 100%; height: 1.6em; width: auto; }
    .strumyk-text .over { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: none; }`;

  // ---- Czat ----
  // Wiersz: div[dir=auto] > odznaki, span z "nick: ", a dalej spany z tekstem i obrazki emotek Twitcha.
  // Oryginalny span tylko chowamy i stawiamy obok swój. React dalej zarządza swoimi elementami.
  const done = new WeakMap(); // span -> { text, copy }
  function handle(span) {
    const text = span.textContent, old = done.get(span);
    if (old && old.text === text) return;
    if (old) { old.copy.remove(); span.style.display = ''; done.delete(span); }
    const nodes = Emotes.render(text, []);
    if (!nodes.querySelector('img')) return;
    const copy = document.createElement('span');
    copy.className = `${span.className} strumyk-text`;
    copy.append(nodes);
    span.style.display = 'none';
    span.after(copy);
    done.set(span, { text, copy });
  }
  function line(row) {
    const spans = Array.from(row.children).filter((e) => e.tagName === 'SPAN' && !e.classList.contains('strumyk-text'));
    const name = spans.findIndex((s) => /^\S.*: ?$/.test(s.textContent));
    if (name >= 0) spans.slice(name + 1).forEach(handle);
  }
  const ROW = 'div[dir="auto"]';
  function scan(node) {
    if (node.nodeType !== 1) return;
    const row = node.closest(ROW);
    if (row) line(row);
    node.querySelectorAll(ROW).forEach(line);
  }
  const all = () => document.querySelectorAll(ROW).forEach(line);
  const watcher = new MutationObserver((list) => {
    if (!login) return;
    list.forEach((m) => {
      if (m.type === 'characterData') { if (m.target.parentElement) scan(m.target.parentElement); return; }
      m.addedNodes.forEach((n) => { if (!(n.classList && n.classList.contains('strumyk-text'))) scan(n); });
    });
  });

  // ---- Kanał ----
  // Numer kanału podaje anonimowy czat (ROOMSTATE), więc nie trzeba klucza do API Twitcha.
  function roomId(name) {
    return new Promise((resolve) => {
      const ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
      const end = (id) => { clearTimeout(timer); resolve(id); ws.close(); };
      const timer = setTimeout(() => end(null), 15000);
      ws.onopen = () => {
        ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
        ws.send(`NICK justinfan${10000 + Math.floor(Math.random() * 80000)}`);
        ws.send(`JOIN #${name}`);
      };
      ws.onmessage = (e) => { const m = /room-id=(\d+)[^\r\n]* ROOMSTATE /.exec(e.data); if (m) end(m[1]); };
      ws.onclose = () => end(null);
    });
  }
  const NOT_CHANNEL = new Set(['directory', 'search', 'settings', 'following', 'login', 'activate', 'videos', 'clip', 'clips', 'home', 'browse', 'logout']);
  let login = '', last = '', tried = 0;
  async function follow() {
    const first = location.pathname.split('/')[1].toLowerCase();
    const next = /^[a-z0-9_]{2,25}$/.test(first) && !NOT_CHANNEL.has(first) ? first : '';
    if (next === login) return;
    if (next !== last) tried = 0;
    login = last = next;
    Emotes.leave();
    if (!next) return;
    const id = await roomId(next);
    if (login !== next) return;
    if (!id) { if (++tried < 5) login = ''; return; } // spróbuj ponownie przy następnym sprawdzeniu
    tried = 0;
    const found = await Emotes.loadChannel(id);
    if (login !== next) return;
    console.info('[Strumyk] emotki kanału:', found);
    all();
  }
  // TizenBrew potrafi uruchomić skrypt, zanim strona ma jakikolwiek element.
  function start() {
    if (!document.documentElement) { setTimeout(start, 20); return; }
    (document.head || document.documentElement).append(style);
    // Obserwujemy cały dokument, bo element <html> może zostać podmieniony.
    watcher.observe(document, { childList: true, subtree: true, characterData: true });
    Emotes.loadGlobals().then(all);
    setInterval(() => { if (!document.contains(style)) (document.head || document.documentElement).append(style); follow(); }, 1000);
    follow();
  }
  start();
})();
})();
