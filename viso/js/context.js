// Context engine: what is the user looking at right now?
//
// Three sources, in order of precision:
//   1. the ViSO workspace (demo apps) — exact DOM text, selection, sender…
//   2. a shared screen (Screen Capture API) — the current frame, optionally
//      read by OCR (no key) or by a vision model (with an AI key)
//   3. the clipboard — text the user just copied anywhere on the computer
// Plus the deictic layer: a highlighted text or a region drawn with the mouse
// during the capture state is "this".

import { state, emit } from './store.js';

export const ENV = {
  email: { vi: 'Email', en: 'Email', icon: 'mail' },
  chat: { vi: 'Tin nhắn', en: 'Chat', icon: 'chat' },
  document: { vi: 'Tài liệu', en: 'Document', icon: 'doc' },
  pdf: { vi: 'PDF / bài đọc', en: 'PDF / reading', icon: 'doc' },
  spreadsheet: { vi: 'Bảng tính', en: 'Spreadsheet', icon: 'sheet' },
  code: { vi: 'Lập trình', en: 'Code', icon: 'code' },
  meeting: { vi: 'Cuộc họp', en: 'Meeting', icon: 'video' },
  calendar: { vi: 'Lịch', en: 'Calendar', icon: 'cal' },
  design: { vi: 'Thiết kế', en: 'Design', icon: 'pen' },
  web: { vi: 'Trang web', en: 'Web page', icon: 'globe' },
  unknown: { vi: 'Màn hình', en: 'Screen', icon: 'screen' },
};

const ENV_RULES = [
  ['meeting', /\b(zoom|google meet|meet\.google|microsoft teams|teams meeting|webex|đang họp|in call|mute|unmute|participants|người tham gia|share screen)\b/i, 3],
  ['email', /\b(gmail|outlook|inbox|hộp thư|compose|soạn thư|reply all|trả lời tất cả|subject:|from:|to:|cc:|unread|thư đến)\b/i, 2],
  ['chat', /\b(slack|discord|telegram|messenger|zalo|whatsapp|teams chat|#[a-z0-9-]+|direct message|tin nhắn|thread)\b/i, 2],
  ['code', /\b(vs ?code|visual studio|github|gitlab|terminal|function|const |import |def |class |npm |git |\.tsx?|\.py|\.js|pull request|commit)\b/i, 2],
  ['spreadsheet', /\b(excel|google sheets|sheets|spreadsheet|bảng tính|=sum|=average|column|row \d|ô [a-z]\d)\b/i, 2],
  ['calendar', /\b(google calendar|lịch|calendar|agenda|tháng \d+|week view|all-day)\b/i, 1],
  ['pdf', /\b(\.pdf|pdf|acrobat|preview|chapter|chương|abstract|tóm tắt|references|tài liệu tham khảo|figure|hình \d)\b/i, 1],
  ['document', /\b(google docs|word|docx|notion|tài liệu|document|heading|draft|proposal|báo cáo)\b/i, 1],
  ['design', /\b(figma|canva|photoshop|illustrator|sketch|frame|layer)\b/i, 2],
  ['web', /\b(https?:\/\/|www\.|chrome|safari|edge|firefox|\.com|\.vn)\b/i, 1],
];

export function classifyEnv(title = '', text = '', hint = '') {
  if (hint && ENV[hint]) return hint;
  const hay = `${title}\n${title}\n${(text || '').slice(0, 3000)}`;
  let best = 'unknown', score = 0;
  for (const [env, re, w] of ENV_RULES) {
    const n = (hay.match(new RegExp(re.source, 'gi')) || []).length * w;
    if (n > score) { score = n; best = env; }
  }
  return best;
}

export function isPrivate(title = '', text = '') {
  const pats = (state.settings.privacyPatterns || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const hay = (title + ' ' + (text || '').slice(0, 400)).toLowerCase();
  return pats.some((p) => hay.includes(p));
}

// ---------------------------------------------------------------------------
// Workspace providers (the demo apps register here).
const providers = new Map();
let activeApp = null;
export function registerApp(id, provider) { providers.set(id, provider); }
export function setActiveApp(id) {
  if (activeApp === id) return;
  activeApp = id;
  emit('context', snapshot());
}
export function getActiveApp() { return activeApp; }
let regionResolver = null;
export function setRegionResolver(fn) { regionResolver = fn; }

// ---------------------------------------------------------------------------
// Live screen
let screenStream = null;
let screenVideo = null;
export function screenShared() { return !!(screenStream && screenStream.active); }
export async function shareScreen() {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('unsupported');
  screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor', frameRate: 2 }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' });
  screenVideo = document.createElement('video');
  screenVideo.muted = true; screenVideo.playsInline = true;
  screenVideo.srcObject = screenStream;
  await screenVideo.play().catch(() => {});
  const track = screenStream.getVideoTracks()[0];
  track.addEventListener('ended', () => { screenStream = null; emit('screen', false); });
  emit('screen', true);
  return track.label;
}
export function stopScreen() {
  if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
  screenStream = null; emit('screen', false);
}
export function screenLabel() {
  return screenStream ? (screenStream.getVideoTracks()[0]?.label || '') : '';
}
/** Grab the current frame. Returns {canvas, width, height}. */
export function grabFrame(maxW = 1600) {
  if (!screenShared() || !screenVideo || !screenVideo.videoWidth) return null;
  const w = screenVideo.videoWidth, h = screenVideo.videoHeight;
  const scale = Math.min(1, maxW / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext('2d').drawImage(screenVideo, 0, 0, c.width, c.height);
  return { canvas: c, width: c.width, height: c.height, scale };
}
export function cropCanvas(canvas, r) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w)); c.height = Math.max(1, Math.round(r.h));
  c.getContext('2d').drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return c;
}
export function canvasToJpeg(c, maxW = 1280, q = 0.72) {
  let src = c;
  if (c.width > maxW) {
    const s = maxW / c.width; const d = document.createElement('canvas');
    d.width = maxW; d.height = Math.round(c.height * s);
    d.getContext('2d').drawImage(c, 0, 0, d.width, d.height); src = d;
  }
  return src.toDataURL('image/jpeg', q);
}

// OCR (no AI key needed). Tesseract.js is loaded lazily from the CDN.
let ocrWorker = null, ocrLoading = null;
async function ensureOCR() {
  if (ocrWorker) return ocrWorker;
  if (!ocrLoading) {
    ocrLoading = (async () => {
      if (!window.Tesseract) {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
          s.onload = res; s.onerror = rej; document.head.appendChild(s);
        });
      }
      ocrWorker = await window.Tesseract.createWorker(['vie', 'eng']);
      return ocrWorker;
    })();
  }
  return ocrLoading;
}
export async function ocr(canvas, timeoutMs = 12000) {
  if (!state.settings.ocrEnabled) return '';
  try {
    const w = await Promise.race([ensureOCR(), new Promise((_, rej) => setTimeout(() => rej(new Error('ocr-timeout')), timeoutMs))]);
    const { data } = await Promise.race([w.recognize(canvas), new Promise((_, rej) => setTimeout(() => rej(new Error('ocr-timeout')), timeoutMs))]);
    return (data?.text || '').replace(/\n{3,}/g, '\n\n').trim();
  } catch (e) { console.warn('OCR', e); return ''; }
}
export function warmOCR() { if (state.settings.ocrEnabled) ensureOCR().catch(() => {}); }

// ---------------------------------------------------------------------------
// Clipboard as "what I just copied" — only counts when it changed since last time.
let lastClip = null;
export async function freshClipboard() {
  try {
    if (!navigator.clipboard?.readText) return null;
    const t = (await navigator.clipboard.readText())?.trim();
    if (!t) return null;
    const fresh = lastClip !== null && t !== lastClip;
    const first = lastClip === null;
    lastClip = t;
    return fresh || first ? t.slice(0, 4000) : null;
  } catch { return null; }
}
export function primeClipboard() { navigator.clipboard?.readText?.().then((t) => { lastClip = (t || '').trim(); }).catch(() => { lastClip = ''; }); }

// ---------------------------------------------------------------------------
// Entities a person would expect ViSO to notice.
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
export function entities(text = '') {
  const emails = [...new Set((text.match(EMAIL_RE) || []).slice(0, 5))];
  return { emails };
}

/** A cheap, synchronous snapshot of the current context (for the panel chip). */
export function snapshot() {
  if (state.settings.contextPaused) return { env: 'unknown', paused: true, app: '', title: '' };
  if (activeApp && providers.has(activeApp)) {
    const c = providers.get(activeApp)();
    const env = classifyEnv(c.title, c.text, c.env);
    return { mode: 'workspace', appId: activeApp, ...c, env, private: isPrivate(c.title, c.text) };
  }
  if (screenShared()) {
    const label = screenLabel();
    return { mode: 'screen', app: 'Screen', title: label, env: lastScreenEnv || 'unknown', text: lastScreenText || '' };
  }
  return { mode: 'none', env: 'unknown', app: '', title: '' };
}
let lastScreenEnv = null, lastScreenText = '';
export function setScreenReading(env, text) { lastScreenEnv = env; lastScreenText = text; emit('context', snapshot()); }

/**
 * Full capture for a command: snapshot + deictic target (selection/region).
 * @param {object} opts { selection, region:{x,y,w,h,space}, needText }
 */
export async function capture(opts = {}) {
  const base = snapshot();
  if (base.paused) return { ...base, selection: null, region: null };
  if (base.private) return { ...base, text: '', selection: null, region: null, privateBlocked: true };
  const ctx = { ...base, selection: opts.selection || null, region: null, image: null, capturedAt: new Date().toISOString() };

  if (base.mode === 'workspace') {
    if (opts.region && regionResolver) ctx.region = await regionResolver(opts.region);
  } else if (base.mode === 'screen') {
    const f = grabFrame();
    if (f) {
      let target = f.canvas;
      if (opts.region && opts.region.space === 'frame') {
        const r = { x: opts.region.x * f.width, y: opts.region.y * f.height, w: opts.region.w * f.width, h: opts.region.h * f.height };
        target = cropCanvas(f.canvas, r);
        ctx.region = { image: canvasToJpeg(target, 900), text: '' };
      }
      ctx.image = canvasToJpeg(f.canvas, 1280);
      if (opts.needText) {
        const t = await ocr(opts.region ? target : f.canvas);
        if (opts.region) ctx.region.text = t; else ctx.text = t;
        if (!opts.region && t) { ctx.env = classifyEnv(base.title, t); setScreenReading(ctx.env, t.slice(0, 3000)); }
      }
    }
  }
  if (!ctx.selection && base.mode !== 'workspace') {
    const clip = await freshClipboard();
    if (clip) ctx.selection = clip;
  }
  return ctx;
}

/** One-line human label of a context, e.g. "Email · Khang — Contract V2". */
export function contextLabel(ctx, lang = 'vi') {
  if (!ctx || ctx.mode === 'none') return '';
  const env = ENV[ctx.env] || ENV.unknown;
  const who = ctx.sender ? ` · ${ctx.sender}` : '';
  const title = ctx.subject || ctx.title || '';
  return `${env[lang] || env.vi}${who}${title ? ' — ' + title : ''}`.slice(0, 90);
}
export function sourceKey(ctx) {
  if (!ctx) return '';
  if (ctx.mode === 'workspace') return `ws:${ctx.appId}:${ctx.ref || ctx.title}`;
  if (ctx.url) return `url:${ctx.url}`;
  return `title:${ctx.title || ''}`;
}
