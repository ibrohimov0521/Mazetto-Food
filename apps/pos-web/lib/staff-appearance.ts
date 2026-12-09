export const staffThemeKey = "mazetto.staff.appearance";
export const staffSystemTheme = "(prefers-color-scheme: dark)";
export type StaffTheme = "light" | "dark" | "system";

// Fixed script, with no interpolated user data. Resolve before the page can paint.
export const staffThemeBootstrap = `(() => {
  let choice = "light";
  try {
    const saved = localStorage.getItem(${JSON.stringify(staffThemeKey)});
    if (saved === "dark" || saved === "system") choice = saved;
  } catch {}
  document.documentElement.dataset.mzTheme =
    choice === "dark" || (choice === "system" && matchMedia(${JSON.stringify(staffSystemTheme)}).matches)
      ? "dark" : "light";
})()`;
