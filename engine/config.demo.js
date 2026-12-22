/* إعدادات العيادة (بيانات تجريبية) — كل حاجة في المنتج بتتغير من هنا */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.ClinicConfig = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    demo: true,
    clinic: {
      code: 'NR',
      name: 'عيادة النور للعلاج الطبيعي',
      demoNote: 'بيانات تجريبية',
      address: '١٢ شارع سعد زغلول، محطة الرمل، الإسكندرية (عنوان تجريبي)',
      mapUrl: 'https://maps.google.com/?q=31.2001,29.9187',
      phone: '03-000-0000 (رقم تجريبي)',
      closedDays: [5],            /* الجمعة إجازة */
      reminderHours: 24,
      paymentEnabled: false
    },
    specialties: [
      { id: 'neuro', name: 'تأهيل مخ وأعصاب', desc: 'تنميل، ضعف حركة، تأهيل بعد جلطة' },
      { id: 'ortho', name: 'علاج طبيعي للعظام', desc: 'ألم ضهر، رقبة، مفاصل، ما بعد الكسور' },
      { id: 'sports', name: 'إصابات ملاعب', desc: 'شد عضلي، التواء، تأهيل بعد إصابة' }
    ],
    doctors: [
      { id: 'd1', name: 'د. مريم حسن', specialtyId: 'neuro', days: [6, 1, 3], start: '16:00', end: '20:00', slotMinutes: 30 },
      { id: 'd2', name: 'د. أحمد فؤاد', specialtyId: 'ortho', days: [0, 2, 4], start: '17:00', end: '21:00', slotMinutes: 20 },
      { id: 'd3', name: 'د. سارة منير', specialtyId: 'sports', days: [6, 0, 2], start: '15:00', end: '19:00', slotMinutes: 30 }
    ],
    services: [
      { id: 's1', name: 'كشف أول', price: 200 },
      { id: 's2', name: 'متابعة', price: 100 },
      { id: 's3', name: 'جلسة علاج طبيعي', price: 250 },
      { id: 's4', name: 'تقييم إصابة', price: null }   /* على حسب الفحص */
    ],
    contracts: [
      { id: 'c1', name: 'شركة النيل للتأمين', discount: 20, services: ['s1', 's2', 's3'] },
      { id: 'c2', name: 'نادي سبورتنج', discount: 15, services: ['s3'] }
    ]
  };
});
