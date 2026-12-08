// ViSO UI: side panel, floating dot (widget.js), Orb, HUD, capture overlay, modals.
// Elements are created once and kept by reference so the whole ViSO root can
// move into the always-on-top Picture-in-Picture window and keep working.

import { state, on, saveSettings, updateItem, removeItem, addItem, exportAll, wipeAll, todayKey, persist } from './store.js';
import { L, getLang, setLang, greeting, fmtDate, fmtTime } from './i18n.js';
import { I, iconFor } from './icons.js';
import { ENV, contextLabel, snapshot } from './context.js';
import { formatWhen, localISO, parseWhen } from './timeparse.js';
import { suggestionsFor, insights, kindLabel, openSource, snooze, buildBrief } from './engine.js';
import { PROVIDERS, aiReady, testKey } from './llm.js';
import { listVoices, sttSupported, speak } from './voice.js';
import * as G from './google.js';
import * as W from './widget.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => refs[id];
const refs = {};
let H = {};                 // handlers from app.js
let tab = 'duet';
let filterQ = '';
let atKind = null;
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const hotkeyLabel = () => (isMac ? '⌥ Space' : 'Ctrl + Space');

export function initUI(handlers) {
  H = handlers;
  for (const id of ['app', 'panel', 'edge', 'hudWrap', 'orbWrap', 'orb', 'orbTranscript', 'orbState', 'captureOverlay', 'captureRect', 'captureHint', 'captureFrame', 'toasts', 'modalRoot', 'workspace', 'desktopHome', 'visoRoot', 'mbClock', 'pillScreen', 'pillGoogle', 'pillAI', 'modeWorkspace', 'modeDesktop', 'mbHelp']) refs[id] = document.getElementById(id);
  buildPanel();
  W.initWidget({ talk: () => H.talk(), openPanel: () => setPanel(true), popOut: () => H.popOut(), panelOpen });
  $('modeWorkspace').addEventListener('click', () => H.setMode('workspace'));
  $('modeDesktop').addEventListener('click', () => H.setMode('desktop'));
  $('pillScreen').addEventListener('click', () => H.shareScreen());
  $('pillGoogle').addEventListener('click', () => openSettings('google'));
  $('pillAI').addEventListener('click', () => openSettings('ai'));
  $('mbHelp').addEventListener('click', () => openHelp());
  $('orb').addEventListener('click', () => H.talk());
  on('items', () => { renderLibrary(); renderStats(); scheduleInsights(); });
  on('stats', renderStats);
  on('settings', () => { renderChrome(); });
  on('context', () => { renderContext(); if (tab === 'duet') renderLibrary(); scheduleInsights(); });
  on('screen', () => { renderChrome(); renderContext(); renderDesktopHome(); });
  on('context-changed', () => { renderContext(); scheduleInsights(); });
  setInterval(tickClock, 15000); tickClock();
  renderChrome();
}

// ---------------------------------------------------------------------------
export function setPanel(open) {
  $('app').classList.toggle('panel-closed', !open);
  W.sync();
  if (open) setTimeout(() => refs.input?.focus({ preventScroll: true }), 300);
}
export function panelOpen() { return !$('app').classList.contains('panel-closed'); }

function tickClock() {
  const now = new Date();
  $('mbClock').textContent = now.toLocaleString(getLang() === 'en' ? 'en-US' : 'vi-VN', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (refs.greet) renderGreeting();
}

export function renderChrome() {
  const s = state.settings;
  $('modeWorkspace').textContent = L('Không gian thử', 'Workspace');
  $('modeDesktop').textContent = L('Dùng trên máy', 'My desktop');
  $('modeWorkspace').classList.toggle('on', s.mode !== 'desktop');
  $('modeDesktop').classList.toggle('on', s.mode === 'desktop');
  const pill = (el, on, txt) => { el.classList.toggle('on', !!on); el.innerHTML = `<span class="dot"></span>${esc(txt)}`; };
  pill($('pillScreen'), H.screenOn?.(), H.screenOn?.() ? L('Đang thấy màn hình', 'Seeing screen') : L('Chia sẻ màn hình', 'Share screen'));
  pill($('pillGoogle'), s.googleConnected, s.googleConnected ? 'Google' : L('Kết nối Google', 'Connect Google'));
  pill($('pillAI'), aiReady(), aiReady() ? `AI · ${PROVIDERS[s.aiProvider].label.split(' ').pop()}` : L('AI: trên máy', 'AI: on-device'));
  if (refs.langToggle) refs.langToggle.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.l === s.voiceLang));
}

// ---------------------------------------------------------------------------
function buildPanel() {
  const p = $('panel');
  p.innerHTML = `
    <div class="p-head">
      <div class="p-title">ViSO</div>
      <div class="lang-toggle" id="langToggle"><button data-l="vi">VI</button><button data-l="en">EN</button></div>
      <button class="icon-btn" id="pPip">${I.pip}</button>
      <button class="icon-btn" id="pSettings">${I.gear}</button>
      <button class="icon-btn" id="pClose">${I.chevron}</button>
    </div>
    <div class="p-scroll" id="pScroll">
      <div class="greet" id="greet"></div>
      <div class="group" id="talk"></div>
      <div class="group" id="ctx"></div>
      <div class="group ins" id="insights"></div>
      <div class="tabs" id="tabs"></div>
      <div class="tab-body" id="tabBody"></div>
    </div>
    <div class="composer" id="composer">
      <div class="at-menu" id="atMenu" hidden></div>
      <div class="comp-row" id="compRow">
        <span class="comp-kind" id="compKind" hidden></span>
        <textarea class="comp-input" id="input" rows="1"></textarea>
        <button class="comp-btn send" id="send" title="Enter">${I.arrowUp}</button>
        <button class="comp-btn mic" id="mic">${I.mic}</button>
      </div>
    </div>`;
  for (const id of ['langToggle', 'pPip', 'pSettings', 'pClose', 'pScroll', 'greet', 'talk', 'ctx', 'insights', 'tabs', 'tabBody', 'composer', 'compRow', 'atMenu', 'compKind', 'input', 'send', 'mic']) refs[id] = p.querySelector('#' + id);
  refs.langToggle.addEventListener('click', (e) => { const l = e.target.dataset.l; if (l) { saveSettings({ voiceLang: l, uiLang: l }); setLang(l); rerenderAll(); H.langChanged?.(l); } });
  refs.pPip.addEventListener('click', () => H.popOut());
  refs.pSettings.addEventListener('click', () => openSettings());
  refs.pClose.addEventListener('click', () => (H.inPip?.() ? H.popOut() : setPanel(false)));
  refs.mic.addEventListener('click', () => H.talk());
  refs.send.addEventListener('click', submitComposer);
  const inp = refs.input;
  inp.addEventListener('input', () => { inp.style.height = 'auto'; inp.style.height = Math.min(120, inp.scrollHeight) + 'px'; refs.compRow.classList.toggle('has-text', !!inp.value.trim()); atMenuCheck(); });
  inp.addEventListener('keydown', (e) => {
    if (!refs.atMenu.hidden) {
      const btns = [...refs.atMenu.querySelectorAll('button')]; let i = btns.findIndex((b) => b.classList.contains('sel'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); i = (i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length; btns.forEach((b, j) => b.classList.toggle('sel', j === i)); return; }
      if (e.key === 'Enter') { e.preventDefault(); btns[Math.max(0, i)].click(); return; }
      if (e.key === 'Escape') { refs.atMenu.hidden = true; return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitComposer(); }
    if (e.key === 'Backspace' && !inp.value && atKind) { atKind = null; renderAtKind(); }
  });
  rerenderAll();
}

export function rerenderAll() {
  refs.input.placeholder = L('Nhập điều bạn cần', 'Type what you need');
  refs.pPip.title = L('Nổi trên mọi cửa sổ', 'Float above all windows');
  refs.pSettings.title = L('Cài đặt', 'Settings');
  refs.pClose.title = L('Thu gọn thành chấm nổi', 'Shrink to the floating dot');
  refs.langToggle.title = L('Ngôn ngữ nói', 'Speaking language');
  refs.mic.title = L('Nói', 'Talk');
  renderGreeting(); renderTalk(); renderContext(); renderLibrary(); renderChrome(); renderDesktopHome(); scheduleInsights();
}

function renderGreeting() {
  refs.greet.innerHTML = `<div class="date">${esc(fmtDate(new Date()))}</div><h2>${esc(greeting(state.settings.name))}</h2>`;
}
function renderStats() {
  if (!refs.stats) return;
  const d = state.stats.days[todayKey()] || {};
  refs.stats.innerHTML = `<span class="stat" title="${esc(L('Việc bạn giao cho ViSO hôm nay', 'Actions delegated today'))}"><b>${d.delegated || 0}</b> ${L('việc giao ViSO', 'delegated')}</span><span class="stat" title="${esc(L('Ước tính số lần bạn không phải mở app khác', 'Estimated app switches you skipped'))}"><b>${d.exitsAvoided || 0}</b> ${L('lần không rời app', 'exits avoided')}</span>`;
}

export function renderTalk(live = false) {
  const s = state.settings;
  const hint = sttSupported ? `${hotkeyLabel()} ${L('hoặc chạm để nói', 'or tap to talk')}` : L('Trình duyệt này chưa nghe được — dùng Chrome hoặc Edge, hoặc gõ bên dưới', 'No speech input here — use Chrome or Edge, or type below');
  refs.talk.innerHTML = `
    <button class="li talk-li" id="talkOrb" aria-label="${esc(L('Nói với ViSO', 'Talk to ViSO'))}">
      <span class="orb-mark ${live ? 'live' : ''}"><span class="bars"><i></i><i></i><i></i><i></i><i></i></span></span>
      <span class="li-main"><span class="li-t" style="display:block">${live ? L('Đang nghe…', 'Listening…') : L('Nói điều bạn cần', 'Say what you need')}</span><span class="li-s" style="display:block">${esc(hint)}</span></span>
    </button>
    <div class="li"><span class="li-ico">${I.waveform}</span><span class="li-main"><span class="li-t" style="display:block">${L('Rảnh tay', 'Hands-free')}</span><span class="li-s" style="display:block">${L('Nói “Hey ViSO” từ bất kỳ đâu', 'Say “Hey ViSO” from anywhere')}</span></span>
      <span class="switch ${s.handsFree ? 'on' : ''}" id="swWake" role="switch" aria-checked="${s.handsFree}" aria-label="${esc(L('Rảnh tay', 'Hands-free'))}" tabindex="0"><span class="sw"></span></span></div>`;
  refs.talk.querySelector('#talkOrb').addEventListener('click', () => H.talk());
  const sw = (id, key, after) => { const el = refs.talk.querySelector(id); const f = () => { saveSettings({ [key]: !state.settings[key] }); el.classList.toggle('on', state.settings[key]); el.setAttribute('aria-checked', state.settings[key]); after && after(state.settings[key]); }; el.addEventListener('click', f); el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } }); };
  sw('#swWake', 'handsFree', (v) => H.setHandsFree(v));
}

export function renderContext() {
  if (!refs.ctx) return;
  const snap = snapshot();
  const lang = getLang();
  const paused = state.settings.contextPaused;
  let icon = I[(ENV[snap.env] || ENV.unknown).icon] || I.screen, val;
  if (paused) { icon = I.eyeOff; val = L('Đã tạm dừng đọc ngữ cảnh', 'Context reading paused'); }
  else if (snap.private) { icon = I.lock; val = L('Màn hình riêng tư — ViSO không đọc', 'Private screen — ViSO is not reading it'); }
  else if (snap.mode === 'none') { val = L('Chưa thấy gì — chia sẻ màn hình hoặc dùng Không gian thử', 'Nothing yet — share your screen or use the Workspace'); }
  else val = contextLabel(snap, lang) || snap.title;
  refs.ctx.innerHTML = `<div class="li ${snap.private ? 'private' : ''}"><span class="li-ico">${icon}</span><div class="li-main"><div class="li-s" style="margin:0">${esc(L('Đang xem', 'Looking at'))}</div><div class="li-t" title="${esc(val)}">${esc(val)}</div></div>
    <button class="icon-btn" id="ctxRegion" title="${esc(L('Khoanh vùng “cái này”', 'Draw around “this”'))}">${I.region}</button>
    <button class="icon-btn ${paused ? 'on' : ''}" id="ctxPause" title="${esc(paused ? L('Bật lại', 'Resume') : L('Tạm dừng đọc ngữ cảnh', 'Pause context'))}">${paused ? I.eyeOff : I.eye}</button></div>`;
  refs.ctx.querySelector('#ctxPause').addEventListener('click', () => { saveSettings({ contextPaused: !state.settings.contextPaused }); renderContext(); });
  refs.ctx.querySelector('#ctxRegion').addEventListener('click', () => H.talk({ region: true }));
}

let insightTimer = 0;
function scheduleInsights() {
  clearTimeout(insightTimer);
  insightTimer = setTimeout(async () => {
    const list = await insights(snapshot(), getLang());
    refs.insights.innerHTML = list.map((x, i) => `<div class="li ${x.kind}"><span class="i-dot"></span><span class="li-main"><span class="li-t" style="display:block">${esc(x.text)}</span></span>${x.command ? `<button class="ia" data-i="${i}">${L('Làm', 'Do it')}</button>` : ''}</div>`).join('');
    refs.insights.querySelectorAll('.ia').forEach((b) => b.addEventListener('click', () => H.command(list[+b.dataset.i].command, { source: 'typed' })));
  }, 350);
}

// ---------------------------------------------------------------------------
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const endOfToday = () => { const d = startOfToday(); d.setDate(d.getDate() + 1); return d; };
function renderTabs() {
  const counts = {
    today: state.items.filter((x) => !x.done && ((x.due && new Date(x.due) < endOfToday()) || (x.start && new Date(x.start) < endOfToday() && new Date(x.start) >= startOfToday()))).length,
    tasks: state.items.filter((x) => (x.kind === 'task' || x.kind === 'reminder') && !x.done).length,
    notes: state.items.filter((x) => x.kind === 'note' || x.kind === 'clip').length,
  };
  const T = [['duet', L('Trò chuyện', 'Duet'), ''], ['today', L('Hôm nay', 'Today'), counts.today], ['tasks', L('Việc', 'To-dos'), counts.tasks], ['notes', L('Ghi chú', 'Notes'), counts.notes]];
  refs.tabs.innerHTML = `<div class="seg">${T.map(([id, label, n]) => `<button data-t="${id}" class="${tab === id ? 'on' : ''}">${esc(label)}${n ? `<span class="n">${n}</span>` : ''}</button>`).join('')}</div>`;
  refs.tabs.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.t; renderLibrary(); }));
}

const convoNodes = [];   // kept across re-renders so the Duet history survives tab switches
export function renderLibrary() {
  renderTabs();
  const body = refs.tabBody;
  if (tab === 'duet') {
    const snap = snapshot();
    const sug = suggestionsFor(snap.env, getLang()).slice(0, 3);
    body.innerHTML = `<div class="section-t"><span>${esc(L('Thử nói', 'Try saying'))}</span></div>
      <div class="group sugs" id="sugChips">${sug.map((s, i) => `<button class="li sug" data-i="${i}"><span class="li-main"><span class="li-t" style="display:block">${esc(s.text)}</span></span>${s.learned ? `<span class="sug-tag">${esc(L('Hay dùng', 'Frequent'))}</span>` : ''}</button>`).join('')}</div>
      <div class="convo" id="convo"></div>`;
    body.querySelectorAll('#sugChips .sug').forEach((b) => b.addEventListener('click', () => H.command(sug[+b.dataset.i].text, { source: 'typed' })));
    const c = body.querySelector('#convo');
    if (!convoNodes.length) c.innerHTML = `<div class="empty">${L('Bôi đen hoặc khoanh vùng thứ bạn đang xem rồi nói, hoặc chọn một câu ở trên.', 'Highlight or draw around what you see and speak, or pick a line above.')}</div>`;
    convoNodes.slice(-24).forEach((n) => c.appendChild(n));
    refs.convo = c;
    requestAnimationFrame(() => { refs.pScroll.scrollTop = refs.pScroll.scrollHeight; });
    return;
  }
  let items = state.items.slice();
  if (filterQ) { const q = filterQ.toLowerCase(); items = items.filter((x) => (x.text + ' ' + (x.collection || '') + ' ' + (x.source?.label || '')).toLowerCase().includes(q)); }
  let html = `<div class="search">${I.search}<input id="libSearch" placeholder="${esc(L('Tìm trong bộ nhớ ViSO…', 'Search ViSO memory…'))}" value="${esc(filterQ)}"></div>`;
  if (tab === 'today') {
    html += `<div id="briefBox" class="tab-body"><div class="empty">${L('Đang gom lịch hôm nay…', 'Gathering today…')}</div></div>`;
  } else if (tab === 'tasks') {
    const rem = items.filter((x) => x.kind === 'reminder').sort((a, b) => (a.done - b.done) || (new Date(a.due || 8.64e15) - new Date(b.due || 8.64e15)));
    const tasks = items.filter((x) => x.kind === 'task');
    const noDl = tasks.filter((x) => !x.due).sort((a, b) => a.done - b.done), dl = tasks.filter((x) => x.due).sort((a, b) => (a.done - b.done) || (new Date(a.due) - new Date(b.due)));
    html += group(L('Lời nhắc', 'Reminders'), rem) + group(L('Việc có hạn', 'With a deadline'), dl) + group(L('Việc không hạn', 'No deadline'), noDl);
    if (!rem.length && !tasks.length) html += `<div class="empty">${L('Chưa có việc nào. Thử nói: “Nhắc tôi gọi Khang lúc 3 giờ chiều”.', 'Nothing yet. Try: “Remind me to call Khang at 3pm”.')}</div>`;
  } else {
    const notes = items.filter((x) => x.kind === 'note' || x.kind === 'clip' || x.kind === 'draft');
    const groups = {};
    for (const n of notes) (groups[n.collection || (n.kind === 'draft' ? L('Bản nháp', 'Drafts') : L('Chưa phân loại', 'Unsorted'))] ||= []).push(n);
    const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length);
    html += keys.map((k) => group(k, groups[k], true)).join('') || `<div class="empty">${L('Chưa có ghi chú. Thử nói: “Lưu ý tưởng: …”.', 'No notes yet. Try: “Save this idea: …”.')}</div>`;
  }
  body.innerHTML = html;
  const s = body.querySelector('#libSearch');
  s.addEventListener('input', () => { filterQ = s.value; const pos = s.selectionStart; renderLibrary(); const n = refs.tabBody.querySelector('#libSearch'); n.focus(); n.setSelectionRange(pos, pos); });
  wireCards(body);
  if (tab === 'today') fillBrief(body.querySelector('#briefBox'));
}

async function fillBrief(box) {
  const b = await buildBrief();
  const evs = b.events.map((e) => `<div class="card"><span class="c-ico">${I.cal}</span><div class="c-main"><div class="c-text">${esc(e.title)}</div><div class="c-meta"><span>${esc(e.allDay ? L('Cả ngày', 'All day') : fmtTime(e.start))}</span>${e.source === 'google' ? '<span>Google</span>' : e.source === 'demo' ? `<span>${L('lịch demo', 'demo calendar')}</span>` : ''}</div></div>${e.link ? `<a class="icon-btn" href="${esc(e.link)}" target="_blank" rel="noopener">${I.open}</a>` : ''}</div>`).join('');
  const rest = [...b.reminders, ...b.tasks].map(cardHTML).join('');
  box.innerHTML = `${b.unread != null ? `<div class="group ins"><div class="li"><span class="i-dot"></span><span class="li-main"><span class="li-t" style="display:block">${b.unread} ${L('thư chưa đọc', 'unread emails')}</span></span><button class="ia" id="bUnread">${L('Tóm tắt', 'Summarize')}</button></div></div>` : ''}
    <div class="group-t">${L('Lịch hôm nay', "Today's calendar")}</div>${evs ? `<div class="cards">${evs}</div>` : `<div class="empty">${L('Không còn lịch nào hôm nay.', 'No more events today.')}</div>`}
    <div class="group-t">${L('Cần làm hôm nay', 'Due today')}</div>${rest ? `<div class="cards">${rest}</div>` : `<div class="empty">${L('Không có gì đến hạn.', 'Nothing due.')}</div>`}`;
  box.querySelector('#bUnread')?.addEventListener('click', () => H.command(L('tóm tắt email chưa đọc', 'summarize my unread email'), { source: 'typed' }));
  wireCards(box);
}

function group(title, list, folder = false) {
  if (!list.length) return '';
  return `<div class="group-t">${esc(title)} <span class="muted">${list.length}</span></div><div class="cards">${list.map(cardHTML).join('')}</div>`;
}

function cardHTML(it) {
  const lang = getLang();
  const kindIcon = { note: I.spark, clip: I.bookmark, reminder: I.bell, event: I.cal, draft: I.pen }[it.kind];
  const lead = it.kind === 'task' ? `<button class="c-check" data-act="toggle" aria-label="${esc(L('Xong', 'Done'))}">${I.check}</button>` : `<span class="c-ico">${kindIcon || I.spark}</span>`;
  const due = it.due || it.start;
  const over = due && !it.done && new Date(due) < new Date();
  const meta = [
    due ? `<span class="c-due ${over ? 'over' : ''}">${esc(formatWhen(due, lang))}${it.repeat ? ' ↻' : ''}</span>` : '',
    it.trigger === 'context' ? `<span>${L('khi mở lại ngữ cảnh', 'when you return to it')}</span>` : '',
    it.assignee ? `<span class="c-person">→ ${esc(it.assignee)}</span>` : it.person ? `<span class="c-person">${esc(it.person)}</span>` : '',
    it.collection && tab !== 'notes' ? `<span>${esc(it.collection)}</span>` : '',
    it.links?.gcal ? '<span>Google Calendar</span>' : '',
    it.source?.label ? `<span class="c-src" data-act="source" title="${esc(L('Quay lại nguồn', 'Return to source'))}">${I.link}${esc(it.source.label)}</span>` : '',
    it.organized ? `<span title="${esc(it.organized)}">${L('Tự sắp xếp', 'Auto-sorted')}</span>` : '',
  ].filter(Boolean).join('');
  return `<div class="card ${it.done ? 'done' : ''}" data-id="${it.id}">${lead}<div class="c-main"><div class="c-text">${esc(it.text)}</div>${it.image ? `<img class="thumb" src="${it.image}" alt="">` : ''}<div class="c-meta">${meta}</div></div>
    <button class="icon-btn c-menu" data-act="menu" aria-label="${esc(L('Tuỳ chọn', 'Options'))}">${I.more}</button></div>`;
}

function wireCards(root) {
  root.querySelectorAll('.card').forEach((card) => {
    const id = card.dataset.id; if (!id) return;
    const it = () => state.items.find((x) => x.id === id);
    card.querySelector('[data-act=toggle]')?.addEventListener('click', () => updateItem(id, { done: !it().done }));
    card.querySelector('[data-act=source]')?.addEventListener('click', () => { if (!openSource(it().source)) toast(L('Nguồn này không mở lại được.', "Can't reopen this source.")); });
    card.querySelector('[data-act=menu]')?.addEventListener('click', (e) => { e.stopPropagation(); cardMenu(card, it()); });
  });
}

function ask(q, def = '') { const w = refs.panel?.ownerDocument?.defaultView || window; return w.prompt(q, def); }
function cardMenu(card, it) {
  card.ownerDocument.querySelectorAll('.menu').forEach((m) => m.remove());
  const m = card.ownerDocument.createElement('div'); m.className = 'menu';
  const opts = [
    [I.pen, L('Sửa', 'Edit'), () => { const t = ask(L('Sửa nội dung', 'Edit'), it.text); if (t != null && t.trim()) updateItem(it.id, { text: t.trim() }); }],
    ...(it.kind !== 'event' ? [[I.cal, L('Đặt/đổi giờ', 'Set / change time'), () => { const t = ask(L('Khi nào? (vd: mai 9h, thứ 6 3 giờ chiều)', 'When? (e.g. tomorrow 9am, Friday 3pm)')); if (!t) return; const w = parseWhen(t); if (w.date) updateItem(it.id, { due: localISO(w.date), firedAt: null, kind: it.kind === 'note' || it.kind === 'clip' ? 'reminder' : it.kind }); else toast(L('Không hiểu thời gian đó.', "Couldn't read that time.")); }]] : []),
    [I.folder, L('Chuyển nhóm', 'Move to group'), () => { const t = ask(L('Tên nhóm (để trống = bỏ nhóm)', 'Group name (empty = none)'), it.collection || ''); if (t != null) updateItem(it.id, { collection: t.trim() || null }); }],
    ...(it.kind === 'task' || it.kind === 'reminder' ? [[I.check, it.done ? L('Đánh dấu chưa xong', 'Mark not done') : L('Đánh dấu xong', 'Mark done'), () => updateItem(it.id, { done: !it.done })]] : []),
    ...(it.kind === 'reminder' && it.due ? [[I.bell, L('Nhắc lại sau 10 phút', 'Snooze 10 min'), () => snooze(it.id, 10)]] : []),
    ...(it.kind === 'draft' ? [[I.open, L('Chép bản nháp', 'Copy draft'), () => navigator.clipboard.writeText(it.text).then(() => toast(L('Đã chép', 'Copied')))]] : []),
    ...(it.source ? [[I.link, L('Quay lại nguồn', 'Return to source'), () => openSource(it.source)]] : []),
    ...(it.links?.gcalLink ? [[I.open, 'Google Calendar', () => window.open(it.links.gcalLink, '_blank', 'noopener')]] : []),
    [I.trash, L('Xoá', 'Delete'), () => { const copy = { ...it }; removeItem(it.id); toast(L('Đã xoá.', 'Deleted.'), { undo: () => addItem(copy) }); }, 'danger'],
  ];
  m.innerHTML = opts.map(([ic, label, , cls], i) => `<button data-i="${i}" class="${cls || ''}">${ic}${esc(label)}</button>`).join('');
  card.appendChild(m);
  m.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); m.remove(); opts[+b.dataset.i][2](); }));
  setTimeout(() => card.ownerDocument.addEventListener('click', () => m.remove(), { once: true }), 0);
}

// ---------------------------------------------------------------------------
// Composer
function atMenuCheck() {
  const v = refs.input.value;
  if (v === '@') {
    const kinds = [['note', I.spark, L('Ghi chú', 'Note')], ['reminder', I.bell, L('Lời nhắc', 'Reminder')], ['task', I.check, L('Việc', 'Task')]];
    refs.atMenu.innerHTML = kinds.map(([k, ic, l], i) => `<button data-k="${k}" class="${i === 0 ? 'sel' : ''}">${ic}${esc(l)}</button>`).join('');
    refs.atMenu.hidden = false;
    refs.atMenu.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { atKind = b.dataset.k; refs.input.value = ''; refs.atMenu.hidden = true; renderAtKind(); refs.input.focus(); }));
  } else refs.atMenu.hidden = true;
}
function renderAtKind() {
  refs.compKind.hidden = !atKind;
  refs.compKind.textContent = atKind ? '@' + kindLabel(atKind) : '';
}
function submitComposer() {
  const v = refs.input.value.trim();
  if (!v) return;
  let cmd = v;
  if (atKind === 'note') cmd = (getLang() === 'en' ? 'note: ' : 'ghi chú: ') + v;
  else if (atKind === 'reminder') cmd = (getLang() === 'en' ? 'remind me to ' : 'nhắc tôi ') + v;
  else if (atKind === 'task') cmd = (getLang() === 'en' ? 'add a task: ' : 'thêm việc: ') + v;
  refs.input.value = ''; refs.input.style.height = 'auto'; refs.compRow.classList.remove('has-text'); atKind = null; renderAtKind();
  H.command(cmd, { source: 'typed', shown: v });
}
export function focusComposer() { setPanel(true); refs.input.focus(); }
export function setMicLive(on) { refs.mic.classList.toggle('live', on); renderTalk(on); }

// ---------------------------------------------------------------------------
// Conversation
export function addUserBubble(text, via) {
  const d = document.createElement('div'); d.className = 'bubble user';
  d.innerHTML = esc(text);
  d.title = via === 'voice' ? L('Bằng giọng nói', 'Spoken') : L('Đã gõ', 'Typed');
  convoNodes.push(d);
  if (tab !== 'duet') { tab = 'duet'; renderLibrary(); return; }
  if (refs.convo) { refs.convo.querySelector('.empty')?.remove(); refs.convo.appendChild(d); refs.pScroll.scrollTop = refs.pScroll.scrollHeight; }
}
export function addResults(results) {
  const shown = results.filter((r) => r.hud || r.list?.length);
  if (!shown.length) return;
  const d = document.createElement('div'); d.className = 'bubble viso';
  d.innerHTML = shown.map((r, i) => resultHTML(r, i)).join('');
  wireResult(d, shown);
  convoNodes.push(d);
  if (tab === 'duet' && refs.convo) { refs.convo.appendChild(d); refs.pScroll.scrollTop = refs.pScroll.scrollHeight; }
}
function resultHTML(r, i) {
  const cls = !r.ok ? 'fail' : r.warn ? 'warn' : QUIET_ICONS.includes(r.icon) ? 'info' : '';
  return `<div class="res ${cls}" data-i="${i}"><span class="res-ico">${iconFor(r.ok ? r.icon || 'check' : 'alert')}</span><div class="res-body">
    <div>${esc(r.hud || '')}</div>
    ${r.sub ? `<div class="res-sub">${esc(r.sub)}</div>` : ''}
    ${r.draft ? `<div class="res-sub">${esc(r.draft.text)}</div>` : ''}
    ${r.thumb ? `<img class="thumb" src="${r.thumb}" alt="">` : ''}
    ${r.chip ? `<span class="ctx-chip">${I.link}${esc(r.chip)}</span>` : ''}
    ${r.list?.length ? `<div class="res-list">${r.list.map((row, j) => `<button class="res-row" data-row="${j}"><div>${esc(row.title)}</div>${row.sub ? `<div class="rs">${esc(row.sub)}</div>` : ''}</button>`).join('')}</div>` : ''}
    <div class="res-actions">
      ${r.item && r.ok && !r.draft ? `<button class="btn btn-line btn-sm" data-act="undo">${L('Hoàn tác', 'Undo')}</button>` : ''}
      ${r.open ? `<button class="btn btn-line btn-sm" data-act="open">${L('Mở', 'Open')}</button>` : ''}
      ${r.offer ? `<button class="btn btn-line btn-sm" data-act="offer">${esc(r.offer.label)}</button>` : ''}
      ${r.chips ? r.chips.map((c, k) => `<button class="btn btn-line btn-sm" data-chip="${k}">${esc(c)}</button>`).join('') : ''}
    </div></div></div>`;
}
function wireResult(root, shown) {
  root.querySelectorAll('.res').forEach((el) => {
    const r = shown[+el.dataset.i];
    el.querySelector('[data-act=undo]')?.addEventListener('click', (e) => { if (r.item) { removeItem(r.item.id); e.target.closest('button').remove(); toast(L('Đã hoàn tác.', 'Undone.')); } });
    el.querySelector('[data-act=open]')?.addEventListener('click', () => openTarget(r.open));
    el.querySelector('[data-act=offer]')?.addEventListener('click', () => H.offer(r.offer));
    el.querySelectorAll('[data-row]').forEach((b) => b.addEventListener('click', () => { const row = r.list[+b.dataset.row]; if (row.open) openTarget(row.open); }));
    el.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => H.command(r.chips[+b.dataset.chip], { source: 'typed' })));
  });
}
export function openTarget(o) {
  if (!o) return;
  if (o.url) window.open(o.url, '_blank', 'noopener');
  else if (o.source) openSource(o.source);
}

// ---------------------------------------------------------------------------
// Orb
export function showOrb(mode, lang) {
  if (W.active()) { $('orbWrap').hidden = true; W.voice(mode, lang); return; }
  const w = $('orbWrap');
  w.hidden = false;
  w.className = `orb-wrap ${mode}`;
  const label = { listening: L('Đang nghe…', 'Listening…'), thinking: L('Đang hiểu…', 'Thinking…'), speaking: L('ViSO đang nói', 'Speaking'), followup: L('Còn gì nữa không?', 'Anything else?') }[mode] || '';
  $('orbState').innerHTML = `<span id="orbLabel">${esc(label)}</span><span class="lang">${(lang || state.settings.voiceLang).toUpperCase()}</span>${mode === 'listening' || mode === 'followup' ? '<kbd>esc</kbd>' : ''}`;
}
export function setOrbLabel(text) { const l = $('orbState').querySelector('#orbLabel'); if (l) l.textContent = text; W.voiceLabel(text); }
export function setOrbLevel(l) { $('orb').style.setProperty('--lvl', l.toFixed(3)); W.level(l); }
export function setTranscript(text, interim = '') {
  $('orbTranscript').innerHTML = text || interim ? `${esc(text)}${interim ? ` <span class="interim">${esc(interim)}</span>` : ''}` : '';
  W.voiceText(text, interim);
}
export function hideOrb() { $('orbWrap').hidden = true; setTranscript(''); setOrbLevel(0); W.voiceEnd(); }

// ---------------------------------------------------------------------------
// HUD — drops from the top, says one line, gets out of the way after 1.5s.
let hudTimer = 0;
// The HUD lands beside the floating dot when ViSO is floating or the panel is
// closed, and drops from the top of the screen otherwise.
const hudHost = () => (W.active() ? W.hudEl() : $('hudWrap'));
const allHuds = () => [...$('hudWrap').querySelectorAll('.hud'), ...W.hudEl().querySelectorAll('.hud')];
export function dismissHUD() {
  clearTimeout(hudTimer);
  allHuds().forEach((h) => { h.classList.add('out'); setTimeout(() => h.remove(), 340); });
}
/** Text in the open draft box, so Enter can use it from anywhere. */
export function draftText() { const t = allHuds().map((h) => h.querySelector('.hud-draft')).find(Boolean); return t ? t.value : undefined; }
const QUIET_ICONS = ['help', 'eye', 'mail', 'memory', 'chat', 'wave', 'brief', 'sun', 'cal', 'drive', 'alert'];
export function showHUD(results, { onDraft } = {}) {
  dismissHUD();
  const wrap = hudHost();
  const shown = results.filter((r) => r.hud && !r.silent);
  if (!shown.length) return;
  const keep = shown.some((r) => r.keepOpen || r.draft || r.followUp || r.list?.length);
  const long = shown.reduce((a, r) => a + (r.hud || '').length, 0) > 90 || shown.length > 1;
  const hasUndo = shown.some((r) => r.item && !r.draft);
  const ms = keep ? 0 : (long ? Math.max(state.settings.hudMs, 3500) : state.settings.hudMs) + (hasUndo ? 1200 : 0);
  const h = document.createElement('div');
  const lead = shown[0];
  const cls = shown.some((r) => !r.ok) ? 'fail' : shown.some((r) => r.warn) ? 'warn' : (lead.draft || QUIET_ICONS.includes(lead.icon)) ? 'info' : '';
  h.className = `hud ${cls}`;
  if (keep) h.dataset.keep = '1';
  const draft = shown.find((r) => r.draft);
  const body = shown.map((r) => `<div class="hud-text">${esc(r.hud)}</div>${r.ctxTag ? `<div class="hud-ctx">${I.link}<span>${esc(r.chip || r.ctxTag.replace(/^\s*\[[^:]*:\s*|\]\s*$/g, ''))}</span></div>` : ''}${r.sub ? `<div class="hud-sub">${esc(r.sub.slice(0, 600))}</div>` : ''}${r.thumb ? `<img src="${r.thumb}" alt="">` : ''}${r.list?.length ? `<div class="hud-sub">${r.list.slice(0, 5).map((x) => '• ' + esc(x.title) + (x.sub ? ` — <span class="muted">${esc(x.sub)}</span>` : '')).join('<br>')}</div>` : ''}`).join('');
  h.innerHTML = `<span class="hud-ico">${iconFor(lead.ok ? (lead.icon || 'check') : 'alert')}</span><div class="hud-main">${body}
    ${draft ? `<div class="hud-cue"><kbd>↩</kbd> ${L('dùng', 'use')} · <kbd>esc</kbd> ${L('bỏ', 'discard')}</div><textarea class="hud-draft" id="hudDraft" spellcheck="false">${esc(draft.draft.text)}</textarea>
      <div class="hud-actions"><button class="btn btn-accent" data-d="insert">${L('Dùng bản nháp', 'Use draft')} <kbd>↩</kbd></button>
      ${state.settings.googleConnected ? `<button class="btn btn-line" data-d="gmail">${L('Nháp trong Gmail', 'Draft in Gmail')} <kbd>⇧↩</kbd></button><button class="btn btn-line" data-d="send">${L('Gửi', 'Send')} <kbd>${isMac ? '⌘↩' : 'Ctrl ↩'}</kbd></button>` : ''}
      <button class="btn btn-line" data-d="discard">${L('Huỷ', 'Discard')} <kbd>esc</kbd></button></div>` : ''}
    ${!draft && keep ? `<div class="hud-actions"><button class="btn btn-line btn-sm" data-x="close">${L('Đóng', 'Close')} <kbd>esc</kbd></button>${shown.find((r) => r.open) ? `<button class="btn btn-line btn-sm" data-x="open">${L('Mở', 'Open')}</button>` : ''}${shown.find((r) => r.offer) ? `<button class="btn btn-line btn-sm" data-x="offer">${esc(shown.find((r) => r.offer).offer.label)}</button>` : ''}${shown.find((r) => r.chips)?.chips?.map((c, k) => `<button class="btn btn-line btn-sm" data-chip="${k}">${esc(c)}</button>`).join('') || ''}</div>` : ''}
    ${!keep && hasUndo ? `<div class="hud-actions"><button class="btn btn-line btn-sm" data-x="undo">${L('Hoàn tác', 'Undo')}</button></div>` : ''}
    ${ms ? `<div class="hud-timer" style="animation-duration:${ms}ms"></div>` : ''}</div>`;
  wrap.appendChild(h);
  const ta = h.querySelector('#hudDraft');
  if (ta) {
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(340, ta.scrollHeight + 2) + 'px'; };
    fit(); ta.addEventListener('input', fit);
    setTimeout(() => ta.focus({ preventScroll: true }), 60);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onDraft('insert', ta.value); }
      else if (e.key === 'Enter' && e.shiftKey && state.settings.googleConnected) { e.preventDefault(); onDraft('gmail', ta.value); }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && state.settings.googleConnected) { e.preventDefault(); onDraft('send', ta.value); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDraft('discard'); }
    });
  }
  h.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => onDraft(b.dataset.d, ta?.value)));
  h.querySelector('[data-x=close]')?.addEventListener('click', () => { dismissHUD(); H.closeHUD?.(); });
  h.querySelector('[data-x=open]')?.addEventListener('click', () => openTarget(shown.find((r) => r.open).open));
  h.querySelector('[data-x=offer]')?.addEventListener('click', () => H.offer(shown.find((r) => r.offer).offer));
  h.querySelector('[data-x=undo]')?.addEventListener('click', () => { dismissHUD(); H.command(L('hoàn tác', 'undo'), { source: 'typed' }); });
  h.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => H.command(shown.find((r) => r.chips).chips[+b.dataset.chip], { source: 'typed' })));
  if (ms) hudTimer = setTimeout(dismissHUD, ms);
}
export function showReminderHUD(it, { onDone, onSnooze }) {
  dismissHUD();
  const h = document.createElement('div'); h.className = 'hud info'; h.dataset.keep = '1';
  h.innerHTML = `<span class="hud-ico">${I.bell}</span><div class="hud-main"><div class="hud-text">${L('Nhắc bạn', 'Reminder')}: ${esc(it.text)}</div>${it.source?.label ? `<span class="ctx-chip">${I.link}${esc(it.source.label)}</span>` : ''}
    <div class="hud-actions"><button class="btn btn-accent btn-sm" data-r="done">${L('Xong', 'Done')}</button><button class="btn btn-line btn-sm" data-r="snooze">${L('10 phút nữa', 'In 10 min')}</button>${it.source ? `<button class="btn btn-line btn-sm" data-r="open">${L('Mở nguồn', 'Open source')}</button>` : ''}</div></div>`;
  hudHost().appendChild(h);
  h.querySelector('[data-r=done]').addEventListener('click', () => { onDone(); dismissHUD(); });
  h.querySelector('[data-r=snooze]').addEventListener('click', () => { onSnooze(); dismissHUD(); });
  h.querySelector('[data-r=open]')?.addEventListener('click', () => { openSource(it.source); dismissHUD(); });
}
export function showUndoSend(text, ms, onCancel) {
  dismissHUD();
  const h = document.createElement('div'); h.className = 'hud info'; h.dataset.keep = '1';
  h.innerHTML = `<span class="hud-ico">${I.send}</span><div class="hud-main"><div class="hud-text">${esc(text)}</div><div class="hud-actions"><button class="btn btn-line btn-sm" id="undoSend">${L('Rút lại', 'Undo send')}</button></div><div class="hud-timer" style="animation-duration:${ms}ms"></div></div>`;
  hudHost().appendChild(h);
  h.querySelector('#undoSend').addEventListener('click', () => onCancel());
  return () => h.remove();
}
export function hudVisible() { return allHuds().some((h) => !h.classList.contains('out')); }

// The always-on-top window shows only the floating pill.
export function enterPip(win) { W.enterPip(win); }
export function exitPip() { W.exitPip(); }
export const PIP_SIZE = { width: W.PIP_W, height: W.PIP_H };

// ---------------------------------------------------------------------------
// Capture overlay (Master Prompt "Capture State"): dim, draw a box around "this".
let drag = null;
export function showOverlay({ frame = null, regionOnly = false } = {}) {
  const o = $('captureOverlay');
  o.hidden = false;
  o.classList.toggle('nodim', !state.settings.dimOnCapture && !frame);
  $('captureRect').hidden = true;
  const img = $('captureFrame');
  if (frame) { img.src = frame; img.hidden = false; } else { img.hidden = true; img.removeAttribute('src'); }
  $('captureHint').textContent = regionOnly ? L('Kéo chuột khoanh vùng “cái này”, rồi nói · Esc để huỷ', 'Drag around “this”, then speak · Esc to cancel') : L('Đang nghe — cứ nói. Kéo chuột để khoanh vùng “cái này” · Esc huỷ', 'Listening — just speak. Drag to draw around “this” · Esc cancels');
  o.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY }; try { o.setPointerCapture(e.pointerId); } catch {} updateRect(e); $('captureRect').hidden = false; };
  o.onpointermove = (e) => { if (drag) updateRect(e); };
  o.onpointerup = (e) => {
    if (!drag) return;
    const r = rectFrom(drag, e); drag = null;
    if (r.w < 14 || r.h < 14) { $('captureRect').hidden = true; return; }
    H.regionDrawn(r, frame ? frameRect(r) : null);
  };
}
function rectFrom(a, e) { return { x: Math.min(a.x, e.clientX), y: Math.min(a.y, e.clientY), w: Math.abs(e.clientX - a.x), h: Math.abs(e.clientY - a.y) }; }
function updateRect(e) { const r = rectFrom(drag, e); Object.assign($('captureRect').style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); }
function frameRect(r) {
  const img = $('captureFrame'); const b = img.getBoundingClientRect();
  const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
  const s = Math.min(b.width / nw, b.height / nh); const dw = nw * s, dh = nh * s;
  const ox = b.left + (b.width - dw) / 2, oy = b.top + (b.height - dh) / 2;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  return { space: 'frame', x: clamp((r.x - ox) / dw), y: clamp((r.y - oy) / dh), w: clamp(r.w / dw), h: clamp(r.h / dh) };
}
export function hideOverlay() { const o = $('captureOverlay'); o.hidden = true; o.onpointerdown = o.onpointermove = o.onpointerup = null; drag = null; }

// ---------------------------------------------------------------------------
export function toast(text, { undo, ms = 3200 } = {}) {
  if (W.inPip()) {
    if (allHuds().some((h) => !h.classList.contains('out') && h.querySelector('.hud-draft, [data-r]'))) return;
    showHUD([{ ok: true, icon: 'help', hud: text }]);
    return;
  }
  const t = document.createElement('div'); t.className = 'toast';
  t.innerHTML = `<span>${esc(text)}</span>${undo ? `<button class="btn btn-sm">${L('Hoàn tác', 'Undo')}</button>` : ''}`;
  if (undo) t.querySelector('button').addEventListener('click', () => { undo(); t.remove(); });
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// ---------------------------------------------------------------------------
// Modals
function modal(title, bodyHTML, { nav } = {}) {
  closeModal();
  const back = document.createElement('div'); back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-h"><h3>${esc(title)}</h3><button class="icon-btn" id="mClose" aria-label="Close">${I.close}</button></div>${nav || ''}<div class="modal-b" id="mBody">${bodyHTML}</div></div>`;
  $('modalRoot').appendChild(back);
  back.addEventListener('click', (e) => { if (e.target === back) closeModal(); });
  back.querySelector('#mClose').addEventListener('click', closeModal);
  return back;
}
export function closeModal() { $('modalRoot').innerHTML = ''; }
export function modalOpen() { return !!$('modalRoot').firstChild; }

export function openSettings(section = 'general') {
  const sections = [['general', L('Chung', 'General')], ['voice', L('Giọng nói', 'Voice')], ['ai', 'AI'], ['google', 'Google'], ['privacy', L('Riêng tư', 'Privacy')], ['data', L('Dữ liệu & số liệu', 'Data & metrics')]];
  const nav = `<div class="modal-nav">${sections.map(([id, l]) => `<button data-s="${id}" class="${id === section ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const back = modal(L('Cài đặt ViSO', 'ViSO settings'), '', { nav });
  const body = back.querySelector('#mBody');
  const render = (sec) => { back.querySelectorAll('.modal-nav button').forEach((b) => b.classList.toggle('on', b.dataset.s === sec)); body.innerHTML = SETTINGS[sec](); WIRE[sec]?.(body); };
  back.querySelectorAll('.modal-nav button').forEach((b) => b.addEventListener('click', () => render(b.dataset.s)));
  render(section);
}

const S = () => state.settings;
const SETTINGS = {
  general: () => `
    <div class="grid2"><div class="field"><label>${L('Tên của bạn', 'Your name')}</label><input type="text" id="fName" value="${esc(S().name)}" placeholder="${L('Tên bạn', 'Your name')}"></div>
    <div class="field"><label>${L('Ngôn ngữ', 'Language')}</label><select id="fLang"><option value="vi" ${S().voiceLang === 'vi' ? 'selected' : ''}>Tiếng Việt</option><option value="en" ${S().voiceLang === 'en' ? 'selected' : ''}>English</option></select><div class="help">${L('Nói "speak English" / "nói tiếng Việt" để đổi bất cứ lúc nào.', 'Say "nói tiếng Việt" / "speak English" to switch anytime.')}</div></div></div>
    <div class="field"><label>${L('HUD hiện trong (ms)', 'HUD stays for (ms)')}</label><input type="number" id="fHud" min="800" max="8000" step="100" value="${S().hudMs}"><div class="help">${L('Mặc định 1500ms — xác nhận rồi biến mất (đặc tả Alpha 0.1).', 'Default 1500ms — confirm, then vanish (Alpha 0.1 spec).')}</div></div>
    <label class="switch ${S().dimOnCapture ? 'on' : ''}" id="fDim"><span class="sw"></span>${L('Làm mờ màn hình khi đang nghe (Capture State)', 'Dim the screen while capturing')}</label>
    <label class="switch ${S().followUp ? 'on' : ''}" id="fFollow"><span class="sw"></span>${L('Tiếp tục lắng nghe khi ViSO hỏi lại', 'Keep listening when ViSO asks back')}</label>
    <div class="box"><h4>${L('Phím tắt', 'Shortcuts')}</h4><p><kbd>Ctrl + Space</kbd> / <kbd>⌥ Space</kbd> ${L('gọi ViSO (giữ để nói, thả để gửi; chạm để nói đến khi ngừng)', 'summon ViSO (hold to talk, release to send; tap to talk until you pause)')}<br><kbd>Esc</kbd> ${L('huỷ / đóng', 'cancel / close')} · <kbd>Enter</kbd> ${L('dùng bản nháp', 'use draft')} · <kbd>/</kbd> ${L('gõ lệnh', 'type a command')} · <kbd>Alt + P</kbd> ${L('nổi trên mọi cửa sổ', 'float above all windows')}</p>
    <p class="muted">${L('macOS dùng ⌃Space để đổi bộ gõ, nên trên Mac hãy dùng ⌥Space.', 'macOS uses ⌃Space to switch input sources, so on a Mac use ⌥Space.')}</p></div>`,
  voice: () => {
    const vs = listVoices(S().voiceLang);
    return `<div class="field"><label>${L('Giọng đọc', 'Voice')} (${S().voiceLang.toUpperCase()})</label><select id="fVoice"><option value="">${L('Tự chọn giọng tốt nhất', 'Best available')}</option>${vs.map((v) => `<option ${v.name === S().voiceName ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
      <div class="help">${vs.length ? '' : L('Máy chưa có giọng tiếng Việt. macOS: Cài đặt hệ thống → Trợ năng → Nội dung được đọc → Giọng hệ thống → thêm "Linh". Windows: thêm gói ngôn ngữ Tiếng Việt. Edge có sẵn giọng HoaiMy (Natural).', 'No voice for this language yet. macOS: System Settings → Accessibility → Spoken Content → add a voice. Edge ships natural voices.')}</div></div>
      <div class="field"><label>${L('Tốc độ nói', 'Speaking rate')}: <span id="rateV">${S().speechRate}</span></label><input type="range" id="fRate" min="0.8" max="1.4" step="0.05" value="${S().speechRate}"></div>
      <div class="row"><button class="btn btn-line" id="fTest">${L('Nghe thử', 'Test voice')}</button></div>
      <label class="switch ${S().speakReplies ? 'on' : ''}" id="fSpeak"><span class="sw"></span>${L('ViSO đọc to câu trả lời', 'Speak replies out loud')}</label>
      <div class="field"><label>${L('Câu gọi rảnh tay', 'Wake phrases')}</label><input type="text" id="fWake" value="${esc(S().wakePhrases)}"><div class="help">${L('Cách nhau bằng dấu phẩy. Khi bật “Rảnh tay”, ViSO chỉ phản ứng sau câu gọi; mọi thứ trước đó bị bỏ qua ngay.', 'Comma-separated. With hands-free on, ViSO only reacts after the phrase; everything before it is discarded.')}</div></div>
      <div class="box"><p>${L('Nhận dạng giọng nói dùng Web Speech API của trình duyệt (Chrome/Edge gửi âm thanh tới dịch vụ nhận dạng của Google/Microsoft khi đang nghe). Bản desktop ViSO dùng Whisper chạy trên máy.', 'Speech recognition uses the browser Web Speech API (Chrome/Edge send audio to their recognition service while listening). The ViSO desktop build runs Whisper on-device.')}</p></div>`;
  },
  ai: () => `
    <div class="box"><p>${L('Không cần AI vẫn dùng đủ các use case cốt lõi (bộ hiểu tiếng Việt/Anh chạy ngay trên máy). Thêm khoá AI để ViSO: viết bản nháp tự nhiên, hiểu ảnh màn hình, tóm tắt email, tổng hợp ghi chú, trả lời câu hỏi về thứ bạn đang xem.', 'All core use cases work without AI (an on-device vi/en parser). Add a key so ViSO can write natural drafts, read screenshots, summarize email, synthesize notes and answer questions about what you see.')}</p></div>
    <div class="grid2"><div class="field"><label>${L('Nhà cung cấp', 'Provider')}</label><select id="fProv"><option value="none">${L('Không (chỉ trên máy)', 'None (on-device only)')}</option>${Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}" ${S().aiProvider === k ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
    <div class="field"><label>Model</label><input type="text" id="fModel" value="${esc(S().aiModel)}" placeholder="${esc(PROVIDERS[S().aiProvider]?.model || '')}"></div></div>
    <div class="field"><label>API key</label><input type="password" id="fKey" value="${esc(S().aiKey)}" autocomplete="off" placeholder="${L('Dán khoá của bạn', 'Paste your key')}"><div class="help">${S().aiProvider !== 'none' ? `${L('Lấy khoá tại', 'Get a key at')} <a href="${PROVIDERS[S().aiProvider].keyUrl}" target="_blank" rel="noopener">${PROVIDERS[S().aiProvider].keyUrl.replace('https://', '')}</a>. ` : ''}${L('Khoá chỉ lưu trong trình duyệt này và chỉ gửi tới nhà cung cấp bạn chọn.', 'The key stays in this browser and is only sent to the provider you picked.')}</div></div>
    <div class="grid2"><div class="field"><label>${L('Chế độ', 'Mode')}</label><select id="fMode"><option value="auto" ${S().aiMode === 'auto' ? 'selected' : ''}>${L('Tự động — trên máy trước, AI khi cần (nhanh nhất)', 'Auto — on-device first, AI when needed (fastest)')}</option><option value="smart" ${S().aiMode === 'smart' ? 'selected' : ''}>${L('Thông minh — AI cho mọi câu', 'Smart — AI for every sentence')}</option></select></div>
    <div class="field"><label>&nbsp;</label><label class="switch ${S().sendScreenToAI ? 'on' : ''}" id="fShot"><span class="sw"></span>${L('Gửi ảnh màn hình/vùng khoanh cho AI', 'Send screen/region image to AI')}</label></div></div>
    <div class="row"><button class="btn btn-accent" id="fSaveAI">${L('Lưu & kiểm tra', 'Save & test')}</button><span id="aiStatus" class="muted"></span></div>`,
  google: () => `<div class="row">${S().googleConnected ? `<span class="ok-badge">✓ ${L('Đã kết nối', 'Connected')}${G.getProfile()?.email ? ' · ' + esc(G.getProfile().email) : ''}</span><button class="btn btn-line btn-sm" id="gDisc">${L('Ngắt kết nối', 'Disconnect')}</button>` : `<button class="btn btn-accent" id="gConn">${L('Kết nối Gmail · Lịch · Drive', 'Connect Gmail · Calendar · Drive')}</button>`}</div>
      <div class="box"><h4>${L('ViSO mượn quyền những gì?', 'What ViSO borrows')}</h4><p>${L('Đọc thư (để trả lời “Minh trả lời chưa?”), tạo bản nháp / gửi chỉ khi bạn duyệt, đọc và thêm sự kiện lịch, tìm file Drive, tạo tài liệu “ViSO Notes”. Bạn đồng ý trên màn hình của chính Google; token chỉ nằm trong tab này và hết hạn sau ~1 giờ.', 'Read mail (to answer “did Minh reply?”), create drafts / send only after you approve, read & add calendar events, search Drive, create a “ViSO Notes” doc. You consent on Google\'s own screen; the token lives in this tab only and expires in ~1 hour.')}</p></div>
      <div class="field"><label>Google OAuth Client ID</label><input type="text" id="gCid" value="${esc(S().googleClientId)}" placeholder="1234567890-xxxx.apps.googleusercontent.com"></div>
      <div class="box"><h4>${L('Tạo Client ID (5 phút, một lần)', 'Create a Client ID (5 minutes, once)')}</h4><ol>
        <li>${L('Mở', 'Open')} <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud Console</a> → ${L('tạo project “ViSO”.', 'create a project “ViSO”.')}</li>
        <li>${L('Bật API:', 'Enable APIs:')} <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener">Gmail</a>, <a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank" rel="noopener">Calendar</a>, <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener">Drive</a>, <a href="https://console.cloud.google.com/apis/library/docs.googleapis.com" target="_blank" rel="noopener">Docs</a>.</li>
        <li><a href="https://console.cloud.google.com/auth/branding" target="_blank" rel="noopener">OAuth consent screen</a>: External, ${L('chế độ Testing, thêm email của bạn vào Test users.', 'Testing mode, add your email under Test users.')}</li>
        <li><a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noopener">${L('Tạo OAuth client', 'Create OAuth client')}</a> → Web application → Authorized JavaScript origins: <code>${esc(location.origin)}</code></li>
        <li>${L('Dán Client ID vào ô trên rồi bấm Kết nối.', 'Paste the Client ID above, then Connect.')}</li></ol></div>
      <label class="switch ${S().syncCalendar ? 'on' : ''}" id="gSyncCal"><span class="sw"></span>${L('Lời nhắc cũng tạo sự kiện Google Calendar (nhắc cả khi đóng tab)', 'Reminders also become Google Calendar events (fire even when this tab is closed)')}</label>
      <label class="switch ${S().syncDrive ? 'on' : ''}" id="gSyncDrive"><span class="sw"></span>${L('Ghi chú được thêm vào tài liệu “ViSO Notes” trên Drive', 'Append notes to a “ViSO Notes” Google Doc')}</label>
      <div class="row"><button class="btn btn-line" id="gSave">${L('Lưu', 'Save')}</button><span id="gStatus" class="muted"></span></div>`,
  privacy: () => `
    <div class="box"><h4>${L('ViSO thấy gì? Khi nào? Dữ liệu đi đâu?', 'What does ViSO see? When? Where does data go?')}</h4><ul style="padding-left:18px;display:grid;gap:6px">
      <li>${L('Chỉ đọc ngữ cảnh lúc bạn gọi ViSO (phím tắt, Orb, câu gọi) — không theo dõi liên tục.', 'Context is read only when you summon ViSO (hotkey, Orb, wake phrase) — no continuous tracking.')}</li>
      <li>${L('Màn hình chỉ được thấy khi bạn bấm “Chia sẻ màn hình”, dừng được bất cứ lúc nào.', 'Your screen is visible only after you press “Share screen”, and you can stop anytime.')}</li>
      <li>${L('Ghi chú, lời nhắc, bộ nhớ: lưu trong trình duyệt này (IndexedDB).', 'Notes, reminders, memory: stored in this browser (IndexedDB).')}</li>
      <li>${L('Chỉ gửi ra ngoài khi bạn bật: AI (tới nhà cung cấp bạn chọn), Google (tài khoản của bạn).', 'Leaves the device only if you enable: AI (to your chosen provider), Google (your own account).')}</li></ul></div>
    <div class="field"><label>${L('Không đọc khi tiêu đề/nội dung chứa', 'Never read when the title/content contains')}</label><textarea id="pPats" rows="3">${esc(S().privacyPatterns)}</textarea></div>
    <label class="switch ${S().ocrEnabled ? 'on' : ''}" id="pOcr"><span class="sw"></span>${L('Đọc chữ trên màn hình bằng OCR trên máy khi không có AI', 'Read on-screen text with on-device OCR when no AI is set')}</label>
    <div class="row"><button class="btn btn-line" id="pSave">${L('Lưu', 'Save')}</button></div>`,
  data: () => {
    const days = Object.entries(state.stats.days).sort().slice(-7);
    const tot = days.reduce((a, [, d]) => ({ delegated: a.delegated + (d.delegated || 0), exits: a.exits + (d.exitsAvoided || 0), voice: a.voice + (d.voice || 0), typed: a.typed + (d.typed || 0), undone: a.undone + (d.undone || 0) }), { delegated: 0, exits: 0, voice: 0, typed: 0, undone: 0 });
    const cmds = state.log.filter((l) => l.type === 'command');
    const avg = cmds.length ? Math.round(cmds.reduce((a, l) => a + (l.ms || 0), 0) / cmds.length) : 0;
    const okRate = cmds.length ? Math.round((cmds.filter((l) => l.ok).length / cmds.length) * 100) : 0;
    return `<div class="metrics"><div class="metric"><b>${tot.delegated}</b><span>${L('việc giao ViSO (7 ngày)', 'delegated (7 days)')}</span></div><div class="metric"><b>${tot.exits}</b><span>${L('lần không rời app', 'exits avoided')}</span></div><div class="metric"><b>${avg}ms</b><span>${L('độ trễ trung bình', 'avg latency')}</span></div><div class="metric"><b>${okRate}%</b><span>${L('thành công', 'success')}</span></div></div>
      <div class="box"><p>${L('Số liệu phục vụ Alpha research protocol: trigger, độ trễ, lỗi, sửa lại, xác nhận, bỏ dở. Chỉ nằm trên máy bạn — xuất ra để gửi team khi bạn muốn.', 'These metrics serve the Alpha research protocol: trigger, latency, errors, corrections, confirmations, abandonment. They stay on your device — export to share with the team.')}</p>
      <p>${L('Giọng nói', 'Voice')}: ${tot.voice} · ${L('Gõ', 'Typed')}: ${tot.typed} · ${L('Hoàn tác', 'Undo')}: ${tot.undone}</p></div>
      <div class="row"><button class="btn btn-line" id="dExport">${L('Xuất dữ liệu (JSON)', 'Export data (JSON)')}</button><button class="btn btn-line" id="dCsv">${L('Xuất nhật ký (CSV)', 'Export log (CSV)')}</button><button class="btn btn-line" id="dFeedback">${L('Gửi góp ý', 'Send feedback')}</button><button class="btn btn-line" id="dOnb">${L('Xem lại hướng dẫn', 'Replay onboarding')}</button><button class="btn btn-line" id="dWipe" style="color:var(--danger)">${L('Xoá toàn bộ dữ liệu', 'Erase all data')}</button></div>`;
  },
};
const WIRE = {
  general(b) {
    b.querySelector('#fName').addEventListener('change', (e) => { saveSettings({ name: e.target.value.trim() }); renderGreeting(); });
    b.querySelector('#fLang').addEventListener('change', (e) => { saveSettings({ voiceLang: e.target.value, uiLang: e.target.value }); setLang(e.target.value); rerenderAll(); H.langChanged?.(e.target.value); openSettings('general'); });
    b.querySelector('#fHud').addEventListener('change', (e) => saveSettings({ hudMs: Math.max(800, Math.min(8000, +e.target.value || 1500)) }));
    toggleWire(b, '#fDim', 'dimOnCapture'); toggleWire(b, '#fFollow', 'followUp');
  },
  voice(b) {
    b.querySelector('#fVoice').addEventListener('change', (e) => saveSettings({ voiceName: e.target.value }));
    b.querySelector('#fRate').addEventListener('input', (e) => { saveSettings({ speechRate: +e.target.value }); b.querySelector('#rateV').textContent = e.target.value; });
    b.querySelector('#fTest').addEventListener('click', () => speak(S().voiceLang === 'en' ? "Hi, I'm ViSO. Say it, and stay where you are." : 'Chào bạn, mình là ViSO. Bạn cứ nói, không cần rời chỗ đang làm.', { lang: S().voiceLang, voiceName: S().voiceName, rate: S().speechRate }));
    b.querySelector('#fWake').addEventListener('change', (e) => { saveSettings({ wakePhrases: e.target.value }); H.setHandsFree(state.settings.handsFree); });
    toggleWire(b, '#fSpeak', 'speakReplies');
  },
  ai(b) {
    const prov = b.querySelector('#fProv');
    prov.addEventListener('change', () => { saveSettings({ aiProvider: prov.value, aiModel: '' }); openSettings('ai'); });
    toggleWire(b, '#fShot', 'sendScreenToAI');
    b.querySelector('#fSaveAI').addEventListener('click', async () => {
      saveSettings({ aiProvider: prov.value, aiKey: b.querySelector('#fKey').value.trim(), aiModel: b.querySelector('#fModel').value.trim(), aiMode: b.querySelector('#fMode').value });
      const st = b.querySelector('#aiStatus');
      if (!aiReady()) { st.textContent = L('Đã lưu — đang dùng chế độ trên máy.', 'Saved — using on-device mode.'); renderChrome(); return; }
      st.textContent = L('Đang kiểm tra…', 'Testing…');
      try { await testKey(); st.innerHTML = `<span class="ok-badge">✓ ${L('AI hoạt động', 'AI works')}</span>`; } catch (e) { st.textContent = e.message; }
      renderChrome();
    });
  },
  google(b) {
    const save = () => saveSettings({ googleClientId: b.querySelector('#gCid').value.trim() });
    b.querySelector('#gSave').addEventListener('click', () => { save(); openSettings('google'); });
    b.querySelector('#gConn')?.addEventListener('click', async () => {
      save(); const st = b.querySelector('#gStatus');
      if (!state.settings.googleClientId) { st.textContent = L('Dán Client ID trước (làm theo 5 bước bên dưới).', 'Paste a Client ID first (follow the 5 steps below).'); b.querySelector('#gCid').focus(); return; }
      st.textContent = L('Đang mở cửa sổ Google…', 'Opening Google…');
      try { await G.connect(); renderChrome(); renderDesktopHome(); openSettings('google'); toast(L('Đã kết nối Google.', 'Google connected.')); } catch (e) { st.textContent = e.message; }
    });
    b.querySelector('#gDisc')?.addEventListener('click', () => { G.disconnect(); renderChrome(); renderDesktopHome(); openSettings('google'); });
    toggleWire(b, '#gSyncCal', 'syncCalendar'); toggleWire(b, '#gSyncDrive', 'syncDrive');
  },
  privacy(b) {
    toggleWire(b, '#pOcr', 'ocrEnabled');
    b.querySelector('#pSave').addEventListener('click', () => { saveSettings({ privacyPatterns: b.querySelector('#pPats').value }); renderContext(); toast(L('Đã lưu.', 'Saved.')); });
  },
  data(b) {
    const dl = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); };
    b.querySelector('#dExport').addEventListener('click', () => dl(`viso-data-${todayKey()}.json`, exportAll(), 'application/json'));
    b.querySelector('#dCsv').addEventListener('click', () => { const rows = [['at', 'source', 'lang', 'env', 'mode', 'planner', 'actions', 'ok', 'ms', 'selection', 'region', 'text']]; state.log.filter((l) => l.type === 'command').forEach((l) => rows.push([l.at, l.source, l.lang, l.env, l.mode, l.planner, (l.actions || []).join('+'), l.ok, l.ms, l.selection, l.region, (l.text || '').replace(/"/g, '""')])); dl(`viso-log-${todayKey()}.csv`, rows.map((r) => r.map((c) => `"${c ?? ''}"`).join(',')).join('\n'), 'text/csv'); });
    b.querySelector('#dFeedback').addEventListener('click', () => {
      const t = ask(L('Góp ý của bạn cho team ViSO:', 'Your feedback for the ViSO team:'));
      if (!t) return;
      state.log.push({ at: new Date().toISOString(), type: 'feedback', text: t }); persist('log');
      navigator.clipboard?.writeText(t).catch(() => {});
      window.open(`mailto:?subject=${encodeURIComponent('ViSO Beta feedback')}&body=${encodeURIComponent(t + '\n\n— ' + navigator.userAgent)}`);
      toast(L('Đã lưu góp ý vào nhật ký và chép vào clipboard.', 'Feedback saved to the log and copied.'));
    });
    b.querySelector('#dOnb').addEventListener('click', () => { closeModal(); openOnboarding(); });
    b.querySelector('#dWipe').addEventListener('click', async () => { const w = refs.panel?.ownerDocument?.defaultView || window; if (w.confirm(L('Xoá toàn bộ ghi chú, lời nhắc, bộ nhớ và số liệu trên trình duyệt này? Không thể hoàn tác.', 'Erase all notes, reminders, memory and metrics in this browser? This cannot be undone.'))) { await wipeAll(); convoNodes.length = 0; rerenderAll(); openSettings('data'); } });
  },
};
function toggleWire(root, sel, key) {
  const el = root.querySelector(sel); if (!el) return;
  el.addEventListener('click', () => { saveSettings({ [key]: !state.settings[key] }); el.classList.toggle('on', state.settings[key]); });
}

// ---------------------------------------------------------------------------
export function openOnboarding() {
  let step = 0;
  const back = modal(L('Chào mừng tới ViSO Beta', 'Welcome to ViSO Beta'), '');
  const body = back.querySelector('#mBody');
  const steps = [
    () => `<div class="onb-step"><div class="onb-art"><img src="assets/logo.png" alt=""><div><h2>Say it. Stay where you are.</h2><p class="muted">${L('ViSO là một chấm đen nhỏ nổi trên màn hình, kéo đi đâu cũng được. Bạn nói (Việt hoặc Anh), ViSO hiểu bạn đang xem gì và làm luôn — bạn không phải rời chỗ đang làm.', 'ViSO is a small black dot floating on your screen — drag it anywhere. Speak Vietnamese or English; ViSO understands what you are looking at and acts — you never leave your work.')}</p></div></div>
      <div class="grid2"><div class="field"><label>${L('Mình gọi bạn là gì?', 'What should I call you?')}</label><input type="text" id="oName" value="${esc(S().name)}" placeholder="${L('Tên bạn', 'Your name')}"></div>
      <div class="field"><label>${L('Ngôn ngữ chính', 'Main language')}</label><select id="oLang"><option value="vi" ${S().voiceLang === 'vi' ? 'selected' : ''}>Tiếng Việt</option><option value="en" ${S().voiceLang === 'en' ? 'selected' : ''}>English</option></select></div></div></div>`,
    () => `<div class="onb-step"><h3>${L('Cho ViSO nghe bạn', 'Let ViSO hear you')}</h3><p class="muted">${L('ViSO chỉ nghe khi bạn gọi: nhấn phím tắt, bấm Orb, hoặc (nếu bật) nói “Hey ViSO”.', 'ViSO only listens when you call it: hotkey, the Orb, or (if enabled) “Hey ViSO”.')}</p>
      <div class="row"><button class="btn btn-accent" id="oMic">${L('Cho phép micro', 'Allow microphone')}</button><span id="oMicSt" class="muted"></span></div>
      <label class="switch ${S().handsFree ? 'on' : ''}" id="oWake"><span class="sw"></span>${L('Bật rảnh tay — nói “Hey ViSO …” bất cứ lúc nào', 'Hands-free — say “Hey ViSO …” anytime')}</label>
      ${sttSupported ? '' : `<div class="box"><p>${L('Trình duyệt này chưa có nhận dạng giọng nói. Hãy mở bằng Chrome hoặc Edge trên máy tính. Bạn vẫn có thể gõ lệnh.', 'This browser has no speech recognition. Open in Chrome or Edge on desktop. Typing still works.')}</p></div>`}</div>`,
    () => `<div class="onb-step"><h3>${L('Thắng lợi đầu tiên — dưới 3 phút', 'Your first win — under 3 minutes')}</h3><p class="muted">${L('Email của Khang đang mở trong Không gian thử. Nhấn', 'Khang\'s email is open in the Workspace. Press')} <kbd>${hotkeyLabel()}</kbd> ${L('hoặc bấm Orb rồi nói:', 'or tap the Orb and say:')}</p>
      <div class="try-line">“${L('Nhắc tôi kiểm tra điều khoản thanh toán này thứ Sáu lúc 2 giờ chiều', 'Remind me to check this payment clause on Friday at 2 PM')}”</div>
      <p class="muted">${L('Rồi thử: bôi đen một đoạn trong Tài liệu → “Lưu đoạn này vào ghi chú luận văn”; mở email của Minh Anh → “Trả lời là tôi đồng ý và sẽ gửi trước 5 giờ”.', 'Then: highlight a paragraph in Reader → “Save this to my thesis notes”; open Minh Anh\'s email → “Reply that I agree and will send it by 5”.')}</p>
      <div class="box"><p>${L('Dùng thật trên máy: chuyển sang “Dùng trên máy” → “Nổi trên mọi cửa sổ” để ViSO thành một thanh nhỏ luôn nằm trên cùng, “Chia sẻ màn hình” để ViSO hiểu ngữ cảnh, “Kết nối Google” cho Gmail/Lịch/Drive.', 'Real use: switch to “My desktop” → “Float above all windows” turns ViSO into a small always-on-top pill, “Share screen” gives it context, “Connect Google” for Gmail/Calendar/Drive.')}</p></div></div>`,
  ];
  const render = () => {
    body.innerHTML = steps[step]() + `<div class="row" style="justify-content:space-between;margin-top:6px"><div class="onb-dots">${steps.map((_, i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div><div class="row">${step ? `<button class="btn btn-line" id="oBack">${L('Quay lại', 'Back')}</button>` : ''}<button class="btn btn-accent" id="oNext">${step === steps.length - 1 ? L('Bắt đầu', 'Start') : L('Tiếp', 'Next')}</button></div></div>`;
    body.querySelector('#oBack')?.addEventListener('click', () => { step--; render(); });
    body.querySelector('#oNext').addEventListener('click', () => {
      if (step === 0) { const n = body.querySelector('#oName').value.trim(); const l = body.querySelector('#oLang').value; saveSettings({ name: n, voiceLang: l, uiLang: l }); setLang(l); rerenderAll(); }
      if (step === steps.length - 1) { saveSettings({ onboarded: true }); closeModal(); H.afterOnboarding?.(); return; }
      step++; render();
    });
    body.querySelector('#oMic')?.addEventListener('click', async () => { const ok = await H.micPermission(); body.querySelector('#oMicSt').innerHTML = ok ? `<span class="ok-badge">✓ ${L('Đã cho phép', 'Allowed')}</span>` : L('Chưa được phép — kiểm tra biểu tượng ổ khoá trên thanh địa chỉ.', 'Not allowed — check the lock icon in the address bar.'); });
    body.querySelector('#oWake')?.addEventListener('click', (e) => { saveSettings({ handsFree: !state.settings.handsFree }); e.currentTarget.classList.toggle('on', state.settings.handsFree); H.setHandsFree(state.settings.handsFree); renderTalk(); });
  };
  render();
}

export function openHelp() {
  const ex = getLang() === 'en'
    ? [['Reminder with context', 'Remind me to check this payment clause on Friday at 2 PM'], ['Quick capture', 'Save this idea: compare the Q3 datasets using the new metric'], ['Contextual “this”', 'Save this to my thesis notes', 'highlight text or draw a box first'], ['Draft from context', 'Draft a quick reply saying I agree and will send it by 5'], ['Ask without leaving', 'Did Minh reply?'], ['Your calendar', 'What do I have Thursday evening?'], ['Remember for me', 'Add Friday to my calendar, remind me Thursday night'], ['Multi-step', 'Check if I meet Minh tomorrow, see his last email, and remind me tonight to send the revised paper'], ['Conflicts', "I'm free Friday at 3", 'checks your calendar'], ['Handle later', "I'll deal with this tomorrow", 'asks the time, suggests a free slot'], ['Context trigger', 'Next time I open this file, remind me to write tests'], ['Recall', 'What did I ask you to remind me?'], ['Synthesis', 'Summarize my notes about API pricing'], ['Morning brief', "What's on today?"], ['Teach a shortcut', 'When I say LMS open lms.hcmut.edu.vn', 'then say “open LMS”'], ['Undo / change', 'Make it 3pm', 'also: undo · cancel']]
    : [['Nhắc kèm ngữ cảnh', 'Nhắc tôi kiểm tra điều khoản thanh toán này thứ Sáu lúc 2 giờ chiều'], ['Ghi nhanh ý tưởng', 'Lưu ý tưởng: so sánh dữ liệu Q3 bằng chỉ số mới'], ['“Cái này”', 'Lưu đoạn này vào ghi chú luận văn', 'bôi đen hoặc khoanh vùng trước'], ['Soạn trả lời từ ngữ cảnh', 'Trả lời là tôi đồng ý và sẽ gửi trước 5 giờ'], ['Hỏi mà không rời đi', 'Minh trả lời email chưa?'], ['Hỏi lịch', 'Tối thứ Năm tôi có lịch gì?'], ['Nhớ thay mình', 'Thêm thứ Sáu vào lịch, nhắc tôi tối thứ Năm'], ['Nhiều bước một câu', 'Kiểm tra mai mình có họp với thầy Minh không, xem email cuối, và nhắc mình tối nay gửi bản paper đã sửa'], ['Phát hiện trùng lịch', 'Thứ Sáu 3 giờ tôi rảnh', 'ViSO kiểm tra lịch'], ['Để sau xử lý', 'Cái này để mai tôi xử lý', 'hỏi giờ, gợi ý giờ trống'], ['Nhắc theo ngữ cảnh', 'Khi tôi mở file này lần tới, nhắc tôi viết test'], ['Hỏi lại trí nhớ', 'Hồi nãy tôi nhờ nhắc gì?'], ['Tổng hợp', 'Tổng hợp những gì tôi đã note về API pricing'], ['Bản tin hôm nay', 'Hôm nay tôi có gì?'], ['Dạy lối tắt', 'Khi tôi nói LMS thì mở lms.hcmut.edu.vn', 'rồi nói “mở LMS”'], ['Hoàn tác / sửa', 'Đổi thành 3 giờ chiều', 'hoặc: hoàn tác · thôi']];
  const back = modal(L('ViSO làm được gì', 'What ViSO can do'), `<div class="box"><p><kbd>${hotkeyLabel()}</kbd> ${L('giữ để nói — thả để gửi. Chạm một lần thì ViSO nghe đến khi bạn ngừng nói. Trong lúc nghe, kéo chuột để khoanh vùng “cái này”. Bấm một dòng dưới đây để chạy thử.', 'hold to talk — release to send. Tap once and ViSO listens until you pause. While listening, drag to draw around “this”. Tap a line below to try it.')}</p></div>
    <div class="cards">${ex.map(([t, e, note], i) => `<button class="card help-row" data-i="${i}"><div class="c-main"><div class="c-meta" style="margin:0 0 2px">${esc(t)}${note ? ` · ${esc(note)}` : ''}</div><div class="c-text">“${esc(e)}”</div></div></button>`).join('')}</div>`);
  back.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => { closeModal(); H.command(ex[+b.dataset.i][1], { source: 'typed' }); }));
}

// ---------------------------------------------------------------------------
export function renderDesktopHome() {
  const el = $('desktopHome'); if (!el) return;
  const screen = H.screenOn?.();
  const pip = H.inPip?.();
  el.innerHTML = `<div class="dh-hero"><h1>Say it.<br><span>Stay where you are.</span></h1>
    <p>${L('Dùng ViSO thật trên máy tính: ViSO nổi ở mép màn hình trên mọi ứng dụng, nhìn thấy màn hình bạn chia sẻ, nhớ mọi thứ bạn giao, và mượn quyền Gmail · Lịch · Drive khi bạn cho phép.', 'Use ViSO for real: it floats at the edge of your screen above every app, sees the screen you share, remembers what you delegate, and borrows Gmail · Calendar · Drive when you allow it.')}</p></div>
    <div class="dh-steps">
      <div class="dh-step ${pip ? 'done' : ''}"><span class="n">${pip ? L('Đã bật', 'On') : '1'}</span><h3>${L('Nổi trên mọi cửa sổ', 'Float above all windows')}</h3><p>${L('ViSO thu lại thành một thanh nhỏ luôn nằm trên cùng (Chrome/Edge). Kéo thanh tiêu đề của nó để đặt ở đâu cũng được.', 'ViSO shrinks to a small always-on-top pill (Chrome/Edge). Drag its title bar to put it anywhere.')}</p><button class="btn btn-accent" data-a="pip">${pip ? L('Đang nổi', 'Floating') : L('Bật ViSO nổi', 'Pop out ViSO')}</button></div>
      <div class="dh-step ${screen ? 'done' : ''}"><span class="n">${screen ? L('Đang chia sẻ', 'Sharing') : '2'}</span><h3>${L('Cho ViSO thấy màn hình', 'Let ViSO see your screen')}</h3><p>${L('Chọn “Toàn màn hình”. ViSO chỉ đọc khung hình lúc bạn gọi nó, để hiểu “cái này”, email đang mở, trang đang đọc.', 'Pick “Entire screen”. ViSO only reads a frame when you summon it, to understand “this”, the open email, the page you read.')}</p><button class="btn ${screen ? 'btn-line' : 'btn-accent'}" data-a="screen">${screen ? L('Dừng chia sẻ', 'Stop sharing') : L('Chia sẻ màn hình', 'Share screen')}</button></div>
      <div class="dh-step ${state.settings.googleConnected ? 'done' : ''}"><span class="n">${state.settings.googleConnected ? L('Đã kết nối', 'Connected') : '3'}</span><h3>${L('Mượn quyền Gmail · Lịch · Drive', 'Borrow Gmail · Calendar · Drive')}</h3><p>${L('Để hỏi “Minh trả lời chưa?”, tạo bản nháp trong thread, thêm lịch, tìm file. Bạn duyệt trên màn hình của Google.', 'To ask “did Minh reply?”, draft in the thread, add events, find files. You approve on Google\'s own screen.')}</p><button class="btn ${state.settings.googleConnected ? 'btn-line' : 'btn-accent'}" data-a="google">${state.settings.googleConnected ? L('Đã kết nối', 'Connected') : L('Kết nối Google', 'Connect Google')}</button></div>
      <div class="dh-step ${aiReady() ? 'done' : ''}"><span class="n">${aiReady() ? L('Đã bật', 'On') : '4'}</span><h3>${L('Tuỳ chọn: thêm AI', 'Optional: add AI')}</h3><p>${L('Bản nháp tự nhiên hơn, hiểu ảnh màn hình, tóm tắt. Không có AI vẫn dùng đủ use case cốt lõi.', 'More natural drafts, screenshot understanding, summaries. Core use cases work without it.')}</p><button class="btn btn-line" data-a="ai">${aiReady() ? PROVIDERS[state.settings.aiProvider].label : L('Thêm khoá AI', 'Add an AI key')}</button></div>
    </div>
    <div class="dh-preview">
      <div class="dh-card"><h4>${L('ViSO đang xem', 'What ViSO sees')}</h4>${screen ? `<img id="dhFrame" alt="${esc(L('Khung hình màn hình', 'Screen frame'))}"><p class="muted" id="dhEnv" style="margin-top:8px;font-size:12.5px"></p>` : `<p class="muted" style="font-size:13px">${L('Chưa chia sẻ màn hình.', 'Screen not shared yet.')}</p>`}</div>
      <div class="dh-card"><h4>${L('Mẹo nhỏ', 'Tips')}</h4><ul>
        <li><kbd>${hotkeyLabel()}</kbd> ${L('khi cửa sổ ViSO đang được chọn, hoặc bật “Rảnh tay” và nói “Hey ViSO …” khi đang ở app khác.', 'while the ViSO window is focused — or turn on hands-free and say “Hey ViSO …” from any app.')}</li>
        <li>${L('Bôi đen ở app bất kỳ rồi', 'Highlight anywhere, then')} <kbd>${isMac ? '⌘' : 'Ctrl'}+C</kbd> → “${L('lưu cái này vào…', 'save this to…')}” — ${L('ViSO lấy đoạn vừa chép.', 'ViSO uses what you just copied.')}</li>
        <li>${L('Bấm biểu tượng khoanh vùng trên panel để khoanh “cái này” trên ảnh màn hình.', 'Tap the region icon on the panel to draw around “this” on the screen frame.')}</li>
        <li>${L('Lời nhắc báo bằng thông báo hệ thống; kết nối Google để nhắc cả khi đóng tab.', 'Reminders use system notifications; connect Google to be reminded even with the tab closed.')}</li>
        <li>${L('Cài ViSO như ứng dụng: biểu tượng “Cài đặt” trên thanh địa chỉ Chrome/Edge.', 'Install ViSO as an app: the install icon in the Chrome/Edge address bar.')}</li></ul></div>
    </div>`;
  el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => { const a = b.dataset.a; if (a === 'pip') H.popOut(); else if (a === 'screen') H.shareScreen(); else if (a === 'google') openSettings('google'); else openSettings('ai'); }));
  if (screen) H.paintFrame?.(el.querySelector('#dhFrame'), el.querySelector('#dhEnv'));
}
