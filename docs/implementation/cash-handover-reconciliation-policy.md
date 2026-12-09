# Naqd pul topshiruvi: sanash va tafovutni tekshirish

**Holat:** alohida sinovdan o'tgan hisoblash va ish oqimi taklifi; amaldagi
`CashTransfer` endpointlari va kassa daftari o'zgarmagan. 0.1.130 reliziga
kiritilmaydi. Hisob natijalari pul yozuvi, to'lov yoki xodimdan ushlab qolish
buyrug'i emas.

## Hisoblash qoidasi

`declaredMinor` — jo'natuvchi e'lon qilgan naqd; `physicalReceivedMinor` —
qabul qiluvchi sanagan haqiqiy naqd. **Farq = sanalgan − e'lon qilingan.**
Hisoblash valyutasi UZS. Funksiya manfiy, kasr, cheksiz, aniq ifodalanmaydigan
qiymatlarni va boshqa valyutalarni qabul qilmaydi. E'lon qilingan summa musbat,
haqiqatan hech narsa topilmagan sanash natijasi esa nol bo'lishi mumkin.

| E'lon qilingan (so'm) | Sanalgan (so'm) | Mos kelgan qism | Kamomad tekshiruvda | Sababi noma'lum ortiqcha |
|---:|---:|---:|---:|---:|
| 1 000 000 | 980 000 | 980 000 | 20 000 | 0 |
| 1 000 000 | 1 015 000 | 1 000 000 | 0 | 15 000 |
| 1 000 000 | 1 000 000 | 1 000 000 | 0 | 0 |

Jadval so'mda; hisob funksiyasining parametrlari butun kichik birlikda
(1 so'm = 100 tiyin). Kelajakdagi API o'nlik summani aniq aylantirishi,
bazadagi Decimal(12,2) sig'imini ham tekshirishi kerak; `parseFloat` yoki
xato yaxlitlashga suyanilmaydi.

Ikki tekshiruv tengligi:

- E'lon qilingan = mos kelgan + kamomad.
- Sanalgan = mos kelgan + sababi noma'lum ortiqcha.

Masalan, 1 015 000 jismoniy kassada bor degani; 15 000 manbasi hali aniqlanmagan
qism, yangi savdo emas. Jami sanalgan naqdni faqat mos kelgan qism bilan
almashtirib bo'lmaydi. Kamomad dastlab tekshiriladigan tafovut, xodim qarzi emas.

## Ekran va holatlar

1. **Topshiruvchi** miqdorni belgilaydi. O'zini qabul qiluvchi sifatida
   tanlay olmaydi. Hali kassa yozuvi chiqarilmagan taklif: `AWAITING_RECEIVER_COUNT`.
2. **Tanlangan qabul qiluvchi** avval sanaydi, imkon bo'lsa e'lon qilingan
   summani ko'rmasdan kiritadi. Tasdiqlash oynasi e'lon qilingan, sanalgan va
   farqni aniq ajratadi. Nol natija ham alohida tasdiqlanadi.
3. **Farq yo'q:** `MATCH_RECORDED` — mos sanash qayd etildi. Bu taklif uchun
   yakuniy holat; pul o'tkazmasi tasdiqlandi deb ko'rsatilmaydi.
4. **Farq bor:** `AWAITING_MANAGER_REVIEW` — holat `Kamomad` yoki
   `Ortiqcha`, summa rangga yolg'iz tayanmasdan matnda ko'rsatiladi.
   Jo'natuvchi ham, qabul qiluvchi ham o'z tafovutini menejer sifatida
   yopa olmaydi. Xolis vakolatli menejer sabab yozib qayta sanashni
   so'rashi yoki tekshiruvni qayd etishi mumkin.
5. **Qayta sanash:** `AWAITING_RECEIVER_RECOUNT`. Dastlabki sanash
   tarixda qoladi. Qayta sanashda farq yo'qolsa ham xolis menejer oldingi
   tafovut qanday topilganini qayd etadi.
6. **Tekshiruv qayd etildi:** `VARIANCE_REVIEW_RECORDED`. Bu taklif
   tarixining yakuniy holati. Tafovutning qaysi kassaga yoki boshqa
   hisobraqamga yozilishi alohida vakolatli moliyaviy qaror bo'lib qoladi.

Bir xil yuborish ikki marta bosilganda holat o'zgarmaydi; tarmoq uzilib qolsa
`Sinxronlash kutilmoqda` ko'rinadi, `Pul topshirildi` emas. Bir xil kalit bilan
boshqa summa yuborilsa aniq konflikt ko'rsatiladi. Qayta sanash yangi, ayon
harakat bo'lishi kerak; avtomatik retry emas.

## Ishga ulashdan oldingi chiqarish shartlari

- Server autentifikatsiyadan aniqlagan xodim/rol, ikkala smena va filial/tenant
  cheklovi saqlanadi; klient yuborgan xodim yoki menejer roli dalil emas.
  Menejerning vakolati o'sha filial/tenant bo'yicha alohida tekshiriladi.
- Qo'shimcha migratsiya taklif tarixini alohida yaratadi. Amaldagi o'tkazmalar
  va pul yozuvlari yangidan yozilmaydi; eski yozuvda sanash yo'q bo'lsa
  noldan yoki hisobdagi summadan uydirilmaydi.
- Unikal kalit `(tenant, transfer, actor, intent)`. O'zgarmagan jo'natuvchi
  yoki qabul qiluvchi so'rovi avvalgi natijani qaytaradi; kalitga boshqa
  mazmun kelganda konflikt. Holat tekshiruvi va yangi dalil yozuvi bitta
  tranzaksiyada; parallel qabul, oflayn retry, yopilayotgan smena, noto'g'ri
  kassir/filial, va qayta sanash alohida tekshiriladi. Pure modul o'zi
  tranzaksiya, server identifikatori yoki huquq bermaydi.
- Dalil tarixi append-only: miqdor, valyuta, aktor, vaqt, sabab va request
  identifikatori saqlanadi. Menejer yozuvi sanalgan miqdorni o'zgartirmaydi.
- Pul daftariga yozish keyingi, alohida kelishilgan integratsiya: manba
  smenasidagi mavjud chiqimni ikki marta yozmaslik; jismoniy qabul qilingan
  pul, aniq manbali qism va aniqlanmagan qoldiqni alohida tutish; umumiy
  savdoda daromad sifatida ikki marta sanamaslik. Ish haqidan avtomatik ushlab
  qolish, avtomatik undirish yoki tarixiy smenani qayta yozish yo'q.
- Yopilayotgan smenada yechilmagan kelayotgan/ketayotgan pul bloklanadi
  yoki vakolatli menejer orqali eskalatsiya qilinadi; qaysi holat biznes
  qoidasi sifatida kelishilgachgina serverga ulanadi.
- Qabul mezoni: haqiqiy SQL tranzaksiyasi bilan ikki xodimning alohida
  retrylari, kassa/kur'er/oshxona filial holati, administrator dalil tarixi,
  aniq summalar va terminal holatlarda takroriy yozuvlar yo'qligi; qo'shimcha
  ravishda real sahifada mobil va Windows sinovi. Hozirgi unit testlar bu
  kelajakdagi integratsiya o'rnini bosmaydi.

## 0.2.0-beta.1: smena yopilishi uchun dastlabki integratsiya

Oddiy smena yopilishida server mavjud kassa snapshotidan kutilgan summani
qayta hisoblaydi. Farq bo'lsa, smena yopilishi va yagona mavjud closing
yozuvi bilan bir tranzaksiyada tenantga bog'langan
SHIFT_CASH_VARIANCE_RECORDED audit yozuvi hosil bo'ladi. Kutilgan va sanalgan
summa, imzoli farq, turi, aktor va izoh saqlanadi. Audit savdo deb
hisoblanmaydi va xodimdan pul undirmaydi.

Yangilangan kassir oynasida ko'rinadigan farq uchun izoh kerak. Eski
klientlarning yopish so'rovlari mosligi uchun server varians izohini
ixtiyoriy qabul qiladi; izoh yo'q bo'lsa null saqlanadi. Serverdagi natija
ustuvor: UI ko'rsatgan hisobda farq yo'q bo'lsa ham, haqiqiy tranzaksiyadagi
tafovut yoziladi. Eski yoki aniq mos yopishlarda yangi moliyaviy harakat
qo'shilmaydi. Majburiy yopishning mavjud audit oqimi alohida qoladi.

Bu integratsiya kassir smenasini yopish uchun. Xodimlar o'rtasidagi naqd
topshiruvga haqiqiy sanash, menejer navbati, qayta sanash va mustaqil tasdiq
haligacha ulanmagan. Keyingi bosqich: ushbu dalillarni vakolat nazorati bilan
bazada saqlash, buyurtma tahriri va refund bilan birga haqiqiy PostgreSQL
integratsiya sinovini o'tkazish. Beta oldidan filialda bitta to'liq smena sinovi.

## Dastlabki kassir sanog'i

Yangilangan kassir oynasi qabuldan oldin haqiqiy sanalgan naqdni kiritadi.
Server olgan summani yopiq tranzaksiyada topshiruvning e'lon qilingan
summasi bilan Decimal orqali tenglashtiradi. Faqat mos natija CASH_IN
va CASH_TRANSFER_COUNT_MATCHED audit yozuvini birga chiqaradi. Farqda
topshiruv PENDING qoladi, mavjud chiqim qaytarilmaydi va kassaga pul
yozilmaydi. Mos sanashning aynan bir xil qayta yuborilgan so'rovi yozuvni
takrorlamaydi. Boshqa sanoq eski idempotency kaliti bilan qabul qilinmaydi.

countedAmount eski kassir versiyalari uchun vaqtincha ixtiyoriy.
Yangi kassir oynasi qiymatsiz yubormaydi. Barcha kassirlar uchun serverda
majburiy qilish eski versiyalar almashtirilgach amalga oshiriladi.
Topshirish tafovutini mustaqil rahbar ko'rib chiqishi, qayta sanash
tarixi va hisob-kitobni yakunlash hali ulanishi kerak. Qabul API farqni
hozircha qayd etmaydi: uni yakunlangan topshiruv deb ko'rsatish mumkin emas.

### Beta: qabul qiluvchi sanagan tafovut dalili

Kassir "Tafovutni qayd etish" tugmasidan foydalanadi. Alohida
`POST /cash-register/transfers/:id/count-variance` faqat dalil qayd etadi:
summa mos bo'lsa ham pul o'tkazmasini bajarmaydi. Endpoint naqd operatsiyasi
vakolatini, tenant va filialni, ochiq va biriktirilgan qabul qiluvchi smenani,
hamda jo'natuvchidan boshqa xodim ekanini tekshiradi. Audit satriga e'lon
qilingan va sanalgan summa, imzoli farq, UZS, ikkala smena, aktor va baza vaqti
yoziladi. Bir xil kalit bilan retry eski natijani qaytaradi. Qarama-qarshi
mazmun o'sha kalit bilan yuborilsa rad etiladi.

Dalil kassa kirimi yoki yangi savdo emas. O'tkazma kutilayotgan holatda qolishi
mumkin, shu bilan birga exact qabul odatdagi himoyalangan yo'l orqali ishlaydi.
Keyingi ish: xolis rahbarga filial bo'yicha tarixni ko'rsatish, izohli
qayta sanash so'rovi va alohida tekshiruv qaydi. Bu bosqich rahbar tugmasini
hali jonli tizimda yoqmaydi va qoldiqni moliyaviy hisobga o'tkazmaydi.

### Beta: filial rahbari tekshiruvi

Admin → Kassa va moliya → Smenalar bo'limida tanlangan filial uchun oxirgi
30 ta sanoq dalili ko'rinadi. Faqat smenalarni ko'rish va kassa topshiruvini
boshqarish vakolatlari birga berilgan aktor ishlata oladi. Topshiruvchi,
joriy yoki dalildagi qabul qiluvchi (xodim yoki akkaunt bo'yicha) o'sha dalilni
tekshira olmaydi. Boshqa filialga tegishli dalil ochilmaydi.

Rahbar sabab bilan qayta sanashni so'raydi yoki tekshiruv yakunini qayd etadi.
Bir xil takroriy so'rov bir marta yoziladi; qarama-qarshi nusxa konflikt
qaytaradi. Biriktirilgan kassir so'nggi qayta sanash talabini kutilayotgan
pul topshiruvlari ro'yxatida ko'radi. Qaror, sabab, aktor va vaqt auditga
alohida yoziladi: asl sanoq, pul daftari, transfer holati va smena yopish
cheklovi o'zgarmaydi. Bu talab kassirga tashqi bildirishnoma yubormaydi.
