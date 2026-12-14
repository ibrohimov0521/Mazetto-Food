"use client";

import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./telegram-menu.module.css";

type Preference = { available: boolean; enabled: boolean };

export function TelegramProfile({ read, save }: {
  read: (signal: AbortSignal) => Promise<Preference>;
  save: (enabled: boolean, expected: boolean) => Promise<Preference>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const load = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const [status, setStatus] = useState<Preference | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => () => load.current?.abort(), []);

  async function refresh() {
    load.current?.abort();
    const ctrl = new AbortController();
    load.current = ctrl;
    setError("");
    setStatus(null);
    setLoading(true);
    try {
      const result = await read(ctrl.signal);
      if (!ctrl.signal.aborted) setStatus(result);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Sozlama yuklanmadi.");
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }

  async function change(enabled: boolean) {
    if (!status?.available || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const result = await save(enabled, status.enabled);
      setStatus(result);
      setNote(result.enabled ? "Aksiya xabarlari yoqildi." : "Aksiya xabarlari o‘chirildi.");
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error ? e.message : "Sozlama saqlanmadi.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function close() {
    load.current?.abort();
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <button ref={trigger} type="button" className={styles.profileTrigger} aria-label="Profil"
        aria-haspopup="dialog" onClick={() => {
          if (dialog.current?.open) return;
          setNote("");
          dialog.current?.showModal();
          void refresh();
        }}>
        <UserRound size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <dialog ref={dialog} className={styles.profileDialog} aria-labelledby="telegram-profile-title"
        onClose={close} onCancel={event => { if (writing.current) event.preventDefault(); }}>
        <div className={styles.profileHeading}>
          <h2 id="telegram-profile-title">Profil</h2>
          <button type="button" className={styles.profileTrigger} aria-label="Profilni yopish"
            disabled={busy} onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className={styles.profileSettings}>
          {loading ? <p role="status">Sozlama yuklanmoqda…</p> : null}
          {error ? <p role="alert">{error}</p> : null}
          {error && !loading ? (
            <button type="button" className={styles.secondary} onClick={() => void refresh()}>Yangilash</button>
          ) : null}
          {status?.available ? (
            <label className={styles.profilePreference}>
              <span><strong>Aksiya xabarlari</strong>
                <small>Bot orqali chegirmalar va yangiliklar.</small>
              </span>
              <input type="checkbox" role="switch" aria-label="Aksiya xabarlari"
                checked={status.enabled} disabled={busy} onChange={event => void change(event.target.checked)} />
            </label>
          ) : status ? <p>Aksiya sozlamasini ochish uchun botga <strong>/start</strong> yuboring va Mini App’ni qayta oching.</p> : null}
          <p className={styles.profileHint}>Buyurtma holati xabarlari bu sozlamaga bog‘liq emas.</p>
          {note ? <p role="status">{note}</p> : null}
        </div>
      </dialog>
    </>
  );
}
