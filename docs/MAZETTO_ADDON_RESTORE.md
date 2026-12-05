# Mazetto Food: qo‘shimchalarni tiklash

[EVOS menyusi](https://evos.uz/uz) 2026-yil 5-dekabrda brauzer yuklagan 13-filial katalogi bo‘yicha tekshirildi. Katalogda 124 ta noyob mahsulot bor. Quyidagi raqamlar EVOS ID’lari.

| EVOS mahsulotlari | Tanlovlar |
| --- | --- |
| Oddiy yoki pishloqli mol va tovuq lavashlari L/M, mol lavashi S (1021, 1068, 1066, 1069, 1093, 1142, 1143, 1144, 1145) | Xalapenyo (1), pishloq (2). Soussiz, pomidorsiz, chipssiz va mayonezsiz variantlari alohida. |
| Achchiq mol va tovuq lavashlari L, pishloqli va pishloqsiz (1067, 1154, 1155, 1156) | Xalapenyo (1), pishloq (2). Oddiy sous o‘rniga achchiq sousni olib tashlash mumkin. |
| Fri S/M/L va jaydari kartoshka (48, 49, 168, 50) | Chili, mayonez, sarimsoqli, pishloqli, ketchup va barbekyu. Har biridan 4 donagacha. |
| Gap yo‘q Combo 1–4 (1008, 829, 830, 831) | Har guruhdan bittadan: Pepsi/Mirinda/7UP/Pepsi Zero, barbekyu/sarimsoqli/ketchup/pishloqli/achchiq sous, fri S/M/L yoki jaydari, naggets 2/4/8 yoki strips S/L. Katta garnir va snek uchun narx farqi bor. |
| Kinder Magic Box 2–3, Family kupon, Oilaviy-foydali 1–2 (1116, 1117, 1166, 840, 841) | Bolalar sharbati bo‘yicha alohida guruh va setga kirgan tarkib. |
| Chizzi kombolari va boshqa qadoqlangan takliflar (1129, 1130, 1135, 1136, 1164, 1165, 1167, 1118, 1075, 1076, 1005, 1049, 1087, 1088, 844, 845, 846, 847) | Katalogdagi guruhlar narxga kirgan tayyor tarkibni ifodalaydi. |
| Qolgan mahsulotlar | Ko‘rinadigan guruh yo‘q. Jumladan shaurma, xot-dog, alohida naggets/strips, salat, ichimlik, Macho, Lavashello va Chizzi fri. |

Lavashdagi go‘sht va tovuq yozuvlarining maksimal soni 0. Masalliqni olib tashlash tanlovlari Mazetto oshxona retseptlari bilan alohida solishtiriladi. Mazetto katalogida Gap yo‘q yoki Kinder Magic Box’ga mos mahsulot yo‘q. Mavjud setlar o‘z tarkibini saqlaydi.

## Mazetto bog‘lanishlari

| Mahsulot | Mazetto kodi | Qo‘shimchalar |
| --- | --- | --- |
| Lavash / Big Lavash | CLASSIC_LAVASH, BIG_LAVASH | Xalapenyo, qo‘shimcha pishloq |
| Lavash Pishloqli / Big Lavash Pishloqli | LAVASH_CHEESE, BIG_LAVASH_CHEESE | Xalapenyo, qo‘shimcha pishloq |
| Achchiq Lavash / Achchiq Big Lavash | LAVASH_SPICY, BIG_LAVASH_SPICY | Xalapenyo, qo‘shimcha pishloq |
| Kurinniy Lavash / Kurinniy Big Lavash | CHICKEN_LAVASH, BIG_CHICKEN_LAVASH | Xalapenyo, qo‘shimcha pishloq |
| Kurinniy Lavash Pishloqli / Kurinniy Big Lavash Pishloqli | CHICKEN_CHEESE_LAVASH, BIG_CHICKEN_LAVASH_CHEESE | Xalapenyo, qo‘shimcha pishloq |
| Achchiq Kurinniy Lavash / Achchiq Kurinniy Big Lavash | CHICKEN_SPICY_LAVASH, BIG_CHICKEN_SPICY_LAVASH | Xalapenyo, qo‘shimcha pishloq |
| Fri 100 va 120 g | FRIES_SMALL, FRIES | Oltita sous |
| Jaydari kartoshka 120 va 150 g | COUNTRY_POTATO_120, COUNTRY_POTATO_150 | Oltita sous |

Tandir lavash, burger, doner, xot-dog, snek, set, ichimlik va boshqa mahsulotlar uchun yangi bog‘lanish yozilmaydi.

| Qo‘shimcha | Narxi | Maksimum | Ikonka |
| --- | ---: | ---: | --- |
| Xalapenyo | 5 000 | 1 | jalapeno.webp |
| Qo‘shimcha pishloq | 5 000 | 2 | extra-cheese.webp |
| Chili sousi | 4 000 | 4 | chili-sauce.webp |
| Mayonez | 4 000 | 4 | mayonnaise.webp |
| Sarimsoqli sous | 4 000 | 4 | garlic-sauce.webp |
| Pishloqli sous | 4 000 | 4 | cheese-sauce.webp |
| Ketchup | 4 000 | 4 | ketchup.webp |
| Barbekyu sousi | 4 000 | 4 | bbq-sauce.webp |

Narxlar so‘mda. Mazetto’dagi xalapenyo va to‘rtta sous narxi saqlandi. Pishloq avvalgi katalog qiymatida. Mayonez va barbekyu narxi 4 000 so‘mdan belgilandi.

## Joriy qilish

1. Izolyatsiyadagi bazada 8 ta katalog yozuvi va 48 ta bog‘lanishni tekshirish.
2. Sayt, Telegram Mini App, admin katalog va kassada ikonka, narx va limitni tekshirish. Desktop UI paketi POS rasmlarini o‘zida olib yuradi. Yangilangach, katalog sinxronlanadi.
3. Kassada ikki pishloq ikki marta qo‘shilishi, limitdan oshgan miqdor rad etilishi va bog‘lanmagan mahsulotda tanlov chiqmasligini tekshirish.
4. Backup, migratsiya va backend/customer-web/pos-web relizi. Zarur bo‘lsa oldingi tasvirlarga qaytish va qo‘shimchalarni admin orqali nofaol qilish.
