// Day or night: the system's, until the person picks one in this browser. index.html applies the choice before the first paint.
const KEY = "flows.theme";
const BAR = { light: "#ffffff", dark: "#1c1c1c" };

export function savedTheme() {
  try { const v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : null; } catch { return null; }
}

export const systemTheme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

/** null: as the system. */
export function setTheme(theme) {
  try { if (theme) localStorage.setItem(KEY, theme); else localStorage.removeItem(KEY); } catch { /* private window: the choice lasts this visit */ }
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  // the browser's own bar follows the page
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = theme ? BAR[theme] : BAR[m.media.includes("dark") ? "dark" : "light"];
}
