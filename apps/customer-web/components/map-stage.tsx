"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, MapPin, Maximize2 } from "lucide-react";
import styles from "./map-stage.module.css";

export function MapStage({ map, sheet, title, locale, initiallyExpanded = false, openSignal = 0, onConfirm, addressPicker = false, addressSummary }: {
  map: ReactNode;
  sheet: ReactNode;
  title: string;
  locale: string;
  initiallyExpanded?: boolean;
  openSignal?: number;
  onConfirm?: () => boolean;
  addressPicker?: boolean;
  addressSummary?: string;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const dialog = useRef<HTMLDialogElement>(null);
  const handledSignal = useRef(openSignal);
  useEffect(() => {
    if (handledSignal.current === openSignal) return;
    handledSignal.current = openSignal;
    if (openSignal) setExpanded(true);
  }, [openSignal]);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreTrigger = useRef(false);
  const ru = locale === "ru";

  useEffect(() => {
    if (!expanded) {
      if (restoreTrigger.current) {
        trigger.current?.focus({ preventScroll: true });
        restoreTrigger.current = false;
      }
      return;
    }
    const element = dialog.current;
    if (!element?.showModal) {
      setExpanded(false);
      return;
    }
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); };
  }, [expanded]);

  function dismiss() {
    restoreTrigger.current = true;
    setExpanded(false);
  }

  return expanded ? (
    <dialog ref={dialog} aria-label={title} className={styles.dialog} data-address-map={addressPicker ? "" : undefined} onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }}>
      <div className={styles.stage}>
        <div className={styles.map}>{map}</div>
        <button type="button" className={styles.back} onClick={dismiss} aria-label={ru ? "Назад" : "Orqaga"}>
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        <div className={styles.sheet} data-address-sheet={addressPicker ? "" : undefined} onClick={(event) => {
          const target = event.target;
          if (target instanceof Element && target.closest("[data-close-map-stage]")) dismiss();
        }}>
          <div className={styles.sheetTitle}>{title}</div>
          <div className={styles.sheetContent}>{sheet}</div>
          {onConfirm && <div className={styles.footer}>
            <button type="button" data-form-error-trigger onClick={() => { if (onConfirm()) dismiss(); }} className={styles.done}>
              {ru ? "Подтвердить адрес" : "Manzilni tasdiqlash"}
            </button>
          </div>}
        </div>
      </div>
    </dialog>
  ) : (
    <>
      {addressSummary !== undefined ? <button className={styles.compactAddress} ref={trigger} type="button" onClick={() => setExpanded(true)} aria-label={ru ? "Изменить адрес на карте" : "Xaritada manzilni belgilash"}><MapPin size={21} aria-hidden="true" /><span>{addressSummary}</span><ChevronRight size={18} aria-hidden="true" /></button> : <div className={styles.preview} data-address-preview={addressPicker || undefined}>
        {map}
        <button ref={trigger} type="button" className={styles.expand}
          onClick={() => setExpanded(true)} aria-label={ru ? "Карта на весь экран" : "Xaritani to‘liq ekranda ochish"}>
          {addressPicker ? <MapPin size={20} aria-hidden="true" /> : <Maximize2 size={19} aria-hidden="true" />}
        </button>
      </div>}
      {sheet}
    </>
  );
}
