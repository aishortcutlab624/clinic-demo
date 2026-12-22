/* محرك بوت حجز العيادة — يعمل في Node وفي المتصفح */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.ClinicEngine = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WEEKDAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseKey(k) { var p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function timeToMin(t) { var p = String(t).split(':').map(Number); return p[0] * 60 + (p[1] || 0); }
  function nowMin(now) { return now.getHours() * 60 + now.getMinutes(); }

  function timeLabel(min) {
    var h = Math.floor(min / 60), m = min % 60;
    var suffix = h < 12 ? 'ص' : 'م';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + pad(m) + ' ' + suffix;
  }
  function dateLabel(key) {
    var d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  function shortDate(key) {
    var d = parseKey(key);
    return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1);
  }
  function bookingDate(b) {
    var d = parseKey(b.dayKey);
    d.setHours(Math.floor(b.startMin / 60), b.startMin % 60, 0, 0);
    return d;
  }

  /* ---------- بيانات أساسية ---------- */

  function getSession(db, pid) {
    db.sessions = db.sessions || {};
    if (!db.sessions[pid]) db.sessions[pid] = { step: 'menu', draft: {}, touched: null };
    return db.sessions[pid];
  }

  function push(db, pid, msg) {
    db.threads = db.threads || {};
    var t = db.threads[pid] || (db.threads[pid] = []);
    db.msgSeq = (db.msgSeq || 0) + 1;
    var m = {
      id: 'm' + db.msgSeq,
      from: msg.from,
      text: msg.text,
      at: msg.at || new Date().toISOString(),
      options: msg.options || null,
      kind: msg.kind || 'text'
    };
    t.push(m);
    return m;
  }

  function doctorById(cfg, id) { return cfg.doctors.filter(function (d) { return d.id === id; })[0]; }
  function specById(cfg, id) { return cfg.specialties.filter(function (s) { return s.id === id; })[0]; }
  function serviceById(cfg, id) { return cfg.services.filter(function (s) { return s.id === id; })[0]; }
  function contractById(cfg, id) { return cfg.contracts.filter(function (c) { return c.id === id; })[0]; }

  function specOptions(cfg) {
    return cfg.specialties.map(function (sp, i) {
      return { key: String(i + 1), label: sp.name };
    }).concat([{ key: '9', label: 'مش عارف، ساعدني أختار' }]);
  }

  function doctorDaysText(doc) {
    return doc.days.map(function (d) { return WEEKDAYS[d]; }).join(' و');
  }

  /* ---------- المواعيد ---------- */

  function slotsFor(db, cfg, doctorId, dayKey, now) {
    var doc = doctorById(cfg, doctorId);
    if (!doc) return [];
    var d = parseKey(dayKey);
    if (cfg.clinic.closedDays.indexOf(d.getDay()) >= 0) return [];
    if (doc.days.indexOf(d.getDay()) < 0) return [];
    var out = [];
    var lead = 60; // أقل مدة قبل الميعاد
    var sameDay = now && dateKey(now) === dayKey;
    for (var t = timeToMin(doc.start); t + doc.slotMinutes <= timeToMin(doc.end); t += doc.slotMinutes) {
      if (sameDay && t < nowMin(now) + lead) continue;
      var taken = db.bookings.some(function (b) {
        return b.doctorId === doctorId && b.dayKey === dayKey && b.startMin === t && b.status !== 'cancelled';
      });
      out.push({ startMin: t, label: timeLabel(t), taken: taken });
    }
    return out;
  }

  function availableDays(db, cfg, doctorId, now, limit) {
    var res = [];
    for (var i = 0; i < 21 && res.length < (limit || 6); i++) {
      var key = dateKey(addDays(now, i));
      var slots = slotsFor(db, cfg, doctorId, key, now);
      var free = slots.filter(function (s) { return !s.taken; }).length;
      if (free > 0) res.push({ dayKey: key, label: dateLabel(key), free: free });
    }
    return res;
  }

  function priceFor(cfg, serviceId, contractId) {
    var svc = serviceById(cfg, serviceId);
    if (!svc || svc.price == null) return { unknown: true, base: null, discount: 0, final: null };
    var c = contractId ? contractById(cfg, contractId) : null;
    var applies = !!(c && (!c.services || c.services.indexOf(serviceId) >= 0));
    var disc = applies ? c.discount : 0;
    return {
      unknown: false,
      base: svc.price,
      discount: disc,
      final: Math.round(svc.price * (100 - disc) / 100),
      contractName: applies ? c.name : null
    };
  }

  function createBooking(db, cfg, data, now) {
    db.seq = (db.seq || 1000) + 1;
    var b = {
      id: (cfg.clinic.code || 'BK') + '-' + db.seq,
      patientId: data.patientId || null,
      name: data.name,
      phone: data.phone || '',
      doctorId: data.doctorId,
      specialtyId: data.specialtyId,
      serviceId: data.serviceId,
      dayKey: data.dayKey,
      startMin: data.startMin,
      status: 'booked',
      source: data.source || 'bot',
      paid: !!data.paid,
      contractId: data.contractId || null,
      price: data.price === undefined ? null : data.price,
      note: data.note || '',
      createdAt: now.toISOString(),
      reminderSentAt: null,
      confirmedAt: null,
      cancelledAt: null,
      rescheduleCount: 0
    };
    db.bookings.push(b);
    return b;
  }

  function hasConflict(db, doctorId, dayKey, startMin, ignoreId) {
    return db.bookings.some(function (b) {
      return b.doctorId === doctorId && b.dayKey === dayKey && b.startMin === startMin &&
        b.status !== 'cancelled' && b.id !== ignoreId;
    });
  }

  function upcoming(db, pid, now) {
    return db.bookings.filter(function (b) {
      return b.patientId === pid && b.status !== 'cancelled' && bookingDate(b) >= new Date(now.getTime() - 30 * 60000);
    }).sort(function (a, b) { return bookingDate(a) - bookingDate(b); });
  }

  /* ---------- نصوص البوت ---------- */

  function menuText(cfg) {
    return 'أهلاً بيك في ' + cfg.clinic.name + '\n' +
      'أنا المساعد الآلي، تحت أمرك ٢٤ ساعة.\n\n' +
      'تحب تعمل إيه؟\n' +
      '1 حجز موعد جديد\n' +
      '2 تأكيد / تأجيل / إلغاء موعد\n' +
      '3 الأسعار والخدمات\n' +
      '4 العنوان ومواعيد العمل\n\n' +
      'اكتب رقم الاختيار ';
  }
  function menuOptions() {
    return [
      { key: '1', label: 'حجز موعد' },
      { key: '2', label: 'مواعيدي' },
      { key: '3', label: 'الأسعار' },
      { key: '4', label: 'العنوان' }
    ];
  }

  function priceLine(cfg, svc, contractId) {
    var p = priceFor(cfg, svc.id, contractId);
    if (p.unknown) return svc.name + ' — على حسب الفحص';
    if (p.discount > 0) return svc.name + ' — ' + p.base + ' ج ← بعد خصم ' + p.discount + '% = ' + p.final + ' ج';
    return svc.name + ' — ' + p.base + ' ج';
  }

  function summaryText(cfg, b) {
    var doc = doctorById(cfg, b.doctorId);
    var svc = serviceById(cfg, b.serviceId);
    var p = priceFor(cfg, b.serviceId, b.contractId);
    var lines = [];
    lines.push('المريض: ' + b.name);
    lines.push('التخصص: ' + (specById(cfg, b.specialtyId) || {}).name);
    lines.push('الدكتور: ' + doc.name);
    lines.push('الخدمة: ' + svc.name + (p.unknown ? ' — على حسب الفحص' : ''));
    if (!p.unknown && p.discount > 0) {
      lines.push('الجهة: ' + p.contractName + ' (خصم ' + p.discount + '%)');
      lines.push('السعر: ' + p.base + ' ج ← ' + p.final + ' ج');
    } else if (!p.unknown) {
      lines.push('السعر: ' + p.base + ' ج');
    }
    lines.push('الميعاد: ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin));
    lines.push('المدة: ' + doc.slotMinutes + ' دقيقة');
    return lines.join('\n');
  }

  /* ---------- التدفق ---------- */

  function receive(db, cfg, patientId, rawText, now) {
    now = now || new Date();
    var text = String(rawText == null ? '' : rawText).trim();
    var s = getSession(db, patientId);
    var out = [];
    function say(t, options, kind) { out.push({ text: t, options: options || null, kind: kind || 'text' }); }
    function go(step) { s.step = step; }

    if (text) push(db, patientId, { from: 'patient', text: text, at: now.toISOString() });

    var num = parseInt(text.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 1632); }), 10);
    var isNum = /^[0-9]+$/.test(text.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 1632); }));
    var wantsMenu = /^(0|رجوع|القائمه|القائمة|قائمة|منيو|ابدأ|ابدا|هاي|مرحبا|السلام|ازيك|hi|hello|start)$/i.test(text);

    // أوامر عامة
    if (wantsMenu && s.step !== 'menu') {
      s.draft = {};
      go('menu');
      say(menuText(cfg), menuOptions());
      return commit(db, patientId, out, now);
    }
    if (/^(سعر|اسعار|الاسعار|بكام|كشف)$/.test(text)) {
      say(pricesText(cfg, null), null);
      return commit(db, patientId, out, now);
    }
    if (/^(عنوان|فين|الموقع|لوكيشن|خريطة)$/.test(text)) {
      say(addressText(cfg), null);
      return commit(db, patientId, out, now);
    }
    if (/^(مواعيد|المواعيد|امتي|شغل)$/.test(text)) {
      say(hoursText(cfg), null);
      return commit(db, patientId, out, now);
    }

    switch (s.step) {
      case 'menu': {
        if (!text || num === 0) { say(menuText(cfg), menuOptions()); break; }
        if (!isNum) {
          say('ممكن تختار رقم من القائمة، أو تكتب "مواعيد" أو "أسعار" أو "عنوان".\n\n' + menuText(cfg), menuOptions());
          break;
        }
        if (num === 1) {
          s.draft = { mode: 'book' };
          go('book_specialty');
          say('تحب تشوف دكتور في أنهي تخصص؟\n' + cfg.specialties.map(function (sp, i) {
            return (i + 1) + ' ' + sp.name + ' — ' + sp.desc;
          }).join('\n') + '\n9 مش عارف، ساعدني تختار', specOptions(cfg));
        } else if (num === 2) {
          var mine = upcoming(db, patientId, now);
          if (!mine.length) {
            go('manage_lookup');
            say('مفيش مواعيد جاية على الرقم ده.\nلو حجزت من رقم تاني، اكتب رقم الحجز (زي ' + (cfg.clinic.code || 'BK') + '-1001) أو رقم الموبايل اللي حجزت بيه.');
          } else {
            s.draft = { mode: 'manage' };
            go('manage_pick');
            say('دي مواعيدك الجاية:\n' + mine.map(function (b, i) {
              var doc = doctorById(cfg, b.doctorId);
              return (i + 1) + ' ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) + ' — ' + doc.name + ' (' + b.id + ')';
            }).join('\n') + '\n\nاكتب رقم الموعد اللي عايز تظبطه.');
            s.draft.list = mine.map(function (b) { return b.id; });
          }
        } else if (num === 3) {
          say(pricesText(cfg, null) + '\n\nلو حضرتك تابع لجهة متعاقدة، اكتب اسمها وأنا أقولك السعر بعد الخصم.', null);
        } else if (num === 4) {
          say(addressText(cfg) + '\n\n' + hoursText(cfg), null);
        } else {
          say('الرقم ده مش في القائمة. اكتب 0 للقائمة الرئيسية.', null);
        }
        break;
      }

      case 'book_specialty': {
        if (num === 9) {
          go('triage_q');
          say('مفيش مشكلة، هساعدك تختار \nالمشكلة أقرب لإيه؟\n1 إصابة أو كسر أو ما بعد جراحة\n2 ألم في العظام أو المفاصل أو الضهر\n3 تنميل أو ضعف حركة أو تأهيل بعد جلطة\n4 إصابة رياضية أو شد عضلي');
          break;
        }
        var sp = cfg.specialties[num - 1];
        if (!sp) { say('اختار رقم من التخصصات: ' + cfg.specialties.map(function (x, i) { return (i + 1) + ' ' + x.name; }).join(' / ') + ' أو 9 لو مش عارف.'); break; }
        s.draft.specialtyId = sp.id;
        var docs = cfg.doctors.filter(function (d) { return d.specialtyId === sp.id; });
        go('book_doctor');
        say('دكاترة ' + sp.name + ':\n' + docs.map(function (d, i) {
          return (i + 1) + ' ' + d.name + ' — ' + doctorDaysText(d) + ' — من ' + timeLabel(timeToMin(d.start)) + ' لـ ' + timeLabel(timeToMin(d.end)) + ' — الكشف ' + d.slotMinutes + ' دقيقة';
        }).join('\n') + '\n\nاكتب رقم الدكتور.', docs.map(function (d, i) { return { key: String(i + 1), label: d.name }; }));
        break;
      }

      case 'triage_q': {
        var map = { 1: 'ortho', 2: 'ortho', 3: 'neuro', 4: 'sports' };
        var target = map[num];
        if (!target) { say('اكتب رقم من 1 لـ 4، أو 0 للقائمة.'); break; }
        s.draft.specialtyId = target;
        var sp2 = specById(cfg, target);
        var docs2 = cfg.doctors.filter(function (d) { return d.specialtyId === target; });
        go('book_doctor');
        say('على حسب اللي قلته، الأنسب ليك ' + sp2.name + ' \n' + docs2.map(function (d, i) {
          return (i + 1) + ' ' + d.name + ' — ' + doctorDaysText(d);
        }).join('\n') + '\n\nاكتب رقم الدكتور.', docs2.map(function (d, i) { return { key: String(i + 1), label: d.name }; }));
        break;
      }

      case 'book_doctor': {
        var list = cfg.doctors.filter(function (d) { return d.specialtyId === s.draft.specialtyId; });
        var doc = list[num - 1];
        if (!doc) { say('اكتب رقم الدكتور من القائمة.'); break; }
        s.draft.doctorId = doc.id;
        go('book_service');
        say('تمام مع ' + doc.name + ' \nالخدمة المطلوبة؟\n' + cfg.services.map(function (sv, i) {
          return (i + 1) + ' ' + priceLine(cfg, sv, s.draft.contractId);
        }).join('\n'), cfg.services.map(function (sv, i) { return { key: String(i + 1), label: sv.name }; }));
        break;
      }

      case 'book_service': {
        var sv = cfg.services[num - 1];
        if (!sv) { say('اختار رقم الخدمة من القائمة.'); break; }
        s.draft.serviceId = sv.id;
        var days = availableDays(db, cfg, s.draft.doctorId, now, 6);
        if (!days.length) {
          go('menu');
          say('للأسف مفيش مواعيد فاضية الأيام الجاية مع الدكتور ده. تحب نجرب دكتور تاني؟ اكتب 1.', menuOptions());
          break;
        }
        go('book_day');
        s.draft.days = days.map(function (d) { return d.dayKey; });
        say('أقرب أيام متاحة:\n' + days.map(function (d, i) {
          return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد فاضية';
        }).join('\n') + '\n\nاكتب رقم اليوم.', days.map(function (d, i) { return { key: String(i + 1), label: shortDate(d.dayKey) }; }));
        break;
      }

      case 'book_day': {
        var dk = s.draft.days && s.draft.days[num - 1];
        if (!dk) { say('اكتب رقم اليوم من القائمة.'); break; }
        s.draft.dayKey = dk;
        var slots = slotsFor(db, cfg, s.draft.doctorId, dk, now).filter(function (x) { return !x.taken; });
        if (!slots.length) { go('book_day'); say('اليوم ده اتملى، اختار يوم تاني من القائمة.'); break; }
        go('book_slot');
        s.draft.slots = slots.map(function (x) { return x.startMin; });
        say('مواعيد ' + dateLabel(dk) + ':\n' + slots.map(function (x, i) {
          return (i + 1) + ' ' + x.label;
        }).join('\n') + '\n\nاكتب رقم الميعاد اللي يناسبك.', slots.slice(0, 8).map(function (x, i) { return { key: String(i + 1), label: x.label }; }));
        break;
      }

      case 'book_slot': {
        var sm = s.draft.slots && s.draft.slots[num - 1];
        if (sm === undefined) { say('اكتب رقم الميعاد من القائمة.'); break; }
        s.draft.startMin = sm;
        go('book_name');
        say('تمام، ' + dateLabel(s.draft.dayKey) + ' — ' + timeLabel(sm) + ' \nاسم المريض بالكامل؟');
        break;
      }

      case 'book_name': {
        if (text.length < 3) { say('اكتب اسم المريض بالكامل من فضلك.'); break; }
        s.draft.name = text;
        go('book_phone');
        say('رقم الموبايل للتواصل؟ (11 رقم)');
        break;
      }

      case 'book_phone': {
        var digits = text.replace(/[^\d]/g, '');
        if (digits.length < 10) { say('الرقم مش مكتمل. اكتب رقم موبايل صحيح (11 رقم، يبدأ بـ 01).'); break; }
        s.draft.phone = digits;
        go('book_contract');
        say('آخر حاجة \nهل حضرتك تابع لجهة أو شركة متعاقدة مع العيادة؟\n1 نعم\n2 لا', [{ key: '1', label: 'نعم' }, { key: '2', label: 'لا' }]);
        break;
      }

      case 'book_contract': {
        if (num === 1) {
          go('book_contract_pick');
          say('اختار الجهة:\n' + cfg.contracts.map(function (c, i) {
            return (i + 1) + ' ' + c.name + ' — خصم ' + c.discount + '%';
          }).join('\n'));
        } else if (num === 2) {
          s.draft.contractId = null;
          go('book_confirm');
          say(confirmText(cfg, s.draft, db));
        } else {
          say('اكتب 1 لو تابع لجهة متعاقدة، أو 2 لو لا.');
        }
        break;
      }

      case 'book_contract_pick': {
        var c = cfg.contracts[num - 1];
        if (!c) { say('اختار رقم الجهة من القائمة.'); break; }
        s.draft.contractId = c.id;
        go('book_confirm');
        say(confirmText(cfg, s.draft, db));
        break;
      }

      case 'book_confirm': {
        if (num === 1) {
          if (hasConflict(db, s.draft.doctorId, s.draft.dayKey, s.draft.startMin)) {
            var slots2 = slotsFor(db, cfg, s.draft.doctorId, s.draft.dayKey, now).filter(function (x) { return !x.taken; });
            go('book_slot');
            s.draft.slots = slots2.map(function (x) { return x.startMin; });
            say('آسف، الميعاد ده اتحجز في اللحظة اللي فاتت. دي المواعيد الفاضية:\n' + slots2.map(function (x, i) { return (i + 1) + ' ' + x.label; }).join('\n'));
            break;
          }
          var p = priceFor(cfg, s.draft.serviceId, s.draft.contractId);
          var b = createBooking(db, cfg, {
            patientId: patientId,
            name: s.draft.name,
            phone: s.draft.phone,
            doctorId: s.draft.doctorId,
            specialtyId: s.draft.specialtyId,
            serviceId: s.draft.serviceId,
            dayKey: s.draft.dayKey,
            startMin: s.draft.startMin,
            contractId: s.draft.contractId,
            price: p.unknown ? null : p.final,
            source: 'bot'
          }, now);
          s.draft = {};
          go('menu');
          say('تم الحجز بنجاح\nرقم الحجز: ' + b.id + '\n\n' + summaryText(cfg, b) +
            '\n\nهبعتلك تذكير قبل الميعاد بـ' + cfg.clinic.reminderHours + ' ساعة تتأكد فيه إنك جاي.' +
            '\nللتأكيد أو التأجيل أو الإلغاء اكتب 2 في القائمة.' +
            '\n\nموقع العيادة: ' + cfg.clinic.mapUrl);
        } else if (num === 2) {
          s.draft = {};
          go('menu');
          say('تمام، اتلغى من غير ما يتحجز. ' + menuText(cfg), menuOptions());
        } else {
          say('اكتب 1 لتأكيد الحجز أو 2 للإلغاء.');
        }
        break;
      }

      /* إدارة المواعيد */
      case 'manage_lookup': {
        var found = db.bookings.filter(function (b) {
          return b.status !== 'cancelled' && (b.id.toLowerCase() === text.toLowerCase() || (b.phone && text.replace(/[^\d]/g, '').slice(-9) === b.phone.slice(-9)));
        });
        if (!found.length) {
          say('مش لاقي حجز بالبيانات دي. جرّب رقم الحجز زي ' + (cfg.clinic.code || 'BK') + '-1001 أو رقم الموبايل اللي حجزت بيه، أو اكتب 1 لحجز جديد.');
          break;
        }
        s.draft = { mode: 'manage', list: found.map(function (b) { return b.id; }) };
        go('manage_pick');
        say('لقيت الحجز ده:\n' + found.map(function (b, i) {
          return (i + 1) + ' ' + dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) + ' — ' + doctorById(cfg, b.doctorId).name + ' (' + b.id + ')';
        }).join('\n') + '\n\nاكتب رقم الموعد.');
        break;
      }

      case 'manage_pick': {
        var id = s.draft.list && s.draft.list[num - 1];
        var bk = db.bookings.filter(function (b) { return b.id === id; })[0];
        if (!bk) { say('اكتب رقم من قائمة مواعيدك.'); break; }
        s.draft.bookingId = bk.id;
        go('manage_action');
        say(summaryText(cfg, bk) + '\nالحالة: ' + statusLabel(bk.status) + '\n\nتحب تعمل إيه؟\n1 تأجيل\n2 إلغاء\n3 رجوع للقائمة', [{ key: '1', label: 'تأجيل' }, { key: '2', label: 'إلغاء' }, { key: '3', label: 'رجوع' }]);
        break;
      }

      case 'manage_action': {
        if (num === 1) {
          var bk2 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
          var days3 = availableDays(db, cfg, bk2.doctorId, now, 6);
          if (!days3.length) { say('مفيش أيام فاضية مع الدكتور ده. اكتب 2 لو عايز تلغي.'); break; }
          s.draft.days = days3.map(function (d) { return d.dayKey; });
          go('reschedule_day');
          say('تحب تأجله لإمتى؟ أقرب أيام متاحة مع ' + doctorById(cfg, bk2.doctorId).name + ':\n' + days3.map(function (d, i) {
            return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد';
          }).join('\n'));
        } else if (num === 2) {
          go('cancel_confirm');
          say('متأكد إنك عايز تلغي الحجز ' + s.draft.bookingId + '؟\n1 أيوه الغيه\n2 لا رجوع', [{ key: '1', label: 'أيوه الغيه' }, { key: '2', label: 'لا' }]);
        } else if (num === 3) {
          s.draft = {}; go('menu');
          say(menuText(cfg), menuOptions());
        } else {
          say('اكتب 1 تأجيل، 2 إلغاء، 3 رجوع.');
        }
        break;
      }

      case 'cancel_confirm': {
        if (num === 1) {
          var b3 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
          b3.status = 'cancelled';
          b3.cancelledAt = now.toISOString();
          s.draft = {}; go('menu');
          say('تم إلغاء الحجز ' + b3.id + '. ' + (b3.paid ? '\nالمبلغ المدفوع ' + b3.price + ' ج هيترد كامل على نفس الوسيلة.' : '') + '\n\n' + menuText(cfg), menuOptions());
        } else {
          s.draft = {}; go('menu');
          say('تمام، الحجز زي ما هو. ' + menuText(cfg), menuOptions());
        }
        break;
      }

      case 'reschedule_day': {
        var dk2 = s.draft.days && s.draft.days[num - 1];
        if (!dk2) { say('اكتب رقم اليوم من القائمة.'); break; }
        var bk3 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
        var sl = slotsFor(db, cfg, bk3.doctorId, dk2, now).filter(function (x) { return !x.taken; });
        if (!sl.length) { say('اليوم ده اتملى، اختار يوم تاني.'); break; }
        s.draft.dayKey = dk2;
        s.draft.slots = sl.map(function (x) { return x.startMin; });
        go('reschedule_slot');
        say('مواعيد ' + dateLabel(dk2) + ':\n' + sl.map(function (x, i) { return (i + 1) + ' ' + x.label; }).join('\n') + '\n\nاكتب رقم الميعاد الجديد.');
        break;
      }

      case 'reschedule_slot': {
        var sm2 = s.draft.slots && s.draft.slots[num - 1];
        if (sm2 === undefined) { say('اكتب رقم الميعاد.'); break; }
        var bk4 = db.bookings.filter(function (b) { return b.id === s.draft.bookingId; })[0];
        var old = dateLabel(bk4.dayKey) + ' — ' + timeLabel(bk4.startMin);
        bk4.dayKey = s.draft.dayKey;
        bk4.startMin = sm2;
        bk4.status = 'booked';
        bk4.reminderSentAt = null;
        bk4.confirmedAt = null;
        bk4.rescheduleCount = (bk4.rescheduleCount || 0) + 1;
        var newLabel = dateLabel(bk4.dayKey) + ' — ' + timeLabel(bk4.startMin);
        s.draft = {}; go('menu');
        say('تم التأجيل \nرقم الحجز زي ما هو: ' + bk4.id + '\nمن: ' + old + '\nإلى: ' + newLabel + '\n\nهبعتلك تذكير قبل الميعاد الجديد.');
        break;
      }

      /* الرد على التذكير */
      case 'reminder_reply': {
        var rb = db.bookings.filter(function (b) { return b.id === s.draft.reminderBookingId; })[0];
        if (!rb) { s.draft = {}; go('menu'); say(menuText(cfg), menuOptions()); break; }
        if (num === 1) {
          rb.status = 'confirmed';
          rb.confirmedAt = now.toISOString();
          s.draft = {}; go('menu');
          say('تمام، حجزك مؤكد \n' + summaryText(cfg, rb) + '\n\nهستناك في الميعاد. لو حصل أي تغيير اكتب 2.');
        } else if (num === 2) {
          s.draft = { mode: 'manage', bookingId: rb.id, list: [rb.id] };
          var dd = availableDays(db, cfg, rb.doctorId, now, 6);
          s.draft.days = dd.map(function (d) { return d.dayKey; });
          go('reschedule_day');
          say('تحب تأجله لإمتى؟\n' + dd.map(function (d, i) { return (i + 1) + ' ' + d.label + ' — ' + d.free + ' مواعيد'; }).join('\n'));
        } else if (num === 3) {
          go('cancel_confirm');
          say('متأكد إنك عايز تلغي الحجز ' + rb.id + '؟\n1 أيوه الغيه\n2 لا', [{ key: '1', label: 'أيوه الغيه' }, { key: '2', label: 'لا' }]);
        } else {
          say('اكتب 1 هحضر، 2 تأجيل، 3 إلغاء.');
        }
        break;
      }

      default:
        go('menu');
        say(menuText(cfg), menuOptions());
    }

    return commit(db, patientId, out, now);
  }

  function commit(db, patientId, out, now) {
    out.forEach(function (m) {
      push(db, patientId, { from: 'bot', text: m.text, options: m.options, at: now.toISOString(), kind: m.kind });
    });
    return out;
  }

  function confirmText(cfg, draft, db) {
    var doc = doctorById(cfg, draft.doctorId);
    var svc = serviceById(cfg, draft.serviceId);
    var p = priceFor(cfg, draft.serviceId, draft.contractId);
    var lines = ['راجع الحجز قبل التأكيد '];
    lines.push('المريض: ' + draft.name);
    lines.push('الموبايل: ' + draft.phone);
    lines.push('التخصص: ' + (specById(cfg, draft.specialtyId) || {}).name);
    lines.push('الدكتور: ' + doc.name);
    lines.push('الخدمة: ' + svc.name);
    if (p.unknown) lines.push('السعر: على حسب الفحص');
    else if (p.discount > 0) lines.push('السعر: ' + p.base + ' ج — خصم ' + p.contractName + ' ' + p.discount + '% → ' + p.final + ' ج');
    else lines.push('السعر: ' + p.base + ' ج');
    lines.push('الميعاد: ' + dateLabel(draft.dayKey) + ' — ' + timeLabel(draft.startMin));
    lines.push('المدة: ' + doc.slotMinutes + ' دقيقة');
    lines.push('');
    lines.push('1 تأكيد الحجز');
    lines.push('2 إلغاء والرجوع للقائمة');
    return lines.join('\n');
  }

  function pricesText(cfg, contractId) {
    var head = contractId ? 'أسعار ' + contractById(cfg, contractId).name + ' (خصم ' + contractById(cfg, contractId).discount + '%):' : 'خدماتنا وأسعارها:';
    return head + '\n' + cfg.services.map(function (sv, i) {
      return (i + 1) + ' ' + priceLine(cfg, sv, contractId);
    }).join('\n') + '\n\nالكشف شامل المتابعة الأولى، وأي خدمة سعرها مش مكتوب بيقول عليها الدكتور بعد الفحص.';
  }

  function addressText(cfg) {
    return 'عنواننا \n' + cfg.clinic.address + '\nالخريطة: ' + cfg.clinic.mapUrl + '\nالتليفون: ' + cfg.clinic.phone;
  }

  function hoursText(cfg) {
    return 'مواعيد العمل:\n' + cfg.doctors.map(function (d) {
      return d.name + ': ' + doctorDaysText(d) + ' — من ' + timeLabel(timeToMin(d.start)) + ' لـ ' + timeLabel(timeToMin(d.end));
    }).join('\n') + '\nالجمعة إجازة.';
  }

  function statusLabel(st) {
    return { booked: 'محجوز — مستني تأكيد', confirmed: 'مؤكد', cancelled: 'ملغي', done: 'تم الحضور' }[st] || st;
  }

  /* ---------- التذكيرات ---------- */

  function tick(db, cfg, now) {
    now = now || new Date();
    var created = [];
    db.bookings.forEach(function (b) {
      if (b.status !== 'booked' || b.reminderSentAt) return;
      var start = bookingDate(b);
      var hours = (start - now) / 3600000;
      if (hours <= cfg.clinic.reminderHours && hours > -1) {
        var pid = b.patientId;
        if (!pid) return;          /* حجز الاستقبال مالوش شات، فمفيش تذكير يتبعت */
        b.reminderSentAt = now.toISOString();
        var s = getSession(db, pid);
        s.step = 'reminder_reply';
        s.draft = { reminderBookingId: b.id };
        var msg = 'تذكير بموعدك\n' + b.name + ' — ' + doctorById(cfg, b.doctorId).name + '\n' +
          dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin) + '\n\n' +
          '1 أيوه هحضر\n2 عايز أأجل\n3 إلغاء الموعد';
        var m = push(db, pid, { from: 'bot', text: msg, at: now.toISOString(), kind: 'reminder', options: [{ key: '1', label: 'هحضر' }, { key: '2', label: 'تأجيل' }, { key: '3', label: 'إلغاء' }] });
        created.push(m);
      }
    });
    return created;
  }

  /* ---------- لوحة العيادة ---------- */

  function board(db, cfg, dayKey, now) {
    now = now || new Date();
    var doctors = cfg.doctors.map(function (doc) {
      var slots = slotsFor(db, cfg, doc.id, dayKey, null).map(function (sl) {
        var bk = db.bookings.filter(function (b) {
          return b.doctorId === doc.id && b.dayKey === dayKey && b.startMin === sl.startMin && b.status !== 'cancelled';
        })[0] || null;
        return { label: sl.label, startMin: sl.startMin, booking: bk ? {
          id: bk.id, name: bk.name, phone: bk.phone, status: bk.status, serviceId: bk.serviceId,
          service: (serviceById(cfg, bk.serviceId) || {}).name, source: bk.source, price: bk.price
        } : null };
      });
      return {
        id: doc.id, name: doc.name, specialty: (specById(cfg, doc.specialtyId) || {}).name,
        start: doc.start, end: doc.end, slotMinutes: doc.slotMinutes, days: doc.days,
        working: doc.days.indexOf(parseKey(dayKey).getDay()) >= 0 && cfg.clinic.closedDays.indexOf(parseKey(dayKey).getDay()) < 0,
        slots: slots
      };
    });
    var dayBookings = db.bookings.filter(function (b) { return b.dayKey === dayKey && b.status !== 'cancelled'; });
    var stats = {
      total: dayBookings.length,
      confirmed: dayBookings.filter(function (b) { return b.status === 'confirmed'; }).length,
      waiting: dayBookings.filter(function (b) { return b.status === 'booked'; }).length,
      cancelled: db.bookings.filter(function (b) { return b.dayKey === dayKey && b.status === 'cancelled'; }).length,
      revenue: dayBookings.reduce(function (sum, b) { return sum + (b.price || 0); }, 0)
    };
    var days = [];
    for (var i = 0; i < 7; i++) {
      var k = dateKey(addDays(now, i));
      days.push({ dayKey: k, label: dateLabel(k), count: db.bookings.filter(function (b) { return b.dayKey === k && b.status !== 'cancelled'; }).length });
    }
    var upcomingList = db.bookings.filter(function (b) {
      return b.status !== 'cancelled' && bookingDate(b) >= new Date(now.getTime() - 3600000);
    }).sort(function (a, b) { return bookingDate(a) - bookingDate(b); }).slice(0, 12).map(function (b) {
      return {
        id: b.id, name: b.name, phone: b.phone, dayKey: b.dayKey, startMin: b.startMin,
        when: dateLabel(b.dayKey) + ' — ' + timeLabel(b.startMin),
        doctor: doctorById(cfg, b.doctorId).name,
        service: (serviceById(cfg, b.serviceId) || {}).name,
        status: b.status, source: b.source, price: b.price, reminderSentAt: b.reminderSentAt
      };
    });
    return { dayKey: dayKey, doctors: doctors, stats: stats, days: days, upcoming: upcomingList };
  }

  /* ---------- بيانات تجريبية ---------- */

  function seed(db, cfg, now) {
    if (db.seeded) return db;
    db.seeded = true;
    db.seq = 1000;
    var today = dateKey(now);
    var tomorrow = dateKey(addDays(now, 1));
    function nextDay(docId, offset) {
      var doc = doctorById(cfg, docId);
      for (var i = offset; i < 21; i++) {
        var k = dateKey(addDays(now, i));
        var d = parseKey(k);
        if (cfg.clinic.closedDays.indexOf(d.getDay()) >= 0) continue;
        if (doc.days.indexOf(d.getDay()) < 0) continue;
        return k;
      }
      return today;
    }
    // مواعيد محجوزة من الاستقبال (تبان في اللوحة فورًا)
    createBooking(db, cfg, {
      name: 'منى عبد الرحمن', phone: '01001234567', doctorId: 'd1', specialtyId: 'neuro',
      serviceId: 's3', dayKey: nextDay('d1', 0), startMin: timeToMin('16:00'), source: 'reception', price: 250, paid: true
    }, now);
    createBooking(db, cfg, {
      name: 'خالد سمير', phone: '01112345678', doctorId: 'd2', specialtyId: 'ortho',
      serviceId: 's1', dayKey: nextDay('d2', 0), startMin: timeToMin('17:20'), source: 'reception', price: 200
    }, now);
    createBooking(db, cfg, {
      name: 'هبة مصطفى', phone: '01223456789', doctorId: 'd3', specialtyId: 'sports',
      serviceId: 's2', dayKey: nextDay('d3', 1), startMin: timeToMin('15:30'), source: 'bot', price: 100
    }, now);
    return db;
  }

  return {
    WEEKDAYS: WEEKDAYS,
    dateKey: dateKey, parseKey: parseKey, addDays: addDays, timeLabel: timeLabel,
    dateLabel: dateLabel, shortDate: shortDate, timeToMin: timeToMin, bookingDate: bookingDate,
    slotsFor: slotsFor, availableDays: availableDays, priceFor: priceFor,
    createBooking: createBooking, hasConflict: hasConflict, upcoming: upcoming,
    receive: receive, tick: tick, board: board, seed: seed,
    getSession: getSession, statusLabel: statusLabel, doctorById: doctorById,
    serviceById: serviceById, specById: specById, summaryText: summaryText,
    pricesText: pricesText, addressText: addressText, hoursText: hoursText
  };
});
