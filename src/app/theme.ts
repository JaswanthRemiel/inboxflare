import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "inboxflare-theme";
const system = matchMedia("(prefers-color-scheme: dark)");
const watchers = new Set<() => void>();

export const theme = () => (localStorage.getItem(KEY) ?? "system") as Theme;
const isDark = () => (theme() === "system" ? system.matches : theme() === "dark");

/** Styles follow the page's colour scheme; the phone's status bar needs its own tags. */
export function applyTheme() {
  document.documentElement.dataset.theme = theme();
  for (const tag of document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")) tag.content = isDark() ? "#1c1c1e" : "#ffffff";
  watchers.forEach((w) => w());
}
export function setTheme(t: Theme) {
  if (t === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, t);
  applyTheme();
}
system.addEventListener("change", applyTheme);

const watch = (w: () => void) => (watchers.add(w), () => void watchers.delete(w));
export const useDark = () => useSyncExternalStore(watch, isDark);
export const useTheme = () => useSyncExternalStore(watch, theme);
