(function () {
  try {
    var key = 'sql-intelligence.theme';
    var stored = window.localStorage.getItem(key);
    var preference = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
    var systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved = preference === 'dark' || (preference === 'system' && systemDark) ? 'dark' : 'light';
    var root = document.documentElement;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0b1220' : '#101c31');
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
  }
})();
