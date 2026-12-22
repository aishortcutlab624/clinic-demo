/* واجهة الديمو: شات المريض + لوحة العيادة. تشتغل على السيرفر أو لوحدها (localStorage) */
(function () {
  'use strict';

  var cfg = window.ClinicConfig;
  var E = window.ClinicEngine;
  var mode = 'server';
  var localDb = null;
  var messages = [];
  var currentDay = null;
  var clockIso = null;
  var pollTimer = null;
  var busy = false;

  var LS = 'clinic-demo-db-v1';
  var PATIENT = 'demo';

  /* ---------------- التخزين المحلي (لو الصفحة اتفتحت من غير سيرفر) ---------------- */
  function newLocalDb() {
    var db = { bookings: [], threads: {}, sessions: {}, msgSeq: 0, seq: 1000, clockOffsetMinutes: 0, seedDay: E.dateKey(new Date()) };
    E.seed(db, cfg, new Date());
    return db;
  }
  function loadLocal() {
    try {
      var raw = localStorage.getItem(LS);
      if (raw) {
        var db = JSON.parse(raw);
        if (db.seedDay === E.dateKey(new Date())) return db;
      }
    } catch (e) { /* ignore */ }
    var fresh = newLocalDb();
    try { localStorage.setItem(LS, JSON.stringify(fresh)); } catch (e2) { /* ignore */ }
    return fresh;
  }
  function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(localDb)); } catch (e) { /* ignore */ } }
  function localNow() { return new Date(Date.now() + (localDb.clockOffsetMinutes || 0) * 60000); }

  /* ---------------- طبقة البيانات ---------------- */
  var API = {
    bootstrap: async function () {
      if (mode === 'server') {
        var r = await fetch('api/bootstrap');
        var j = await r.json();
        return { now: j.now, offset: j.clockOffsetMinutes || 0 };
      }
      return { now: localNow().toISOString(), offset: localDb.clockOffsetMinutes || 0 };
    },
    thread: async function () {
      if (mode === 'server') {
        var r = await fetch('api/thread?patient=' + PATIENT);
        var j = await r.json();
        return { messages: j.messages, now: j.now };
      }
      if (!localDb.threads[PATIENT] || !localDb.threads[PATIENT].length) {
        E.receive(localDb, cfg, PATIENT, '', localNow());
        saveLocal();
      }
      return { messages: localDb.threads[PATIENT], now: localNow().toISOString() };
    },
    send: async function (text) {
      if (mode === 'server') {
        var r = await fetch('api/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ patient: PATIENT, text: text }) });
        var j = await r.json();
        return { messages: j.messages, now: j.now };
      }
      E.receive(localDb, cfg, PATIENT, text, localNow());
      E.tick(localDb, cfg, localNow());
      saveLocal();
      return { messages: localDb.threads[PATIENT], now: localNow().toISOString() };
    },
    board: async function (day) {
      if (mode === 'server') {
        var r = await fetch('api/board?day=' + encodeURIComponent(day));
        if (r.status === 401) { location.href = '/login'; return { board: { doctors: [], stats: { total: 0, confirmed: 0, waiting: 0, cancelled: 0, revenue: 0 }, days: [], upcoming: [], dayKey: day } }; }
        var j = await r.json();
        return j;
      }
      return { board: E.board(localDb, cfg, day, localNow()), now: localNow().toISOString(), clockOffsetMinutes: localDb.clockOffsetMinutes || 0 };
    },
    advance: async function (minutes) {
      if (mode === 'server') {
        var r = await fetch('api/advance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ minutes: minutes }) });
        return await r.json();
      }
      localDb.clockOffsetMinutes = (localDb.clockOffsetMinutes || 0) + minutes;
      var made = E.tick(localDb, cfg, localNow());
      saveLocal();
      return { clockOffsetMinutes: localDb.clockOffsetMinutes, now: localNow().toISOString(), reminders: made.length };
    },
    reminders: async function () {
      if (mode === 'server') {
        var r = await fetch('api/reminders', { method: 'POST' });
        return await r.json();
      }
      var made = E.tick(localDb, cfg, localNow());
      saveLocal();
      return { reminders: made.length };
    },
    reception: async function (payload) {
      if (mode === 'server') {
        var r = await fetch('api/reception', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        return { ok: r.ok, body: await r.json() };
      }
      if (E.hasConflict(localDb, payload.doctorId, payload.dayKey, Number(payload.startMin))) return { ok: false, body: { error: 'الميعاد محجوز بالفعل' } };
      var p = E.priceFor(cfg, payload.serviceId, null);
      E.createBooking(localDb, cfg, {
        name: payload.name, phone: payload.phone, doctorId: payload.doctorId,
        specialtyId: (cfg.doctors.filter(function (d) { return d.id === payload.doctorId; })[0] || {}).specialtyId,
        serviceId: payload.serviceId, dayKey: payload.dayKey, startMin: Number(payload.startMin),
        source: 'reception', price: p.unknown ? null : p.final
      }, localNow());
      saveLocal();
      return { ok: true, body: {} };
    },
    setStatus: async function (id, status) {
      if (mode === 'server') {
        await fetch('api/booking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, status: status }) });
        return;
      }
      var b = localDb.bookings.filter(function (x) { return x.id === id; })[0];
      if (b) { b.status = status; saveLocal(); }
    },
    reset: async function () {
      if (mode === 'server') {
        await fetch('api/reset', { method: 'POST' });
        return;
      }
      try { localStorage.removeItem(LS); } catch (e) { /* ignore */ }
      localDb = newLocalDb();
      saveLocal();
    }
  };

  /* ---------------- أدوات ---------------- */
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function linkify(s) {
    return esc(s).replace(/(https?:\/\/[^\s]+)/g, function (u) {
      return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>';
    });
  }
  function stamp(iso) {
    var d = new Date(iso);
    var h = d.getHours(), m = d.getMinutes();
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' ص' : ' م');
  }
  function clockText(iso) {
    var d = new Date(iso);
    return E.dateLabel(E.dateKey(d)) + ' — ' + E.timeLabel(d.getHours() * 60 + d.getMinutes());
  }
  function setClock(iso) {
    clockIso = iso;
    el('clockText').textContent = clockText(iso);
  }

  /* ---------------- الشات ---------------- */
  function renderMessages() {
    var box = el('messages');
    var frag = document.createDocumentFragment();
    messages.forEach(function (m) {
      var div = document.createElement('div');
      div.className = 'msg ' + (m.from === 'patient' ? 'user' : 'bot') + (m.kind === 'reminder' ? ' reminder' : '');
      div.innerHTML = linkify(m.text) + '<span class="stamp">' + stamp(m.at) + '</span>';
      frag.appendChild(div);
    });
    box.innerHTML = '';
    box.appendChild(frag);
    box.scrollTop = box.scrollHeight;

    var quick = el('quickReplies');
    quick.innerHTML = '';
    var last = null;
    for (var i = messages.length - 1; i >= 0; i--) {
      if (messages[i].from === 'bot') { last = messages[i]; break; }
    }
    if (last && last.options && last.options.length) {
      last.options.forEach(function (o) {
        var b = document.createElement('button');
        b.className = 'chip';
        b.type = 'button';
        b.textContent = o.label;
        b.onclick = function () { sendMessage(o.key); };
        quick.appendChild(b);
      });
    }
  }

  function appendUser(text) {
    var box = el('messages');
    var div = document.createElement('div');
    div.className = 'msg user';
    div.innerHTML = linkify(text) + '<span class="stamp">' + stamp(new Date().toISOString()) + '</span>';
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    el('quickReplies').innerHTML = '';
  }

  async function sendMessage(text) {
    if (busy) return;
    text = String(text == null ? '' : text).trim();
    if (!text) return;
    busy = true;
    appendUser(text);
    el('typing').classList.remove('hidden');
    el('input').value = '';
    try {
      await new Promise(function (r) { setTimeout(r, 420); });
      var res = await API.send(text);
      messages = res.messages;
      setClock(res.now);
      renderMessages();
    } catch (e) {
      console.error(e);
    }
    el('typing').classList.add('hidden');
    busy = false;
    el('input').focus();
  }

  async function refreshThread() {
    try {
      var res = await API.thread();
      if (res.messages.length !== messages.length) {
        messages = res.messages;
        renderMessages();
      }
      setClock(res.now);
    } catch (e) { /* ignore */ }
  }

  /* ---------------- لوحة العيادة ---------------- */
  async function refreshBoard() {
    var day = currentDay || E.dateKey(new Date(clockIso || Date.now()));
    var res = await API.board(day);
    setClock(res.now);
    var b = res.board;
    currentDay = b.dayKey;

    el('stats').innerHTML = [
      statCard('مواعيد اليوم', b.stats.total, ''),
      statCard('مؤكدة', b.stats.confirmed, 'green'),
      statCard('مستنية تأكيد', b.stats.waiting, ''),
      statCard('إيراد متوقع', b.stats.revenue + ' ج', 'green')
    ].join('');

    el('dayPills').innerHTML = b.days.map(function (d) {
      return '<button type="button" class="pill' + (d.dayKey === b.dayKey ? ' active' : '') + '" data-day="' + d.dayKey + '">' +
        E.shortDate(d.dayKey) + ' <span class="n">(' + d.count + ')</span></button>';
    }).join('');
    Array.prototype.forEach.call(el('dayPills').querySelectorAll('.pill'), function (p) {
      p.onclick = function () { currentDay = p.getAttribute('data-day'); refreshBoard(); };
    });

    el('doctors').innerHTML = b.doctors.map(function (doc) {
      var head = '<div class="doc-head"><div class="name">' + esc(doc.name) + '</div>' +
        '<div class="spec">' + esc(doc.specialty) + '</div>' +
        '<div class="hours">' + (doc.working ? 'من ' + E.timeLabel(E.timeToMin(doc.start)) + ' لـ ' + E.timeLabel(E.timeToMin(doc.end)) + ' — الكشف ' + doc.slotMinutes + ' د' : 'مش بيعمل النهاردة') + '</div></div>';
      if (!doc.working) {
        var nxt = nextWorkingDay(doc);
        return '<div class="doc-col">' + head + '<div class="doc-closed">' + (nxt ? 'أقرب يوم ليه: ' + nxt : 'مفيش أيام متاحة') + '</div></div>';
      }
      var rows = doc.slots.map(function (s) {
        if (s.booking) {
          var cls = s.booking.status === 'confirmed' ? 'confirmed' : 'booked';
          var label = s.booking.status === 'confirmed' ? 'مؤكد' : 'مستني تأكيد';
          return '<div class="slot"><span class="time">' + s.label + '</span>' +
            '<span class="who"><b>' + esc(s.booking.name) + '</b><span class="svc">' + esc(s.booking.service || '') +
            (s.booking.source === 'reception' ? ' — استقبال' : ' — بوت') + '</span></span>' +
            '<span class="badge ' + cls + '">' + label + '</span></div>';
        }
        return '<div class="slot free"><span class="time">' + s.label + '</span>' +
          '<span class="who">فاضي</span>' +
          '<button type="button" class="btn small" data-doc="' + doc.id + '" data-min="' + s.startMin + '">+ حجز</button></div>';
      }).join('');
      return '<div class="doc-col">' + head + rows + '</div>';
    }).join('');

    Array.prototype.forEach.call(el('doctors').querySelectorAll('button[data-doc]'), function (btn) {
      btn.onclick = function () {
        openModal(btn.getAttribute('data-doc'), b.dayKey, Number(btn.getAttribute('data-min')));
      };
    });

    var tbody = el('upcomingTable').querySelector('tbody');
    tbody.innerHTML = b.upcoming.map(function (u) {
      var cls = u.status === 'confirmed' ? 'confirmed' : (u.status === 'cancelled' ? 'cancelled' : 'booked');
      var label = u.status === 'confirmed' ? 'مؤكد' : (u.status === 'cancelled' ? 'ملغي' : (u.reminderSentAt ? 'اتبعتله تذكير' : 'مستني تأكيد'));
      return '<tr>' +
        '<td class="mono">' + esc(u.id) + '</td>' +
        '<td>' + esc(u.name) + '<br><span class="svc" style="font-size:11.5px;color:#6b7a77">' + esc(u.phone || '') + '</span></td>' +
        '<td>' + esc(u.doctor) + '</td>' +
        '<td>' + esc(u.when) + '</td>' +
        '<td>' + esc(u.service || '') + '</td>' +
        '<td><span class="badge ' + cls + '">' + label + '</span></td>' +
        '<td><span class="badge ' + (u.source === 'reception' ? 'reception' : 'bot') + '">' + (u.source === 'reception' ? 'استقبال' : 'بوت') + '</span></td>' +
        '<td>' + (u.status === 'booked' ? '<button type="button" class="btn small" data-confirm="' + u.id + '">تأكيد</button>' : '') + '</td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="8" style="color:#6b7a77">مفيش مواعيد جاية</td></tr>';

    Array.prototype.forEach.call(tbody.querySelectorAll('button[data-confirm]'), function (btn) {
      btn.onclick = async function () {
        await API.setStatus(btn.getAttribute('data-confirm'), 'confirmed');
        refreshBoard();
      };
    });
  }

  function nextWorkingDay(doc) {
    for (var i = 1; i <= 7; i++) {
      var d = E.addDays(new Date(clockIso || Date.now()), i);
      if (cfg.clinic.closedDays.indexOf(d.getDay()) >= 0) continue;
      if (doc.days.indexOf(d.getDay()) < 0) continue;
      return E.dateLabel(E.dateKey(d));
    }
    return null;
  }

  function statCard(label, value, cls) {
    return '<div class="stat"><div class="label">' + label + '</div><div class="value ' + (cls || '') + '">' + value + '</div></div>';
  }

  function renderConfig() {
    var cards = [];
    cards.push('<div class="cfg"><h4>التخصصات</h4><ul>' + cfg.specialties.map(function (s) {
      return '<li>' + esc(s.name) + ' <span class="tag">' + esc(s.desc) + '</span></li>';
    }).join('') + '</ul></div>');
    cards.push('<div class="cfg"><h4>الأطباء والجدول الأسبوعي</h4><ul>' + cfg.doctors.map(function (d) {
      return '<li><b>' + esc(d.name) + '</b> — ' + d.days.map(function (x) { return E.WEEKDAYS[x]; }).join(' و ') +
        ' — من ' + E.timeLabel(E.timeToMin(d.start)) + ' لـ ' + E.timeLabel(E.timeToMin(d.end)) + ' — الكشف ' + d.slotMinutes + ' دقيقة</li>';
    }).join('') + '<li>إجازة أسبوعية: الجمعة</li></ul></div>');
    cards.push('<div class="cfg"><h4>الأسعار</h4><ul>' + cfg.services.map(function (s) {
      return '<li>' + esc(s.name) + ' — ' + (s.price == null ? 'على حسب الفحص' : s.price + ' ج') + '</li>';
    }).join('') + '</ul></div>');
    cards.push('<div class="cfg"><h4>التعاقدات</h4><ul>' + cfg.contracts.map(function (c) {
      return '<li>' + esc(c.name) + ' — خصم ' + c.discount + '% على ' + c.services.length + ' خدمات</li>';
    }).join('') + '</ul></div>');
    el('configGrid').innerHTML = cards.join('');
  }

  /* ---------------- مودال الاستقبال ---------------- */
  var modalCtx = null;
  function openModal(doctorId, dayKey, startMin) {
    modalCtx = { doctorId: doctorId, dayKey: dayKey, startMin: startMin };
    var doc = cfg.doctors.filter(function (d) { return d.id === doctorId; })[0];
    el('modalSlot').textContent = doc.name + ' — ' + E.dateLabel(dayKey) + ' — ' + E.timeLabel(startMin);
    el('mService').innerHTML = cfg.services.map(function (s) {
      return '<option value="' + s.id + '">' + esc(s.name) + (s.price == null ? ' (على حسب الفحص)' : ' — ' + s.price + ' ج') + '</option>';
    }).join('');
    el('mName').value = '';
    el('mPhone').value = '';
    el('modalError').classList.add('hidden');
    el('modal').classList.remove('hidden');
    el('mName').focus();
  }
  function closeModal() { el('modal').classList.add('hidden'); modalCtx = null; }

  async function saveModal() {
    if (!modalCtx) return;
    var name = el('mName').value.trim();
    var phone = el('mPhone').value.trim();
    if (name.length < 3) { showModalError('اكتب اسم المريض'); return; }
    var res = await API.reception({
      doctorId: modalCtx.doctorId, dayKey: modalCtx.dayKey, startMin: modalCtx.startMin,
      name: name, phone: phone, serviceId: el('mService').value
    });
    if (!res.ok) { showModalError((res.body && res.body.error) || 'حصل خطأ'); return; }
    closeModal();
    refreshBoard();
  }
  function showModalError(msg) {
    var e = el('modalError');
    e.textContent = msg;
    e.classList.remove('hidden');
  }

  /* ---------------- التنقل ---------------- */
  function showTab(name) {
    el('view-chat').classList.toggle('hidden', name !== 'chat');
    el('view-dashboard').classList.toggle('hidden', name !== 'dashboard');
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('active', t.getAttribute('data-tab') === name);
    });
    if (name === 'dashboard') refreshBoard();
    else refreshThread();
  }

  /* ---------------- التشغيل ---------------- */
  async function init() {
    el('clinicName').textContent = cfg.clinic.name;
    el('phoneClinicName').textContent = cfg.clinic.name;
    document.title = 'بوت حجز — ' + cfg.clinic.name;

    try {
      var r = await fetch('api/bootstrap', { cache: 'no-store' });
      if (!r.ok) throw new Error('no api');
      var j = await r.json();
      mode = 'server';
      setClock(j.now);
    } catch (e) {
      mode = 'local';
      localDb = loadLocal();
      setClock(localNow().toISOString());
      var ll = document.getElementById('loginLink');
      if (ll) ll.style.display = 'none';   /* نسخة ستاتيك: مفيش لوحة محمية */
    }

    var res = await API.thread();
    messages = res.messages;
    setClock(res.now);
    renderMessages();
    renderConfig();

    el('composer').addEventListener('submit', function (ev) {
      ev.preventDefault();
      sendMessage(el('input').value);
    });
    el('btnAdvanceDay').onclick = async function () {
      await API.advance(24 * 60);
      await refreshThread();
      if (!el('view-dashboard').classList.contains('hidden')) refreshBoard();
    };
    el('btnReminders').onclick = async function () {
      var r2 = await API.reminders();
      await refreshThread();
      if (!el('view-dashboard').classList.contains('hidden')) refreshBoard();
      alert(r2.reminders ? ('اتبعت ' + r2.reminders + ' تذكير') : 'مفيش تذكيرات مستحقة دلوقتي');
    };
    el('btnReset').onclick = async function () {
      await API.reset();
      messages = [];
      await refreshThread();
      if (!el('view-dashboard').classList.contains('hidden')) refreshBoard();
    };
    el('mSave').onclick = saveModal;
    el('mCancel').onclick = closeModal;

    var hash = (location.hash || '#chat').replace('#', '');
    showTab(hash === 'dashboard' ? 'dashboard' : 'chat');
    window.addEventListener('hashchange', function () {
      showTab((location.hash || '#chat').replace('#', ''));
    });

    if (mode === 'server') {
      pollTimer = setInterval(function () {
        if (!el('view-chat').classList.contains('hidden')) refreshThread();
      }, 3000);
    }
  }

  init();
})();
