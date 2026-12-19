"use client";

import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { supportPhone } from "@/lib/contact";
import { useTelegramLanguage } from "./telegram-locale";
import styles from "./telegram-menu.module.css";
import profile from "./telegram-profile.module.css";

export type TelegramProfileData = {
  name: string;
  phone: string;
  addresses: { id: string; label: string; address: string | null }[];
  favorites: { id: string; name: string }[];
};

const words = {
  uz: {
    title: "Profil", close: "Profilni yopish", waiting: "Profil yuklanmoqda…",
    unavailable: "Profilni ochib bo‘lmadi. Qayta urinib ko‘ring yoki Telegram oynasini qayta oching.",
    retry: "Qayta urinish", unlinked: "Ma’lumotlaringizni ko‘rish uchun Telegram botida telefoningizni bog‘lang.",
    link: "Botda telefonni bog‘lash", name: "Ism", phone: "Telefon", addresses: "Oxirgi saqlangan manzillar",
    noAddresses: "Saqlangan manzillar yo‘q.", favorites: "Oxirgi sevimli mahsulotlar",
    noFavorites: "Hozircha sevimli mahsulotlar yo‘q.", orders: "Buyurtmalar tarixi",
    status: "Buyurtma holati haqidagi xabarlar bot chatiga yuboriladi.",
    language: "Ilova tili", languageError: "Ruscha matn yuklanmadi. Yana urinib ko‘ring.",
    support: "Yordam uchun qo‘ng‘iroq qilish",
  },
  ru: {
    title: "Профиль", close: "Закрыть профиль", waiting: "Загружаем профиль…",
    unavailable: "Не удалось открыть профиль. Повторите попытку или заново откройте окно Telegram.",
    retry: "Повторить", unlinked: "Привяжите телефон в боте Telegram, чтобы увидеть свои данные.",
    link: "Привязать телефон в боте", name: "Имя", phone: "Телефон", addresses: "Последние сохранённые адреса",
    noAddresses: "Нет сохранённых адресов.", favorites: "Последние избранные товары",
    noFavorites: "Избранных товаров пока нет.", orders: "История заказов",
    status: "Сообщения о статусе заказа приходят в чат бота.",
    language: "Язык приложения", languageError: "Не удалось загрузить русский язык. Попробуйте ещё раз.",
    support: "Позвонить в поддержку",
  },
};

type ProfileState = { kind: "idle" | "loading" | "error" | "unlinked" } | { kind: "ready"; data: TelegramProfileData };

export function TelegramProfile({
  linked,
  botLink,
  loadProfile,
  onOpenOrders,
  ordersDisabled,
}: {
  linked: boolean;
  botLink: string | null;
  loadProfile: (signal: AbortSignal) => Promise<TelegramProfileData | null>;
  onOpenOrders: () => void;
  ordersDisabled: boolean;
}) {
  const { locale, setLocale, languageError } = useTelegramLanguage();
  const text = words[locale];
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<ProfileState>({ kind: "idle" });

  useEffect(() => () => request.current?.abort(), []);

  function fetchProfile() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "loading" });
    void loadProfile(controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setState(data ? { kind: "ready", data } : { kind: "unlinked" });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ kind: "error" });
    });
  }

  function open() {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    if (linked) fetchProfile();
  }

  function afterClose() {
    request.current?.abort();
    setState({ kind: "idle" });
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button ref={trigger} type="button" className={styles.profileTrigger} aria-label={text.title}
        aria-haspopup="dialog" onClick={open}>
        <UserRound size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <dialog ref={dialog} className={styles.profileDialog + " " + profile.dialog} aria-labelledby="telegram-profile-title"
        onClose={afterClose}>
        <div className={styles.profileHeading}>
          <h2 id="telegram-profile-title">{text.title}</h2>
          <button type="button" className={styles.profileTrigger} aria-label={text.close}
            onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className={profile.content}>
          {!linked || state.kind === "unlinked" ? (
            <div className={profile.card}>
              <p>{text.unlinked}</p>
              <a className={profile.action} href={botLink ?? "https://t.me/mazettofoodbot"}>{text.link}</a>
            </div>
          ) : state.kind === "loading" ? <p role="status">{text.waiting}</p> : state.kind === "error" ? (
            <div className={profile.card}>
              <p role="alert">{text.unavailable}</p>
              <button className={profile.action} type="button" onClick={fetchProfile}>{text.retry}</button>
            </div>
          ) : state.kind === "ready" ? (
            <>
              {(state.data.name || state.data.phone) && (
                <dl className={profile.account}>
                  {state.data.name && <div><dt>{text.name}</dt><dd>{state.data.name}</dd></div>}
                  {state.data.phone && <div><dt>{text.phone}</dt><dd dir="ltr">{state.data.phone}</dd></div>}
                </dl>
              )}
              <details className={profile.card}>
                <summary>{text.addresses}</summary>
                {state.data.addresses.length ? (
                  <ul>{state.data.addresses.map((item) => (
                    <li key={item.id}>
                      <strong>{item.label}</strong>
                      {item.address && item.address !== item.label ? <span>{item.address}</span> : null}
                    </li>
                  ))}</ul>
                ) : <p>{text.noAddresses}</p>}
              </details>
              <details className={profile.card}>
                <summary>{text.favorites}</summary>
                {state.data.favorites.length ? (
                  <ul>{state.data.favorites.map((item) => <li key={item.id}>{item.name}</li>)}</ul>
                ) : <p>{text.noFavorites}</p>}
              </details>
            </>
          ) : null}
          {linked && state.kind !== "unlinked" && (
            <button className={profile.action} type="button" disabled={ordersDisabled} onClick={() => {
              dialog.current?.close();
              onOpenOrders();
            }}>{text.orders}</button>
          )}
          <fieldset className={profile.language}>
            <legend>{text.language}</legend>
            <button className={profile.action} aria-pressed={locale === "uz"} lang="uz" type="button" onClick={() => setLocale("uz")}>O‘zbekcha</button>
            <button className={profile.action} aria-pressed={locale === "ru"} lang="ru" type="button" onClick={() => setLocale("ru")}>Русский</button>
          </fieldset>
          {languageError && <p role="status">{text.languageError}</p>}
          {supportPhone.href && <a className={profile.action} href={"tel:" + supportPhone.href}>{text.support}</a>}
          <p className={styles.profileHint}>{text.status}</p>
        </div>
      </dialog>
    </>
  );
}
