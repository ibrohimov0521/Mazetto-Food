# Oshxona TV (0.2.0 sinovi)

- Platformadagi tenant uchun Oshxona paneli va Televizor rejimi yoqilgan bo'lishi kerak.
- Admin → Jamoa → Xodimlar: mavjud TV loginiga tegishli filial va faqat **Oshxona TV** rolini belgilang. Migratsiya rolni qo'shadi, hech bir mavjud hisobni avtomatik o'zgartirmaydi.
- TV brauzerida o'sha login orqali kirish bevosita /kitchen/tv ga o'tadi. Yagona tarkib: Navbatda va Tayyor ustunlari, buyurtma raqamlari. Panel, tugma, tovush, bildirishnoma va o'zgartirish amallari yo'q.
- Admin → Tizim → Sozlamalar → Oshxona TV: zal, Telegramdan tashqari olib ketish, Telegram orqali olib ketish mustaqil. Standart: zal va olib ketish yoqilgan, Telegram o'chiq. Yetkazib berish buyurtmalari hech qachon ko'rinmaydi.
- Faol oshxona chiptasi bor buyurtmalar ko'rsatiladi. Bekor qilingan va topshirilgan buyurtmalar ro'yxatdan chiqadi. Oyna taxminan har to'rt soniyada serverdan yangilanadi; ro'yxat uzun bo'lsa, raqamlar sahifalari avtomatik aylanadi. Aloqa uzilsa, eski raqamlar 30 soniya atrofida yashiriladi.
- API faqat filial TV roliga buyurtma raqamlarini qaytaradi. Mijoz rekvizitlari, narxlar yoki buyurtma tarkibi javobga kirmaydi.
- PostgreSQL sinovi: yangi migratsiyalarni alohida lokal `kitchen_tv_qa` bazaga qo'llab, backend ichida `tsx scripts/validate-kitchen-tv-db.ts` ni ishga tushiring. Brauzer sinovi: `apps/pos-web/test/kitchen-tv-board.qa.mjs`.
