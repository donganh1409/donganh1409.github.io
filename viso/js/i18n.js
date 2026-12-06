// Tiny bilingual helper. UI language and speech language are separate:
// the UI follows settings.uiLang, replies follow the language the user spoke.
let uiLang = 'vi';
const listeners = new Set();

export function getLang() { return uiLang; }
export function setLang(l) {
  uiLang = l === 'en' ? 'en' : 'vi';
  document.documentElement.lang = uiLang;
  listeners.forEach((fn) => fn(uiLang));
}
export function onLang(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** L('Tiếng Việt', 'English') — pick by UI language (or a forced one). */
export function L(vi, en, lang = uiLang) { return lang === 'en' ? en : vi; }

export function greeting(name, lang = uiLang, now = new Date()) {
  const h = now.getHours();
  const n = name ? `, ${name}` : '';
  if (lang === 'en') {
    if (h < 5) return `Working late${n}`;
    if (h < 12) return `Good morning${n}`;
    if (h < 18) return `Good afternoon${n}`;
    return `Good evening${n}`;
  }
  if (h < 5) return `Khuya rồi${n}`;
  if (h < 11) return `Chào buổi sáng${n}`;
  if (h < 13) return `Chào buổi trưa${n}`;
  if (h < 18) return `Chào buổi chiều${n}`;
  return `Chào buổi tối${n}`;
}

export function fmtDate(d, lang = uiLang) {
  return new Date(d).toLocaleDateString(lang === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: 'numeric', month: 'long' });
}
export function fmtTime(d, lang = uiLang) {
  return new Date(d).toLocaleTimeString(lang === 'en' ? 'en-US' : 'vi-VN', { hour: '2-digit', minute: '2-digit' });
}
