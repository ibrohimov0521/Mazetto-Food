# Telegram buyurtmalari

Botning shaxsiy suhbatida klaviaturadagi «Chatda buyurtma» tugmasi interaktiv kartani xabarning o‘zida ochadi. `/start` ham kartani yuboradi. «Matnli menyu» orqali botning oddiy menyusini ochish mumkin. «Taomlar» bo‘limida variant, qo‘shimcha va miqdor tanlanadi. «Savat» ichida mahsulot miqdorini o‘zgartirish yoki mahsulotni o‘chirish mumkin. Filialdan olib ketish, saqlangan manzilga yetkazish yoki «Hozirgi joylashuv» varianti bor. Joylashuv tanlanganda Telegram bot chatida ruxsat so‘raydi va buyurtma o‘sha yerda davom etadi. Buyurtma tasdiqlanishidan oldin yakuniy summa ko‘rsatiladi. «Buyurtmalar» bo‘limida raqam va joriy holat chiqadi.

To‘liq Mini App katta katalog va yangi yetkazish manzilini kiritish uchun ishlatiladi. U yerdan ham buyurtma berish va holatini ko‘rish mumkin. Telegram’i bog‘lanmagan mijoz telefonini Telegram tugmasi orqali ulaydi. Widget, Mini App va bot chatida mijoz va Telegram savati bir xil. Botdagi «Mini App · To‘liq menyu» tugmasi Telegram tasdiqlagan hisob bilan kiradi. Telegram Mini App’ni sayt bosh sahifasidan ochsa ham, Telegram tasdiqlovini saqlagan holda `/telegram`ga o‘tadi. Oddiy brauzerda ochilgan veb-sayt alohida sessiyadan foydalanadi.

## Sozlash va qabul qilish

1. Backend va customer-web bir reliz orqali yangilanadi. Sinov muhiti uchun backendda alohida mijoz boti, tasdiqlangan HTTPS restoran domenidagi `/telegram` manzili (`TELEGRAM_MINI_APP_URL`) va test bot manzili (`TELEGRAM_CUSTOMER_BOT_URL`) ishlatiladi. Mazetto production boti uchun standart manzil `https://mazettofood.uz/telegram`. Restoranda `TELEGRAM_ORDERS` yoqilgan bo‘lishi kerak.
2. Mijoz botining webhookidagi mavjud turdagi yangilanishlarni saqlang va `widget_query` ni qo‘shing. Agent webhookni ro‘yxatga olganda mijoz botiga bu yangilanishni qo‘shadi. Webhook manzili va xavfsizlik kaliti chiqarmasdan `getWebhookInfo` orqali yangi tur kelishini tekshiring.
3. Android, iOS va Desktop’da tezkor menyuni oching. Bir taomga variant va qo‘shimcha tanlang. Filialdan olib ketish, saqlangan manzilga yetkazish, Widget va chat orqali joylashuv ulashish, Mini App’da joylashuv ruxsatini berish va rad etish, savat miqdorini o‘zgartirish va qatorni o‘chirish hamda buyurtma holatini yangilashni tekshiring. Real buyurtma sinovi alohida test bazasida bajariladi.
4. POS’da `TELEGRAM` manbali bitta buyurtma paydo bo‘lishini, tasdiqlash qayta bosilganda buyurtma takrorlanmasligini va POS holati o‘zgarsa bot kartasida yangilanishini tekshiring.

Faqat HTML kartani o‘chirish uchun `TELEGRAM_MENU_WIDGET_ENABLED=false` belgilang. Interaktiv menyuni o‘chirish uchun backend sozlamasida `TELEGRAM_MINI_APP_URL=` ni aniq bo‘sh qiymat qilib belgilang.
