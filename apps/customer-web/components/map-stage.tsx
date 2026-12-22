"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, MapPin, Maximize2 } from "lucide-react";
import styles from "./map-stage.module.css";

export function MapStage({ map, sheet, title, locale, initiallyExpanded = false, openSignal = 0, onConfirm, addressPicker = false, addressSummary, addressInvalid = false, customerTracking = false, onDismiss }: {
  map: ReactNode;
  sheet: ReactNode;
  title: string;
  locale: string;
  initiallyExpanded?: boolean;
  openSignal?: number;
  onConfirm?: () => boolean;
  addressPicker?: boolean;
  addressSummary?: string;
  addressInvalid?: boolean;
  customerTracking?: boolean;
  onDismiss?: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const dialog = useRef<HTMLDialogElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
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

  useLayoutEffect(() => {
    const element = dialog.current;
    const panel = sheetRef.current;
    if (!customerTracking || !expanded || !element || !panel) return;
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().bottom - panel.getBoundingClientRect().top);
      element.style.setProperty("--journey-sheet-inset", height + "px");
      element.dispatchEvent(new Event("journey-sheet-resize"));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(element);
    return () => observer.disconnect();
  }, [customerTracking, expanded]);

  function dismiss() {
    restoreTrigger.current = true;
    setExpanded(false);
    onDismiss?.();
  }

  return expanded ? (
    <dialog ref={dialog} aria-label={title} className={styles.dialog} data-address-map={addressPicker ? "" : undefined} data-customer-tracking={customerTracking ? "" : undefined} onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }}>
      <div className={styles.stage}>
        <div className={styles.map}>{map}</div>
        <button type="button" className={styles.back} onClick={dismiss} aria-label={ru ? "Назад" : "Orqaga"}>
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        {customerTracking && <div className={styles.trackingTitle}>{title}</div>}
        <div ref={sheetRef} className={styles.sheet} data-address-sheet={addressPicker ? "" : undefined} onClick={(event) => {
          const target = event.target;
          if (target instanceof Element && target.closest("[data-close-map-stage]")) dismiss();
        }}>
          {!customerTracking && <div className={styles.sheetTitle}>{title}</div>}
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
      {customerTracking ? <button className={styles.compactAddress} ref={trigger} type="button" onClick={() => setExpanded(true)}><MapPin size={21} aria-hidden="true" /><span>{title}</span><ChevronRight size={18} aria-hidden="true" /></button> : addressSummary !== undefined ? <button className={styles.compactAddress} ref={trigger} type="button" data-address-trigger aria-invalid={addressInvalid} onClick={() => setExpanded(true)} aria-label={ru ? "Изменить адрес на карте" : "Xaritada manzilni belgilash"}><MapPin size={21} aria-hidden="true" /><span>{addressSummary}</span><ChevronRight size={18} aria-hidden="true" /></button> : <div className={styles.preview} data-address-preview={addressPicker || undefined}>
        {map}
        <button ref={trigger} type="button" className={styles.expand}
          onClick={() => setExpanded(true)} aria-label={ru ? "Карта на весь экран" : "Xaritani to‘liq ekranda ochish"}>
          {addressPicker ? <MapPin size={20} aria-hidden="true" /> : <Maximize2 size={19} aria-hidden="true" />}
        </button>
      </div>}
      {!customerTracking && sheet}
    </>
  );
}
