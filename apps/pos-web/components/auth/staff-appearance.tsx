"use client";

import { useEffect, useId, useState } from "react";
import { staffSystemTheme, staffThemeKey, type StaffTheme } from "../../lib/staff-appearance";

function readAppearance(): StaffTheme {
  try {
    const value = window.localStorage.getItem(staffThemeKey);
    if (value === "dark" || value === "system" || value === "light") return value;
  } catch {
    // A restricted WebView still supports an in-memory choice for this visit.
  }
  return "light";
}

function applyAppearance(theme: StaffTheme) {
  document.documentElement.dataset.mzTheme =
    theme === "dark" || (theme === "system" && window.matchMedia(staffSystemTheme).matches)
      ? "dark"
      : "light";
}

let current: StaffTheme | undefined;
const listeners = new Set<(next: StaffTheme) => void>();

export function StaffAppearanceRuntime() {
  useEffect(() => {
    current = readAppearance();
    applyAppearance(current);
    document.documentElement.dataset.mzAppearanceReady = "true";
    const system = window.matchMedia(staffSystemTheme);
    function syncSystem() {
      if (current === "system") applyAppearance(current);
    }
    function syncStorage(event: StorageEvent) {
      if (event.key !== staffThemeKey && event.key !== null) return;
      current = readAppearance();
      applyAppearance(current);
      for (const listener of listeners) listener(current);
    }
    system.addEventListener("change", syncSystem);
    window.addEventListener("storage", syncStorage);
    return () => {
      system.removeEventListener("change", syncSystem);
      window.removeEventListener("storage", syncStorage);
    };
  }, []);
  return null;
}

export function StaffAppearanceControl() {
  const id = useId();
  const [theme, setTheme] = useState<StaffTheme>(() => current ?? readAppearance());
  useEffect(() => {
    listeners.add(setTheme);
    return () => { listeners.delete(setTheme); };
  }, []);
  return (
    <div className="mz-appearance">
      <label htmlFor={id}>Mavzu</label>
      <select
        id={id}
        value={theme}
        onChange={(event) => {
          const next = event.target.value as StaffTheme;
          current = next;
          applyAppearance(next);
          for (const listener of listeners) listener(next);
          try { window.localStorage.setItem(staffThemeKey, next); } catch { /* Storage can be restricted. */ }
        }}
      >
        <option value="light">Och</option>
        <option value="dark">Tungi</option>
        <option value="system">Qurilma bo‘yicha</option>
      </select>
    </div>
  );
}
