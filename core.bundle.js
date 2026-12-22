/* نسخة المتصفح من النواة الموحّدة — مولّدة من core/core.js و profiles/*.js، متعدلش فيها يدوي */
(function () {
  'use strict';
  var modules = {};

  /* ---------- النواة ---------- */
  (function () {
    var module = { exports: {} };
    var exports = module.exports;
/* ============================================================================
   محرك الحجز الشامل (Core) — نوع واحد من المحرك لكل أنواع الحجز
   ----------------------------------------------------------------------------
   المسؤوليات (كلها هنا مرة واحدة):
     • الموارد والمواعيد: جدول أسبوعي لكل مورد، مدة الوحدة، الإجازات، أقل مدة قبل الحجز
     • منع التعارض: حجز واحد لكل مورد في الميعاد (والمطعم: ترابيزة واحدة لكل ميعاد)
     • دورة الحجز: إنشاء، تأكيد، إلغاء، تأجيل، حالة
     • التذكير قبل الميعاد + الرد عليه
     • التدفق: ماشي على خطوات يعلنها ملف التعريف (اختيار/يوم/ميعاد/نص/مراجعة/خطوة خاصة)
     • الحساب: السعر والخصم حسب قواعد الملف
     • لوحة اليوم: موارد + خانات + حجوزات + إحصائيات
   ملف التعريف (Profile) هو اللي بيقول: نوع الشغل، إيه اللي بيتحجز، إيه اللي العميل
   لازم يديه، وإيه نصوص البوت. مفيش أي كود خاص بنوع شغل هنا.
   ============================================================================ */
'use strict';

const WEEKDAYS = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const pad = (n) => (n < 10 ? '0' : '') + n;
const dateKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseKey = (k) => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDays = (d, n) => { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; };
const timeToMin = (t) => { const p = String(t).split(':').map(Number); return p[0] * 60 + (p[1] || 0); };
const nowMin = (d) => d.getHours() * 60 + d.getMinutes();

function timeLabel(min) {
  const h = Math.floor(min / 60), m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + pad(m) + ' ' + (h < 12 ? 'ص' : 'م');
}
const dateLabel = (key) => { const d = parseKey(key); return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
const shortDate = (key) => { const d = parseKey(key); return WEEKDAYS[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };

function bookingDate(b) {
  const d = parseKey(b.dayKey);
  d.setHours(Math.floor(b.startMin / 60), b.startMin % 60, 0, 0);
  return d;
}

/* ---------- حالة المحادثة ---------- */
function session(state, chatId) {
  state.sessions = state.sessions || {};
  if (!state.sessions[chatId]) state.sessions[chatId] = { where: 'menu', draft: {}, touched: null };
  return state.sessions[chatId];
}
function push(state, chatId, msg) {
  state.threads = state.threads || {};
  const t = state.threads[chatId] || (state.threads[chatId] = []);
  state.msgSeq = (state.msgSeq || 0) + 1;
  const m = {
    id: 'm' + state.msgSeq, from: msg.from, text: msg.text,
    at: msg.at || new Date().toISOString(), options: msg.options || null, kind: msg.kind || 'text'
  };
  t.push(m);
  return m;
}

/* ---------- الموارد والمواعيد ---------- */
const resourceById = (profile, id) => profile.resources.find((r) => r.id === id) || null;
const serviceById = (profile, id) => (profile.catalogs.services || []).find((s) => s.id === id) || null;
const contractById = (profile, id) => (profile.catalogs.contracts || []).find((c) => c.id === id) || null;

function resourceWorksOn(profile, resource, dayDate) {
  if ((profile.business.closedDays || []).includes(dayDate.getDay())) return false;
  if (!resource.days || !resource.days.length) return true;
  return resource.days.includes(dayDate.getDay());
}

/** خانات مورد في يوم: [{startMin,label,taken,booking}] */
function slotsFor(state, profile, resourceId, dayKey, now) {
  const resource = resourceById(profile, resourceId);
  if (!resource) return [];
  const d = parseKey(dayKey);
  if (!resourceWorksOn(profile, resource, d)) return [];
  const step = resource.slotMinutes || profile.business.slotStepMinutes || 30;
  const lead = profile.business.leadMinutes == null ? 60 : profile.business.leadMinutes;
  const sameDay = now && dateKey(now) === dayKey;
  const out = [];
  for (let t = timeToMin(resource.start); t + step <= timeToMin(resource.end); t += step) {
    if (sameDay && t < nowMin(now) + lead) continue;
    const booking = state.bookings.find((b) =>
      b.resourceId === resourceId && b.dayKey === dayKey && b.startMin === t && b.status !== 'cancelled') || null;
    out.push({ startMin: t, label: timeLabel(t), taken: !!booking, booking });
  }
  return out;
}

/** أيام فيها خانات فاضية لمجموعة موارد */
function availableDays(state, profile, resourceIds, now, limit) {
  const res = [];
  for (let i = 0; i < 21 && res.length < (limit || 6); i++) {
    const key = dateKey(addDays(now, i));
    let free = 0;
    for (const rid of resourceIds) {
      free += slotsFor(state, profile, rid, key, now).filter((s) => !s.taken).length;
    }
    if (free > 0) res.push({ dayKey: key, label: dateLabel(key), free });
  }
  return res;
}

function hasConflict(state, resourceId, dayKey, startMin, ignoreId) {
  return state.bookings.some((b) => {
    if (b.status === 'cancelled' || b.id === ignoreId || b.dayKey !== dayKey) return false;
    if (b.resourceId === resourceId && b.startMin === startMin) return true;
    return Array.isArray(b.parts) && b.parts.some((p) => p.resourceId === resourceId && p.startMin === startMin);
  });
}

/* ============================================================================
   الشكل ٣: حجز مركب — أكتر من مورد مرة واحدة، يا كله يا مفيش
   ============================================================================ */
function compositeTemplates(profile) { return profile.composites || []; }

function compositeParts(profile, compositeId, dayKey, startMin) {
  const tpl = compositeTemplates(profile).find((c) => c.id === compositeId);
  if (!tpl) return null;
  return tpl.parts.map((p) => ({
    resourceId: p.resourceId,
    label: p.label || (resourceById(profile, p.resourceId) || {}).name || p.resourceId,
    startMin,
    endMin: startMin + (p.durationMin || 60)
  }));
}

function compositeFree(state, profile, compositeId, dayKey, startMin) {
  const parts = compositeParts(profile, compositeId, dayKey, startMin);
  if (!parts) return { ok: false, reason: 'no-composite' };
  for (const part of parts) {
    if (hasConflict(state, part.resourceId, dayKey, part.startMin)) {
      return { ok: false, reason: 'conflict', part: part.label, parts };
    }
  }
  return { ok: true, parts };
}

function bookComposite(state, profile, data, now) {
  const check = compositeFree(state, profile, data.compositeId, data.dayKey, data.startMin);
  if (!check.ok) return check;
  const tpl = compositeTemplates(profile).find((c) => c.id === data.compositeId);
  state.seq = (state.seq || 1000) + 1;
  const b = {
    id: (profile.business.code || 'BK') + '-' + state.seq,
    kind: 'composite', profileId: profile.id,
    chatId: data.chatId || null, name: data.name, phone: data.phone || '',
    compositeId: tpl.id, resourceId: tpl.parts[0].resourceId,
    parts: check.parts, dayKey: data.dayKey, startMin: data.startMin,
    options: data.options || {},
    price: data.price == null ? null : data.price,
    discount: data.discount || null,
    status: 'booked', source: data.source || 'bot', note: data.note || '',
    createdAt: now.toISOString(),
    reminderSentAt: null, confirmedAt: null, cancelledAt: null, rescheduleCount: 0
  };
  state.bookings.push(b);
  return { ok: true, booking: b };
}

/* ============================================================================
   الشكل ٢: مقعد في فترة بسعة (جلسة/كلاس/قاعة)
   الجلسة = قالب (اسم + مورد/قاعة + أيام + من/إلى + سعة). الحجز بياخد عدد مقاعد.
   التعارض هنا: السعة (مقاعد) + التداخل الزمني على نفس المورد، مش خانة واحدة.
   ============================================================================ */
function sessionTemplates(profile) { return profile.sessions || []; }

function sessionWorksOn(profile, tpl, dayDate) {
  if ((profile.business.closedDays || []).includes(dayDate.getDay())) return false;
  if (!tpl.days || !tpl.days.length) return true;
  return tpl.days.includes(dayDate.getDay());
}

/** كل الجلسات المتاحة في يوم، مع المقاعد المحجوزة والمتبقي والتعارض */
function sessionsFor(state, profile, dayKey) {
  const d = parseKey(dayKey);
  const tpls = sessionTemplates(profile);
  const out = [];
  for (const tpl of tpls) {
    if (!sessionWorksOn(profile, tpl, d)) continue;
    const startMin = timeToMin(tpl.start);
    const endMin = timeToMin(tpl.end);
    const booked = state.bookings
      .filter((b) => b.kind === 'session' && b.sessionId === tpl.id && b.dayKey === dayKey && b.status !== 'cancelled')
      .reduce((sum, b) => sum + (b.seats || 1), 0);
    /* تداخل: جلسة تانية على نفس المورد في نفس الوقت، أو حجز تاني محجوز على المورد ده في نفس النافذة */
    const overlappingTpl = tpls.some((o) => o.id !== tpl.id && (o.resourceId || null) === (tpl.resourceId || null) &&
      sessionWorksOn(profile, o, d) && timeToMin(o.start) < endMin && timeToMin(o.end) > startMin);
    const overlappingBooking = state.bookings.some((b) =>
      b.dayKey === dayKey && b.status !== 'cancelled' && b.resourceId === tpl.resourceId &&
      b.sessionId !== tpl.id && (b.startMin < endMin) && ((b.endMin || b.startMin + 1) > startMin));
    out.push({
      sessionId: tpl.id, name: tpl.name, resourceId: tpl.resourceId || null,
      dayKey, startMin, endMin, label: timeLabel(startMin), capacity: tpl.capacity,
      booked, remaining: Math.max(0, tpl.capacity - booked),
      blocked: overlappingTpl || overlappingBooking
    });
  }
  return out;
}

/** أيام فيها جلسات بمقاعد متبقية */
function availableSessionDays(state, profile, sessionId, now, limit) {
  const res = [];
  for (let i = 0; i < 21 && res.length < (limit || 6); i++) {
    const key = dateKey(addDays(now, i));
    const free = sessionsFor(state, profile, key)
      .filter((x) => !x.blocked && x.remaining > 0 && (!sessionId || x.sessionId === sessionId))
      .length;
    if (free > 0) res.push({ dayKey: key, label: dateLabel(key), free });
  }
  return res;
}

/** حجز مقاعد في جلسة — بيرجع {ok, booking} أو {ok:false, reason} */
function bookSession(state, profile, data, now) {
  const inst = sessionsFor(state, profile, data.dayKey).find((x) => x.sessionId === data.sessionId);
  if (!inst) return { ok: false, reason: 'no-session' };
  if (inst.blocked) return { ok: false, reason: 'overlap' };
  const seats = Math.max(1, Number(data.seats) || 1);
  if (seats > inst.remaining) return { ok: false, reason: 'full', remaining: inst.remaining };
  state.seq = (state.seq || 1000) + 1;
  const b = {
    id: (profile.business.code || 'BK') + '-' + state.seq,
    kind: 'session', profileId: profile.id,
    chatId: data.chatId || null, name: data.name, phone: data.phone || '',
    resourceId: inst.resourceId, sessionId: inst.sessionId,
    dayKey: data.dayKey, startMin: inst.startMin, endMin: inst.endMin,
    seats, options: data.options || {}, price: data.price == null ? null : data.price,
    discount: data.discount || null,
    status: 'booked', source: data.source || 'bot', note: data.note || '',
    createdAt: now.toISOString(),
    reminderSentAt: null, confirmedAt: null, cancelledAt: null, rescheduleCount: 0
  };
  state.bookings.push(b);
  return { ok: true, booking: b };
}

/* ---------- الأسعار ---------- */
function priceFor(profile, options) {
  const svc = serviceById(profile, options.serviceId);
  if (!svc) return { unknown: true, base: null, discount: 0, final: null };
  if (svc.price == null) return { unknown: true, base: null, discount: 0, final: null, note: svc.priceNote || null };
  const c = options.contractId ? contractById(profile, options.contractId) : null;
  const applies = !!(c && (!c.appliesTo || c.appliesTo.includes(svc.id)));
  const discount = applies ? c.discount : 0;
  return {
    unknown: false, base: svc.price, discount,
    final: Math.round(svc.price * (100 - discount) / 100),
    contractName: applies ? c.name : null
  };
}

/* ============================================================================
   طبقة الأسعار والخصومات — تلات مصادر، وقرار الدمج لإعدادات صاحب المكان
   المصادر: تعاقد (نسبة أو قائمة أسعار) / العميل نفسه (نسبة أو مبلغ أو سعر خاص) / عرض مؤقت
   ============================================================================ */
const money = (n) => Math.round(Number(n) || 0);

function normPhone(p) { return String(p == null ? '' : p).replace(/[^0-9]/g, ''); }

function customers(state) { state.customers = state.customers || {}; return state.customers; }

function customerFor(state, phone, createAt) {
  const key = normPhone(phone);
  if (!key) return null;
  const all = customers(state);
  if (!all[key] && createAt) {
    all[key] = { phone: key, name: '', discounts: [], createdAt: createAt === true ? null : createAt };
  }
  return all[key] || null;
}

/* إعدادات التسعير بتاعة المكان — دي بيانات بيعدلها صاحب المكان من اللوحة، مش قاعدة في الكود */
function pricingSettings(profile) {
  const p = (profile && profile.pricing) || {};
  const cap = p.cap && (p.cap.kind === 'percent' || p.cap.kind === 'money') && p.cap.value != null
    ? { kind: p.cap.kind, value: money(p.cap.value) } : null;
  return { combine: !!p.combine, cap };
}

/* الخصم/العرض بيتوقف لوحده: بالتاريخ، أو بعدد الزيارات، أو بعد أول استخدام */
function discountUsable(d, now, dayKey) {
  if (!d || d.status !== 'active') return { ok: false, reason: 'stopped' };
  const today = dayKey || dateKey(now || new Date());
  if (d.until && today > d.until) return { ok: false, reason: 'expired' };
  const u = d.usage || { mode: 'forever' };
  if (u.mode === 'visits' && !(Number(u.remaining) > 0)) return { ok: false, reason: 'used-up' };
  if (u.mode === 'once' && Number(d.usedCount || 0) > 0) return { ok: false, reason: 'used-up' };
  return { ok: true };
}

function discountLabel(d) {
  const u = d.usage || { mode: 'forever' };
  const until = u.mode === 'until' && d.until ? ` لحد ${shortDate(d.until)}` : '';
  const visits = u.mode === 'visits' ? ` — ${u.remaining} زيارة` : (u.mode === 'once' ? ' — مرة واحدة' : '');
  const cap = d.cap != null ? ` (بحد أقصى ${money(d.cap)} ج)` : '';
  if (d.kind === 'price') {
    const svc = Object.keys(d.servicePrices || {})[0];
    return `سعر خاص${svc ? '' : ''}${cap}${until}${visits}`;
  }
  const v = d.kind === 'amount' ? `${money(d.value)} ج` : `${money(d.value)}%`;
  return `خصم ${v}${cap}${until}${visits}`;
}

/* ---------- حل السعر لخدمة واحدة ----------
   ترتيب الأسعار: سعر العميل الخاص ← سعر التعاقد ← سعر القائمة
   الدمج: مفيش (الأقوى بس) أو بالجمع مع سقف اختياري */
function quoteFor(state, profile, data, now) {
  data = data || {};
  const qty = Math.max(1, Number(data.qty) || 1);
  const svc = serviceById(profile, data.serviceId);
  const empty = { unknown: true, list: null, base: null, qty, items: [], off: 0, final: null, winner: null, applied: null, consumeIds: [], combine: false, capApplied: null };
  if (!svc || svc.price == null) return empty;

  const list = money(svc.price);
  const base = list * qty;
  const items = [];

  /* ١) العميل: سعر خاص / نسبة / مبلغ ثابت — والعروض المؤقتة بتحت نفس العميل */
  const c = customerFor(state, data.phone, false);
  const active = c ? (c.discounts || []).filter((d) => discountUsable(d, now, data.dayKey).ok) : [];
  for (const d of active) {
    const src = d.source === 'offer' ? 'offer' : 'customer';
    if (d.kind === 'price') {
      const p = d.servicePrices && d.servicePrices[data.serviceId];
      if (p != null) {
        const unit = money(p);
        items.push({ source: src, type: 'price', unitPrice: unit, off: Math.max(0, base - unit * qty), label: `${d.label || 'سعر خاص'} ${unit} ج`, discountId: d.id });
      }
      continue;
    }
    let off = d.kind === 'amount' ? money(d.value) : Math.round(base * money(d.value) / 100);
    if (d.cap != null) off = Math.min(off, money(d.cap));
    off = Math.max(0, Math.min(off, base));
    if (off > 0) items.push({ source: src, type: d.kind, value: money(d.value), off, label: (d.label || discountLabel(d)) + (src === 'offer' ? ' (عرض)' : ''), discountId: d.id });
  }

  /* ٢) التعاقد: نسبة أو قائمة أسعار للخدمات */
  const ct = data.contractId ? contractById(profile, data.contractId) : null;
  if (ct) {
    const cp = ct.prices ? ct.prices[data.serviceId] : null;
    if (cp != null) {
      const unit = money(cp);
      items.push({ source: 'contract', type: 'price', unitPrice: unit, off: Math.max(0, base - unit * qty), label: `${ct.name} — سعر ${unit} ج` });
    } else if (ct.discount && (!ct.appliesTo || ct.appliesTo.includes(data.serviceId))) {
      const off = Math.min(base, Math.round(base * money(ct.discount) / 100));
      if (off > 0) items.push({ source: 'contract', type: 'percent', value: money(ct.discount), off, label: `${ct.name} — ${money(ct.discount)}%` });
    }
  }

  const settings = pricingSettings(profile);
  const priority = { customer: 0, contract: 1, offer: 2 };
  const ranked = items.slice().sort((a, b) => (b.off - a.off) || ((priority[a.source] || 9) - (priority[b.source] || 9)));

  let off = 0, winner = null, applied = null, capApplied = null, consumeIds = [];
  if (items.length && !settings.combine) {
    const top = ranked[0];
    off = top.off;
    winner = top.source;
    applied = top.label;
    if (top.discountId) consumeIds = [top.discountId];
  } else if (items.length && settings.combine) {
    off = items.reduce((sum, i) => sum + i.off, 0);
    if (settings.cap) {
      const capValue = settings.cap.kind === 'percent' ? Math.round(base * settings.cap.value / 100) : settings.cap.value;
      if (off > capValue) { off = capValue; capApplied = settings.cap; }
    }
    off = Math.max(0, Math.min(off, base));
    winner = 'combined';
    applied = items.map((i) => i.label).join(' + ');
    consumeIds = items.filter((i) => i.discountId).map((i) => i.discountId);
  }

  return {
    unknown: false, list, base, qty, items, off, final: Math.max(0, base - off),
    winner, applied, consumeIds, combine: settings.combine, capApplied,
    priceFrom: ranked.length ? ranked[0].source : null
  };
}

function consumeDiscount(state, phone, discountId, now) {
  const c = customerFor(state, phone, false);
  if (!c) return null;
  const d = c.discounts.find((x) => x.id === discountId);
  if (!d) return null;
  d.usedCount = Number(d.usedCount || 0) + 1;
  d.lastUsedAt = (now || new Date()).toISOString();
  if (d.usage && d.usage.mode === 'visits') d.usage.remaining = Math.max(0, Number(d.usage.remaining || 0) - 1);
  return d;
}

/* الإلغاء بيرجّع الزيارة */
function releaseDiscount(state, phone, discountId, now) {
  const c = customerFor(state, phone, false);
  if (!c || !discountId) return null;
  const d = c.discounts.find((x) => x.id === discountId);
  if (!d) return null;
  d.usedCount = Math.max(0, Number(d.usedCount || 0) - 1);
  if (d.usage && d.usage.mode === 'visits') d.usage.remaining = Number(d.usage.remaining || 0) + 1;
  return d;
}

function normalizeUsage(data) {
  const u = data.usage || {};
  if (u.mode === 'until' || data.until) return { mode: 'until', until: u.until || data.until };
  if (u.mode === 'visits' || data.visits) return { mode: 'visits', remaining: Number(u.remaining != null ? u.remaining : data.visits) || 0 };
  if (u.mode === 'once') return { mode: 'once' };
  return { mode: 'forever' };
}

/* ------- إجراءات الإدارة: إنشاء / تعديل / إيقاف ------- */
function createDiscount(state, data, now) {
  const at = (now || new Date()).toISOString();
  const phone = normPhone(data.phone);
  if (!phone) return { ok: false, reason: 'no-phone' };
  const kind = data.kind === 'amount' ? 'amount' : (data.kind === 'price' ? 'price' : 'percent');
  if (kind === 'price') {
    if (!data.servicePrices || !Object.keys(data.servicePrices).length) return { ok: false, reason: 'no-prices' };
  } else if (!(Number(data.value) > 0)) return { ok: false, reason: 'bad-value' };
  const c = customerFor(state, phone, at);
  if (data.name) c.name = data.name;
  state.discSeq = Number(state.discSeq || 0) + 1;
  const d = {
    id: 'DC-' + state.discSeq, phone, name: data.name || c.name || '',
    source: data.source === 'offer' ? 'offer' : 'customer',
    kind, value: kind === 'price' ? null : money(data.value),
    servicePrices: kind === 'price' ? Object.assign({}, data.servicePrices) : null,
    cap: data.cap == null || data.cap === '' ? null : money(data.cap),
    usage: normalizeUsage(data),
    label: data.label || '',
    note: data.note || '', status: 'active',
    usedCount: 0, createdAt: at, updatedAt: at
  };
  if (d.usage.mode === 'until') d.until = d.usage.until;
  c.discounts.push(d);
  return { ok: true, discount: d, customer: c };
}

function findDiscount(state, id) {
  const all = customers(state);
  for (const key of Object.keys(all)) {
    const d = (all[key].discounts || []).find((x) => x.id === id);
    if (d) return { discount: d, customer: all[key] };
  }
  return { discount: null, customer: null };
}

function updateDiscount(state, id, patch, now) {
  const { discount: d, customer: c } = findDiscount(state, id);
  if (!d) return { ok: false, reason: 'not-found' };
  const at = (now || new Date()).toISOString();
  if (patch.value != null) d.value = money(patch.value);
  if (patch.kind) d.kind = patch.kind === 'amount' ? 'amount' : (patch.kind === 'price' ? 'price' : 'percent');
  if (patch.servicePrices) d.servicePrices = Object.assign({}, patch.servicePrices);
  if (patch.cap !== undefined) d.cap = patch.cap == null || patch.cap === '' ? null : money(patch.cap);
  if (patch.usage || patch.until || patch.visits) { d.usage = normalizeUsage(patch); if (d.usage.mode === 'until') d.until = d.usage.until; }
  if (patch.label != null) d.label = patch.label;
  if (patch.note != null) d.note = patch.note;
  if (patch.source) d.source = patch.source === 'offer' ? 'offer' : 'customer';
  if (patch.name) { d.name = patch.name; if (c) c.name = patch.name; }
  if (patch.status === 'active' || patch.status === 'stopped') d.status = patch.status;
  d.updatedAt = at;
  return { ok: true, discount: d };
}

function stopDiscount(state, id, now) { return updateDiscount(state, id, { status: 'stopped' }, now); }

function listDiscounts(state, phone, now) {
  const key = phone ? normPhone(phone) : null;
  const all = customers(state);
  const out = [];
  for (const k of Object.keys(all)) {
    if (key && k !== key) continue;
    for (const d of (all[k].discounts || [])) {
      const u = discountUsable(d, now, null);
      out.push(Object.assign({}, d, {
        customerName: all[k].name || '', usable: u.ok, reason: u.reason || null,
        label: d.label || discountLabel(d)
      }));
    }
  }
  return out;
}

/* إعدادات الدمج — بتتقرأ من البروفايل وبتتعدل من اللوحة */
function setPricing(profile, patch) {
  profile.pricing = profile.pricing || { combine: false, cap: null };
  if (patch.combine != null) profile.pricing.combine = !!patch.combine;
  if (patch.cap !== undefined) {
    profile.pricing.cap = patch.cap && patch.cap.kind && patch.cap.value != null
      ? { kind: patch.cap.kind, value: money(patch.cap.value) } : null;
  }
  return profile.pricing;
}

/* ============================================================================
   السياسة المالية وسياسة الإلغاء + بوابة الدفع كواجهة (adapter)
   العربية: العربون بيتحدد لكل خدمة (مفيش / نسبة / مبلغ)، وبيتاخد أونلاين أو في المكان،
   والإلغاء ليه نافذة مجانية وبعدها رسوم أو استرجاع جزئي أو مفيش.
   ============================================================================ */
function defaultPolicy() {
  return {
    deposit: { mode: 'none', value: 0 },
    collect: 'clinic',
    freeCancelHours: 24,
    lateCancel: { mode: 'no-refund', value: 0 },
    rescheduleCountsAsNew: false
  };
}

/* سياسة الخدمة بتغلب سياسة البروفايل */
function policyFor(profile, serviceId) {
  const base = Object.assign(defaultPolicy(), profile.policy || {});
  const svc = serviceById(profile, serviceId);
  if (svc) {
    if (svc.deposit) base.deposit = { mode: svc.deposit.mode || 'none', value: Number(svc.deposit.value) || 0 };
    if (svc.collect) base.collect = svc.collect;
    if (svc.freeCancelHours != null) base.freeCancelHours = Number(svc.freeCancelHours);
    if (svc.lateCancel) base.lateCancel = Object.assign({}, svc.lateCancel);
  }
  return base;
}

function depositFor(profile, serviceId, base) {
  const pol = policyFor(profile, serviceId);
  const b = money(base);
  if (pol.deposit.mode === 'percent') return Math.max(0, Math.min(b, Math.round(b * (Number(pol.deposit.value) || 0) / 100)));
  if (pol.deposit.mode === 'fixed') return Math.max(0, Math.min(b, money(pol.deposit.value)));
  return 0;
}

/* اللي العميل بيدفعه دلوقتي، واللي في المكان، وشرط الإلغاء — قبل التأكيد */
function paymentPlan(state, profile, data, now) {
  const q = quoteFor(state, profile, data, now);
  const pol = policyFor(profile, data && data.serviceId);
  const total = q.unknown ? null : q.final;
  const deposit = total == null ? 0 : depositFor(profile, data && data.serviceId, total);
  const online = pol.collect === 'online';
  return {
    total, deposit, collect: pol.collect,
    payNow: online ? deposit : 0,
    atClinic: total == null ? null : (online ? total - deposit : total),
    freeCancelHours: pol.freeCancelHours,
    lateCancel: pol.lateCancel,
    quote: q, policy: pol
  };
}

function moneyLine(n) { return money(n) + ' ج'; }

/* نص واضح قبل التأكيد: بيدفع إيه دلوقتي، وإيه في المكان، ويخسر إيه لو ألغى متأخر */
function paymentNote(plan) {
  if (!plan || plan.total == null) return '';
  const lines = [];
  lines.push('الإجمالي: ' + moneyLine(plan.total));
  if (plan.deposit > 0) {
    if (plan.collect === 'online') {
      lines.push('هتدفع دلوقتي (عربون أونلاين): ' + moneyLine(plan.payNow));
      lines.push('وهتدفع في المكان: ' + moneyLine(plan.atClinic));
    } else {
      lines.push('العربون: ' + moneyLine(plan.deposit) + ' — بيتحصل في المكان');
      lines.push('هتدفع في المكان: ' + moneyLine(plan.atClinic));
    }
  } else {
    lines.push('مفيش عربون — الدفع في المكان: ' + moneyLine(plan.atClinic));
  }
  lines.push('إلغاء مجاني لحد ' + plan.freeCancelHours + ' ساعة قبل الميعاد');
  const lc = plan.lateCancel || { mode: 'no-refund', value: 0 };
  if (lc.mode === 'partial') lines.push('بعد كده: بيرجع ' + money(lc.value) + '% من المدفوع');
  else if (lc.mode === 'fee') lines.push('بعد كده: رسوم ' + moneyLine(lc.value));
  else lines.push('بعد كده: مفيش استرجاع');
  return lines.join('\n');
}

/* ---------- بوابة الدفع: واجهة واحدة، وتنفيذ مبدئي (stub) ---------- */
const paymentGateways = {
  stub: {
    name: 'stub',
    charge({ amount, currency, bookingId }) {
      return { ok: true, status: 'paid', ref: 'STUB-' + bookingId + '-' + amount, at: new Date().toISOString(), currency: currency || 'EGP' };
    },
    refund({ ref, amount, bookingId }) {
      return { ok: true, status: 'refunded', ref: 'STUBR-' + bookingId + '-' + amount, at: new Date().toISOString(), originalRef: ref };
    }
  }
};

function gatewayByName(name) { return paymentGateways[name || 'stub'] || paymentGateways.stub; }

function payDeposit(state, profile, booking, gateway, now) {
  const g = gatewayByName(gateway);
  const pay = booking.payment || {};
  if (!pay.deposit || pay.deposit <= 0) return { ok: false, reason: 'no-deposit' };
  const res = g.charge({ amount: pay.deposit, currency: 'EGP', bookingId: booking.id, name: booking.name, phone: booking.phone });
  if (!res.ok) { booking.payment = Object.assign({}, pay, { status: 'failed' }); return { ok: false, reason: 'gateway-failed', raw: res }; }
  booking.payment = Object.assign({}, pay, {
    status: 'paid', paid: pay.deposit, ref: res.ref, paidAt: res.at, gateway: g.name, method: 'online'
  });
  return { ok: true, payment: booking.payment };
}

/* شرط الإلغاء لحظة معينة: مجاني ولا متأخر، وكام يرجع */
function cancelTerms(profile, booking, now) {
  const serviceId = booking.options && booking.options.serviceId;
  const pol = policyFor(profile, serviceId);
  const ref = (!pol.rescheduleCountsAsNew && booking.originalDayKey)
    ? { dayKey: booking.originalDayKey, startMin: booking.originalStartMin }
    : booking;
  const hoursLeft = (bookingDate(ref).getTime() - now.getTime()) / 3600000;
  const free = hoursLeft >= pol.freeCancelHours;
  const paid = (booking.payment && booking.payment.paid) || 0;
  const lc = pol.lateCancel || { mode: 'no-refund', value: 0 };
  let refund = 0, fee = 0;
  if (free) { refund = paid; fee = 0; }
  else if (lc.mode === 'partial') { refund = Math.round(paid * (Number(lc.value) || 0) / 100); fee = paid - refund; }
  else if (lc.mode === 'fee') { fee = Math.min(paid, money(lc.value)); refund = Math.max(0, paid - fee); }
  else { refund = 0; fee = paid; }
  return {
    free, hoursLeft: Math.round(hoursLeft * 10) / 10, window: pol.freeCancelHours,
    paid, refund, fee, mode: lc.mode, collect: pol.collect,
    note: free ? 'إلغاء داخل النافذة المجانية — المدفوع بيرجع كامل'
      : (lc.mode === 'partial' ? `إلغاء متأخر — بيرجع ${money(lc.value)}% من المدفوع`
        : (lc.mode === 'fee' ? `إلغاء متأخر — رسوم ${money(fee)} ج` : 'إلغاء متأخر — مفيش استرجاع'))
  };
}

/* بيتنادى وقت أي إلغاء: بيحسب ويسجل الاسترجاع (وبيرجّع الفلوس لو مدفوعة أونلاين) */
function settleCancellation(state, profile, booking, now, gateway) {
  const terms = cancelTerms(profile, booking, now);
  const pay = booking.payment || null;
  const rec = {
    at: (now || new Date()).toISOString(),
    free: terms.free, window: terms.window, hoursLeft: terms.hoursLeft,
    paid: terms.paid, refund: 0, fee: terms.fee, mode: terms.mode, note: terms.note, status: 'recorded'
  };
  if (pay && pay.paid > 0) {
    if (terms.refund > 0) {
      const g = gatewayByName(gateway || pay.gateway);
      const res = g.refund({ ref: pay.ref, amount: terms.refund, bookingId: booking.id });
      rec.refund = terms.refund;
      rec.refundRef = res.ref;
      rec.status = res.ok ? (terms.refund >= pay.paid ? 'refunded' : 'partial-refund') : 'refund-failed';
      if (res.ok) booking.payment = Object.assign({}, pay, { status: rec.status, refunded: terms.refund, refundedAt: rec.at, refundRef: res.ref });
    } else {
      rec.status = 'no-refund';
      booking.payment = Object.assign({}, pay, { status: 'no-refund', refunded: 0, refundedAt: rec.at });
    }
  }
  booking.cancellation = rec;
  return rec;
}

/* ---------- الحجز ---------- */
function createBooking(state, profile, data, now) {
  state.seq = (state.seq || 1000) + 1;
  const b = {
    id: (profile.business.code || 'BK') + '-' + state.seq,
    profileId: profile.id,
    chatId: data.chatId || null,
    name: data.name, phone: data.phone || '',
    resourceId: data.resourceId,
    dayKey: data.dayKey, startMin: data.startMin,
    options: data.options || {},
    price: data.price == null ? null : data.price,
    discount: data.discount || null,
    status: 'booked',
    source: data.source || 'bot',
    note: data.note || '',
    createdAt: now.toISOString(),
    reminderSentAt: null, confirmedAt: null, cancelledAt: null, rescheduleCount: 0
  };
  state.bookings.push(b);
  return b;
}

function upcomingFor(state, chatId, now) {
  return state.bookings
    .filter((b) => b.chatId === chatId && b.status !== 'cancelled' && bookingDate(b) >= new Date(now.getTime() - 30 * 60000))
    .sort((a, b) => bookingDate(a) - bookingDate(b));
}

/* ---------- التذكير ---------- */
function tick(state, profile, now) {
  now = now || new Date();
  const created = [];
  for (const b of state.bookings) {
    if (b.status !== 'booked' || b.reminderSentAt) continue;
    if (!b.chatId) continue;
    const hours = (bookingDate(b) - now) / 3600000;
    const window = profile.business.reminderHours == null ? 24 : profile.business.reminderHours;
    if (hours <= window && hours > -1) {
      b.reminderSentAt = now.toISOString();
      const s = session(state, b.chatId);
      s.where = 'reminder';
      s.draft = { reminderBookingId: b.id };
      created.push(push(state, b.chatId, {
        from: 'bot', at: now.toISOString(), kind: 'reminder',
        text: profile.texts.reminder(b, profile),
        options: profile.texts.reminderOptions
      }));
    }
  }
  return created;
}

/* ---------- لوحة اليوم ---------- */
function board(state, profile, dayKey, now) {
  now = now || new Date();
  const resources = profile.resources.map((r) => ({
    id: r.id, name: r.name, subtitle: r.subtitle || '',
    start: r.start, end: r.end, slotMinutes: r.slotMinutes,
    days: r.days, capacity: r.capacity || 1,
    working: resourceWorksOn(profile, r, parseKey(dayKey)),
    slots: slotsFor(state, profile, r.id, dayKey, null)
  }));
  const dayBookings = state.bookings.filter((b) => b.dayKey === dayKey && b.status !== 'cancelled');
  const stats = {
    total: dayBookings.length,
    confirmed: dayBookings.filter((b) => b.status === 'confirmed').length,
    waiting: dayBookings.filter((b) => b.status === 'booked').length,
    cancelled: state.bookings.filter((b) => b.dayKey === dayKey && b.status === 'cancelled').length,
    value: dayBookings.reduce((s, b) => s + (b.price || 0), 0),
    parties: dayBookings.reduce((s, b) => s + ((b.options && b.options.party) || 1), 0),
    collected: dayBookings.reduce((s, b) => s + ((b.payment && b.payment.paid) || 0), 0),
    dueAtClinic: dayBookings.reduce((s, b) => s + (b.payment && b.payment.collect === 'clinic' && b.payment.deposit > 0 ? b.payment.deposit : 0), 0),
    refunded: state.bookings
      .filter((b) => b.dayKey === dayKey && b.cancellation && b.cancellation.at)
      .reduce((s, b) => s + (b.cancellation.refund || 0), 0)
  };
  const days = [];
  for (let i = 0; i < 7; i++) {
    const k = dateKey(addDays(now, i));
    days.push({ dayKey: k, label: dateLabel(k), count: state.bookings.filter((b) => b.dayKey === k && b.status !== 'cancelled').length });
  }
  const list = dayBookings.sort((a, b) => a.startMin - b.startMin).map((b) => ({
    id: b.id, name: b.name, phone: b.phone, when: timeLabel(b.startMin), startMin: b.startMin,
    resource: (resourceById(profile, b.resourceId) || {}).name || '—',
    service: (serviceById(profile, b.options && b.options.serviceId) || {}).name || null,
    party: (b.options && b.options.party) || null,
    note: b.note || '', status: b.status, source: b.source, price: b.price,
    discount: b.discount || null,
    payment: b.payment || null,
    cancellation: b.cancellation || null,
    reminderSentAt: b.reminderSentAt
  }));
  const sessions = sessionTemplates(profile).length
    ? sessionsFor(state, profile, dayKey).map((x) => ({
      sessionId: x.sessionId, name: x.name, label: x.label, startMin: x.startMin, endMin: x.endMin,
      capacity: x.capacity, booked: x.booked, remaining: x.remaining, blocked: x.blocked
    }))
    : [];
  return { dayKey, resources, sessions, stats, days, list };
}

/* ---------- محرك الحوار ---------- */
const AR_DIGITS = (s) => String(s).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632));
const isNumText = (s) => /^[0-9]+$/.test(AR_DIGITS(s));

function receive(state, profile, chatId, rawText, now) {
  now = now || new Date();
  const text = String(rawText == null ? '' : rawText).trim();
  const s = session(state, chatId);
  const out = [];
  const say = (t, options, kind) => out.push({ text: t, options: options || null, kind: kind || 'text' });
  if (text) push(state, chatId, { from: 'customer', text, at: now.toISOString() });

  const norm = AR_DIGITS(text);
  const num = isNumText(text) ? parseInt(norm, 10) : null;
  const wantsMenu = /^(0|رجوع|القائمه|القائمة|قائمة|منيو|ابدأ|ابدا|هاي|مرحبا|السلام|ازيك|hi|hello|start)$/i.test(text);

  /* أوامر عامة في أي وقت */
  if (wantsMenu && s.where !== 'menu') {
    s.where = 'menu'; s.draft = {};
    say(profile.texts.menu(profile), profile.texts.menuOptions);
    return commit(state, chatId, out, now);
  }
  for (const shortcut of (profile.shortcuts || [])) {
    if (shortcut.match.test(text)) {
      say(shortcut.reply(profile), null);
      return commit(state, chatId, out, now);
    }
  }

  const ctx = { state, profile, chatId, session: s, text, num, now, say };

  if (s.where === 'menu') {
    handleMenu(ctx);
    /* الرقم اللي اختار بيه من القائمة ميتحسبش رد على أول سؤال في التدفق */
    if (s.where === 'book' || s.where === 'manage') runFlow(Object.assign({}, ctx, { text: '', num: null }), s.where);
  } else if (s.where === 'book') {
    runFlow(ctx, 'book');
  } else if (s.where === 'manage') {
    runFlow(ctx, 'manage');
  } else if (s.where === 'reminder') {
    handleReminderReply(ctx);
  } else {
    s.where = 'menu';
    handleMenu(ctx);
  }

  return commit(state, chatId, out, now);
}

function commit(state, chatId, out, now) {
  for (const m of out) {
    push(state, chatId, { from: 'bot', text: m.text, options: m.options, at: now.toISOString(), kind: m.kind });
  }
  return out;
}

function handleMenu(ctx) {
  const { profile, session: s, text, num, say, state, now } = ctx;
  const items = profile.menu;
  if (!text || num === 0) { say(profile.texts.menu(profile), profile.texts.menuOptions); return; }
  if (!isNumText(text)) { say(profile.texts.didntUnderstand(profile), profile.texts.menuOptions); return; }
  const item = items[num - 1];
  if (!item) { say(profile.texts.notInMenu(profile), profile.texts.menuOptions); return; }
  item.run(ctx);
}

/* ---------- مشغّل التدفق ---------- */
function runFlow(ctx, flowId) {
  const { profile, session: s, state, now, say } = ctx;
  const steps = (profile.flow && profile.flow[flowId]) || (flowId === 'manage' ? manageSteps(profile) : []);
  if (!s.flow || s.flow.id !== flowId) { s.flow = { id: flowId, idx: 0 }; s.draft = s.draft || {}; }
  let guard = 0;
  while (s.flow.idx < steps.length && guard++ < 12) {
    const step = steps[s.flow.idx];
    if (step.when && !step.when(ctx)) { s.flow.idx++; continue; }
    const res = handleStep(step, ctx);
    if (res === 'advance') {
      s.flow.idx++;
      /* الرد الواحد بيتحسب لخطوة واحدة بس؛ اللي بعدها بتعرض سؤالها */
      if (ctx.text !== '') { ctx.text = ''; ctx.num = null; }
      continue;
    }
    return; /* منتظر رد العميل */
  }
  /* خلص التدفق من غير ما يحتاج خطوة مراجعة */
  s.where = 'menu'; s.flow = null;
  say(profile.texts.menu(profile), profile.texts.menuOptions);
}

/* لو فيه خصم عميل أكبر من خصم التعاقد، بيتكتب في شاشة المراجعة قبل التأكيد */
function withDiscountNote(profile, ctx, text) {
  const draft = ctx.session.draft || {};
  if (!draft.phone) return text;
  const qty = Math.max(1, Number(draft.seats) || 1);
  const q = quoteFor(ctx.state, profile, Object.assign({}, draft, { qty }), ctx.now);
  let out = text;
  if (draft.phone && !q.unknown && q.off) {
    out += '\n\nالخصم المطبق: ' + q.applied +
      (q.capApplied ? ' (السقف ' + (q.capApplied.kind === 'percent' ? q.capApplied.value + '%' : q.capApplied.value + ' ج') + ')' : '') +
      '\nقيمة الخصم: ' + q.off + ' ج ← الإجمالي بعد الخصم: ' + q.final + ' ج';
  }
  const plan = paymentPlan(ctx.state, profile, Object.assign({}, draft, { qty }), ctx.now);
  const note = paymentNote(plan);
  if (note) out += '\n\n' + note;
  return out;
}

function handleStep(step, ctx) {
  const { profile, session: s, state, now, text, num, say, chatId } = ctx;
  const draft = s.draft;
  const optionsOf = (list) => list.map((o, i) => ({ key: String(i + 1), label: o.short || o.name }));

  switch (step.type) {
    case 'choose': {
      const list = step.options(ctx);
      if (!list.length) {
        if (step.optional) return 'advance';
        say(step.emptyText ? step.emptyText(ctx) : profile.texts.notInMenu(profile));
        return 'stay';
      }
      if (list.length === 1 && step.autoPick !== false) {
        draft[step.storeAs || step.id] = list[0].id;
        if (step.onPick) step.onPick(ctx, list[0]);
        return 'advance';
      }
      if (!isNumText(text)) { say(step.prompt(ctx, list), optionsOf(list)); return 'stay'; }
      const picked = list[num - 1];
      if (!picked) { say(step.prompt(ctx, list), optionsOf(list)); return 'stay'; }
      draft[step.storeAs || step.id] = picked.id;
      if (step.onPick) step.onPick(ctx, picked);
      return 'advance';
    }
    case 'day': {
      const ids = step.resources ? step.resources(ctx).map((r) => (typeof r === 'string' ? r : r.id)) : [];
      const days = step.mode === 'sessions'
        ? availableSessionDays(state, profile, ctx.session.draft.sessionId, now, step.limit || 6)
        : availableDays(state, profile, ids, now, step.limit || 6);
      if (!days.length) {
        say(step.emptyText ? step.emptyText(ctx) : profile.texts.noDays(profile));
        s.where = 'menu'; s.flow = null;
        return 'stay';
      }
      draft._days = days.map((d) => d.dayKey);
      if (!isNumText(text)) { say(step.prompt(ctx, days), optionsOf(days.map((d) => ({ id: d.dayKey, name: shortDate(d.dayKey) })))); return 'stay'; }
      const d = days[num - 1];
      if (!d) { say(step.prompt(ctx, days), optionsOf(days.map((x) => ({ id: x.dayKey, name: shortDate(x.dayKey) })))); return 'stay'; }
      draft[step.storeAs || 'dayKey'] = d.dayKey;
      return 'advance';
    }
    case 'slot': {
      const resourceIds = step.resources(ctx).map((r) => (typeof r === 'string' ? r : r.id));
      const dayKey = draft[step.dayFrom || 'dayKey'];
      /* اتحاد الخانات الفاضية على كل الموارد المؤهلة، وكل خانة بتتسجل على أول مورد فاضي فيها */
      const owner = new Map();
      for (const rid of resourceIds) {
        for (const sl of slotsFor(state, profile, rid, dayKey, now)) {
          if (!sl.taken && !owner.has(sl.startMin)) owner.set(sl.startMin, rid);
        }
      }
      const slots = Array.from(owner.keys()).sort((a, b) => a - b).map((m) => ({ startMin: m, label: timeLabel(m) }));
      if (!slots.length) {
        say(profile.texts.dayFull(profile, dayKey));
        return 'stay';
      }
      let chosen = null;
      const bare = isNumText(text) && String(text).trim().length <= 2 && slots[num - 1];
      const typed = bare ? null : parseTypedTime(text, profile);
      if (bare) {
        chosen = slots[num - 1].startMin;
      } else if (typed != null) {
        let best = null;
        for (const sl of slots) if (best === null || Math.abs(sl.startMin - typed) < Math.abs(best - typed)) best = sl.startMin;
        if (best !== null && Math.abs(best - typed) <= 30) chosen = best;
      } else if (isNumText(text) && slots[num - 1]) {
        chosen = slots[num - 1].startMin;
      }
      if (chosen === null) {
        say(step.prompt(ctx, slots), optionsOf(slots.slice(0, 8).map((sl) => ({ id: String(sl.startMin), name: sl.label }))));
        return 'stay';
      }
      draft[step.storeAs || 'startMin'] = chosen;
      draft[step.resourceFrom || 'resourceId'] = owner.get(chosen);
      return 'advance';
    }
    case 'session': {
      const dayKey = draft[step.dayFrom || 'dayKey'];
      const seats = Math.max(1, Number(draft.seats) || 1);
      const list = sessionsFor(state, profile, dayKey)
        .filter((x) => !x.blocked && x.remaining >= seats)
        .filter((x) => (step.filter ? step.filter(x, ctx) : true));
      if (!list.length) {
        say(profile.texts.noSessions(profile, dayKey));
        return 'stay';
      }
      if (list.length === 1 && step.autoPick !== false) {
        draft[step.storeAs || 'sessionId'] = list[0].sessionId;
        draft.sessionStartMin = list[0].startMin;
        draft.sessionEndMin = list[0].endMin;
        if (list[0].resourceId) draft.resourceId = list[0].resourceId;
        return 'advance';
      }
      if (!isNumText(text)) {
        say(step.prompt(ctx, list), optionsOf(list.map((x) => ({ id: x.sessionId, name: `${x.label} — ${x.name} (${x.remaining} مقعد)` }))));
        return 'stay';
      }
      const picked = list[num - 1];
      if (!picked) {
        say(step.prompt(ctx, list), optionsOf(list.map((x) => ({ id: x.sessionId, name: `${x.label} — ${x.name}` }))));
        return 'stay';
      }
      draft[step.storeAs || 'sessionId'] = picked.sessionId;
      draft.sessionStartMin = picked.startMin;
      draft.sessionEndMin = picked.endMin;
      if (picked.resourceId) draft.resourceId = picked.resourceId;
      return 'advance';
    }
    case 'text': {
      if (text === '') { say(step.prompt(ctx)); return 'stay'; }
      const v = step.validate ? step.validate(text, ctx) : { ok: text.length > 0, value: text };
      if (!v.ok) { say(v.message || step.prompt(ctx)); return 'stay'; }
      draft[step.storeAs || step.id] = v.value;
      return 'advance';
    }
    case 'custom': {
      return step.run(ctx) || 'stay';
    }
    case 'confirm': {
      if (num === 1) return finishBooking(ctx);
      if (num === 2) { s.where = 'menu'; s.flow = null; s.draft = {}; say(profile.texts.menu(profile), profile.texts.menuOptions); return 'stay'; }
      say(withDiscountNote(profile, ctx, step.prompt(ctx)), [{ key: '1', label: profile.texts.confirmYes }, { key: '2', label: profile.texts.confirmNo }]);
      return 'stay';
    }
    default:
      return 'advance';
  }
}

function parseTypedTime(text, profile) {
  const m = String(text).trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(م|ص|pm|am)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const mi = m[2] ? parseInt(m[2], 10) : 0;
  if (mi > 59 || h > 23) return null;
  const suffix = (m[3] || '').toLowerCase();
  if (suffix === 'م' || suffix === 'pm') { if (h < 12) h += 12; }
  else if (suffix === 'ص' || suffix === 'am') { if (h === 12) h = 0; }
  else if (profile.business.assumePM && h <= 11) h += 12;
  return h * 60 + mi;
}

function finishBooking(ctx) {
  const { profile, session: s, state, now, say, chatId } = ctx;
  const draft = s.draft;

  /* الشكل ٢: حجز مقاعد في جلسة */
  if (draft.sessionId) {
    const seats = Math.max(1, Number(draft.seats) || 1);
    const q = quoteFor(state, profile, Object.assign({}, draft, { qty: seats }), now);
    const res = bookSession(state, profile, {
      chatId, sessionId: draft.sessionId, dayKey: draft.dayKey,
      seats,
      name: draft.name, phone: draft.phone,
      options: { serviceId: draft.serviceId || null, seats },
      price: q.unknown ? null : q.final,
      discount: q.off > 0 ? { label: q.applied, off: q.off, winner: q.winner, ids: q.consumeIds, capApplied: q.capApplied } : null,
      source: 'bot'
    }, now);
    if (res.ok) {
      const plan2 = paymentPlan(state, profile, Object.assign({}, draft, { qty: seats }), now);
      res.booking.payment = {
        deposit: plan2.deposit, collect: plan2.collect, currency: 'EGP',
        status: plan2.deposit > 0 ? (plan2.collect === 'online' ? 'pending' : 'due-at-clinic') : 'none',
        paid: 0, due: plan2.total
      };
      if (plan2.deposit > 0 && plan2.collect === 'online') payDeposit(state, profile, res.booking, null, now);
    }
    s.where = 'menu'; s.flow = null; s.draft = {};
    if (!res.ok) {
      say(res.reason === 'full' ? profile.texts.sessionFull(profile, res.remaining) : profile.texts.slotTaken(profile));
      say(profile.texts.menu(profile), profile.texts.menuOptions);
      return 'stay';
    }
    for (const id of q.consumeIds) consumeDiscount(state, draft.phone, id, now);
    say(profile.texts.booked(res.booking, profile));
    return 'stay';
  }

  if (hasConflict(state, draft.resourceId, draft.dayKey, draft.startMin)) {
    say(profile.texts.slotTaken(profile));
    s.where = 'menu'; s.flow = null; s.draft = {};
    say(profile.texts.menu(profile), profile.texts.menuOptions);
    return 'stay';
  }
  const q = quoteFor(state, profile, Object.assign({}, draft, { qty: 1 }), now);
  const plan = paymentPlan(state, profile, Object.assign({}, draft, { qty: 1 }), now);
  const b = createBooking(state, profile, {
    chatId, name: draft.name, phone: draft.phone,
    resourceId: draft.resourceId, dayKey: draft.dayKey, startMin: draft.startMin,
    options: {
      serviceId: draft.serviceId || null, contractId: draft.contractId || null,
      party: draft.party || null, note: draft.note || ''
    },
    price: q.unknown ? null : q.final,
    discount: q.off > 0 ? { label: q.applied, off: q.off, winner: q.winner, ids: q.consumeIds, capApplied: q.capApplied } : null,
    source: 'bot'
  }, now);
  b.payment = {
    deposit: plan.deposit, collect: plan.collect, currency: 'EGP',
    status: plan.deposit > 0 ? (plan.collect === 'online' ? 'pending' : 'due-at-clinic') : 'none',
    paid: 0, due: plan.total
  };
  if (plan.deposit > 0 && plan.collect === 'online') payDeposit(state, profile, b, null, now);
  for (const id of q.consumeIds) consumeDiscount(state, draft.phone, id, now);
  s.where = 'menu'; s.flow = null; s.draft = {};
  say(profile.texts.booked(b, profile));
  return 'stay';
}

function handleReminderReply(ctx) {
  const { profile, session: s, state, now, num, say, text } = ctx;
  const b = state.bookings.find((x) => x.id === s.draft.reminderBookingId);
  if (!b) { s.where = 'menu'; s.draft = {}; say(profile.texts.menu(profile), profile.texts.menuOptions); return; }
  if (!isNumText(text)) { say(profile.texts.reminderPrompt(profile)); return; }
  if (num === 1) {
    b.status = 'confirmed'; b.confirmedAt = now.toISOString();
    s.where = 'menu'; s.draft = {};
    say(profile.texts.confirmed(b, profile));
    return;
  }
  if (num === 2) {
    s.where = 'manage';
    s.draft = { bookingId: b.id, list: [b.id], mode: 'reschedule' };
    s.flow = { id: 'manage', idx: 0 };
    say(profile.texts.managePickReschedule(profile, b));
    return;
  }
  if (num === 3) {
    b.status = 'cancelled'; b.cancelledAt = now.toISOString();
    if (b.discount && b.discount.ids) for (const id of b.discount.ids) releaseDiscount(state, b.phone, id, now);
    settleCancellation(state, profile, b, now, null);
    s.where = 'menu'; s.draft = {};
    say(profile.texts.cancelled(b, profile));
    return;
  }
  say(profile.texts.reminderPrompt(profile));
}

module.exports = {
  WEEKDAYS, MONTHS,
  dateKey, parseKey, addDays, timeToMin, timeLabel, dateLabel, shortDate, bookingDate, nowMin,
  session, push, resourceById, serviceById, contractById, resourceWorksOn,
  slotsFor, availableDays, hasConflict, priceFor, createBooking, upcomingFor,
  tick, board, receive, parseTypedTime, isNumText, AR_DIGITS,
  manageSteps, applyManage,
  sessionTemplates, sessionWorksOn, sessionsFor, availableSessionDays, bookSession,
  compositeTemplates, compositeParts, compositeFree, bookComposite,
  money, normPhone, customerFor, discountUsable, discountLabel,
  quoteFor, consumeDiscount, releaseDiscount, pricingSettings, setPricing,
  createDiscount, updateDiscount, stopDiscount, listDiscounts, findDiscount,
  defaultPolicy, policyFor, depositFor, paymentPlan, paymentNote, cancelTerms,
  settleCancellation, payDeposit, paymentGateways, gatewayByName
};

/* ============================================================================
   إدارة المواعيد (تأجيل/إلغاء) — مبنية هنا مرة واحدة، وكل ملف تعريف بيدي النصوص بس
   ============================================================================ */
function manageSteps(profile) {
  const T = profile.texts;
  return [
    {
      id: 'pick', type: 'choose', storeAs: 'bookingId',
      options: (ctx) => {
        const ids = ctx.session.draft.list || [];
        return ids.map((id) => {
          const b = ctx.state.bookings.find((x) => x.id === id);
          return b ? { id: b.id, name: T.bookingLine(b, profile) } : null;
        }).filter(Boolean);
      },
      prompt: (ctx, list) => T.manageList(profile, list),
      emptyText: () => T.manageEmpty(profile),
      onPick: (ctx, picked) => {
        const b = ctx.state.bookings.find((x) => x.id === picked.id);
        if (b) ctx.session.draft.resourceId = b.resourceId;
      }
    },
    {
      id: 'action', type: 'choose', storeAs: 'action',
      options: () => [{ id: 'reschedule', name: 'تأجيل' }, { id: 'cancel', name: 'إلغاء' }, { id: 'back', name: 'رجوع للقائمة' }],
      prompt: () => T.manageAction(profile)
    },
    {
      id: 'cancelConfirm', type: 'choose', storeAs: 'cancelOk',
      when: (ctx) => ctx.session.draft.action === 'cancel',
      options: () => [{ id: 'yes', name: 'أيوه الغيه' }, { id: 'no', name: 'لا رجوع' }],
      prompt: (ctx) => {
        const b = ctx.state.bookings.find((x) => x.id === ctx.session.draft.bookingId);
        return T.confirmCancel(profile, b);
      }
    },
    {
      id: 'newday', type: 'day', storeAs: 'newDayKey',
      when: (ctx) => ctx.session.draft.action === 'reschedule',
      resources: (ctx) => [ctx.session.draft.resourceId],
      prompt: (ctx, days) => (T.reschedulePrompt ? T.reschedulePrompt(profile, days) :
        'تحب تأجله لإمتى؟\n' + days.map((d, i) => `${i + 1} ${d.label} — ${d.free} مواعيد`).join('\n'))
    },
    {
      id: 'newslot', type: 'slot', storeAs: 'newStartMin', dayFrom: 'newDayKey',
      when: (ctx) => ctx.session.draft.action === 'reschedule',
      resources: (ctx) => [ctx.session.draft.resourceId],
      prompt: (ctx, slots) => (T.slotPrompt ? T.slotPrompt(profile, slots) :
        'المواعيد الفاضية:\n' + slots.slice(0, 10).map((s, i) => `${i + 1} ${s.label}`).join('\n') + '\n\nاكتب رقم الميعاد.')
    },
    { id: 'apply', type: 'custom', run: (ctx) => applyManage(ctx) }
  ];
}

function applyManage(ctx) {
  const { profile, session: s, state, now, say } = ctx;
  const T = profile.texts;
  const b = state.bookings.find((x) => x.id === s.draft.bookingId);
  const backToMenu = () => {
    s.where = 'menu'; s.flow = null; s.draft = {};
    say(T.menu(profile), T.menuOptions);
  };
  if (!b) { backToMenu(); return 'stay'; }

  if (s.draft.action === 'cancel') {
    if (s.draft.cancelOk !== 'yes') { backToMenu(); return 'stay'; }
    b.status = 'cancelled';
    b.cancelledAt = now.toISOString();
    if (b.discount && b.discount.ids) for (const id of b.discount.ids) releaseDiscount(state, b.phone, id, now);
    settleCancellation(state, profile, b, now, null);
    say(T.cancelled(b, profile));
    backToMenu();
    return 'stay';
  }
  if (s.draft.action === 'reschedule') {
    if (hasConflict(state, b.resourceId, s.draft.newDayKey, s.draft.newStartMin, b.id)) {
      say(T.slotTaken(profile));
      backToMenu();
      return 'stay';
    }
    if (!b.originalDayKey) { b.originalDayKey = b.dayKey; b.originalStartMin = b.startMin; }
    b.dayKey = s.draft.newDayKey;
    b.startMin = s.draft.newStartMin;
    b.scheduleChangedAt = now.toISOString();
    b.status = 'booked';
    b.reminderSentAt = null;
    b.confirmedAt = null;
    b.rescheduleCount = (b.rescheduleCount || 0) + 1;
    say(T.rescheduled(b, profile));
    backToMenu();
    return 'stay';
  }
  backToMenu();
  return 'stay';
}

    modules.core = module.exports;
  })();

/* ---------- بروفايل: salon ---------- */
(function () {
  var module = { exports: {} };
  var exports = module.exports;
  var require = function () { return modules.core; };
/* ملف تعريف: صالون — خدمة + مصفف + ميعاد
   إثبات إن نوع شغل جديد بيتكتب كملف تعريف، مش إعادة بناء. */
'use strict';

const core = require('../core/core.js');

const profile = {
  id: 'salon',
  label: 'صالون',

  business: {
    code: 'SL',
    name: 'صالون لمسة',
    kind: 'salon',
    address: '٧ شارع النبي دانيال، العطارين، الإسكندرية',
    mapUrl: 'https://maps.google.com/?q=31.1965,29.9032',
    phone: '03-400-0000',
    closedDays: [5],
    reminderHours: 4,
    leadMinutes: 60,
    slotStepMinutes: 30,
    assumePM: true
  },

  /* إعدادات التسعير: الدمج والحد الأقصى — بتتعدل من اللوحة */
  pricing: { combine: false, cap: null },
  policy: {
    deposit: { mode: 'percent', value: 30 },
    collect: 'online',
    freeCancelHours: 12,
    lateCancel: { mode: 'partial', value: 50 },
    rescheduleCountsAsNew: false
  },

  /* الموارد = المصففين. services بتحدد كل واحد بيعمل إيه */
  resources: [
    { id: 'h1', name: 'أ. رنا', subtitle: 'قص وصبغة', services: ['cut', 'color', 'keratin'], days: [6, 0, 2, 4], start: '12:00', end: '21:00', slotMinutes: 45 },
    { id: 'h2', name: 'أ. هدى', subtitle: 'أظافر وعناية', services: ['nails', 'care'], days: [6, 1, 3], start: '12:00', end: '20:00', slotMinutes: 30 },
    { id: 'h3', name: 'أ. سارة', subtitle: 'كل الخدمات', services: ['cut', 'color', 'nails', 'care', 'keratin'], days: [0, 1, 3, 4], start: '13:00', end: '21:00', slotMinutes: 60 }
  ],

  catalogs: {
    services: [
      { id: 'cut', name: 'قص وتصفيف', price: 150 },
      { id: 'color', name: 'صبغة', price: 600 },
      { id: 'keratin', name: 'بروتين', price: 900 },
      { id: 'nails', name: 'مانيكير', price: 120 },
      { id: 'care', name: 'تنظيف بشرة', price: 250 }
    ],
    contracts: [
      { id: 'pkg', name: 'باقة العروسة', discount: 10, appliesTo: ['color', 'keratin', 'care'] }
    ]
  }
};

const T = {
  menuOptions: [{ key: '1', label: 'حجز موعد' }, { key: '2', label: 'مواعيدي' }, { key: '3', label: 'الأسعار' }, { key: '4', label: 'العنوان' }],
  menu: (p) => `أهلاً بيك في ${p.business.name}\n\nتحب تعمل إيه؟\n1 حجز موعد\n2 مواعيدي\n3 الأسعار والخدمات\n4 العنوان ومواعيد العمل\n\nاكتب رقم الاختيار`,
  didntUnderstand: () => 'ممكن تختار رقم من القائمة.',
  notInMenu: () => 'الرقم ده مش في القائمة. اكتب 0 للقائمة.',
  noDays: () => 'مفيش مواعيد فاضية الأيام الجاية. اكتب 0 للقائمة.',
  dayFull: (p, dayKey) => `يوم ${core.dateLabel(dayKey)} اتملى. اختار يوم تاني.`,
  slotTaken: () => 'آسف، الميعاد ده اتحجز في اللحظة اللي فاتت. اكتب 1 تحجز من جديد.',
  confirmYes: 'تأكيد الحجز',
  confirmNo: 'إلغاء',
  reminderOptions: [{ key: '1', label: 'هحضر' }, { key: '2', label: 'تأجيل' }, { key: '3', label: 'إلغاء' }],
  reminderPrompt: () => 'اكتب 1 هحضر، 2 تأجيل، 3 إلغاء.',
  reminder: (b, p) => `تذكير بموعدك\n${b.name} — ${(core.serviceById(p, b.options.serviceId) || {}).name}\n${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}\nمع ${(core.resourceById(p, b.resourceId) || {}).name}\n\n1 أيوه هحضر\n2 عايز أأجل\n3 إلغاء`,
  bookingLine: (b, p) => `${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)} — ${(core.resourceById(p, b.resourceId) || {}).name} (${b.id})`,
  manageList: (p, list) => `دي مواعيدك:\n${list.map((x, i) => `${i + 1} ${x.name}`).join('\n')}\n\nاكتب رقم الموعد.`,
  manageEmpty: () => 'مفيش مواعيد جاية على الرقم ده.',
  manageAction: () => 'تحب تعمل إيه؟\n1 تأجيل\n2 إلغاء\n3 رجوع للقائمة',
  confirmCancel: (p, b) => `متأكد إنك عايز تلغي الحجز ${b.id}؟\n1 أيوه الغيه\n2 لا رجوع`,
  reschedulePrompt: (p, days) => 'تأجله لإمتى؟\n' + days.map((d, i) => `${i + 1} ${d.label} — ${d.free} مواعيد`).join('\n'),
  slotPrompt: (p, slots) => 'المواعيد الفاضية:\n' + slots.slice(0, 10).map((s, i) => `${i + 1} ${s.label}`).join('\n') + '\n\nاكتب رقم الميعاد.',
  summary: (ctx) => {
    const d = ctx.session.draft;
    const p = ctx.profile;
    const pr = core.priceFor(p, d);
    return ['راجع الحجز:', `الاسم: ${d.name}`, `الموبايل: ${d.phone}`,
      `الخدمة: ${(core.serviceById(p, d.serviceId) || {}).name}`,
      `مع: ${(core.resourceById(p, d.resourceId) || {}).name}`,
      `الميعاد: ${core.dateLabel(d.dayKey)} — ${core.timeLabel(d.startMin)}`,
      pr.unknown ? 'السعر: على حسب الخدمة' : (pr.discount > 0 ? `السعر: ${pr.base} ج — خصم ${pr.contractName} ${pr.discount}% ← ${pr.final} ج` : `السعر: ${pr.base} ج`),
      '', '1 تأكيد الحجز', '2 إلغاء'].join('\n');
  },
  booked: (b, p) => `تم الحجز\nرقم الحجز: ${b.id}\n\nالاسم: ${b.name}\nالخدمة: ${(core.serviceById(p, b.options.serviceId) || {}).name}\nمع: ${(core.resourceById(p, b.resourceId) || {}).name}\nالميعاد: ${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}` +
    (b.price != null ? `\nالسعر: ${b.price} ج` : '') +
    `\n\nهبعتلك تذكير قبل الميعاد بـ${p.business.reminderHours} ساعات. للتعديل أو الإلغاء اكتب 2.\n\nموقعنا: ${p.business.mapUrl}`,
  confirmed: (b, p) => `تمام، مؤكد. هستناك.\n${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}`,
  cancelled: (b) => `تم إلغاء الحجز ${b.id}. لو حبيت تحجز تاني اكتب 1.`,
  rescheduled: (b) => `تم التأجيل\nرقم الحجز زي ما هو: ${b.id}\nالميعاد الجديد: ${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}`,
  prices: (p) => `خدماتنا:\n${p.catalogs.services.map((s, i) => `${i + 1} ${s.name} — ${s.price} ج`).join('\n')}\n\nعندنا باقة العروسة بخصم ١٠٪ على الصبغة والبروتين والعناية.`,
  address: (p) => `العنوان: ${p.business.address}\nالخريطة: ${p.business.mapUrl}\nالتليفون: ${p.business.phone}`,
  hours: (p) => `المواعيد:\n${p.resources.map((r) => `${r.name}: ${r.days.map((d) => core.WEEKDAYS[d]).join(' و ')} — من ${core.timeLabel(core.timeToMin(r.start))} لـ ${core.timeLabel(core.timeToMin(r.end))}`).join('\n')}\nالجمعة إجازة.`
};

profile.texts = T;

profile.shortcuts = [
  { match: /^(سعر|اسعار|الاسعار|بكام)$/, reply: T.prices },
  { match: /^(عنوان|فين|الموقع|لوكيشن|خريطة)$/, reply: T.address },
  { match: /^(مواعيد|المواعيد|امتي|شغل)$/, reply: T.hours }
];

profile.menu = [
  { label: 'حجز موعد', run: (ctx) => { ctx.session.where = 'book'; ctx.session.flow = { id: 'book', idx: 0 }; ctx.session.draft = {}; } },
  {
    label: 'مواعيدي',
    run: (ctx) => {
      const mine = core.upcomingFor(ctx.state, ctx.chatId, ctx.now);
      if (!mine.length) { ctx.say(T.manageEmpty(), T.menuOptions); return; }
      ctx.session.where = 'manage';
      ctx.session.draft = { list: mine.map((b) => b.id) };
      ctx.session.flow = { id: 'manage', idx: 0 };
    }
  },
  { label: 'الأسعار', run: (ctx) => ctx.say(T.prices(profile), null) },
  { label: 'العنوان', run: (ctx) => ctx.say(T.address(profile) + '\n\n' + T.hours(profile), null) }
];

profile.flow = {
  book: [
    {
      id: 'service', type: 'choose', storeAs: 'serviceId',
      options: () => profile.catalogs.services,
      prompt: (ctx, list) => 'الخدمة المطلوبة؟\n' + list.map((s, i) => `${i + 1} ${s.name} — ${s.price} ج`).join('\n')
    },
    {
      id: 'resource', type: 'choose', storeAs: 'resourceId',
      options: (ctx) => profile.resources.filter((r) => r.services.includes(ctx.session.draft.serviceId)),
      prompt: (ctx, list) => 'تحب مع مين؟\n' + list.map((r, i) => `${i + 1} ${r.name} — ${r.subtitle}`).join('\n')
    },
    {
      id: 'day', type: 'day', storeAs: 'dayKey',
      resources: (ctx) => [ctx.session.draft.resourceId],
      prompt: (ctx, days) => 'أقرب أيام متاحة:\n' + days.map((d, i) => `${i + 1} ${d.label} — ${d.free} مواعيد`).join('\n') + '\n\nاكتب رقم اليوم.'
    },
    {
      id: 'slot', type: 'slot', storeAs: 'startMin',
      resources: (ctx) => [ctx.session.draft.resourceId],
      prompt: (ctx, slots) => `مواعيد ${core.dateLabel(ctx.session.draft.dayKey)}:\n` + slots.slice(0, 10).map((s, i) => `${i + 1} ${s.label}`).join('\n') + '\n\nاكتب رقم الميعاد.'
    },
    {
      id: 'name', type: 'text', storeAs: 'name',
      prompt: () => 'الاسم؟',
      validate: (t) => t.length >= 3 ? { ok: true, value: t } : { ok: false, message: 'اكتب الاسم من فضلك.' }
    },
    {
      id: 'phone', type: 'text', storeAs: 'phone',
      prompt: () => 'رقم الموبايل؟ (11 رقم)',
      validate: (t) => {
        const d = t.replace(/[^\d]/g, '');
        return d.length >= 10 ? { ok: true, value: d } : { ok: false, message: 'الرقم مش مكتمل.' };
      }
    },
    {
      id: 'contract', type: 'choose', storeAs: 'contractId', optional: true,
      when: () => profile.catalogs.contracts.length > 0,
      options: () => [{ id: '', name: 'لا' }].concat(profile.catalogs.contracts),
      prompt: (ctx, list) => 'عندك باقة أو تعاقد؟\n' + list.map((c, i) => `${i + 1} ${c.name}${c.discount ? ' — خصم ' + c.discount + '%' : ''}`).join('\n')
    },
    { id: 'confirm', type: 'confirm', prompt: (ctx) => T.summary(ctx) }
  ]
};

module.exports = profile;

  modules['salon'] = module.exports;
})();

/* ---------- بروفايل: gym ---------- */
(function () {
  var module = { exports: {} };
  var exports = module.exports;
  var require = function () { return modules.core; };
/* ملف تعريف: جيم / كلاس — الشكل ٢ (مقعد في فترة بسعة)
   اللي بيتحجز هنا «مقاعد» في جلسة ليها وقت وسعة، مش خانة لمورد واحد. */
'use strict';

const core = require('../core/core.js');

const profile = {
  id: 'gym',
  label: 'جيم / كلاس',

  business: {
    code: 'GY',
    name: 'جيم بلس',
    kind: 'gym',
    address: '٢٢ شارع بورسعيد، سموحة، الإسكندرية',
    mapUrl: 'https://maps.google.com/?q=31.2156,29.9553',
    phone: '03-600-0000',
    closedDays: [],
    reminderHours: 3,
    leadMinutes: 30,
    slotStepMinutes: 60,
    assumePM: true,
    maxSeats: 6
  },

  /* إعدادات التسعير: الدمج والحد الأقصى — بتتعدل من اللوحة */
  pricing: { combine: false, cap: null },
  policy: {
    deposit: { mode: 'fixed', value: 30 },
    collect: 'clinic',
    freeCancelHours: 6,
    lateCancel: { mode: 'fee', value: 20 },
    rescheduleCountsAsNew: true
  },

  /* القاعات كموردين (عشان التعارض على القاعة) */
  resources: [
    { id: 'hall1', name: 'قاعة ١', subtitle: 'قاعة رئيسية', days: [], start: '17:00', end: '22:00', slotMinutes: 60 },
    { id: 'hall2', name: 'قاعة ٢', subtitle: 'قاعة سبينينج', days: [], start: '18:00', end: '22:00', slotMinutes: 60 }
  ],

  /* الجلسات: اسم + قاعة + أيام + من/إلى + سعة */
  sessions: [
    { id: 'yoga', name: 'يوجا', resourceId: 'hall1', days: [0, 2, 4], start: '18:00', end: '19:00', capacity: 12 },
    { id: 'crossfit', name: 'كروس فيت', resourceId: 'hall1', days: [0, 2, 4], start: '19:00', end: '20:00', capacity: 10 },
    { id: 'spin', name: 'سبينينج', resourceId: 'hall2', days: [1, 3, 6], start: '20:00', end: '21:00', capacity: 8 },
    { id: 'zumba', name: 'زومبا', resourceId: 'hall2', days: [0, 4], start: '19:00', end: '20:00', capacity: 15 }
  ],

  catalogs: {
    services: [{ id: 'seat', name: 'مقعد في حصة', price: 60 }],
    contracts: [{ id: 'member', name: 'عضو نادي (خصم ٢٥٪)', discount: 25, appliesTo: ['seat'] }]
  }
};

const T = {
  menuOptions: [{ key: '1', label: 'حجز حصة' }, { key: '2', label: 'حجزي' }, { key: '3', label: 'الأسعار' }, { key: '4', label: 'العنوان' }],
  menu: (p) => `أهلاً بيك في ${p.business.name}\n\n1 حجز حصة\n2 حجزي\n3 الأسعار والمواعيد\n4 العنوان\n\nاكتب رقم الاختيار`,
  didntUnderstand: () => 'ممكن تختار رقم من القائمة.',
  notInMenu: () => 'الرقم ده مش في القائمة. اكتب 0 للقائمة.',
  noDays: () => 'مفيش حصص فاضية الأيام الجاية. اكتب 0 للقائمة.',
  noSessions: (p, dayKey) => `مفيش حصص فاضية يوم ${core.dateLabel(dayKey)}. اختار يوم تاني.`,
  dayFull: (p, dayKey) => `يوم ${core.dateLabel(dayKey)} اتملى. اختار يوم تاني.`,
  sessionFull: (p, remaining) => `الحصة اتملت${remaining ? ' (فاضل ' + remaining + ' مقعد بس)' : ''}. اختار حصة تانية أو عدد أقل.`,
  slotTaken: () => 'آسف، الحجز مش متاح دلوقتي. اكتب 1 تحجز من جديد.',
  confirmYes: 'تأكيد الحجز',
  confirmNo: 'إلغاء',
  reminderOptions: [{ key: '1', label: 'جاي' }, { key: '2', label: 'تأجيل' }, { key: '3', label: 'إلغاء' }],
  reminderPrompt: () => 'اكتب 1 جاي، 2 تأجيل، 3 إلغاء.',
  reminder: (b, p) => `تذكير بحصتك\n${b.name} — ${(p.sessions.find((s) => s.id === b.sessionId) || {}).name} — ${b.seats} مقعد\n${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}\n\n1 أيوه جاي\n2 عايز أأجل\n3 إلغاء`,
  bookingLine: (b, p) => `${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)} — ${(p.sessions.find((s) => s.id === b.sessionId) || {}).name} (${b.seats} مقعد) [${b.id}]`,
  manageList: (p, list) => `دي حجوزاتك:\n${list.map((x, i) => `${i + 1} ${x.name}`).join('\n')}\n\nاكتب رقم الحجز.`,
  manageEmpty: () => 'مفيش حجوزات جاية على الرقم ده.',
  manageAction: () => 'تحب تعمل إيه؟\n1 تأجيل\n2 إلغاء\n3 رجوع للقائمة',
  confirmCancel: (p, b) => `متأكد إنك عايز تلغي ${b.seats} مقعد في ${(p.sessions.find((s) => s.id === b.sessionId) || {}).name}؟\n1 أيوه الغيه\n2 لا رجوع`,
  reschedulePrompt: (p, days) => 'تأجله لإمتى؟\n' + days.map((d, i) => `${i + 1} ${d.label} — ${d.free} حصص`).join('\n'),
  slotPrompt: (p, slots) => 'الحصص المتاحة:\n' + slots.slice(0, 10).map((s, i) => `${i + 1} ${s.label}`).join('\n') + '\n\nاكتب رقم الحصة.',
  summary: (ctx) => {
    const d = ctx.session.draft;
    const p = ctx.profile;
    const tpl = p.sessions.find((s) => s.id === d.sessionId) || {};
    const pr = core.priceFor(p, d);
    const total = pr.unknown ? null : pr.final * d.seats;
    return ['راجع الحجز:', `الاسم: ${d.name}`, `الموبايل: ${d.phone}`,
      `الحصة: ${tpl.name} — ${core.dateLabel(d.dayKey)} ${core.timeLabel(d.sessionStartMin)}`,
      `عدد المقاعد: ${d.seats}`,
      total != null ? `الإجمالي: ${total} ج${pr.discount ? ` (خصم ${pr.contractName} ${pr.discount}%)` : ''}` : 'السعر: على حسب الحصة',
      '', '1 تأكيد الحجز', '2 إلغاء'].join('\n');
  },
  booked: (b, p) => {
    const tpl = p.sessions.find((s) => s.id === b.sessionId) || {};
    const left = core.sessionsFor({ bookings: [] }, p, b.dayKey).find((x) => x.sessionId === b.sessionId);
    return `تم الحجز\nرقم الحجز: ${b.id}\n\n${b.name} — ${b.seats} مقعد\n${tpl.name} — ${core.dateLabel(b.dayKey)} ${core.timeLabel(b.startMin)}` +
      (b.price != null ? `\nالإجمالي: ${b.price} ج` : '') +
      `\n\nهبعتلك تذكير قبل الحصة بـ${p.business.reminderHours} ساعات. للتعديل أو الإلغاء اكتب 2.`;
  },
  confirmed: (b) => `تمام، مؤكد. هستناك.\n${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}`,
  cancelled: (b) => `تم إلغاء الحجز ${b.id}، والمقاعد رجعت للحصة. لو حبيت تحجز تاني اكتب 1.`,
  rescheduled: (b) => `تم التأجيل\nرقم الحجز زي ما هو: ${b.id}\nالميعاد الجديد: ${core.dateLabel(b.dayKey)} — ${core.timeLabel(b.startMin)}`,
  prices: (p) => `الحصص:\n${p.sessions.map((s, i) => `${i + 1} ${s.name} — ${s.days.map((d) => core.WEEKDAYS[d]).join(' و ')} — ${core.timeLabel(core.timeToMin(s.start))} (${s.capacity} مقعد)`).join('\n')}\n\nالمقعد ${p.catalogs.services[0].price} ج، وعضو النادي عليه خصم ٢٥٪.`,
  address: (p) => `العنوان: ${p.business.address}\nالخريطة: ${p.business.mapUrl}\nالتليفون: ${p.business.phone}`
};

profile.texts = T;

profile.shortcuts = [
  { match: /^(سعر|اسعار|الاسعار|مواعيد|المواعيد|حصص)$/, reply: T.prices },
  { match: /^(عنوان|فين|الموقع|لوكيشن|خريطة)$/, reply: T.address }
];

profile.menu = [
  { label: 'حجز حصة', run: (ctx) => { ctx.session.where = 'book'; ctx.session.flow = { id: 'book', idx: 0 }; ctx.session.draft = {}; } },
  {
    label: 'حجزي',
    run: (ctx) => {
      const mine = core.upcomingFor(ctx.state, ctx.chatId, ctx.now);
      if (!mine.length) { ctx.say(T.manageEmpty(), T.menuOptions); return; }
      ctx.session.where = 'manage';
      ctx.session.draft = { list: mine.map((b) => b.id) };
      ctx.session.flow = { id: 'manage', idx: 0 };
    }
  },
  { label: 'الأسعار', run: (ctx) => ctx.say(T.prices(profile), null) },
  { label: 'العنوان', run: (ctx) => ctx.say(T.address(profile), null) }
];

profile.flow = {
  book: [
    {
      id: 'class', type: 'choose', storeAs: 'sessionId',
      options: () => profile.sessions.map((s) => ({ id: s.id, name: s.name })),
      onPick: (ctx) => { ctx.session.draft.serviceId = profile.catalogs.services[0].id; },
      prompt: (ctx, list) => 'تحب تحجز أنهي حصة؟\n' + list.map((s, i) => `${i + 1} ${s.name}`).join('\n')
    },
    {
      id: 'day', type: 'day', mode: 'sessions', storeAs: 'dayKey',
      prompt: (ctx, days) => 'أقرب أيام متاحة:\n' + days.map((d, i) => `${i + 1} ${d.label} — ${d.free} حصص`).join('\n') + '\n\nاكتب رقم اليوم.'
    },
    {
      id: 'session', type: 'session', storeAs: 'sessionId', dayFrom: 'dayKey',
      filter: (x, ctx) => x.sessionId === ctx.session.draft.sessionId,
      prompt: (ctx, list) => `حصص ${core.dateLabel(ctx.session.draft.dayKey)}:\n` + list.map((s, i) => `${i + 1} ${s.label} — ${s.name} (${s.remaining} مقعد فاضي)`).join('\n') + '\n\nاكتب رقم الحصة.'
    },
    {
      id: 'seats', type: 'text', storeAs: 'seats',
      prompt: () => `كام مقعد؟ (من 1 لـ ${profile.business.maxSeats})`,
      validate: (t) => {
        const n = parseInt(core.AR_DIGITS(t), 10);
        return n >= 1 && n <= profile.business.maxSeats ? { ok: true, value: n } : { ok: false, message: `اكتب عدد مقاعد من 1 لـ ${profile.business.maxSeats}.` };
      }
    },
    {
      id: 'name', type: 'text', storeAs: 'name',
      prompt: () => 'الاسم؟',
      validate: (t) => t.length >= 3 ? { ok: true, value: t } : { ok: false, message: 'اكتب الاسم من فضلك.' }
    },
    {
      id: 'phone', type: 'text', storeAs: 'phone',
      prompt: () => 'رقم الموبايل؟ (11 رقم)',
      validate: (t) => {
        const d = t.replace(/[^\d]/g, '');
        return d.length >= 10 ? { ok: true, value: d } : { ok: false, message: 'الرقم مش مكتمل.' };
      }
    },
    {
      id: 'contract', type: 'choose', storeAs: 'contractId', optional: true,
      when: () => profile.catalogs.contracts.length > 0,
      options: () => [{ id: '', name: 'لا' }].concat(profile.catalogs.contracts),
      prompt: (ctx, list) => 'عضو نادي؟\n' + list.map((c, i) => `${i + 1} ${c.name}`).join('\n')
    },
    { id: 'confirm', type: 'confirm', prompt: (ctx) => T.summary(ctx) }
  ]
};

module.exports = profile;

  modules['gym'] = module.exports;
})();

  window.BookingCore = modules.core;
  window.BookingProfiles = { salon: modules['salon'], gym: modules['gym'] };
})();
