/* Applies the light/dark theme before first paint. Loaded as a blocking same-origin script from <head>
   (emitted as /theme-init.js by the plugin in vite.config.ts), so the CSP needs no inline script.
   Preference: cookie yota_prefs {"theme": "light"|"dark"|"system"} (365 days, written only when the visitor picks one),
   else localStorage "theme"; absent means "follow the device", live. */
(function () {
  var KEY = 'theme';
  var CK = 'yota_prefs';
  var META = { dark: '#0b1530', light: '#f4f7fc' }; // must equal --color-bg in theme.css (checked by a test)
  var query = window.matchMedia('(prefers-color-scheme: light)');
  var current = 'system';
  // Settings cookie (whitelisted keys only, never trusted for anything but display): read first, localStorage is the fallback
  var KEYS = ['lang', 'theme', 'tz', 'station', 'band', 'bands', 'modes'];
  function readPrefs() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)yota_prefs=([^;]*)/);
      if (!m || m[1].length > 600) return {};
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
      var out = {};
      for (var i = 0; i < KEYS.length; i++) if (o[KEYS[i]] !== undefined) out[KEYS[i]] = o[KEYS[i]];
      return out;
    } catch (e) { return {}; }
  }
  function writeTheme(pref) {
    try {
      var o = readPrefs();
      o.theme = pref;
      var s = JSON.stringify(o);
      if (s.length > 500) return;
      document.cookie = CK + '=' + encodeURIComponent(s) + '; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    } catch (e) { /* cookies blocked */ }
  }
  var ck = readPrefs().theme;
  if (ck === 'light' || ck === 'dark' || ck === 'system') current = ck;
  else {
    try {
      var stored = localStorage.getItem(KEY);
      if (stored === 'light' || stored === 'dark') current = stored;
    } catch (e) { /* storage blocked: follow the device */ }
  }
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
      writeTheme(current);
      apply();
    },
  };
  if (query.addEventListener) query.addEventListener('change', apply);
  else query.addListener(apply);
  apply();
})();
