// The saved theme on the page before its first paint, so the loading screen (index.html) already shows it.
// The app sets it again when it starts (App.tsx, useTheme).
try {
  const t = new URLSearchParams(location.search).get('theme') || localStorage.getItem('och-theme')
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t
} catch { /* no storage: dark */ }
