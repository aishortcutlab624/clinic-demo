/* واجهة ديمو عامة لأي بروفايل على النواة الموحّدة: شات + لوحة.
   نفس تصميم ديمو العيادة، بس بتشتغل على core/core.js مباشرة (شكل ١ مورد واحد، وشكل ٢ مقاعد في جلسة). */
(function () {
  'use strict';

  var C = window.BookingCore;
  var P = window.BookingProfiles[window.BIZ_KEY];
  var LS = 'biz-demo-' + P.id + '-v1';
  var CHAT = 'demo';
  var clockOffset = 0;
  var state = null;
  var currentDay = null;
  var busy = false;

  function now() { return new Date(Date.now() + clockOffset * 60000); }
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function linkify(t) {
    return esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  function stamp(iso) {
    var d = new Date(iso);
    var h = d.getHours(); var m = d.getMinutes();
    var ap = h < 12 ? 'ص' : 'م';
    h = h % 12 || 12;
    return h + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
  }

  /* ---------------- التخزين ---------------- */
  function freshState() {
    var st = { bookings: [], threads: {}, sessions: {}, seq: 1000, msgSeq: 0, seedDay: C.dateKey(now()) };
    seed(st);
    return st;
  }

  function seed(st) {
    var t = now();
    /* خصم عميل تجريبي + عرض مؤقت، عشان يبانوا في اللوحة والشات */
    C.createDiscount(st, { phone: '01000000001', name: 'نورهان سمير', kind: 'percent', value: 15, cap: 100 }, t);
    C.createDiscount(st, { phone: '01000000002', name: 'هالة منير', source: 'offer', kind: 'percent', value: 20, usage: { mode: 'visits', remaining: 2 } }, t);
    for (var i = 1; i <= 7; i++) {
      var d = C.addDays(t, i);
      var key = C.dateKey(d);
      if (P.sessions && P.sessions.length) {
        var list = C.sessionsFor(st, P, key).filter(function (x) { return !x.blocked && x.remaining > 0; });
        if (!list.length) continue;
        var s = list[0];
        var r = C.bookSession(st, P, {
          sessionId: s.sessionId, dayKey: key, seats: Math.min(3, s.remaining),
          name: i === 1 ? 'مريم حسن' : 'كريم فؤاد', phone: '0100000000' + i, source: 'reception',
          price: 60
        }, t);
        if (r.ok && i === 1) {
          var s2 = list[1] || null;
          if (s2) C.bookSession(st, P, { sessionId: s2.sessionId, dayKey: key, seats: 2, name: 'سلمى عادل', phone: '01000000009', source: 'reception', price: 60 }, t);
        }
        if (r.ok) break;
      } else {
        var res = P.resources.filter(function (x) { return C.resourceWorksOn(P, x, d); });
        if (!res.length) continue;
        var svc = P.catalogs.services[i % P.catalogs.services.length];
        var slots = C.slotsFor(st, P, res[0].id, key, null).filter(function (x) { return !x.taken; });
        if (!slots.length) continue;
        var q1 = C.quoteFor(st, P, { serviceId: svc.id, phone: '01000000001' }, t);
        C.createBooking(st, P, {
          name: 'نورهان سمير', phone: '01000000001', resourceId: res[0].id, dayKey: key,
          startMin: slots[0].startMin, options: { serviceId: svc.id }, source: 'reception',
          price: q1.unknown ? null : q1.final,
          discount: q1.off > 0 ? { label: q1.applied, off: q1.off, winner: q1.winner, ids: q1.consumeIds } : null
        }, t);
        var slots2 = res[1] ? C.slotsFor(st, P, res[1].id, key, null).filter(function (x) { return !x.taken; }) : [];
        if (res[1] && slots2.length) {
          C.createBooking(st, P, {
            name: 'هالة منير', phone: '01000000002', resourceId: res[1].id, dayKey: key,
            startMin: slots2[0].startMin,
            options: { serviceId: svc.id }, source: 'reception', price: C.priceFor(P, { serviceId: svc.id }).final
          }, t);
        }
        break;
      }
    }
  }

  function load() {
    try {
      var raw = localStorage.getItem(LS);
      if (raw) {
        var st = JSON.parse(raw);
        if (st.seedDay === C.dateKey(now())) return st;
      }
    } catch (e) { /* ignore */ }
    var fresh = freshState();
    try { localStorage.setItem(LS, JSON.stringify(fresh)); } catch (e2) { /* ignore */ }
    return fresh;
  }
  function save() { try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { /* ignore */ } }

  /* ---------------- الشات ---------------- */
  function renderThread() {
    var box = el('messages');
    var thread = (state.threads && state.threads[CHAT]) || [];
    box.innerHTML = thread.map(function (m) {
      var mine = m.from === 'customer';
      return '<div class="msg ' + (mine ? 'user' : 'bot') + (m.kind === 'reminder' ? ' reminder' : '') + '">' +
        linkify(m.text) + '<span class="stamp">' + stamp(m.at) + '</span></div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
    renderChips();
  }

  function renderChips() {
    var box = el('quickReplies');
    var thread = (state.threads && state.threads[CHAT]) || [];
    var last = null;
    for (var i = thread.length - 1; i >= 0; i--) { if (thread[i].from === 'bot') { last = thread[i]; break; } }
    var opts = last && last.options ? last.options : [];
    box.innerHTML = '';
    opts.forEach(function (o) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = o.label || o.name || o.key;
      b.addEventListener('click', function () { send(o.key); });
      box.appendChild(b);
    });
  }

  function send(text) {
    if (busy) return;
    busy = true;
    var t = String(text == null ? '' : text).trim();
    if (!t) { busy = false; return; }
    var out = C.receive(state, P, CHAT, t, now());
    save();
    renderThread();
    if (el('input')) el('input').value = '';
    if (out && out.length) {
      var typing = el('typing');
      if (typing) { typing.classList.remove('hidden'); }
      setTimeout(function () {
        if (typing) typing.classList.add('hidden');
        busy = false;
        renderThread();
        refreshBoard();
      }, 260);
    } else { busy = false; }
  }

  /* ---------------- اللوحة ---------------- */
  function refreshBoard() {
    var b = C.board(state, P, currentDay, now());
    var st = b.stats;
    var cards = [
      ['حجوزات اليوم', st.total, ''],
      ['مؤكدة', st.confirmed, 'ok'],
      ['مستنية تأكيد', st.waiting, 'warn'],
      ['ملغية', st.cancelled, 'bad']
    ];
    if (P.sessions && P.sessions.length) {
      var seats = b.sessions.reduce(function (a, s) { return a + s.booked; }, 0);
      var cap = b.sessions.reduce(function (a, s) { return a + s.capacity; }, 0);
      cards.push(['مقاعد محجوزة', seats + ' / ' + cap, '']);
    } else {
      cards.push(['قيمة اليوم', (st.value || 0) + ' ج', '']);
    }
    cards.push(['محصل اليوم', (st.collected || 0) + ' ج', 'ok']);
    cards.push(['مرتجع', (st.refunded || 0) + ' ج', st.refunded ? 'bad' : '']);
    el('stats').innerHTML = cards.map(function (c) {
      return '<div class="stat"><div class="label">' + c[0] + '</div><div class="value ' + c[2] + '">' + c[1] + '</div></div>';
    }).join('');

    el('dayPills').innerHTML = b.days.map(function (d) {
      return '<button type="button" class="pill' + (d.dayKey === b.dayKey ? ' active' : '') + '" data-day="' + d.dayKey + '">' +
        C.shortDate(d.dayKey) + ' <span class="n">(' + d.count + ')</span></button>';
    }).join('');

    el('boardArea').innerHTML = P.sessions && P.sessions.length ? renderSessions(b) : renderResources(b);
    renderList(b);
    renderConfig();
  }

  function renderResources(b) {
    return '<div class="doctors">' + b.resources.map(function (r) {
      var head = '<div class="doc-head"><div class="name">' + esc(r.name) + '</div>' +
        '<div class="spec">' + esc(r.subtitle || '') + '</div>' +
        '<div class="hours">' + (r.working ? 'من ' + C.timeLabel(C.timeToMin(r.start)) + ' لـ ' + C.timeLabel(C.timeToMin(r.end)) + ' — كل ' + r.slotMinutes + ' د' : 'مش شغال النهاردة') + '</div></div>';
      if (!r.working) return '<div class="doc-col">' + head + '<div class="doc-closed">مش شغال النهاردة</div></div>';
      var rows = r.slots.map(function (s) {
        if (s.booking) {
          return '<div class="slot"><span class="time">' + s.label + '</span>' +
            '<span class="who"><b>' + esc(s.booking.name) + '</b><span class="svc">' + esc(s.booking.service || '') + '</span></span>' +
            '<span class="badge ' + (s.booking.status === 'confirmed' ? 'ok' : 'warn') + '">' + (s.booking.status === 'confirmed' ? 'مؤكد' : 'مستني') + '</span></div>';
        }
        return '<div class="slot free"><span class="time">' + s.label + '</span><span class="who">فاضي</span></div>';
      }).join('');
      return '<div class="doc-col">' + head + rows + '</div>';
    }).join('') + '</div>';
  }

  function renderSessions(b) {
    return '<div class="doctors">' + b.sessions.map(function (s) {
      var pct = Math.round((s.booked / s.capacity) * 100);
      var rows = '<div class="slot' + (s.remaining === 0 ? '' : ' free') + '"><span class="time">' + C.timeLabel(s.startMin) + ' — ' + C.timeLabel(s.endMin) + '</span>' +
        '<span class="who"><b>' + esc(s.name) + '</b><span class="svc">' + s.booked + ' من ' + s.capacity + ' مقعد (' + pct + '%)</span></span>' +
        '<span class="badge ' + (s.blocked ? 'bad' : (s.remaining === 0 ? 'warn' : 'ok')) + '">' +
        (s.blocked ? 'متعارضة مع حصة تانية' : (s.remaining === 0 ? 'اكتملت' : s.remaining + ' فاضي')) + '</span></div>';
      return '<div class="doc-col"><div class="doc-head"><div class="name">' + esc(s.name) + '</div>' +
        '<div class="spec">' + esc(s.label) + '</div>' +
        '<div class="hours">سعة ' + s.capacity + ' مقعد</div></div>' + rows + '</div>';
    }).join('') + '</div>';
  }

  function renderList(b) {
    var rows = b.list.map(function (x) {
      var cls = x.status === 'confirmed' ? 'ok' : (x.status === 'cancelled' ? 'bad' : 'warn');
      var label = x.status === 'confirmed' ? 'مؤكد' : (x.status === 'cancelled' ? 'ملغي' : 'مستني تأكيد');
      return '<tr><td class="mono">' + esc(x.id) + '</td>' +
        '<td>' + esc(x.name) + '<br><span class="svc" style="font-size:11.5px;color:#6b7a77">' + esc(x.phone || '') + '</span></td>' +
        '<td>' + esc(x.resource) + '</td>' +
        '<td>' + esc(x.when) + '</td>' +
        '<td>' + esc(x.service || (x.party ? x.party + ' فرد' : '—')) +
          (x.discount ? '<br><span class="svc" style="font-size:11px;color:#0a7a63">' + esc(x.discount.label) + ' (−' + x.discount.off + ' ج)</span>' : '') + '</td>' +
        '<td><span class="badge ' + cls + '">' + label + '</span></td>' +
        '<td><span class="badge ' + (x.source === 'reception' ? 'reception' : 'bot') + '">' + (x.source === 'reception' ? 'استقبال' : 'بوت') + '</span></td>' +
        '<td>' + paymentCell(x) + '</td>' +
        '<td>' + (x.status === 'booked' ? '<button type="button" class="btn small" data-confirm="' + x.id + '">تأكيد</button>' : '') + '</td></tr>';
    }).join('');
    el('listBody').innerHTML = rows || '<tr><td colspan="8" style="text-align:center;color:#6b7a77">مفيش حجوزات في اليوم ده</td></tr>';
  }

  function paymentCell(x) {
    var p = x.payment;
    if (!p) return '<span class="svc" style="font-size:11px;color:#6b7a77">—</span>';
    if (p.status === 'paid') return '<span class="badge ok">عربون مدفوع ' + p.paid + ' ج</span>';
    if (p.status === 'due-at-clinic') return '<span class="badge warn">عربون في المكان ' + p.deposit + ' ج</span>';
    if (p.status === 'refunded' || p.status === 'partial-refund') return '<span class="badge bad">مرتجع ' + (p.refunded || 0) + ' ج</span>';
    if (p.status === 'no-refund') return '<span class="badge bad">إلغاء متأخر</span>';
    if (p.status === 'none') return '<span class="svc" style="font-size:11px;color:#6b7a77">بدون عربون</span>';
    return '<span class="badge warn">' + esc(p.status) + '</span>';
  }

  function renderPayments(b) {
    var box = el('paymentsArea');
    if (!box) return;
    var rows = state.bookings.filter(function (x) { return x.payment && x.payment.status !== 'none'; }).slice(-12).reverse();
    if (!rows.length) { box.innerHTML = '<div class="side-note muted">مفيش مدفوعات في الديمو ده</div>'; return; }
    box.innerHTML = '<div class="table-wrap"><table class="table"><thead><tr><th>الحجز</th><th>العميل</th><th>العربون</th><th>الحالة</th><th>الاسترجاع</th></tr></thead><tbody>' +
      rows.map(function (x) {
        var c = x.cancellation;
        return '<tr><td class="mono">' + esc(x.id) + '</td><td>' + esc(x.name) + '</td>' +
          '<td>' + (x.payment.deposit || 0) + ' ج</td>' +
          '<td>' + paymentCell(x) + '</td>' +
          '<td>' + (c ? ((c.refund ? c.refund + ' ج' : 'مفيش') + '<br><span class="svc" style="font-size:11px;color:#6b7a77">' + esc(c.note) + '</span>') : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function renderConfig() {
    var blocks = [];
    blocks.push('<div class="cfg"><h4>الخدمات والأسعار</h4><ul>' + P.catalogs.services.map(function (s) {
      return '<li>' + esc(s.name) + ' <span class="tag">' + s.price + ' ج</span></li>';
    }).join('') + '</ul></div>');
    if (P.sessions && P.sessions.length) {
      blocks.push('<div class="cfg"><h4>الحصص الأسبوعية</h4><ul>' + P.sessions.map(function (s) {
        return '<li>' + esc(s.name) + ' <span class="tag">' + C.WEEKDAYS[s.days[0]] + ' — ' + s.start + ' (' + s.capacity + ' مقعد)</span></li>';
      }).join('') + '</ul></div>');
    } else {
      blocks.push('<div class="cfg"><h4>الفريق والجدول الأسبوعي</h4><ul>' + P.resources.map(function (r) {
        return '<li>' + esc(r.name) + ' <span class="tag">' + r.days.map(function (d) { return C.WEEKDAYS[d]; }).join(' و ') + ' — ' + r.start + ' لـ ' + r.end + '</span></li>';
      }).join('') + '</ul></div>');
    }
    blocks.push('<div class="cfg"><h4>الإعدادات</h4><ul>' +
      '<li>إجازة أسبوعية <span class="tag">' + ((P.business.closedDays || []).map(function (d) { return C.WEEKDAYS[d]; }).join(' و ') || 'مفيش') + '</span></li>' +
      '<li>تذكير قبل الميعاد <span class="tag">' + P.business.reminderHours + ' ساعات</span></li>' +
      '<li>أقل مدة للحجز <span class="tag">' + P.business.leadMinutes + ' دقيقة</span></li>' +
      '</ul></div>');
    el('configGrid').innerHTML = blocks.join('');
    renderDiscounts();
    renderPayments(b);
  }

  function renderDiscounts() {
    var box = el('discountArea');
    if (!box) return;
    var list = C.listDiscounts(state, null, now());
    var pr = C.pricingSettings(P);
    var head = '<div class="side-note" style="margin-bottom:10px">الدمج: <b>' +
      (pr.combine ? 'مفتوح' : 'مقفول — الأقوى بس') + '</b>' +
      (pr.cap ? ' — السقف ' + (pr.cap.kind === 'percent' ? pr.cap.value + '%' : pr.cap.value + ' ج') : '') + '</div>';
    if (!list.length) { box.innerHTML = head + '<div class="side-note muted">مفيش خصومات مسجلة</div>'; return; }
    box.innerHTML = head + '<div class="table-wrap"><table class="table"><thead><tr><th>العميل</th><th>الموبايل</th><th>الخصم</th><th>الحالة</th></tr></thead><tbody>' +
      list.map(function (d) {
        return '<tr><td>' + esc(d.customerName || '—') + '</td><td class="mono">' + esc(d.phone) + '</td>' +
          '<td>' + esc(d.label) + '</td>' +
          '<td><span class="badge ' + (d.usable ? 'ok' : 'warn') + '">' + (d.usable ? 'شغال' : (d.reason === 'expired' ? 'انتهى' : (d.reason === 'used-up' ? 'خلص' : 'موقوف'))) + '</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ---------------- التابات والأزرار ---------------- */
  function showTab(name) {
    el('view-chat').classList.toggle('hidden', name !== 'chat');
    el('view-dashboard').classList.toggle('hidden', name !== 'dashboard');
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.classList.toggle('active', t.getAttribute('data-tab') === name);
    });
    if (name === 'dashboard') refreshBoard();
  }

  function tickClock() {
    var d = now();
    el('clockText').textContent = C.dateLabel(C.dateKey(d)) + ' — ' + C.timeLabel(d.getHours() * 60 + d.getMinutes());
  }

  function boot() {
    state = load();
    currentDay = C.dateKey(now());
    el('bizName').textContent = P.business.name;
    el('phoneBizName').textContent = P.business.name;
    document.title = P.label + ' — ' + P.business.name + ' (ديمو)';

    if (!((state.threads && state.threads[CHAT]) || []).length) {
      C.receive(state, P, CHAT, '', now());
      save();
    }
    renderThread();
    tickClock();

    el('composer').addEventListener('submit', function (e) { e.preventDefault(); send(el('input').value); });
    el('btnAdvanceDay').addEventListener('click', function () {
      clockOffset += 24 * 60;
      currentDay = C.dateKey(now());
      var out = C.tick(state, P, now());
      save();
      renderThread();
      tickClock();
      refreshBoard();
      if (!out.length) { /* مفيش تذكيرات مستحقة */ }
    });
    el('btnReminders').addEventListener('click', function () {
      C.tick(state, P, now());
      save(); renderThread(); refreshBoard();
    });
    el('btnReset').addEventListener('click', function () {
      clockOffset = 0;
      state = freshState();
      state.seedDay = C.dateKey(now());
      currentDay = C.dateKey(now());
      save();
      C.receive(state, P, CHAT, '', now());
      save();
      renderThread(); tickClock(); refreshBoard();
    });
    el('dayPills').addEventListener('click', function (e) {
      var b = e.target.closest('[data-day]');
      if (!b) return;
      currentDay = b.getAttribute('data-day');
      refreshBoard();
    });
    el('listBody').addEventListener('click', function (e) {
      var b = e.target.closest('[data-confirm]');
      if (!b) return;
      var id = b.getAttribute('data-confirm');
      var bk = state.bookings.find(function (x) { return x.id === id; });
      if (bk) { bk.status = 'confirmed'; bk.confirmedAt = now().toISOString(); save(); refreshBoard(); }
    });
    window.addEventListener('hashchange', function () { showTab(location.hash === '#dashboard' ? 'dashboard' : 'chat'); });
    showTab(location.hash === '#dashboard' ? 'dashboard' : 'chat');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
