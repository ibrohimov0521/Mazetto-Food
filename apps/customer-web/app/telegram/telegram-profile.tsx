"use client";

import { UserRound } from "lucide-react";
import { useRef } from "react";
import styles from "./telegram-menu.module.css";

export function TelegramProfile() {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={trigger} type="button" className={styles.profileTrigger} aria-label="Profil"
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <UserRound size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <dialog ref={dialog} className={styles.profileDialog} aria-labelledby="telegram-profile-title"
        onClose={() => trigger.current?.focus({ preventScroll: true })}>
        <div className={styles.profileHeading}>
          <h2 id="telegram-profile-title">Profil</h2>
          <button type="button" className={styles.profileTrigger} aria-label="Profilni yopish"
            onClick={() => dialog.current?.close()}>×</button>
        </div>
        <p className={styles.profileHint}>Buyurtma holati haqidagi xabarlar bot chatiga yuboriladi.</p>
      </dialog>
    </>
  );
}
