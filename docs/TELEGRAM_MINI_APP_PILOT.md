# Telegram menyusi sinovi

Mazetto mijoz botining shaxsiy suhbatida `/miniapp` tezkor kartani va to‘liq menyu tugmasini ochadi. Telegram kartasida tanlovlar serverga yuborilmasdan boshqariladi. Savatga qo‘shilganda backend tanlovni va narx versiyasini katalog bilan tekshiradi.

Mini App mavjud Telegram hisobiga bog‘langan mijozni aniqlaydi. Telefon bog‘lanmagan bo‘lsa, mijoz botdagi `/start` orqali odatdagidek telefonini yuborishi mumkin. Chat va Mini App bitta Telegram savatidan foydalanadi. Savatdagi tugma buyurtmani botda davom ettiradi, u yerda filial, manzil va to‘lov tasdiqlanadi.

## Staging

1. Backend, customer-web va mijoz Telegram agentini bir commitdan sinov muhitiga chiqaring. Staging bazasi, alohida mijoz test boti va tekshirilgan HTTPS restoran domenidan foydalaning. Staging bazasida bitta faol restoran va shu restoranda `TELEGRAM_ORDERS` kerak.
2. Backendga `TELEGRAM_MINI_APP_URL` sifatida sinov customer-web manzilining `/telegram` sahifasini va `TELEGRAM_CUSTOMER_BOT_URL` sifatida test botning `https://t.me/...` manzilini bering. HTML kartani yoqish uchun backendda `TELEGRAM_MENU_WIDGET_ENABLED=true` qo‘ying. Bu pilot uchun production sozlamalarini o‘zgartirish shart emas.
3. Mijoz botini odatiy webhook sozlash bosqichi bilan ulang. Agent `widget_query` yangilanishini faqat mijoz boti uchun ro‘yxatga oladi. `allowed_updates` da ushbu qiymat borligini webhook holatidan tekshiring.
4. Android, iOS va Desktop’da `/miniapp` ni yuboring. Variant, qo‘shimcha va miqdorni tanlang. Savatga qo‘shing va Mini App’da aynan shu qatorni ko‘ring. Mini App’dan yana bitta taom qo‘shing va botdagi savatga qayting. Telegram kartasi chiqmasa, pastdagi Mini App tugmasi yoki `/menu` yo‘li ishlashini tekshiring.
5. Bog‘lanmagan hisobda savatga yozilmasligini, telefon bog‘langach avvalgi mijoz hisobi saqlanishini va ikki marta yuborilgan bitta savat amali takrorlanmasligini tekshiring. Botda buyurtmani yakunlab, staging POS’da `TELEGRAM` manbali bitta buyurtma paydo bo‘lishini tekshiring.

Widget’ni o‘chirish uchun `TELEGRAM_MENU_WIDGET_ENABLED=false` belgilang. Pilotni to‘liq o‘chirish uchun `TELEGRAM_MINI_APP_URL` qiymatini olib tashlang. Mini App faqat Telegram bergan imzolangan joriy ma’lumotlar bilan ochiladi.
