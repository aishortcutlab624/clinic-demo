/* إعدادات المطعم (بيانات تجريبية) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.RestaurantConfig = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    demo: true,
    restaurant: {
      code: 'NK',
      name: 'مطعم النخيل',
      demoNote: 'بيانات تجريبية',
      address: '٤٥ طريق الجيش، سيدي جابر، الإسكندرية (عنوان تجريبي)',
      mapUrl: 'https://maps.google.com/?q=31.2196,29.9438',
      phone: '03-500-0000 (رقم تجريبي)',
      openTime: '13:00',
      closeTime: '23:30',
      slotMinutes: 30,
      maxParty: 12,
      reminderHours: 3,
      closedDays: []
    },
    tables: [
      { id: 'T1', name: 'ترابيزة ١', seats: 2 },
      { id: 'T2', name: 'ترابيزة ٢', seats: 2 },
      { id: 'T3', name: 'ترابيزة ٣', seats: 4 },
      { id: 'T4', name: 'ترابيزة ٤', seats: 4 },
      { id: 'T5', name: 'ترابيزة ٥', seats: 8 },
      { id: 'T6', name: 'ترابيزة ٦ (تراس)', seats: 6 }
    ],
    menu: [
      { id: 'm1', category: 'مشويات', name: 'كباب لحم', price: 220 },
      { id: 'm2', category: 'مشويات', name: 'شيش طاووق', price: 180 },
      { id: 'm3', category: 'مشويات', name: 'ريش ضاني', price: 320 },
      { id: 'm4', category: 'مقبلات', name: 'طاجن بامية', price: 90 },
      { id: 'm5', category: 'مقبلات', name: 'سلطة بلدي', price: 45 },
      { id: 'm6', category: 'مشروبات', name: 'عصير مانجو', price: 55 },
      { id: 'm7', category: 'حلويات', name: 'أم علي', price: 70 }
    ]
  };
});
