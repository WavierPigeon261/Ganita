/* Runs before first paint: apply the cached theme so there is no light/dark flash. */
(function () {
  var t = 'system';
  try { t = localStorage.getItem('ganita.theme') || 'system'; } catch (e) { /* ignore */ }
  var dark = t === 'dark' || (t === 'system' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  if (window.chrome && window.chrome.webview) document.documentElement.classList.add('is-desktop');
})();
