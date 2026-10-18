window.WGToolsI18n = (() => {
  const boot = window.WGTOOLS_I18N || {};
  const messages = boot.messages || {};
  const lang = boot.language || 'en';
  const supported = ['en','ru','de','fr','it','es','pl'];

  function t(key, fallback = key) { return messages[key] || fallback; }
  function getLanguage() { return lang; }
  function setLanguage(language) {
    if (!supported.includes(language)) return;
    try { localStorage.setItem('wgtools.language', language); } catch (_) {}
    document.cookie = `wgtools_language=${encodeURIComponent(language)}; Path=/; Max-Age=31536000; SameSite=Lax`;
    window.location.reload();
  }
  async function load(language = lang) {
    if (language !== lang) setLanguage(language);
    return messages;
  }
  return { load, t, getLanguage, setLanguage };
})();
