export type ColorTheme = "light" | "dark";

export const COLOR_THEME_KEY = "luoyue-color-theme";

export function resolveColorTheme(preference: unknown, systemDark: boolean): ColorTheme {
  return preference === "light" || preference === "dark"
    ? preference
    : systemDark ? "dark" : "light";
}

// Apply the saved theme before the page paints, without depending on hydration.
export const COLOR_THEME_INIT_SCRIPT = `(() => {
  let preference;
  try { preference = localStorage.getItem("${COLOR_THEME_KEY}"); } catch {}
  const systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = preference === "light" || preference === "dark"
    ? preference : systemDark ? "dark" : "light";
})();`;
