// Day / night look. "auto" follows the phone's setting. Saved on this device.
export type Theme = "auto" | "light" | "dark";
const KEY = "theme";

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch { return "auto"; }
}

/** Sets data-theme on <html> (light|dark) and the browser bar color */
export function applyTheme(t: Theme = getTheme()) {
  const dark = t === "dark" || (t === "auto" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0e131b" : "#1d5fe0");
}

export function setTheme(t: Theme) {
  try { localStorage.setItem(KEY, t); } catch { /* private mode */ }
  applyTheme(t);
}

/** Follow the phone when it switches between day and night (theme "auto") */
export function watchTheme() {
  applyTheme();
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => applyTheme());
}
