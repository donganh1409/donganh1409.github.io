// Local-first storage. Everything ViSO remembers lives in this browser's
// IndexedDB — nothing is uploaded unless the user connects Google or an AI key.

const DB_NAME = 'viso-beta';
const STORE = 'kv';
let db = null;

const DEFAULT_SETTINGS = {
  name: '',
  uiLang: 'vi',
  voiceLang: 'vi',          // 'vi' | 'en'
  speakReplies: true,
  voiceName: '',
  speechRate: 1.05,
  handsFree: false,          // "Hey ViSO" wake phrase
  wakePhrases: 'hey viso, hi viso, ok viso, này viso, ê viso, viso ơi',
  followUp: true,            // keep listening a few seconds after a reply
  hudMs: 1500,               // HUD dwell (Master Prompt: exactly 1.5s)
  dimOnCapture: true,
  aiProvider: 'none',        // none | gemini | openai | anthropic
  aiKey: '',
  aiModel: '',
  aiMode: 'auto',            // auto (local first, AI when needed) | smart (AI for everything)
  sendScreenToAI: true,
  googleClientId: '',
  googleConnected: false,
  syncCalendar: true,        // reminders also become Google Calendar events when connected
  syncDrive: false,          // notes also appended to a "ViSO Notes" Google Doc
  driveNotesDocId: '',
  privacyPatterns: 'password, mật khẩu, 1password, bitwarden, keychain, ngân hàng, banking, incognito, ẩn danh',
  contextPaused: false,
  onboarded: false,
  theme: 'dark',
  ocrEnabled: true,
};

export const state = {
  settings: { ...DEFAULT_SETTINGS },
  items: [],         // notes, tasks, reminders, clips, events, drafts
  memory: {
    convo: [],       // last turns [{role, text, lang, at}]
    people: {},      // name → {name, email, lastSeen, count, sources[]}
    aliases: {},     // "lms" → url   (learned shortcuts)
    sourceCollections: {}, // source key → collection (learned filing)
    envActions: {},  // env → {actionType: count}  (adaptive suggestions)
    hourHabits: {},  // "pm" → [hours…] when the user picks times
  },
  stats: { days: {} },   // yyyy-mm-dd → {delegated, exitsAvoided, voice, typed}
  log: [],               // alpha research log (latency, intent, outcome)
};

const listeners = new Map();
export function on(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); return () => listeners.get(evt).delete(fn); }
export function emit(evt, data) { (listeners.get(evt) || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); }

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}
function idbGet(key) {
  return new Promise((resolve) => {
    if (!db) { try { return resolve(JSON.parse(localStorage.getItem('viso:' + key) || 'null')); } catch { return resolve(null); } }
    const tx = db.transaction(STORE, 'readonly');
    const r = tx.objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result ?? null);
    r.onerror = () => resolve(null);
  });
}
function idbSet(key, value) {
  return new Promise((resolve) => {
    if (!db) { try { localStorage.setItem('viso:' + key, JSON.stringify(value)); } catch {} return resolve(); }
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function initStore() {
  try { db = await openDB(); } catch { db = null; }
  const [settings, items, memory, stats, log] = await Promise.all(['settings', 'items', 'memory', 'stats', 'log'].map(idbGet));
  if (settings) state.settings = { ...DEFAULT_SETTINGS, ...settings };
  if (Array.isArray(items)) state.items = items;
  if (memory) state.memory = { ...state.memory, ...memory };
  if (stats) state.stats = stats;
  if (Array.isArray(log)) state.log = log;
  if (!settings) {
    const nav = (navigator.language || 'vi').toLowerCase();
    state.settings.uiLang = nav.startsWith('vi') ? 'vi' : 'en';
    state.settings.voiceLang = state.settings.uiLang;
  }
}

const timers = {};
export function persist(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const value = key === 'log' ? state.log.slice(-800) : state[key];
    idbSet(key, JSON.parse(JSON.stringify(value)));
  }, 250);
}
export function saveSettings(patch) {
  Object.assign(state.settings, patch);
  persist('settings');
  emit('settings', state.settings);
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---- items -----------------------------------------------------------------
export function addItem(item) {
  const now = new Date().toISOString();
  // de-dupe: identical text+kind inside 5 seconds (desktop parity #16)
  const dup = state.items.find((x) => x.kind === item.kind && x.text === item.text && Date.now() - new Date(x.createdAt).getTime() < 5000);
  if (dup) return dup;
  const it = { id: uid(), createdAt: now, updatedAt: now, done: false, ...item };
  state.items.unshift(it);
  persist('items');
  emit('items', { added: it });
  return it;
}
export function updateItem(id, patch) {
  const it = state.items.find((x) => x.id === id);
  if (!it) return null;
  Object.assign(it, patch, { updatedAt: new Date().toISOString() });
  persist('items');
  emit('items', { updated: it });
  return it;
}
export function removeItem(id) {
  const i = state.items.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [it] = state.items.splice(i, 1);
  persist('items');
  emit('items', { removed: it });
  return it;
}
export function restoreItem(it) {
  state.items.unshift(it);
  persist('items');
  emit('items', { added: it });
}

// ---- memory ----------------------------------------------------------------
export function remember(role, text, lang) {
  state.memory.convo.push({ role, text, lang, at: new Date().toISOString() });
  state.memory.convo = state.memory.convo.slice(-40);
  persist('memory');
}
export function touchPerson(name, info = {}) {
  if (!name) return;
  const key = name.toLowerCase();
  const p = state.memory.people[key] || { name, count: 0, sources: [] };
  p.count += 1;
  p.lastSeen = new Date().toISOString();
  if (info.email) p.email = info.email;
  if (info.source && !p.sources.includes(info.source)) p.sources = [info.source, ...p.sources].slice(0, 8);
  state.memory.people[key] = p;
  persist('memory');
}
export function learnAction(env, type) {
  if (!env) return;
  const m = (state.memory.envActions[env] ||= {});
  m[type] = (m[type] || 0) + 1;
  persist('memory');
}

// ---- stats & research log ----------------------------------------------------
export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function bumpStat(field, n = 1) {
  const k = todayKey();
  const day = (state.stats.days[k] ||= { delegated: 0, exitsAvoided: 0, voice: 0, typed: 0, undone: 0 });
  day[field] = (day[field] || 0) + n;
  persist('stats');
  emit('stats', day);
}
export function logEvent(evt) {
  state.log.push({ at: new Date().toISOString(), ...evt });
  if (state.log.length > 1000) state.log = state.log.slice(-800);
  persist('log');
}

export function exportAll() {
  return JSON.stringify({ exportedAt: new Date().toISOString(), settings: { ...state.settings, aiKey: state.settings.aiKey ? '***' : '' }, items: state.items, memory: state.memory, stats: state.stats, log: state.log }, null, 2);
}
export async function wipeAll() {
  state.items = []; state.log = []; state.stats = { days: {} };
  state.memory = { convo: [], people: {}, aliases: {}, sourceCollections: {}, envActions: {}, hourHabits: {} };
  await Promise.all(['items', 'memory', 'stats', 'log'].map((k) => idbSet(k, state[k])));
  emit('items', {});
}
