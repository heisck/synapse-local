
/** Light, dark, or follow the computer, as in Synapse. Saved per browser. */
export type AppTheme = "light" | "dark" | "system";

export const APP_THEMES: readonly AppTheme[] = ["light", "dark", "system"];
const KEY = "synapse-local:theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

/** Runs in <head> before the page paints, so the first frame already has the right theme. */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem("${KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("${DARK_QUERY}").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){document.documentElement.classList.add("dark")}})()`;

export function readTheme(): AppTheme {
  try {
    const saved = window.localStorage.getItem(KEY);
    return APP_THEMES.includes(saved as AppTheme) ? (saved as AppTheme) : "system";
  } catch {
    return "system";
  }
}

/** Puts the theme on the page: the `dark` class and the browser's own colour scheme. */
export function applyTheme(theme: AppTheme): void {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia?.(DARK_QUERY).matches === true);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function saveTheme(theme: AppTheme): void {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch (error) {
    console.warn("[Theme] could not save the theme; it applies until the page closes.", error);
  }
  applyTheme(theme);
  listeners.forEach((listener) => listener());
}

/** For useSyncExternalStore. Also re-applies "system" when the computer switches between light and dark. */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  const media = window.matchMedia?.(DARK_QUERY);
  const onSystemChange = () => {
    if (readTheme() === "system") applyTheme("system");
    listener();
  };
  media?.addEventListener?.("change", onSystemChange);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.("change", onSystemChange);
  };
}
