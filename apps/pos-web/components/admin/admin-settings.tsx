"use client";

import { useCallback, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  FormField,
  Icon,
  Modal,
  Skeleton,
  TextInput,
  Toggle,
  useToast,
} from "../admin-ui";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { paymentMethodLabel } from "./people-branch-labels";

type SettingRule =
  | { kind: "int"; min: number; max: number; fallback: number }
  | { kind: "bool"; fallback: boolean }
  | { kind: "csv-enum"; values: string[]; fallback: string }
  | { kind: "string"; fallback: string }
  | { kind: "delivery-tiers"; fallback: string };

type SettingRow = {
  key: string;
  value: string;
  isStored: boolean;
  isPublic: boolean;
  affectsCustomer: boolean;
  rule: SettingRule;
  fallback: string;
};

const SETTING_LABELS: Record<
  string,
  {
    title: string;
    hint: string;
    impact?: string;
    group?: "cashier-payments" | "kitchen-orders" | "order-numbering";
  }
> = {
  customer_code_ttl_minutes: {
    title: "Tasdiqlash kodi muddati",
    hint: "SMS yoki Telegram orqali yuborilgan kod necha daqiqa ishlaydi.",
  },
  customer_code_attempt_limit: {
    title: "Kodni necha marta kiritish mumkin",
    hint: "Shuncha xato urinishdan keyin yangi kod so‘rash kerak.",
  },
  customer_code_request_limit: {
    title: "Nechta kod so‘rash mumkin",
    hint: "Quyidagi vaqt ichida shuncha kod so‘rash mumkin.",
  },
  customer_code_request_window_seconds: {
    title: "Kod so‘rovlari hisoblanadigan vaqt (soniya)",
    hint: "Kod so‘rash soni shu vaqt oralig‘ida hisoblanadi.",
  },
  login_throttle_address_failures: {
    title: "Bir internet manzilidan kirishga urinish",
    hint: "Bir internet manzilidan ayni hisobga nechta xato parol kiritish mumkin.",
  },
  login_throttle_identifier_failures: {
    title: "Bir hisobga kirishga urinish",
    hint: "Bir hisobga nechta xato parol bilan kirish mumkin.",
  },
  login_throttle_window_minutes: {
    title: "Kirish urinishlari hisoblanadigan vaqt (daqiqa)",
    hint: "Xato parol kiritish soni shu vaqt oralig‘ida hisoblanadi.",
  },
  customer_order_attempt_ttl_hours: {
    title: "Yakunlanmagan buyurtmani saqlash vaqti (soat)",
    hint: "Boshlangan, lekin yuborilmagan buyurtma shu muddatdan keyin eskiradi.",
  },
  telegram_checkout_session_ttl_minutes: {
    title: "Telegram buyurtmasini yakunlash vaqti (daqiqa)",
    hint: "Telegram’da buyurtmani rasmiylashtirish uchun beriladigan vaqt.",
  },
  telegram_menu_page_size: {
    title: "Telegram menyusida bir sahifadagi mahsulotlar soni",
    hint: "Telegram bot menyusida bir sahifada nechta mahsulot chiqadi.",
  },
  customer_payment_methods: {
    title: "Onlayn buyurtmalar uchun to‘lov",
    hint: "Sayt va Telegram orqali buyurtma bergan mijoz naqd to‘laydi.",
    impact:
      "Mijoz sayti va Telegram buyurtmalarida faqat naqd to'lov mavjud.",
  },
  cashier_payment_methods: {
    title: "Kassada qabul qilinadigan to'lovlar",
    hint: "Naqd, Karta, Click, Pay me va Tanishlarga alohida yoqiladi. Naqd bo‘lmagan to‘lovni tashqarida tekshirgach kassaga kiriting; u naqd qoldiqqa qo‘shilmaydi.",
    group: "cashier-payments",
  },
  kitchen_pos_orders_enabled: {
    title: "Ichki buyurtmalarni oshxonada ko'rsatish",
    hint: "O'chirilsa, kassa va ofitsiant panelida yaratilgan buyurtmalar oshxona navbati va tarixida ko'rinmaydi. Sayt va Telegram buyurtmalari qoladi. Chop etish sozlamasi o'zgarmaydi: oshxona uchun belgilangan mahsulotlar printerga yuboriladi.",
    group: "kitchen-orders",
  },
  order_display_number_start: {
    title: "Buyurtma raqamining boshlanishi",
    hint: "Har bir buyurtma manbasi va Toshkent kunidagi boshlang'ich raqam. Shu kuni kattaroq raqam ishlatilgan bo'lsa, dublikat bo'lmasligi uchun navbat davom etadi.",
    group: "order-numbering",
  },
  customer_delivery_enabled: {
    title: "Yetkazib berish",
    hint: "Mijoz buyurtma berayotganda yetkazib berishni tanlashi mumkin.",
    impact:
      "O‘chirsangiz, mijozlarga faqat olib ketish qoladi. Yoqsangiz, yetkazib berish imkoniyati filial va xizmat hududi sozlamalariga ko‘ra ko‘rinadi.",
  },
  customer_delivery_tiers: {
    title: "Onlayn yetkazib berish hududlari",
    hint: "Har qatorning radiusigacha narx qo‘llanadi. 0 so‘m — tekin. Oxirgi radius xizmat chegarasi.",
    impact: "Tarif va maksimal radius keyingi onlayn buyurtmalarga qo‘llanadi. Kassir kiritadigan narxga ta’sir qilmaydi.",
  },
  customer_delivery_fee: {
    title: "Yetkazish narxi",
    hint: "Zonalar belgilanmagandagi asosiy tarif. Olib ketishda olinmaydi.",
    impact:
      "Yangi narx mijoz savatida darhol ko'rinadi va keyingi buyurtmalarga qo'llanadi.",
  },
  customer_free_delivery_radius_meters: {
    title: "Tekin yetkazish radiusi",
    hint: "Zonalar belgilanmaganda ishlaydi. Metrda; 0 — tekin zona yo‘q.",
    impact:
      "Radius ichidagi mijozlar yetkazish narxini to'lamaydi. O'zgarish savatda darhol hisoblanadi.",
  },
};

// The zone editor replaces these controls. Keep the stored legacy tariff
// as a backend fallback for tenants that have not configured zones.
const HIDDEN_SETTING_KEYS = new Set([
  "customer_delivery_fee",
  "customer_free_delivery_radius_meters",
  "kitchen_pos_orders_enabled",
  "kitchen_tv_dine_in",
  "kitchen_tv_takeaway",
  "kitchen_tv_telegram",
]);

function settingTitle(key: string): string {
  return SETTING_LABELS[key]?.title ?? key;
}

/**
 * Qiymatni o'qiladigan holga keltiradi — tasdiqlash oynasi va "default"
 * belgisi uchun. Xom `false` yoki `CASH,CARD` admin uchun ma'no tashimaydi.
 */
function describeValue(rule: SettingRule, value: string): string {
  if (rule.kind === "bool") {
    return value === "true" ? "Yoqilgan" : "O'chirilgan";
  }

  if (rule.kind === "csv-enum") {
    const entries = value.split(",").filter(Boolean);

    return entries.length > 0
      ? entries.map(paymentMethodLabel).join(", ")
      : "Bo'sh";
  }

  if (rule.kind === "delivery-tiers") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.every(
        (row) => row && typeof row.maxKm === "number" && typeof row.fee === "number",
      )) {
        return parsed.length
          ? parsed.map(({ maxKm, fee }) =>
              typeof fee === "number" && fee === 0
                ? maxKm + " km gacha: bepul"
                : maxKm + " km gacha: " + Number(fee).toLocaleString("uz-UZ") + " so‘m",
            ).join("; ")
          : "Hududlar belgilanmagan";
      }
    } catch { /* Technical input is not useful in the confirmation. */ }
    return "Hudud qiymati o‘qilmadi";
  }

  return value;
}

type PendingChange = {
  key: string;
  value: string;
  title: string;
  before: string;
  after: string;
  impact: string;
  detail?: string;
};

export function AdminSettings() {
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<PendingChange | null>(null);
  const { showToast } = useToast();

  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource<SettingRow[]>(
    async () => {
      const rows = (await apiFetch<SettingRow[]>("/settings")).filter(
        (row) => !HIDDEN_SETTING_KEYS.has(row.key),
      );
      /*
       * Qoralamalar server qiymati bilan qayta moslanadi: saqlashdan keyin
       * server qiymatni NORMALLASHTIRADI ("TRUE" → "true", takrorlangan
       * to'lov usullari olib tashlanadi) va qoralama eskirgan bo'lib qolardi.
       */
      setDrafts(Object.fromEntries(rows.map((row) => [row.key, row.value])));
      return rows;
    },
    [],
    "Sozlamalarni yuklab bo'lmadi.",
  );

  const rows = data ?? [];

  const save = useCallback(
    async (key: string, value: string) => {
      setSavingKey(key);

      try {
        await apiFetch(`/settings/${key}`, {
          method: "PATCH",
          body: JSON.stringify({ value }),
        });
        showToast("Sozlama saqlandi.", "success");
        setPending(null);
        load();
      } catch (caught) {
        if (caught instanceof SessionExpiredError) {
          return;
        }

        // Backend rad etish sababini aniq aytadi (chegara, noma'lum qiymat) —
        // uni o'z matnimiz bilan almashtirmaymiz.
        showToast(
          caught instanceof Error ? caught.message : "Saqlab bo'lmadi.",
          "danger",
        );
        setPending(null);
        load();
      } finally {
        setSavingKey(null);
      }
    },
    [load, showToast],
  );

  /**
   * Mijozga ko‘rinadi sozlamalar va kassa usulini o'chirish tasdiqlanadi.
   */
  const requestSave = useCallback(
    (row: SettingRow, value: string) => {
      const nextCashierMethods = new Set(
        value.split(",").map((method) => method.trim().toUpperCase()),
      );
      const cashierPaymentOptions =
        row.key === "cashier_payment_methods" && row.rule.kind === "csv-enum"
          ? row.rule.values
          : [];
      const disabledCashierMethods =
        row.key === "cashier_payment_methods" && row.rule.kind === "csv-enum"
          ? row.value
              .split(",")
              .map((method) => method.trim().toUpperCase())
              .filter(
                (method) =>
                  method &&
                  cashierPaymentOptions.includes(method) &&
                  !nextCashierMethods.has(method),
              )
          : [];
      const disablesOfflinePaymentMethod = disabledCashierMethods.length > 0;

      if (!row.affectsCustomer && !disablesOfflinePaymentMethod) {
        void save(row.key, value);
        return;
      }

      setPending({
        key: row.key,
        value,
        title: settingTitle(row.key),
        before: describeValue(row.rule, row.value),
        after: describeValue(row.rule, value),
        ...(disablesOfflinePaymentMethod ? {
          impact: "O‘chiriladigan usullar: " + disabledCashierMethods.map(paymentMethodLabel).join(", ") +
            ". Saqlashdan oldin Windows kassasida kutayotgan amallarni internet orqali yuboring.",
          detail: "Internet uzilganda Windows kassasi naqd savdoni faqat oxirgi olingan sozlamada naqd to‘lov yoqilgan bo‘lsa qabul qiladi. Boshqa qurilmada qilingan o‘zgarish internet qaytgach olinadi. Kutayotgan savdo o‘chirilgan usulga bog‘liq bo‘lsa, usulni qayta yoqib, savdoni qayta yuboring.",
        } : {
          impact: SETTING_LABELS[row.key]?.impact ??
            "Saqlashingiz bilan o‘zgarish mijozlarga ko‘rinadi.",
        }),
      });
    },
    [save],
  );

  const groups = useMemo(
    () => ({
      customer: rows.filter((row) => row.affectsCustomer),
      cashierPayments: rows.filter(
        (row) => SETTING_LABELS[row.key]?.group === "cashier-payments",
      ),
      kitchenOrders: rows.filter(
        (row) => SETTING_LABELS[row.key]?.group === "kitchen-orders",
      ),
      orderNumbers: rows.filter(
        (row) => SETTING_LABELS[row.key]?.group === "order-numbering",
      ),
      internal: rows.filter(
        (row) =>
          !row.affectsCustomer &&
          !["cashier-payments", "kitchen-orders", "order-numbering"].includes(
            SETTING_LABELS[row.key]?.group ?? "",
          ),
      ),
    }),
    [rows],
  );

  // Skelet FAQAT birinchi yuklashda — har saqlashdan keyin butun ekran
  // skeletga aylanib, foydalanuvchi joyini yo'qotardi.
  if (isLoading && !data) {
    return (
      <div aria-busy="true" className="grid gap-4">
        <span className="sr-only">Yuklanmoqda</span>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (error) {
    return <ErrorState message={error} onRetry={load} />;
  }

  return (
    <div className="grid gap-4">
      <Card>
        <CardBody>
          <p className="text-[13px] text-mz-text-muted">
            Saqlagan o‘zgarishingiz darhol kuchga kiradi. Mijozlarga ta’sir qiladigan o‘zgarishlarni avval tasdiqlaysiz.
          </p>
        </CardBody>
      </Card>

      <SettingsGroup
        description="Mijoz buyurtma berayotganda ko‘radigan tanlovlar. O‘zgarishni saqlashdan oldin tasdiqlaysiz."
        drafts={drafts}
        onDraftChange={(key, value) =>
          setDrafts((previous) => ({ ...previous, [key]: value }))
        }
        onSave={requestSave}
        rows={groups.customer}
        savingKey={savingKey}
        title="Mijoz buyurtmalari"
      />

      <SettingsGroup
        description="Kassir to‘lovni qabul qilganda yoqilgan usullardan birini tanlaydi."
        drafts={drafts}
        onDraftChange={(key, value) =>
          setDrafts((previous) => ({ ...previous, [key]: value }))
        }
        onSave={requestSave}
        detail="Karta, Click va Pay me tushumini kassaga kiritishdan oldin alohida tekshiring; tizim bankdan tasdiq olmaydi. Tanishlarga to‘lovi faqat pul olingan bo‘lsa qayd etiladi. Internet uzilganda kassa oxirgi saqlangan sozlamaga ko‘ra naqd savdoni qabul qiladi. To‘lov usulini o‘chirishdan oldin Windows kassasida kutayotgan amallarni internet orqali yuboring."
        rows={groups.cashierPayments}
        savingKey={savingKey}
        title="Kassa to'lovlari"
      />

      <SettingsGroup
        description="Boshlang‘ich raqam keyingi buyurtmalarga qo‘llanadi. Bugun ishlatilgan raqamlar qayta berilmaydi."
        drafts={drafts}
        onDraftChange={(key, value) =>
          setDrafts((previous) => ({ ...previous, [key]: value }))
        }
        onSave={requestSave}
        detail="Raqamlar buyurtma manbasi bo‘yicha, Toshkent vaqti bilan hisoblanadi. Internet uzilsa, Windows kassasi oxirgi yuklangan boshlang‘ich raqamdan foydalanadi."
        rows={groups.orderNumbers}
        savingKey={savingKey}
        title="Buyurtma raqamlari"
      />

      <SettingsGroup
        description="Faqat oshxona monitoridagi ro'yxatni boshqaradi. Chek printerga yuborilishi va kassadagi moliyaviy hisobga ta'sir qilmaydi."
        drafts={drafts}
        onDraftChange={(key, value) =>
          setDrafts((previous) => ({ ...previous, [key]: value }))
        }
        onSave={requestSave}
        rows={groups.kitchenOrders}
        savingKey={savingKey}
        title="Oshxona buyurtmalari"
      />

      <SettingsGroup
        description="Kirish, tasdiqlash kodlari va yakunlanmagan buyurtmalar uchun vaqt va urinish sonini belgilang."
        drafts={drafts}
        onDraftChange={(key, value) =>
          setDrafts((previous) => ({ ...previous, [key]: value }))
        }
        onSave={requestSave}
        rows={groups.internal}
        savingKey={savingKey}
        title="Kirish va tasdiqlash kodlari"
      />

      <Modal
        footer={
          <>
            <Button onClick={() => setPending(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={savingKey === pending?.key}
              onClick={() => {
                if (pending) {
                  void save(pending.key, pending.value);
                }
              }}
              size="lg"
              variant="danger"
            >
              Tasdiqlayman va saqlayman
            </Button>
          </>
        }
        isOpen={pending !== null}
        onClose={() => setPending(null)}
        title={pending ? `${pending.title} — tasdiqlash` : "Tasdiqlash"}
      >
        {pending ? (
          <div className="grid gap-3">
            <dl className="grid gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-[13px] font-semibold text-mz-text-muted">
                  Hozirgi qiymat
                </dt>
                <dd className="text-mz-text">{pending.before}</dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-[13px] font-semibold text-mz-text-muted">
                  Yangi qiymat
                </dt>
                <dd className="font-semibold text-mz-text">{pending.after}</dd>
              </div>
            </dl>

            <p className="flex items-start gap-2 rounded-mz-control bg-mz-warning-bg px-3 py-2 text-[13px] font-medium text-mz-warning">
              <Icon className="mt-0.5 h-4 w-4 shrink-0" name="alert" />
              {pending.impact}
            </p>
            {pending.detail ? <SettingDetails>{pending.detail}</SettingDetails> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function SettingsGroup({
  title,
  description,
  detail,
  rows,
  drafts,
  savingKey,
  onDraftChange,
  onSave,
}: {
  title: string;
  description: string;
  detail?: string;
  rows: SettingRow[];
  drafts: Record<string, string>;
  savingKey: string | null;
  onDraftChange: (key: string, value: string) => void;
  onSave: (row: SettingRow, value: string) => void;
}) {
  if (rows.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader description={description} title={title} />
      <CardBody className="space-y-5">
        {detail ? <SettingDetails>{detail}</SettingDetails> : null}
        {rows.map((row) => (
          <SettingControl
            draft={drafts[row.key] ?? row.value}
            key={row.key}
            onChange={(value) => onDraftChange(row.key, value)}
            onSave={(value) => onSave(row, value)}
            row={row}
            saving={savingKey === row.key}
          />
        ))}
      </CardBody>
    </Card>
  );
}

function SettingControl({
  row,
  draft,
  saving,
  onChange,
  onSave,
}: {
  row: SettingRow;
  draft: string;
  saving: boolean;
  onChange: (value: string) => void;
  onSave: (value: string) => void;
}) {
  const label = SETTING_LABELS[row.key];
  const title = settingTitle(row.key);
  const dirty = draft !== row.value;

  if (row.rule.kind === "bool") {
    return (
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-mz-border pb-4 last:border-0 last:pb-0">
        <Toggle
          checked={row.value === "true"}
          disabled={saving}
          {...(label?.hint
            ? {
                description: row.isPublic
                  ? `${label.hint} · o'zgartirish tasdiqlanadi`
                  : label.hint,
              }
            : {})}
          label={title}
          onChange={(checked) => onSave(String(checked))}
        />
        <SettingMeta row={row} />
      </div>
    );
  }

  if (row.rule.kind === "csv-enum") {
    const allowed = row.rule.values;
    const selected = new Set(
      draft
        .split(",")
        .map((option) => option.trim().toUpperCase())
        .filter((option) => allowed.includes(option)),
    );
    const isOnlySelection = selected.size === 1;

    return (
      <div className="border-b border-mz-border pb-4 last:border-0 last:pb-0" data-form-error-scope>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-mz-text">{title}</p>
            {label?.hint ? (
              <p className="mt-0.5 text-[13px] text-mz-text-muted">
                {label.hint}
              </p>
            ) : null}
          </div>
          <SettingMeta row={row} />
        </div>

        <div
          aria-label={title}
          className="mt-2 flex flex-wrap gap-2"
          role="group"
        >
          {allowed.map((option) => {
            const isOn = selected.has(option);
            /*
             * Oxirgi yoqilgan usulni o'chirib bo'lmaydi: bo'sh ro'yxat
             * checkout'da hech qanday to'lov usuli qolmasligini bildiradi va
             * server ham buni rad etadi. Ilgari bosish JIMGINA hech narsa
             * qilmasdi — endi tugma o'chirilgan va sababi ko'rsatilgan.
             */
            const blocked = isOn && isOnlySelection;

            return (
              <button
                aria-pressed={isOn}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-mz-pill border px-3.5 py-2 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                  isOn
                    ? "border-mz-accent-strong bg-mz-accent-strong text-mz-white"
                    : "border-mz-border-strong bg-mz-surface text-mz-text-muted hover:bg-mz-surface-sunken hover:text-mz-text"
                }`}
                disabled={saving || blocked}
                key={option}
                onClick={() => {
                  const next = new Set(selected);

                  if (isOn) {
                    next.delete(option);
                  } else {
                    next.add(option);
                  }

                  onChange([...next].join(","));
                }}
                title={
                  blocked
                    ? "Kamida bitta to'lov usuli yoqilgan bo'lishi shart."
                    : undefined
                }
                type="button"
              >
                {isOn ? <Icon className="h-3.5 w-3.5" name="check" /> : null}
                {paymentMethodLabel(option)}
              </button>
            );
          })}
        </div>

        {isOnlySelection ? (
          <p className="mt-2 text-[13px] text-mz-text-muted">
            Kamida bitta to&apos;lov usuli yoqilgan bo&apos;lishi shart, shuning
            uchun oxirgi usul o&apos;chirilmaydi.
          </p>
        ) : null}

        {dirty ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {/*
              Qator darajasidagi saqlash — OLTIN emas, to'q teal. Bir vaqtda
              bir nechta sozlama o'zgartirilsa ekranda bir nechta oltin tugma
              paydo bo'lardi, oltin esa sahifaning YAGONA asosiy harakati
              uchun zaxiralangan.
            */}
            <Button
              isLoading={saving}
              data-form-error-trigger onClick={() => onSave(draft)}
              variant="secondary"
            >
              <Icon className="h-4 w-4" name="check" />
              Saqlash
            </Button>
            <Button
              disabled={saving}
              onClick={() => onChange(row.value)}
              variant="ghost"
            >
              Qaytarish
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  if (row.rule.kind === "delivery-tiers") {
    return <DeliveryTierEditor
      title={title} draft={draft} previous={row.value} saving={saving}
      onChange={onChange} onSave={onSave}
    />;
  }

  const range =
    row.rule.kind === "int" ? `${row.rule.min}–${row.rule.max}` : undefined;
  const hint = label?.hint;

  return (
    <div className="border-b border-mz-border pb-4 last:border-0 last:pb-0" data-form-error-scope>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <FormField {...(hint ? { hint } : {})} label={title}>
            {(props) => (
              <div className="flex flex-wrap items-center gap-2">
                <TextInput
                  {...props}
                  className="max-w-40"
                  disabled={saving}
                  inputMode={row.rule.kind === "int" ? "numeric" : "text"}
                  onChange={(event) => onChange(event.target.value)}
                  {...(row.rule.kind === "int"
                    ? {
                        max: row.rule.max,
                        min: row.rule.min,
                        type: "number",
                      }
                    : {})}
                  value={draft}
                />
                {dirty ? (
                  <>
                    <Button
                      isLoading={saving}
                      data-form-error-trigger onClick={() => onSave(draft)}
                      variant="secondary"
                    >
                      Saqlash
                    </Button>
                    <Button
                      disabled={saving}
                      onClick={() => onChange(row.value)}
                      variant="ghost"
                    >
                      Qaytarish
                    </Button>
                  </>
                ) : null}
              </div>
            )}
          </FormField>
          {range ? <SettingDetails>Ruxsat etilgan son: {range}.</SettingDetails> : null}
        </div>
        <SettingMeta row={row} />
      </div>
    </div>
  );
}

function SettingDetails({ children }: { children: React.ReactNode }) {
  return (
    <details className="mt-2 text-sm text-mz-text-muted">
      <summary className="w-fit cursor-pointer rounded-mz-control px-2 py-2 font-semibold text-mz-text focus-visible:outline-2 focus-visible:outline-offset-2">
        Batafsil
      </summary>
      <p className="px-2 pb-1">{children}</p>
    </details>
  );
}

function SettingMeta({ row }: { row: SettingRow }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {row.isPublic ? <Badge tone="info">Mijozga ko‘rinadi</Badge> : null}
      {row.isStored ? (
        <Badge tone="success">O&apos;zgartirilgan</Badge>
      ) : (
        <Badge tone="neutral">
          Standart: {describeValue(row.rule, row.fallback)}
        </Badge>
      )}
    </div>
  );
}

type DraftDeliveryTier = { maxKm: string | number; fee: string | number };

function DeliveryTierEditor({
  title, draft, previous, saving, onChange, onSave,
}: {
  title: string; draft: string; previous: string; saving: boolean;
  onChange: (value: string) => void; onSave: (value: string) => void;
}) {
  let rows: DraftDeliveryTier[] = [];
  try {
    const parsed: unknown = JSON.parse(draft);
    if (Array.isArray(parsed)) rows = parsed as DraftDeliveryTier[];
  } catch { /* An empty editor can recover a malformed saved value. */ }
  const sendDraft = (next: DraftDeliveryTier[]) => onChange(JSON.stringify(next));
  const edit = (index: number, key: keyof DraftDeliveryTier, value: string) =>
    sendDraft(rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const clean = rows.map(({ maxKm, fee }) => ({ maxKm: Number(maxKm), fee: Number(fee) }));
  const valid = rows.every(({ maxKm, fee }, i) => {
    const row = clean[i]!;
    return String(maxKm).trim() && String(fee).trim() && row.maxKm > (clean[i - 1]?.maxKm ?? 0) &&
      row.maxKm <= 100 && Math.abs(Math.round(row.maxKm * 1000) - row.maxKm * 1000) < 1e-6 &&
      Number.isInteger(row.fee) && row.fee >= 0 && row.fee <= 1_000_000;
  });
  const dirty = draft !== previous;
  return (
    <section className="grid min-w-0 gap-3 border-b border-mz-border pb-4" aria-label={title} data-form-error-scope>
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-sm text-mz-text-muted">Masofa restorandan hisoblanadi. Bepul yetkazish uchun narxni 0 so‘m deb yozing.</p>
      </div>
      {rows.map((row, i) => (
        <div className="grid min-w-0 gap-2 rounded-mz-control border border-mz-border p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" key={i}>
          <FormField label={`Masofagacha, km (${i + 1})`}>
            {props => <TextInput {...props} type="number" inputMode="decimal" step="0.001" min="0.001" max="100"
              value={row.maxKm} disabled={saving} onChange={e => edit(i, "maxKm", e.target.value)} />}
          </FormField>
          <FormField label={`Yetkazish narxi, so‘m (${i + 1})`}>
            {props => <TextInput {...props} type="number" inputMode="numeric" step="1" min="0" max="1000000"
              value={row.fee} disabled={saving} onChange={e => edit(i, "fee", e.target.value)} />}
          </FormField>
          <Button variant="ghost" disabled={saving} onClick={() => sendDraft(rows.filter((_, n) => n !== i))}>Olib tashlash</Button>
        </div>
      ))}
      <p className="text-sm text-mz-text-muted">
        {rows.length ? `Eng uzoq masofa: ${rows.at(-1)?.maxKm || "—"} km. Undan tashqariga yetkazilmaydi.`
          : "Yetkazish hududlari hali belgilanmagan. Masofaga qarab narx qo‘yish uchun hudud qo‘shing."}
      </p>
      {dirty && !valid && <p role="alert" className="text-sm text-mz-danger">Har bir keyingi masofa oldingisidan katta bo‘lsin va har bir hududga narx yozing.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={saving || rows.length >= 50}
          onClick={() => sendDraft([...rows, { maxKm: rows.length ? "" : "1", fee: rows.length ? "" : "0" }])}>Hudud qo‘shish</Button>
        {dirty && <><Button variant="secondary" disabled={!valid} isLoading={saving}
          data-form-error-trigger onClick={() => onSave(JSON.stringify(clean))}>Saqlash</Button>
          <Button variant="ghost" disabled={saving} onClick={() => onChange(previous)}>Qaytarish</Button></>}
      </div>
    </section>
  );
}
