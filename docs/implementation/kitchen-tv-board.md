# Mazetto TV qurilma sozlamalari

1. Android TV yoki Google TV qurilmada Mazetto TV ilovasidan olti xonali ulash kodini oling.
2. Admin panelda **Qurilmalar → Televizorlar** bo‘limidan **Televizor qo‘shish**ni bosib, filialni tanlang va kodni kiriting.
3. Kerakli televizorda **Sozlash**ni oching. Buyurtma manbalari (Kassa, Web sayt, Telegram), ekranda ko‘rinadigan turlar (Zal, Olib ketish, Yetkazib berish) va tayyor bo‘lganda ovozda aytiladigan turlar shu televizor uchun alohida saqlanadi.

Ovoz faqat ekranda ko‘rinadigan va ovoz uchun belgilangan tayyor buyurtmalarga beriladi. Yangilangan TV ilovasi tanlab aytishni biladi. Eski APK turlarni farqlay olmaydi: aralash tanlovda noto‘g‘ri e’lon chiqmasligi uchun unda ovoz o‘chadi, ekran ishlashda davom etadi. Ovoz sozlamasini o‘zgartirish avvaldan tayyor buyurtmalarni qayta ayttirmaydi.

Ko‘chirishda avvalgi manba tanlovi mavjud televizorlarga bir marta nusxalanadi. Ilgari ekranda bo‘lmagan Yetkazib berish turi o‘z-o‘zidan yoqilmaydi. Filial va ovozni umumiy yoqish/o‘chirish holati o‘zgarmaydi. Eski brauzer TV logini va Tizim sozlamalari orqali umumiy tahrirlash ishlatilmaydi.

TV javobida faqat navbat va tayyor buyurtma raqamlari hamda ovoz ruxsati bor; mijozning kontakti, manzili va buyurtma tarkibi yuborilmaydi.

Sinov: alohida PostgreSQL bazasi va lokal backend bilan `apps/backend/scripts/validate-tv-device-api-db.ts`; lokal Chromium bilan `apps/pos-web/test/admin-tv-devices.qa.mjs`. TV APK yangilanishi ilgari tarqatilgan ilova bilan bir xil sertifikat orqali imzolanishi kerak.
