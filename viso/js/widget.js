// ViSO widget — the floating icon.
// In the page it is a black dot you can drag anywhere; it settles on the
// nearest side of the screen. In the always-on-top window it is a small pill.
// Whatever ViSO hears, answers or wants you to see appears in one card beside
// the dot, so the information always travels with it.

import { state, on, saveSettings } from './store.js';
import { L, fmtTime } from './i18n.js';
import { I } from './icons.js';
import { eventsBetween } from './engine.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const hotkey = () => (isMac ? '⌥ Space' : 'Ctrl Space');

const SIZE = 48;          // the dot, in the page
const EDGE = 14;          // gap to the screen edge
const TOP = 52;           // keep clear of the menu bar
export const PIP_W = 300; // the floating pill
export const PIP_H = 60;

let H = {};
let el = {};
let pipWin = null;
let voiceMode = '';
let hovering = false, hoverTimer = 0;
let drag = null, swallowClick = false;
let glance = { at: 0, list: [], busy: false };
let glanceOpen = false;    // pill: the day list is unfolded
let userFolded = false;    // pill: the user folded a long card on purpose
let grownByUs = false;     // pill: ViSO made the window taller and should give the room back

export function initWidget(handlers) {
  H = handlers;
  const root = document.getElementById('vw');
  root.innerHTML = `
    <button class="vw-orb orb-mark" id="vwOrb" type="button"><span class="bars"><i></i><i></i><i></i><i></i><i></i></span></button>
    <div class="vw-card" id="vwCard">
      <div class="vw-hud" id="vwHud"></div>
      <div class="vw-voice" id="vwVoice" hidden><div class="vw-said" id="vwSaid"></div><div class="vw-state" id="vwState"></div></div>
      <div class="vw-glance" id="vwGlance"></div>
    </div>
    <button class="vw-more" id="vwMore" type="button" hidden>${I.chevDown}</button>`;
  el = { root, orb: root.querySelector('#vwOrb'), card: root.querySelector('#vwCard'), hud: root.querySelector('#vwHud'), voice: root.querySelector('#vwVoice'), said: root.querySelector('#vwSaid'), state: root.querySelector('#vwState'), glance: root.querySelector('#vwGlance'), more: root.querySelector('#vwMore') };

  // talk on click, move on drag
  el.orb.addEventListener('pointerdown', onDown);
  el.orb.addEventListener('pointermove', onMove);
  el.orb.addEventListener('pointerup', onUp);
  el.orb.addEventListener('pointercancel', onUp);
  el.orb.addEventListener('click', () => { if (swallowClick) return; H.talk(); });

  // a glance at the day while the pointer rests on the dot
  root.addEventListener('pointerenter', () => { if (pipWin || drag) return; clearTimeout(hoverTimer); hoverTimer = setTimeout(() => { hovering = true; loadGlance(); update(); }, 90); });
  root.addEventListener('pointerleave', () => { if (pipWin) return; clearTimeout(hoverTimer); hoverTimer = setTimeout(() => { hovering = false; update(); }, 260); });

  el.glance.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (b) { hovering = false; update(); if (b.dataset.g === 'panel') H.openPanel(); else H.popOut(); return; }
    if (pipWin && glance.list.length > 1) { glanceOpen = !glanceOpen; update(); }
  });
  el.more.addEventListener('click', () => {
    if (el.root.classList.contains('compact')) { userFolded = false; grow(); }
    else { userFolded = true; glanceOpen = false; update(); shrink(true); }
  });

  // the card follows what is inside it
  new MutationObserver(() => { userFolded = false; update(); }).observe(el.hud, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  on('items', () => { glance.at = 0; loadGlance(); });
  setInterval(() => { glance.at = 0; loadGlance(); }, 60000);
  window.addEventListener('resize', () => place(false));
  place(false);
  loadGlance();
}

export const hudEl = () => el.hud;
export const inPip = () => !!pipWin;
/** Feedback goes to the widget when ViSO is floating or the side panel is closed. */
export const active = () => !!pipWin || !H.panelOpen?.();

// ---------------------------------------------------------------------------
// Voice: the dot itself becomes the orb, what you say appears beside it.
export function voice(mode, lang) {
  voiceMode = mode;
  el.root.dataset.voice = mode;
  const label = { listening: L('Đang nghe…', 'Listening…'), thinking: L('Đang hiểu…', 'Thinking…'), speaking: L('ViSO đang nói', 'Speaking'), followup: L('Còn gì nữa không?', 'Anything else?') }[mode] || '';
  el.state.innerHTML = `<span class="lbl">${esc(label)}</span><span class="lang">${esc((lang || state.settings.voiceLang).toUpperCase())}</span>${mode === 'listening' || mode === 'followup' ? '<kbd>esc</kbd>' : ''}`;
  update();
}
export function voiceLabel(t) { const l = el.state.querySelector('.lbl'); if (l) l.textContent = t; }
export function voiceText(text, interim = '') {
  el.said.innerHTML = text || interim ? `<span>${esc(text)}${interim ? `${text ? ' ' : ''}<span class="interim">${esc(interim)}</span>` : ''}</span>` : '';
  // in the pill, a long sentence shows its newest words
  el.said.classList.remove('tail');
  if (pipWin && el.said.scrollWidth > el.said.clientWidth + 1) el.said.classList.add('tail');
}
export function voiceEnd() {
  voiceMode = '';
  delete el.root.dataset.voice;
  el.said.innerHTML = '';
  level(0);
  update();
}
export function level(l) { el.orb?.style.setProperty('--lvl', (+l || 0).toFixed(3)); }

// ---------------------------------------------------------------------------
// What the card shows, and where.
export function update() {
  if (!el.root) return;
  const hasHud = !!el.hud.querySelector('.hud:not(.out)');
  const hasVoice = !!voiceMode;
  const showGlance = !hasHud && !hasVoice && (!!pipWin || hovering);
  el.voice.hidden = !hasVoice;
  el.glance.hidden = !showGlance;
  el.root.classList.toggle('has-hud', hasHud);
  el.root.classList.toggle('has-voice', hasVoice);
  el.root.classList.toggle('g-open', glanceOpen && showGlance);
  el.card.classList.toggle('on', hasHud || hasVoice || showGlance);
  el.card.classList.toggle('wide', !!el.hud.querySelector('.hud-draft'));
  if (pipWin) fitPip();
}

function loadGlance() {
  if (glance.busy || Date.now() - glance.at < 30000) { renderGlance(); return; }
  glance.busy = true;
  const now = new Date(), end = new Date(now); end.setHours(23, 59, 59, 999);
  eventsBetween(now, end).catch(() => []).then((evs) => {
    const soon = now.getTime() - 5 * 60e3;
    const timed = [
      ...evs.filter((e) => !e.reminder).map((e) => ({ t: e.allDay ? null : new Date(e.start), text: e.title })),
      ...state.items.filter((x) => x.kind === 'reminder' && !x.done && x.due && new Date(x.due).getTime() >= soon && new Date(x.due) <= end).map((x) => ({ t: new Date(x.due), text: x.text })),
    ];
    const tasks = state.items.filter((x) => x.kind === 'task' && !x.done && x.due && new Date(x.due) <= end).map((x) => ({ t: null, task: true, text: x.text }));
    glance.list = [...timed.filter((x) => x.t).sort((a, b) => a.t - b.t), ...timed.filter((x) => !x.t), ...tasks].slice(0, 5);
    glance.at = Date.now();
  }).finally(() => { glance.busy = false; renderGlance(); update(); });
}

function when(x) {
  if (!x.t) return x.task ? L('Hôm nay', 'Today') : L('Cả ngày', 'All day');
  if (x.t <= new Date()) return L('Bây giờ', 'Now');
  return fmtTime(x.t);
}

function renderGlance() {
  if (!el.glance) return;
  const [first, ...rest] = glance.list;
  const lead = first
    ? `<div class="vw-k">${L('Tiếp theo', 'Up next')} · ${esc(when(first))}</div><div class="vw-v">${esc(first.text)}</div>`
    : pipWin
      ? `<div class="vw-k">ViSO</div><div class="vw-v">${L('Chạm vào chấm đen để nói', 'Tap the dot to talk')}</div>`
      : `<div class="vw-k">${L('Hôm nay', 'Today')}</div><div class="vw-v">${L('Không còn việc nào', 'Nothing else today')}</div>`;
  const rows = rest.slice(0, pipWin ? 4 : 2).map((x) => `<div class="vw-row"><span>${esc(when(x))}</span><b>${esc(x.text)}</b></div>`).join('');
  const foot = pipWin ? '' : `<div class="vw-foot"><span><kbd>${hotkey()}</kbd> ${L('để nói', 'to talk')}</span>
      <button class="vw-btn" type="button" data-g="panel" title="${esc(L('Mở ViSO', 'Open ViSO'))}" aria-label="${esc(L('Mở ViSO', 'Open ViSO'))}">${I.sidebar}</button>
      <button class="vw-btn" type="button" data-g="pip" title="${esc(L('Nổi trên mọi cửa sổ', 'Float above all windows'))}" aria-label="${esc(L('Nổi trên mọi cửa sổ', 'Float above all windows'))}">${I.pip}</button></div>`;
  el.glance.innerHTML = `<div class="vw-lead">${lead}</div>${rows ? `<div class="vw-list">${rows}</div>` : ''}${foot}`;
  el.glance.title = pipWin && rest.length ? L('Xem cả ngày', 'See the day') : '';
}

// ---------------------------------------------------------------------------
// Dragging (page only). A short press talks; a drag moves the dot.
function onDown(e) {
  if (pipWin || e.button !== 0) return;
  const r = el.root.getBoundingClientRect();
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: r.left, oy: r.top, moved: false };
  try { el.orb.setPointerCapture(e.pointerId); } catch {}
}
function onMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    el.root.classList.add('dragging');
    el.root.classList.remove('snap');
    hovering = false; update();
  }
  const W = window.innerWidth, Hh = window.innerHeight;
  el.root.style.left = clamp(drag.ox + dx, 4, W - SIZE - 4) + 'px';
  el.root.style.top = clamp(drag.oy + dy, 4, Hh - SIZE - 4) + 'px';
}
function onUp(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = drag.moved; drag = null;
  el.root.classList.remove('dragging');
  if (!moved) return;
  swallowClick = true; setTimeout(() => { swallowClick = false; }, 60);
  const r = el.root.getBoundingClientRect();
  const side = r.left + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right';
  saveSettings({ bubble: { side, y: +(r.top / window.innerHeight).toFixed(4) } });
  place(true);
}

/** Put the dot on its side of the screen; the card opens toward the middle. */
export function place(animate) {
  if (!el.root) return;
  if (pipWin) { el.root.style.left = el.root.style.top = ''; return; }
  const pos = state.settings.bubble || { side: 'right', y: 0.56 };
  const W = window.innerWidth, Hh = window.innerHeight;
  const x = pos.side === 'left' ? EDGE : W - SIZE - EDGE;
  const y = clamp(pos.y * Hh, TOP, Hh - SIZE - EDGE);
  el.root.classList.toggle('snap', !!animate);
  el.root.style.left = x + 'px';
  el.root.style.top = y + 'px';
  el.root.dataset.side = pos.side === 'left' ? 'left' : 'right';
  el.root.dataset.v = y + SIZE / 2 > Hh * 0.55 ? 'up' : 'down';
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The side panel opened or closed. */
export function sync() { hovering = false; place(false); update(); }

// ---------------------------------------------------------------------------
// The always-on-top pill. Its window can only change size right after a click
// or key press, so a long card waits folded until you ask for it.
export function enterPip(win) {
  pipWin = win;
  el.root.classList.add('pip');
  place(false);
  glanceOpen = false; userFolded = false;
  grownByUs = win.innerHeight > PIP_H + 24; // a window remembered at an older, bigger size
  const onGesture = () => { if (grownByUs && !needsRoom()) shrink(); };
  win.addEventListener('pointerdown', onGesture, true);
  win.addEventListener('keydown', onGesture, true);
  win.addEventListener('resize', () => update());
  renderGlance();
  loadGlance();
  update();
}
export function exitPip() {
  pipWin = null;
  el.root.classList.remove('pip', 'compact', 'g-open');
  el.more.hidden = true;
  glanceOpen = false;
  renderGlance();
  place(false);
  update();
}

function natural() {
  const c = el.root.classList.contains('compact');
  if (c) el.root.classList.remove('compact');
  const h = Math.ceil(el.root.scrollHeight);
  if (c) el.root.classList.add('compact');
  return Math.max(PIP_H, h);
}
function needsRoom() { return natural() > PIP_H + 2; }
function canResize() { try { return !!pipWin.navigator.userActivation?.isActive; } catch { return false; } }
function resizeInner(h) { try { pipWin.resizeBy(0, Math.round(h - pipWin.innerHeight)); return true; } catch (e) { console.warn('pip resize', e); return false; } }
function grow() { if (resizeInner(natural())) { grownByUs = true; el.root.classList.remove('compact'); el.more.hidden = true; setTimeout(fitPip, 120); } }
function shrink(force) {
  if (!pipWin) return;
  const target = force ? PIP_H : natural();
  if (pipWin.innerHeight > target + 2 && resizeInner(target)) { grownByUs = target > PIP_H + 2; setTimeout(fitPip, 120); }
}

function fitPip() {
  if (!pipWin) return;
  const need = natural();
  const have = pipWin.innerHeight;
  if (need <= have + 2) {
    el.root.classList.remove('compact');
    el.more.hidden = !(grownByUs && have > PIP_H + 2 && need > PIP_H + 2);
    el.more.classList.add('up');
    if (grownByUs && have > need + 2 && canResize()) shrink();
    return;
  }
  // Only something you act on (a draft, a reminder, a question) or the day you
  // asked to see unfolds by itself; a plain answer stays in two lines.
  const wants = glanceOpen || !!el.hud.querySelector('.hud[data-keep]:not(.out)');
  if (!userFolded && wants && canResize()) { grow(); return; }
  el.root.classList.add('compact');
  el.more.hidden = false;
  el.more.classList.remove('up');
}
