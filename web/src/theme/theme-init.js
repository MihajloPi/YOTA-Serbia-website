/* Applies the light/dark theme before first paint. Loaded as a blocking same-origin script from <head>
   (emitted as /theme-init.js by the plugin in vite.config.ts), so the CSP needs no inline script.
   Preference in localStorage "theme": "light" | "dark"; absent means "follow the device", live. */
(function () {
  var KEY = 'theme';
  var META = { dark: '#0b1530', light: '#f4f7fc' }; // must equal --color-bg in theme.css (checked by a test)
  var query = window.matchMedia('(prefers-color-scheme: light)');
  var current = 'system';
  try {
    var stored = localStorage.getItem(KEY);
    if (stored === 'light' || stored === 'dark') current = stored;
  } catch (e) { /* storage blocked: follow the device */ }
  function apply() {
    var mode = current === 'system' ? (query.matches ? 'light' : 'dark') : current;
    document.documentElement.setAttribute('data-theme', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META[mode]);
  }
  window.yotaTheme = {
    get: function () { return current; },
    set: function (pref) {
      current = pref === 'light' || pref === 'dark' ? pref : 'system';
      try {
        if (current === 'system') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, current);
      } catch (e) { /* not persisted */ }
      apply();
    },
  };
  if (query.addEventListener) query.addEventListener('change', apply);
  else query.addListener(apply);
  apply();
})();
