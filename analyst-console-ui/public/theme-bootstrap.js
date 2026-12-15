(() => {
  const storageKey = "fdp.theme.preference";
  const validPreferences = ["light", "dark", "system"];
  let preference = "system";

  try {
    const storedPreference = window.localStorage.getItem(storageKey);
    if (validPreferences.includes(storedPreference)) {
      preference = storedPreference;
    }
  } catch {
    // Theme selection is a convenience; the system setting remains available when storage is blocked.
  }

  let systemPrefersDark = false;
  try {
    systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    // Older or restricted browsers use the light default.
  }

  const resolvedTheme = preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
  document.documentElement.dataset.theme = resolvedTheme;
  document.documentElement.dataset.themePreference = preference;
  document.documentElement.style.colorScheme = resolvedTheme;
})();
