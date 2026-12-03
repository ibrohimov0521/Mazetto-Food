# Telegram buyurtmalari

Botning shaxsiy suhbatida `/start` va «Menyu» tugmasi tezkor kartani chiqaradi. «Taomlar» bo‘limida variant, qo‘shimcha va miqdor tanlanadi. «Savat» ichida filialdan olib ketish yoki saqlangan manzilga yetkazish tanlanadi. Buyurtma tasdiqlanishidan oldin yakuniy summa ko‘rsatiladi. «Buyurtmalar» bo‘limida raqam va joriy holat chiqadi.

To‘liq Mini App katta katalog va yangi yetkazish manzilini kiritish uchun ishlatiladi. U yerdan ham buyurtma berish va holatini ko‘rish mumkin. Telegram’i bog‘lanmagan mijoz telefonini Telegram tugmasi orqali ulaydi. Ikkala interfeysda mijoz va Telegram savati bir xil.

## Sozlash va qabul qilish

1. Backend va customer-web bir reliz orqali yangilanadi. Sinov muhiti uchun backendda alohida mijoz boti, tasdiqlangan HTTPS restoran domenidagi `/telegram` manzili (`TELEGRAM_MINI_APP_URL`) va test bot manzili (`TELEGRAM_CUSTOMER_BOT_URL`) ishlatiladi. Mazetto production boti uchun standart manzil `https://mazettofood.uz/telegram`. Restoranda `TELEGRAM_ORDERS` yoqilgan bo‘lishi kerak.
2. Mijoz botining webhookidagi mavjud turdagi yangilanishlarni saqlang va `widget_query` ni qo‘shing. Agent webhookni ro‘yxatga olganda mijoz botiga bu yangilanishni qo‘shadi. Webhook manzili va xavfsizlik kaliti chiqarmasdan `getWebhookInfo` orqali yangi tur kelishini tekshiring.
3. Android, iOS va Desktop’da tezkor menyuni oching. Bir taomga variant va qo‘shimcha tanlang. Filialdan olib ketish, saqlangan manzilga yetkazish, Mini App’da yangi manzil kiritish va buyurtma holatini yangilashni tekshiring. Real buyurtma sinovi alohida test bazasida bajariladi.
4. POS’da `TELEGRAM` manbali bitta buyurtma paydo bo‘lishini, tasdiqlash qayta bosilganda buyurtma takrorlanmasligini va POS holati o‘zgarsa bot kartasida yangilanishini tekshiring.

Faqat HTML kartani o‘chirish uchun `TELEGRAM_MENU_WIDGET_ENABLED=false` belgilang. Interaktiv menyuni o‘chirish uchun backend sozlamasida `TELEGRAM_MINI_APP_URL=` ni aniq bo‘sh qiymat qilib belgilang.
