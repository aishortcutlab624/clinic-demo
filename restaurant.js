/* واجهة ديمو المطعم */
(function () {
  'use strict';
  var cfg = window.RestaurantConfig;
  var E = window.RestaurantEngine;
  var mode = 'server';
  var localDb = null;
  var messages = [];
  var currentDay = null;
  var clockIso = null;
  var busy = false;
  var LS = 'restaurant-demo-db-v1';
  var PATIENT = 'demo';

  function newLocalDb() {
    var db = { bookings: [], threads: {}, sessions: {}, msgSeq: 0, seq: 2000, clockOffsetMinutes: 0, seeded: false };
    E.seed(db, cfg, new Date());
    return db;
  }
  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    var f = newLocalDb();
    try { localStorage.setItem(LS, JSON.stringify(f)); } catch (e2) { /* ignore */ }
    return f;
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(localDb)); } catch (e) { /* ignore */ } }
  function localNow() { return new Date(Date.now() + (localDb.clockOffsetMinutes || 0) * 60000); }

  var API = {
    thread: async function () {
      if (mode === 'server') { var r = await fetch('api/r/thread?patient=' + PATIENT); return await r.json(); }
      if (!localDb.threads[PATIENT] || !localDb.threads[PATIENT].length) { E.receive(localDb, cfg, PATIENT, '', localNow()); saveLocal(); }
      return { messages: localDb.threads[PATIENT], now: localNow().toISOString() };
    },
    send: async function (text) {
      if (mode === 'server') {
        var r = await fetch('api/r/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ patient: PATIENT, text: text }) });
        return await r.json();
      }
      E.receive(localDb, cfg, PATIENT, text, localNow());
      E.tick(localDb, cfg, localNow());
      saveLocal();
      return { messages: localDb.threads[PATIENT], now: localNow().toISOString() };
    },
    board: async function (day) {
      if (mode === 'server') { var r = await fetch('api/r/board?day=' + encodeURIComponent(day)); return await r.json(); }
      return { board: E.board(localDb, cfg, day, localNow()), now: localNow().toISOString() };
    },
    advance: async function (min) {
      if (mode === 'server') {
        var r = await fetch('api/r/advance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ minutes: min }) });
        return await r.json();
      }
      localDb.clockOffsetMinutes = (localDb.clockOffsetMinutes || 0) + min;
      var made = E.tick(localDb, cfg, localNow());
      saveLocal();
      return { reminders: made.length, now: localNow().toISOString() };
    },
    reminders: async function () {
      if (mode === 'server') { var r = await fetch('api/r/reminders', { method: 'POST' }); return await r.json(); }
      var made = E.tick(localDb, cfg, localNow());
      saveLocal();
      return { reminders: made.length };
    },
    reception: async function (payload) {
      if (mode === 'server') {
        var r = await fetch('api/r/reception', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        return { ok: r.ok, body: await r.json() };
      }
      var t = E.freeTable(localDb, cfg, payload.dayKey, Number(payload.startMin), Number(payload.party));
      if (!t) return { ok: false, body: { error: 'مفيش ترابيزة فاضية في الميعاد ده' } };
      E.createBooking(localDb, cfg, { name: payload.name, phone: payload.phone, party: Number(payload.party), tableId: t.id, dayKey: payload.dayKey, startMin: Number(payload.startMin), note: payload.note || '', source: 'reception' }, localNow());
      saveLocal();
      return { ok: true, body: { table: t.name } };
    },
    setStatus: async function (id, status) {
      if (mode === 'server') { await fetch('api/r/booking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, status: status }) }); return; }
      var b = localDb.bookings.filter(function (x) { return x.id === id; })[0];
      if (b) { b.status = status; saveLocal(); }
    },
    reset: async function () {
      if (mode === 'server') { await fetch('api/r/reset', { method: 'POST' }); return; }
      try { localStorage.removeItem(LS); } catch (e) { /* ignore */ }
      localDb = newLocalDb();
      saveLocal();
    }
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function linkify(s) { return esc(s).replace(/(https?:\/\/[^\s]+)/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
  function stamp(iso) { var d = new Date(iso); var h = d.getHours(), m = d.getMinutes(); var h12 = h % 12; if (!h12) h12 = 12; return h12 + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' ص' : ' م'); }
  function clockText(iso) { var d = new Date(iso); return E.dateLabel(E.dateKey(d)) + ' — ' + E.timeLabel(d.getHours() * 60 + d.getMinutes()); }
  function setClock(iso) { clockIso = iso; el('clockText').textContent = clockText(iso); }

  function renderMessages() {
    var box = el('messages');
    box.innerHTML = '';
    messages.forEach(function (m) {
      var d = document.createElement('div');
      d.className = 'msg ' + (m.from === 'patient' ? 'user' : 'bot') + (m.kind === 'reminder' ? ' reminder' : '');
      d.innerHTML = linkify(m.text) + '<span class="stamp">' + stamp(m.at) + '</span>';
      box.appendChild(d);
    });
    box.scrollTop = box.scrollHeight;
    var q = el('quickReplies');
    q.innerHTML = '';
    var last = null;
    for (var i = messages.length - 1; i >= 0; i--) { if (messages[i].from === 'bot') { last = messages[i]; break; } }
    if (last && last.options) {
      last.options.forEach(function (o) {
        var b = document.createElement('button');
        b.className = 'chip'; b.type = 'button'; b.textContent = o.label;
        b.onclick = function () { sendMessage(o.key); };
        q.appendChild(b);
      });
    }
  }

  async function sendMessage(text) {
    if (busy) return;
    text = String(text || '').trim();
    if (!text) return;
    busy = true;
    var box = el('messages');
    var d = document.createElement('div');
    d.className = 'msg user';
    d.innerHTML = linkify(text) + '<span class="stamp">' + stamp(new Date().toISOString()) + '</span>';
    box.appendChild(d);
    box.scrollTop = box.scrollHeight;
    el('quickReplies').innerHTML = '';
    el('typing').classList.remove('hidden');
    el('input').value = '';
    try {
      await new Promise(function (r) { setTimeout(r, 400); });
      var res = await API.send(text);
      messages = res.messages;
      setClock(res.now);
      renderMessages();
    } catch (e) { console.error(e); }
    el('typing').classList.add('hidden');
    busy = false;
  }

  async function refreshThread() {
    try {
      var res = await API.thread();
      if (res.messages.length !== messages.length) { messages = res.messages; renderMessages(); }
      setClock(res.now);
    } catch (e) { /* ignore */ }
  }

  async function refreshBoard() {
    var day = currentDay || E.dateKey(new Date(clockIso || Date.now()));
    var res = await API.board(day);
    var b = res.board;
    currentDay = b.dayKey;
    setClock(res.now);

    el('stats').innerHTML = [
      card('حجوزات اليوم', b.stats.total, ''), card('عدد الأفراد', b.stats.guests, 'green'),
      card('مؤكدة', b.stats.confirmed, 'green'), card('مستنية تأكيد', b.stats.waiting, '')
    ].join('');

    el('dayPills').innerHTML = b.days.map(function (d) {
      return '<button type="button" class="pill' + (d.dayKey === b.dayKey ? ' active' : '') + '" data-day="' + d.dayKey + '">' + E.shortDate(d.dayKey) + ' <span class="n">(' + d.count + ')</span></button>';
    }).join('');
    Array.prototype.forEach.call(el('dayPills').querySelectorAll('.pill'), function (p) {
      p.onclick = function () { currentDay = p.getAttribute('data-day'); refreshBoard(); };
    });

    var tb = el('listTable').querySelector('tbody');
    tb.innerHTML = b.list.map(function (u) {
      var cls = u.status === 'confirmed' ? 'confirmed' : 'booked';
      var label = u.status === 'confirmed' ? 'مؤكد' : (u.reminderSentAt ? 'اتبعتله تذكير' : 'مستني تأكيد');
      return '<tr><td class="mono">' + esc(u.when) + '</td><td>' + esc(u.table) + '</td><td>' + esc(u.name) +
        '<br><span style="font-size:11.5px;color:#6b7a77">' + esc(u.phone || '') + '</span></td><td>' + u.party + '</td><td>' + esc(u.note || '—') +
        '</td><td><span class="badge ' + cls + '">' + label + '</span></td>' +
        '<td><span class="badge ' + (u.source === 'reception' ? 'reception' : 'bot') + '">' + (u.source === 'reception' ? 'استقبال' : 'بوت') + '</span></td>' +
        '<td>' + (u.status === 'booked' ? '<button type="button" class="btn small" data-confirm="' + u.id + '">تأكيد</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="8" style="color:#6b7a77">مفيش حجوزات اليوم ده</td></tr>';
    Array.prototype.forEach.call(tb.querySelectorAll('button[data-confirm]'), function (btn) {
      btn.onclick = async function () { await API.setStatus(btn.getAttribute('data-confirm'), 'confirmed'); refreshBoard(); };
    });

    el('tablesGrid').innerHTML = b.tables.map(function (t) {
      return '<div class="tbl-card"><div class="tbl-name">' + esc(t.name) + '</div><div class="tbl-seats">' + t.seats + ' أفراد</div>' +
        '<div class="tbl-num">' + t.bookings + ' حجز</div><div class="tbl-sub">' + t.party + ' فرد محجوز</div></div>';
    }).join('');
  }

  function card(label, value, cls) { return '<div class="stat"><div class="label">' + label + '</div><div class="value ' + (cls || '') + '">' + value + '</div></div>'; }

  function renderConfig() {
    var byCat = {};
    cfg.menu.forEach(function (m) { (byCat[m.category] = byCat[m.category] || []).push(m); });
    el('configGrid').innerHTML = [
      '<div class="cfg"><h4>الترابيزات</h4><ul>' + cfg.tables.map(function (t) { return '<li>' + esc(t.name) + ' — ' + t.seats + ' أفراد</li>'; }).join('') + '</ul></div>',
      '<div class="cfg"><h4>المواعيد</h4><ul><li>يوميًا من ' + E.timeLabel(E.timeToMin(cfg.restaurant.openTime)) + ' لـ ' + E.timeLabel(E.timeToMin(cfg.restaurant.closeTime)) + '</li><li>كل ' + cfg.restaurant.slotMinutes + ' دقيقة ميعاد</li><li>أقصى عدد أفراد: ' + cfg.restaurant.maxParty + '</li><li>التذكير قبل الميعاد ' + cfg.restaurant.reminderHours + ' ساعات</li></ul></div>',
      '<div class="cfg"><h4>المنيو</h4><ul>' + Object.keys(byCat).map(function (c) {
        return '<li><b>' + esc(c) + ':</b> ' + byCat[c].map(function (m) { return esc(m.name) + ' ' + m.price + ' ج'; }).join('، ') + '</li>';
      }).join('') + '</ul></div>',
      '<div class="cfg"><h4>بيانات المطعم</h4><ul><li>' + esc(cfg.restaurant.address) + '</li><li>' + esc(cfg.restaurant.phone) + '</li><li><a href="' + cfg.restaurant.mapUrl + '" target="_blank" rel="noopener">اللوكيشن</a></li></ul></div>'
    ].join('');
  }

  function openModal() {
    el('mName').value = '';
    el('mPhone').value = '';
    el('mParty').value = 2;
    el('mTime').value = '20:00';
    el('modalSlot').textContent = 'اليوم: ' + E.dateLabel(currentDay || E.dateKey(new Date(clockIso || Date.now())));
    el('modalError').classList.add('hidden');
    el('modal').classList.remove('hidden');
    el('mName').focus();
  }
  function closeModal() { el('modal').classList.add('hidden'); }

  async function saveModal() {
    var name = el('mName').value.trim();
    var party = Number(el('mParty').value);
    var time = el('mTime').value;
    if (name.length < 3) { showErr('اكتب الاسم'); return; }
    if (!party || party < 1) { showErr('اكتب عدد الأفراد'); return; }
    var res = await API.reception({
      dayKey: currentDay || E.dateKey(new Date(clockIso || Date.now())),
      startMin: E.timeToMin(time), party: party, name: name, phone: el('mPhone').value.trim()
    });
    if (!res.ok) { showErr((res.body && res.body.error) || 'حصل خطأ'); return; }
    closeModal();
    refreshBoard();
  }
  function showErr(m) { var e = el('modalError'); e.textContent = m; e.classList.remove('hidden'); }

  function showTab(name) {
    el('view-chat').classList.toggle('hidden', name !== 'chat');
    el('view-dashboard').classList.toggle('hidden', name !== 'dashboard');
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === name); });
    if (name === 'dashboard') refreshBoard(); else refreshThread();
  }

  async function init() {
    el('restName').textContent = cfg.restaurant.name;
    el('phoneRestName').textContent = cfg.restaurant.name;
    document.title = 'بوت حجز — ' + cfg.restaurant.name;
    try {
      var r = await fetch('api/r/bootstrap', { cache: 'no-store' });
      if (!r.ok) throw new Error('no api');
      var j = await r.json();
      mode = 'server';
      setClock(j.now);
    } catch (e) {
      mode = 'local';
      localDb = loadLocal();
      setClock(localNow().toISOString());
    }
    var res = await API.thread();
    messages = res.messages;
    setClock(res.now);
    renderMessages();
    renderConfig();

    el('composer').addEventListener('submit', function (ev) { ev.preventDefault(); sendMessage(el('input').value); });
    el('btnAdvanceDay').onclick = async function () { await API.advance(24 * 60); await refreshThread(); if (!el('view-dashboard').classList.contains('hidden')) refreshBoard(); };
    el('btnReminders').onclick = async function () { var r2 = await API.reminders(); await refreshThread(); if (!el('view-dashboard').classList.contains('hidden')) refreshBoard(); alert(r2.reminders ? ('اتبعت ' + r2.reminders + ' تذكير') : 'مفيش تذكيرات مستحقة دلوقتي'); };
    el('btnReset').onclick = async function () { await API.reset(); messages = []; await refreshThread(); if (!el('view-dashboard').classList.contains('hidden')) refreshBoard(); };
    el('btnAdd').onclick = openModal;
    el('mSave').onclick = saveModal;
    el('mCancel').onclick = closeModal;

    var hash = (location.hash || '#chat').replace('#', '');
    showTab(hash === 'dashboard' ? 'dashboard' : 'chat');
    window.addEventListener('hashchange', function () { showTab((location.hash || '#chat').replace('#', '')); });
    if (mode === 'server') {
      setInterval(function () { if (!el('view-chat').classList.contains('hidden')) refreshThread(); }, 3000);
    }
  }

  init();
})();
