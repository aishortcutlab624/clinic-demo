/* محرك بوت حجز مطعم — نفس الفكرة، تدفق مختلف (ترابيزات وعدد أفراد) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.RestaurantEngine = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WEEKDAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseKey(k) { var p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function timeToMin(t) { var p = String(t).split(':').map(Number); return p[0] * 60 + (p[1] || 0); }
  function nowMin(d) { return d.getHours() * 60 + d.getMinutes(); }
  function timeLabel(min) {
    var h = Math.floor(min / 60), m = min % 60;
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + pad(m) + ' ' + (h < 12 ? 'ص' : 'م');
  }
  function dateLabel(key) {
    var d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  function shortDate(key) {
    var d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1);
  }
  function resDate(b) {
    var d = parseKey(b.dayKey);
    d.setHours(Math.floor(b.startMin / 60), b.startMin % 60, 0, 0);
    return d;
  }

  function getSession(db, pid) {
    db.sessions = db.sessions || {};
    if (!db.sessions[pid]) db.sessions[pid] = { step: 'menu', draft: {} };
    return db.sessions[pid];
  }
  function push(db, pid, msg) {
    db.threads = db.threads || {};
    var t = db.threads[pid] || (db.threads[pid] = []);
    db.msgSeq = (db.msgSeq || 0) + 1;
    var m = { id: 'rm' + db.msgSeq, from: msg.from, text: msg.text, at: msg.at || new Date().toISOString(), options: msg.options || null, kind: msg.kind || 'text' };
    t.push(m);
    return m;
  }
  function tableById(cfg, id) { return cfg.tables.filter(function (t) { return t.id === id; })[0]; }

  function freeTable(db, cfg, dayKey, startMin, party, ignoreId) {
    var cands = cfg.tables.filter(function (t) { return t.seats >= party; })
      .sort(function (a, b) { return a.seats - b.seats; });
    for (var i = 0; i < cands.length; i++) {
      var t = cands[i];
      var busy = db.bookings.some(function (b) {
        return b.tableId === t.id && b.dayKey === dayKey && b.startMin === startMin && b.status !== 'cancelled' && b.id !== ignoreId;
      });
      if (!busy) return t;
    }
    return null;
  }

  function slotsFor(db, cfg, dayKey, party, now) {
    var out = [];
    var lead = 60;
    var sameDay = now && dateKey(now) === dayKey;
    for (var t = timeToMin(cfg.restaurant.openTime); t <= timeToMin(cfg.restaurant.closeTime) - 60; t += cfg.restaurant.slotMinutes) {
      if (sameDay && t < nowMin(now) + lead) continue;
      var tbl = freeTable(db, cfg, dayKey, t, party);
      out.push({ startMin: t, label: timeLabel(t), table: tbl ? tbl.id : null });
    }
    return out;
  }

  function availableDays(db, cfg, party, now, limit) {
    var res = [];
    for (var i = 0; i < 14 && res.length < (limit || 6); i++) {
      var key = dateKey(addDays(now, i));
      var free = slotsFor(db, cfg, key, party, now).filter(function (s) { return s.table; }).length;
      if (free > 0) res.push({ dayKey: key, label: dateLabel(key), free: free });
    }
    return res;
  }

  function createBooking(db, cfg, data, now) {
    db.seq = (db.seq || 2000) + 1;
    var b = {
      id: (cfg.restaurant.code || 'RS') + '-' + db.seq,
      patientId: data.patientId || null,
      name: data.name, phone: data.phone || '',
      party: data.party, tableId: data.tableId,
      dayKey: data.dayKey, startMin: data.startMin,
      status: 'booked', source: data.source || 'bot',
      note: data.note || '',
      createdAt: now.toISOString(), reminderSentAt: null, confirmedAt: null, cancelledAt: null
    };
    db.bookings.push(b);
    return b;
  }

  function upcoming(db, pid, now) {
    return db.bookings.filter(function (b) {
      return b.patientId === pid && b.status !== 'cancelled' && resDate(b) >= new Date(now.getTime() - 30 * 60000);
    }).sort(function (a, b) { return resDate(a) - resDate(b); });
  }

  function menuText(cfg) {
    return 'أهلاً بيك في ' + cfg.restaurant.name + '\n' +
      'أنا المساعد الآلي، بحجزلك ترابيزة في دقيقة.\n\n' +
      '1 حجز ترابيزة\n' +
      '2 المنيو والأسعار\n' +
      '3 العنوان ومواعيد العمل\n' +
      '4 تعديل أو إلغاء حجز\n\n' +
      'اكتب رقم الاختيار';
  }
  function menuOptions() {
    return [{ key: '1', label: 'حجز ترابيزة' }, { key: '2', label: 'المنيو' }, { key: '3', label: 'العنوان' }, { key: '4', label: 'حجزي' }];
  }
  function summary(cfg, b) {
    var t = tableById(cfg, b.tableId);
    return [
      'الاسم: ' + b.name,
      'عدد الأفراد: ' + b.party,
      'الميعاد: ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin),
      'الترابيزة: ' + (t ? t.name + ' (' + t.seats + ' أفراد)' : '—'),
      b.note ? 'المناسبة: ' + b.note : null
    ].filter(Boolean).join('\n');
  }

  function parseTypedTime(text) {
    var m = String(text).trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(م|ص|pm|am)?$/i);
    if (!m) return null;
    var h = parseInt(m[1], 10);
    var mi = m[2] ? parseInt(m[2], 10) : 0;
    if (mi > 59 || h > 23) return null;
    var suffix = (m[3] || '').toLowerCase();
    if (suffix === 'م' || suffix === 'pm') { if (h < 12) h += 12; }
    else if (suffix === 'ص' || suffix === 'am') { if (h === 12) h = 0; }
    else if (h <= 11) { h += 12; }   /* المطعم بيفتح بالليل، فـ 8 معناها 8 مساءً */
    return h * 60 + mi;
  }

  function receive(db, cfg, pid, rawText, now) {
    now = now || new Date();
    var text = String(rawText == null ? '' : rawText).trim();
    var s = getSession(db, pid);
    var out = [];
    function say(t, options, kind) { out.push({ text: t, options: options || null, kind: kind || 'text' }); }
    function go(step) { s.step = step; }
    if (text) push(db, pid, { from: 'patient', text: text, at: now.toISOString() });

    var norm = text.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 1632); });
    var isNum = /^[0-9]+$/.test(norm);
    var num = isNum ? parseInt(norm, 10) : null;
    var wantsMenu = /^(0|رجوع|القائمه|القائمة|قائمة|منيو|ابدأ|ابدا|هاي|مرحبا|السلام|hi|hello|start)$/i.test(text);

    if (wantsMenu && s.step !== 'menu') { s.draft = {}; go('menu'); say(menuText(cfg), menuOptions()); return commit(db, pid, out, now); }

    switch (s.step) {
      case 'menu': {
        if (!text || num === 0) { say(menuText(cfg), menuOptions()); break; }
        if (!isNum) { say('ممكن تختار رقم من القائمة.\n\n' + menuText(cfg), menuOptions()); break; }
        if (num === 1) { s.draft = {}; go('book_party'); say('الحجز لكام فرد؟ (من 1 لـ ' + cfg.restaurant.maxParty + ')'); }
        else if (num === 2) { say(menuListing(cfg)); }
        else if (num === 3) { say('العنوان: ' + cfg.restaurant.address + '\nالخريطة: ' + cfg.restaurant.mapUrl + '\nمواعيد العمل: يوميًا من ' + timeLabel(timeToMin(cfg.restaurant.openTime)) + ' لـ ' + timeLabel(timeToMin(cfg.restaurant.closeTime)) + '\nالتليفون: ' + cfg.restaurant.phone); }
        else if (num === 4) {
          var mine = upcoming(db, pid, now);
          if (!mine.length) { go('manage_lookup'); say('مفيش حجوزات جاية على الرقم ده.\nاكتب رقم الحجز (زي ' + (cfg.restaurant.code || 'RS') + '-2001) أو رقم الموبايل اللي حجزت بيه.'); }
          else {
            s.draft = { list: mine.map(function (b) { return b.id; }) };
            go('manage_pick');
            say('دي حجوزاتك الجاية:\n' + mine.map(function (b, i) {
              return (i + 1) + ' ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) + ' — ' + b.party + ' أفراد (' + b.id + ')';
            }).join('\n') + '\n\nاكتب رقم الحجز اللي عايز تظبطه.');
          }
        } else { say('الرقم ده مش في القائمة. اكتب 0 للقائمة.'); }
        break;
      }

      case 'book_party': {
        if (!isNum || num < 1 || num > cfg.restaurant.maxParty) { say('اكتب عدد الأفراد من 1 لـ ' + cfg.restaurant.maxParty + '.'); break; }
        s.draft.party = num;
        var days = availableDays(db, cfg, num, now, 6);
        if (!days.length) { go('menu'); say('مفيش مواعيد فاضية للأيام الجاية. تحب تجرب عدد أقل أو تكلمنا؟ اكتب 0 للقائمة.'); break; }
        s.draft.days = days.map(function (d) { return d.dayKey; });
        go('book_day');
        say('أقرب أيام متاحة لـ' + num + ' أفراد:\n' + days.map(function (d, i) {
          return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد';
        }).join('\n') + '\n\nاكتب رقم اليوم.', days.map(function (d, i) { return { key: String(i + 1), label: shortDate(d.dayKey) }; }));
        break;
      }

      case 'book_day': {
        var dk = s.draft.days && s.draft.days[num - 1];
        if (!dk) { say('اكتب رقم اليوم من القائمة.'); break; }
        var slots = slotsFor(db, cfg, dk, s.draft.party, now).filter(function (x) { return x.table; });
        if (!slots.length) { say('اليوم ده اتملى، اختار يوم تاني من القائمة.'); break; }
        s.draft.dayKey = dk;
        s.draft.slots = slots.map(function (x) { return x.startMin; });
        go('book_slot');
        say('مواعيد متاحة ' + dateLabel(dk) + ':\n' + slots.slice(0, 10).map(function (x, i) { return (i + 1) + ' ' + x.label; }).join('\n') +
          '\n\nاكتب رقم الميعاد، أو اكتب الساعة اللي تناسبك زي 9:30.', slots.slice(0, 10).map(function (x, i) { return { key: String(i + 1), label: x.label }; }));
        break;
      }

      case 'book_slot': {
        var sm = s.draft.slots && s.draft.slots[num - 1];
        if (sm === undefined) {
          var typed = parseTypedTime(text);
          if (typed != null) {
            var best = null;
            s.draft.slots.forEach(function (x) { if (best === null || Math.abs(x - typed) < Math.abs(best - typed)) best = x; });
            if (best !== null && Math.abs(best - typed) <= 30 && freeTable(db, cfg, s.draft.dayKey, best, s.draft.party)) sm = best;
          }
        }
        if (sm === undefined) { say('اكتب رقم الميعاد من القائمة، أو اكتب الساعة زي 9:30.'); break; }
        s.draft.startMin = sm;
        go('book_name');
        say('تمام، ' + dateLabel(s.draft.dayKey) + ' — ' + timeLabel(sm) + '\nالاسم؟');
        break;
      }

      case 'book_name': {
        if (text.length < 3) { say('اكتب الاسم من فضلك.'); break; }
        s.draft.name = text;
        go('book_phone');
        say('رقم الموبايل؟ (11 رقم)');
        break;
      }

      case 'book_phone': {
        var digits = text.replace(/[^\d]/g, '');
        if (digits.length < 10) { say('الرقم مش مكتمل. اكتب رقم موبايل صحيح (11 رقم).'); break; }
        s.draft.phone = digits;
        go('book_note');
        say('في مناسبة؟\n1 عيد ميلاد\n2 اجتماع عمل\n3 عائلي\n4 من غير مناسبة', [{ key: '1', label: 'عيد ميلاد' }, { key: '2', label: 'عمل' }, { key: '3', label: 'عائلي' }, { key: '4', label: 'من غير' }]);
        break;
      }

      case 'book_note': {
        var notes = { 1: 'عيد ميلاد', 2: 'اجتماع عمل', 3: 'عائلي', 4: '' };
        if (!isNum || notes[num] === undefined) { say('اكتب 1 أو 2 أو 3 أو 4.'); break; }
        s.draft.note = notes[num];
        var t = freeTable(db, cfg, s.draft.dayKey, s.draft.startMin, s.draft.party);
        if (!t) {
          var slots2 = slotsFor(db, cfg, s.draft.dayKey, s.draft.party, now).filter(function (x) { return x.table; });
          go('book_slot');
          s.draft.slots = slots2.map(function (x) { return x.startMin; });
          say('آسف، الميعاد ده اتحجز في اللحظة اللي فاتت. دي المواعيد الفاضية:\n' + slots2.map(function (x, i) { return (i + 1) + ' ' + x.label; }).join('\n'));
          break;
        }
        s.draft.tableId = t.id;
        go('book_confirm');
        say('راجع الحجز:\nالاسم: ' + s.draft.name + '\nالموبايل: ' + s.draft.phone + '\nعدد الأفراد: ' + s.draft.party +
          '\nالميعاد: ' + dateLabel(s.draft.dayKey) + ' — ' + timeLabel(s.draft.startMin) +
          '\nالترابيزة: ' + t.name + '\n' + (s.draft.note ? 'المناسبة: ' + s.draft.note + '\n' : '') +
          '\n1 تأكيد الحجز\n2 إلغاء');
        break;
      }

      case 'book_confirm': {
        if (num === 1) {
          var t2 = freeTable(db, cfg, s.draft.dayKey, s.draft.startMin, s.draft.party);
          if (!t2) { go('menu'); s.draft = {}; say('الميعاد ده اتحجز. اكتب 1 تحجز من جديد.', menuOptions()); break; }
          var b = createBooking(db, cfg, {
            patientId: pid, name: s.draft.name, phone: s.draft.phone, party: s.draft.party,
            tableId: t2.id, dayKey: s.draft.dayKey, startMin: s.draft.startMin, note: s.draft.note, source: 'bot'
          }, now);
          s.draft = {}; go('menu');
          say('تم الحجز\nرقم الحجز: ' + b.id + '\n\n' + summary(cfg, b) +
            '\n\nهبعتلك تذكير قبل الميعاد بـ' + cfg.restaurant.reminderHours + ' ساعات. لو حصل تغيير اكتب 4.' +
            '\n\nموقعنا: ' + cfg.restaurant.mapUrl);
        } else { s.draft = {}; go('menu'); say('تمام، اتلغى. ' + menuText(cfg), menuOptions()); }
        break;
      }

      case 'manage_lookup': {
        var found = db.bookings.filter(function (b) {
          return b.status !== 'cancelled' && (b.id.toLowerCase() === text.toLowerCase() || (b.phone && text.replace(/[^\d]/g, '').slice(-9) === b.phone.slice(-9)));
        });
        if (!found.length) { say('مش لاقي حجز بالبيانات دي. جرّب رقم الحجز أو الموبايل، أو اكتب 0 للقائمة.'); break; }
        s.draft = { list: found.map(function (b) { return b.id; }) };
        go('manage_pick');
        say('لقيت الحجز ده:\n' + found.map(function (b, i) {
          return (i + 1) + ' ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) + ' — ' + b.party + ' أفراد (' + b.id + ')';
        }).join('\n') + '\n\nاكتب رقمه.');
        break;
      }

      case 'manage_pick': {
        var id = s.draft.list && s.draft.list[num - 1];
        var bk = db.bookings.filter(function (b) { return b.id === id; })[0];
        if (!bk) { say('اكتب رقم من القائمة.'); break; }
        s.draft.bookingId = bk.id;
        go('manage_action');
        say(summary(cfg, bk) + '\n\n1 تعديل الميعاد\n2 إلغاء\n3 رجوع', [{ key: '1', label: 'تعديل' }, { key: '2', label: 'إلغاء' }, { key: '3', label: 'رجوع' }]);
        break;
      }

      case 'manage_action': {
        if (num === 1) {
          var b3 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
          var days3 = availableDays(db, cfg, b3.party, now, 6);
          s.draft.days = days3.map(function (d) { return d.dayKey; });
          s.draft.party = b3.party;
          go('reschedule_day');
          say('تحب تأجله لإمتى؟\n' + days3.map(function (d, i) { return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد'; }).join('\n'));
        } else if (num === 2) {
          var b4 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
          b4.status = 'cancelled';
          b4.cancelledAt = now.toISOString();
          s.draft = {}; go('menu');
          say('تم إلغاء الحجز ' + b4.id + '.\n\n' + menuText(cfg), menuOptions());
        } else { s.draft = {}; go('menu'); say(menuText(cfg), menuOptions()); }
        break;
      }

      case 'reschedule_day': {
        var dk3 = s.draft.days && s.draft.days[num - 1];
        if (!dk3) { say('اكتب رقم اليوم.'); break; }
        var b5 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
        var sl3 = slotsFor(db, cfg, dk3, b5.party, now).filter(function (x) { return x.table; });
        if (!sl3.length) { say('اليوم ده اتملى، اختار يوم تاني.'); break; }
        s.draft.dayKey = dk3;
        s.draft.slots = sl3.map(function (x) { return x.startMin; });
        go('reschedule_slot');
        say('مواعيد ' + dateLabel(dk3) + ':\n' + sl3.slice(0, 10).map(function (x, i) { return (i + 1) + ' ' + x.label; }).join('\n') + '\n\nاكتب رقم الميعاد الجديد.');
        break;
      }

      case 'reschedule_slot': {
        var sm3 = s.draft.slots && s.draft.slots[num - 1];
        if (sm3 === undefined) { say('اكتب رقم الميعاد.'); break; }
        var b6 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
        var tbl2 = freeTable(db, cfg, s.draft.dayKey, sm3, b6.party, b6.id);
        if (!tbl2) { say('الميعاد ده اتملى، اختار ميعاد تاني.'); break; }
        var old = dateLabel(b6.dayKey) + ' — ' + timeLabel(b6.startMin);
        b6.dayKey = s.draft.dayKey; b6.startMin = sm3; b6.tableId = tbl2.id;
        b6.status = 'booked'; b6.reminderSentAt = null; b6.confirmedAt = null;
        var nl = dateLabel(b6.dayKey) + ' — ' + timeLabel(b6.startMin);
        s.draft = {}; go('menu');
        say('تم تعديل الحجز\nرقم الحجز زي ما هو: ' + b6.id + '\nمن: ' + old + '\nإلى: ' + nl + '\nالترابيزة: ' + tbl2.name);
        break;
      }

      case 'reminder_reply': {
        var rb = db.bookings.filter(function (b) { return b.id === s.draft.reminderBookingId; })[0];
        if (!rb) { s.draft = {}; go('menu'); say(menuText(cfg), menuOptions()); break; }
        if (num === 1) {
          rb.status = 'confirmed'; rb.confirmedAt = now.toISOString();
          s.draft = {}; go('menu');
          say('تمام، الحجز مؤكد. هستناك في الميعاد.\n' + summary(cfg, rb));
        } else if (num === 2) {
          var days4 = availableDays(db, cfg, rb.party, now, 6);
          s.draft = { bookingId: rb.id, party: rb.party, days: days4.map(function (d) { return d.dayKey; }) };
          go('reschedule_day');
          say('تحب تأجله لإمتى؟\n' + days4.map(function (d, i) { return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد'; }).join('\n'));
        } else if (num === 3) {
          rb.status = 'cancelled'; rb.cancelledAt = now.toISOString();
          s.draft = {}; go('menu');
          say('تم إلغاء الحجز ' + rb.id + '. لو حبيت تحجز تاني اكتب 1.');
        } else { say('اكتب 1 جاي، 2 تعديل، 3 إلغاء.'); }
        break;
      }

      default:
        go('menu');
        say(menuText(cfg), menuOptions());
    }

    return commit(db, pid, out, now);
  }

  function commit(db, pid, out, now) {
    out.forEach(function (m) { push(db, pid, { from: 'bot', text: m.text, options: m.options, at: now.toISOString(), kind: m.kind }); });
    return out;
  }

  function menuListing(cfg) {
    var byCat = {};
    cfg.menu.forEach(function (m) { (byCat[m.category] = byCat[m.category] || []).push(m); });
    return Object.keys(byCat).map(function (cat) {
      return cat + ':\n' + byCat[cat].map(function (m) { return '- ' + m.name + ' — ' + m.price + ' ج'; }).join('\n');
    }).join('\n\n') + '\n\nالأسعار بتتغير حسب السوق، والمنيو الكامل في المطعم.';
  }

  function tick(db, cfg, now) {
    now = now || new Date();
    var created = [];
    db.bookings.forEach(function (b) {
      if (b.status !== 'booked' || b.reminderSentAt) return;
      var hours = (resDate(b) - now) / 3600000;
      if (hours <= cfg.restaurant.reminderHours && hours > -1) {
        if (!b.patientId) return;
        b.reminderSentAt = now.toISOString();
        var s = getSession(db, b.patientId);
        s.step = 'reminder_reply';
        s.draft = { reminderBookingId: b.id };
        created.push(push(db, b.patientId, {
          from: 'bot', at: now.toISOString(), kind: 'reminder',
          text: 'تذكير بحجزك\n' + b.name + ' — ' + b.party + ' أفراد\n' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) +
            '\n\n1 أيوه جاي\n2 عايز أعدل\n3 إلغاء',
          options: [{ key: '1', label: 'جاي' }, { key: '2', label: 'تعديل' }, { key: '3', label: 'إلغاء' }]
        }));
      }
    });
    return created;
  }

  function board(db, cfg, dayKey, now) {
    now = now || new Date();
    var dayBookings = db.bookings.filter(function (b) { return b.dayKey === dayKey && b.status !== 'cancelled'; })
      .sort(function (a, b) { return a.startMin - b.startMin; });
    var tables = cfg.tables.map(function (t) {
      var tb = dayBookings.filter(function (b) { return b.tableId === t.id; });
      return { id: t.id, name: t.name, seats: t.seats, bookings: tb.length, party: tb.reduce(function (s, b) { return s + b.party; }, 0) };
    });
    var stats = {
      total: dayBookings.length,
      guests: dayBookings.reduce(function (s, b) { return s + b.party; }, 0),
      confirmed: dayBookings.filter(function (b) { return b.status === 'confirmed'; }).length,
      waiting: dayBookings.filter(function (b) { return b.status === 'booked'; }).length,
      cancelled: db.bookings.filter(function (b) { return b.dayKey === dayKey && b.status === 'cancelled'; }).length
    };
    var days = [];
    for (var i = 0; i < 7; i++) {
      var k = dateKey(addDays(now, i));
      days.push({ dayKey: k, label: dateLabel(k), count: db.bookings.filter(function (b) { return b.dayKey === k && b.status !== 'cancelled'; }).length });
    }
    var list = dayBookings.map(function (b) {
      var t = tableById(cfg, b.tableId);
      return {
        id: b.id, name: b.name, phone: b.phone, party: b.party, note: b.note,
        when: timeLabel(b.startMin), startMin: b.startMin,
        table: t ? t.name : '—', status: b.status, source: b.source, reminderSentAt: b.reminderSentAt
      };
    });
    return { dayKey: dayKey, tables: tables, stats: stats, days: days, list: list };
  }

  function seed(db, cfg, now) {
    if (db.seeded) return db;
    db.seeded = true;
    db.seq = 2000;
    var d0 = dateKey(now);
    var d1 = dateKey(addDays(now, 1));
    createBooking(db, cfg, { name: 'عائلة فؤاد', phone: '01001112223', party: 4, tableId: 'T3', dayKey: d0, startMin: timeToMin('20:00'), source: 'reception', note: 'عائلي' }, now);
    createBooking(db, cfg, { name: 'كريم الشريف', phone: '01115556667', party: 2, tableId: 'T1', dayKey: d1, startMin: timeToMin('21:00'), source: 'bot' }, now);
    createBooking(db, cfg, { name: 'شركة دلتا', phone: '01227778889', party: 8, tableId: 'T5', dayKey: d1, startMin: timeToMin('14:00'), source: 'reception', note: 'اجتماع عمل' }, now);
    return db;
  }

  return {
    dateKey: dateKey, parseKey: parseKey, addDays: addDays, timeLabel: timeLabel, dateLabel: dateLabel, shortDate: shortDate,
    timeToMin: timeToMin, receive: receive, tick: tick, board: board, seed: seed, menuListing: menuListing,
    getSession: getSession, freeTable: freeTable, slotsFor: slotsFor, createBooking: createBooking, tableById: tableById
  };
});
