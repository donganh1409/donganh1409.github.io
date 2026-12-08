// ViSO Beta — controller. Hotkey → Capture State → listen → understand →
// act → confirm (HUD 1.5s) → speak back → keep listening if ViSO asked
// something (Siri-style follow-up) → disappear.

import { state, initStore, saveSettings, on, emit, updateItem } from './store.js';
import { setLang, L, getLang } from './i18n.js';
import { I } from './icons.js';
import { Turn, WakeListener, earcon, speak, hush, startLevel, stopLevel, sttSupported, micPermission } from './voice.js';
import { setRegionResolver, setActiveApp, getActiveApp, shareScreen as startShare, stopScreen, screenShared, grabFrame, canvasToJpeg, screenLabel, primeClipboard, warmOCR, snapshot } from './context.js';
import { handle, setUI, startScheduler, confirmDraft, finishSend, hasPendingConfirm, clearPending, snooze } from './engine.js';
import { mountWorkspace, regionContent, openApp, APPS } from './demo.js';
import * as UI from './ui.js';
import * as G from './google.js';

let phase = 'idle';            // idle | listening | followup | thinking | speaking | wake
let turn = null;
let capSel = null, capRegion = null;
let hotDownAt = 0, hotHeld = false;
let wake = null;
let pipWin = null;
let sendTimer = null;

const appEl = document.getElementById('app');
const visoRoot = document.getElementById('visoRoot');

// ---------------------------------------------------------------------------
async function boot() {
  await initStore();
  setLang(state.settings.uiLang);
  mountWorkspace(document.getElementById('workspace'), { mail: I.mail, doc: I.doc, sheet: I.sheet, chat: I.chat, video: I.video, cal: I.cal, code: I.code });
  setRegionResolver(regionContent);
  UI.initUI({
    talk: (o) => talk(o),
    command: (t, o) => runCommand(t, o),
    setMode, shareScreen, popOut,
    inPip: () => !!pipWin,
    screenOn: () => screenShared(),
    setHandsFree, micPermission: async () => { const ok = await micPermission(); askNotify(); return ok; },
    regionDrawn, offer, closeHUD: () => { clearPending(); },
    langChanged: (l) => { wake?.setLang(l); },
    afterOnboarding: () => { UI.setPanel(true); if (state.settings.mode !== 'desktop') openApp('mail'); },
    paintFrame,
  });
  setUI({ thinking: (t) => { if (phase === 'thinking') UI.setOrbLabel(t); }, toast: UI.toast, collapse: () => UI.setPanel(false) });
  applyMode();
  startScheduler();
  on('reminder-fired', onReminder);
  on('screen', (v) => { if (!v && state.settings.mode === 'desktop') UI.toast(L('Đã dừng chia sẻ màn hình.', 'Screen sharing stopped.')); });
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  if (state.settings.handsFree) setHandsFree(true);
  if (state.settings.googleConnected && state.settings.googleClientId) G.connect({ silent: true }).catch(() => {});
  primeClipboardSoon();
  if (!state.settings.onboarded) setTimeout(UI.openOnboarding, 400);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  // URL actions (?cmd=… lets a shortcut or bookmarklet hand ViSO a sentence)
  const q = new URLSearchParams(location.search).get('cmd');
  if (q) setTimeout(() => runCommand(q, { source: 'typed' }), 800);
}
function primeClipboardSoon() { window.addEventListener('focus', () => primeClipboard(), { once: true }); }

// ---------------------------------------------------------------------------
function setMode(mode) {
  saveSettings({ mode });
  applyMode();
}
function applyMode() {
  const desk = state.settings.mode === 'desktop';
  document.getElementById('workspace').hidden = desk;
  document.getElementById('desktopHome').hidden = !desk;
  if (desk) setActiveApp(null); else openApp(getActiveApp() || 'mail');
  UI.renderChrome(); UI.renderContext(); UI.renderDesktopHome(); UI.renderLibrary();
}

async function shareScreen() {
  if (screenShared()) { stopScreen(); UI.renderDesktopHome(); return; }
  try {
    const label = await startShare();
    if (state.settings.mode !== 'desktop') setMode('desktop');
    UI.toast(L(`ViSO đang thấy: ${label || 'màn hình'}. Chỉ đọc khung hình khi bạn gọi.`, `ViSO can see: ${label || 'your screen'}. It only reads a frame when you call it.`));
    warmOCR();
  } catch (e) {
    if (e?.name !== 'NotAllowedError') UI.toast(L('Không chia sẻ được màn hình: ', "Couldn't share the screen: ") + (e.message || e));
  }
  UI.renderDesktopHome(); UI.renderChrome();
}

let frameTimer = 0;
function paintFrame(img, envEl) {
  clearInterval(frameTimer);
  const paint = () => {
    if (!img?.isConnected || !screenShared()) return clearInterval(frameTimer);
    const f = grabFrame(720); if (!f) return;
    img.src = canvasToJpeg(f.canvas, 720, 0.6);
    const s = snapshot();
    envEl.textContent = `${screenLabel() || L('Màn hình', 'Screen')}${s.env && s.env !== 'unknown' ? ' · ' + s.env : ''}`;
  };
  paint(); frameTimer = setInterval(paint, 2500);
}

// ---------------------------------------------------------------------------
// Always-on-top: Document Picture-in-Picture (Chrome/Edge 116+).
async function popOut() {
  if (pipWin) { pipWin.close(); return; }
  if (!('documentPictureInPicture' in window)) {
    UI.toast(L('Trình duyệt này chưa hỗ trợ cửa sổ nổi. Dùng Chrome hoặc Edge bản mới, hoặc cài ViSO như ứng dụng rồi thu nhỏ cửa sổ về mép phải.', "This browser can't float windows. Use a recent Chrome or Edge, or install ViSO as an app and size the window to the right edge."), { ms: 6000 });
    return;
  }
  try {
    // A small pill, not the whole panel. The first time, ignore the bigger size
    // Chrome may remember from older versions; after that keep wherever the user put it.
    pipWin = await window.documentPictureInPicture.requestWindow({ ...UI.PIP_SIZE, disallowReturnToOpener: false, preferInitialWindowPlacement: !state.settings.pipPill });
    if (!state.settings.pipPill) saveSettings({ pipPill: true });
  } catch (e) { UI.toast(L('Không mở được cửa sổ nổi: ', "Couldn't open the floating window: ") + e.message); return; }
  const doc = pipWin.document;
  doc.title = 'ViSO';
  for (const ss of document.styleSheets) {
    try { const st = doc.createElement('style'); st.textContent = [...ss.cssRules].map((r) => r.cssText).join('\n'); doc.head.appendChild(st); }
    catch { if (ss.href) { const l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = ss.href; doc.head.appendChild(l); } }
  }
  doc.body.classList.add('in-pip');
  const shell = doc.createElement('div'); shell.className = 'app';
  shell.appendChild(visoRoot);
  doc.body.appendChild(shell);
  appEl.classList.add('popped');
  const note = document.createElement('div'); note.className = 'popped-note'; note.id = 'poppedNote';
  note.innerHTML = `<b>${L('ViSO đang nổi trên mọi cửa sổ.', 'ViSO is floating above your windows.')}</b><div class="muted" style="margin-top:4px">${L('Kéo thanh trên cùng của nó để đặt ở đâu cũng được. Đóng nó để đưa ViSO về đây.', 'Drag its top bar to put it anywhere. Close it to bring ViSO back here.')}</div>`;
  document.body.appendChild(note);
  pipWin.addEventListener('keydown', onKeyDown, true);
  pipWin.addEventListener('keyup', onKeyUp, true);
  const win = pipWin;
  win.addEventListener('pagehide', () => {
    appEl.appendChild(visoRoot);
    appEl.classList.remove('popped');
    document.getElementById('poppedNote')?.remove();
    pipWin = null;
    UI.exitPip();
    UI.renderDesktopHome();
  });
  UI.enterPip(win);
  UI.renderDesktopHome();
}

// ---------------------------------------------------------------------------
// Keyboard
function typingIn(t) { return t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable); }
function isHotkey(e) { return e.code === 'Space' && !e.metaKey && !e.shiftKey && (e.ctrlKey !== e.altKey); }
function onKeyDown(e) {
  if (isHotkey(e)) {
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    hotHeld = true; hotDownAt = performance.now();
    if (phase === 'listening' || phase === 'followup') { turn?.stop(); return; }
    talk();
    return;
  }
  if (e.key === 'Escape') {
    if (UI.modalOpen()) { UI.closeModal(); return; }
    if (phase === 'listening' || phase === 'followup' || phase === 'wake') { e.preventDefault(); cancelListening(); return; }
    if (phase === 'speaking') { hush(); endSession(); return; }
    if (hasPendingConfirm()) { onDraft('discard'); return; }
    if (UI.hudVisible()) { UI.dismissHUD(); clearPending(); return; }
    return;
  }
  // Enter uses a waiting draft even when its box is folded away
  if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && hasPendingConfirm() && !typingIn(e.target)) { e.preventDefault(); onDraft('insert', UI.draftText()); return; }
  if (e.altKey && e.code === 'KeyP') { e.preventDefault(); popOut(); return; }
  if (e.key === '/' && !typingIn(e.target) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); UI.focusComposer(); }
}
function onKeyUp(e) {
  if (!hotHeld) return;
  if (e.code === 'Space' || e.key === 'Control' || e.key === 'Alt') {
    hotHeld = false;
    // held ≥ 450ms = push-to-talk: releasing sends. A tap keeps listening until a pause.
    if (performance.now() - hotDownAt > 450 && (phase === 'listening') && turn) turn.stop();
  }
}

// ---------------------------------------------------------------------------
// The last thing highlighted in the workspace, so "save this" still works after
// the user clicks into the composer (which clears the live selection).
let lastSel = null;
document.addEventListener('selectionchange', () => {
  const t = currentSelection();
  if (t) lastSel = { text: t, at: Date.now(), app: getActiveApp() };
});
function recentSelection() {
  if (!lastSel) return null;
  if (Date.now() - lastSel.at > 90000 || lastSel.app !== getActiveApp()) return null;
  return lastSel.text;
}
function currentSelection() {
  try {
    const sel = window.getSelection();
    const t = sel?.toString().trim();
    if (!t) return null;
    const node = sel.anchorNode?.parentElement;
    if (node && document.getElementById('workspace').contains(node)) return t.slice(0, 4000);
    return null;
  } catch { return null; }
}

function regionDrawn(rect, frameRect) {
  capRegion = frameRect || { ...rect, space: 'viewport' };
  UI.setOrbLabel(L('Đã khoanh vùng — nói đi', 'Region captured — speak'));
  if (phase === 'idle') talk();
}

async function talk(opts = {}) {
  if (phase === 'listening' || phase === 'followup') { turn?.stop(); return; }
  if (phase === 'thinking') return;
  if (phase === 'speaking') hush();
  return startListening({ regionOnly: !!opts.region, prefill: opts.prefill || '' });
}

async function startListening({ regionOnly = false, prefill = '', followUp = false } = {}) {
  wake?.pause();
  hush();
  phase = followUp ? 'followup' : 'listening';
  if (!followUp) {
    capSel = currentSelection() || recentSelection(); capRegion = null;
    if (!pipWin) {
      if (state.settings.mode !== 'desktop') UI.showOverlay({ regionOnly });
      else if (screenShared()) { const f = grabFrame(1600); if (f) UI.showOverlay({ frame: canvasToJpeg(f.canvas, 1600, 0.82), regionOnly }); }
    } else if (regionOnly && screenShared()) {
      const f = grabFrame(1600); if (f) UI.showOverlay({ frame: canvasToJpeg(f.canvas, 1600, 0.82), regionOnly });
    }
  }
  if (!followUp) UI.dismissHUD(); // a follow-up keeps the question on screen
  UI.showOrb(followUp ? 'followup' : 'listening', state.settings.voiceLang);
  UI.setMicLive(true);
  if (capSel) UI.setTranscript('', `“${capSel.slice(0, 80)}${capSel.length > 80 ? '…' : ''}”`);
  earcon.listen();
  if (!sttSupported) {
    UI.setMicLive(false); UI.hideOrb(); UI.hideOverlay(); phase = 'idle';
    UI.toast(L('Trình duyệt này chưa nhận dạng giọng nói — gõ lệnh trong ô bên dưới (Chrome/Edge có giọng nói).', 'No speech recognition in this browser — type in the box below (Chrome/Edge support voice).'), { ms: 5000 });
    UI.focusComposer();
    return;
  }
  startLevel((l) => UI.setOrbLevel(l));
  turn = new Turn({
    lang: state.settings.voiceLang,
    prefill,
    silenceMs: followUp ? 1100 : 1300,
    onInterim: (t, interim) => { UI.setTranscript(interim ? '' : t, interim ? t : ''); },
  });
  const myTurn = turn;
  const { text, error } = await turn.start();
  if (myTurn !== turn) return; // cancelled
  turn = null; stopLevel(); UI.setMicLive(false);
  UI.hideOverlay();
  if (error === 'not-allowed' || error === 'service-not-allowed') {
    UI.toast(L('Micro bị chặn — bấm biểu tượng ổ khoá trên thanh địa chỉ để cho phép.', 'Microphone blocked — allow it from the lock icon in the address bar.'), { ms: 6000 });
    earcon.error(); return endSession();
  }
  if (error === 'network') UI.toast(L('Nhận dạng giọng nói cần mạng. Bạn có thể gõ lệnh.', 'Speech recognition needs a network connection. You can type instead.'));
  if (!text) {
    if (followUp) return endSession();
    UI.setOrbLabel(L('Mình chưa nghe thấy gì', "I didn't catch that"));
    setTimeout(endSession, 900);
    return;
  }
  await runCommand(text, { source: 'voice', selection: capSel, region: capRegion });
}

function cancelListening() {
  const t = turn; turn = null;
  t?.abort(); stopLevel(); UI.setMicLive(false); UI.hideOverlay();
  earcon.close();
  endSession();
}

function endSession() {
  phase = 'idle';
  UI.hideOrb(); UI.hideOverlay();
  if (state.settings.handsFree) wake?.resume();
}

// ---------------------------------------------------------------------------
async function runCommand(text, opts = {}) {
  if (!text?.trim()) return;
  if (phase === 'thinking') return;
  wake?.pause();
  if (opts.source === 'typed' && opts.selection === undefined && state.settings.mode !== 'desktop') opts.selection = recentSelection();
  if (opts.selection) lastSel = null; // used once
  UI.addUserBubble(opts.shown || text, opts.source);
  const voice = opts.source === 'voice';
  phase = 'thinking';
  if (voice) { UI.showOrb('thinking', state.settings.voiceLang); UI.setTranscript(text); }
  const slow = !voice && setTimeout(() => { if (phase === 'thinking') { UI.showOrb('thinking'); UI.setTranscript(text); } }, 350);
  let out;
  try { out = await handle(text, opts); }
  catch (e) { console.error(e); out = { results: [{ ok: false, icon: 'alert', hud: L('Có lỗi: ', 'Error: ') + e.message }], speech: '', lang: getLang() }; }
  clearTimeout(slow);
  const { results } = out;
  UI.addResults(results);
  const silent = results.length && results.every((r) => r.silent);
  if (!silent) UI.showHUD(results, { onDraft });
  if (results.some((r) => r.type === 'set_language')) { setLang(state.settings.uiLang); UI.rerenderAll(); wake?.setLang(state.settings.voiceLang); }
  if (results.some((r) => r.type === 'reminder' && r.ok)) askNotify();
  if (!silent) (results.every((r) => r.ok) ? earcon.done : earcon.error)();
  const wantsFollowUp = state.settings.followUp && results.some((r) => r.followUp);
  if (voice && state.settings.speakReplies && out.speech) {
    phase = 'speaking';
    UI.showOrb('speaking', out.lang); UI.setTranscript('');
    await new Promise((res) => speak(out.speech, { lang: out.lang, voiceName: state.settings.voiceName, rate: state.settings.speechRate, onEnd: res }));
    if (phase !== 'speaking') return; // interrupted
  }
  if (wantsFollowUp && sttSupported && (voice || opts.source === 'wake')) return startListening({ followUp: true });
  endSession();
}

async function onDraft(choice, text) {
  const r = await confirmDraft(choice, text);
  if (!r) return;
  UI.dismissHUD();
  if (r.undoSend) {
    const info = r.undoSend;
    let done = false;
    const finish = async (cancelled) => {
      if (done) return; done = true; clearTimeout(sendTimer); remove();
      try { const msg = await finishSend(info, cancelled); UI.showHUD([{ ok: true, icon: cancelled ? 'undo' : 'send', hud: msg }]); UI.addResults([{ ok: true, icon: cancelled ? 'undo' : 'send', hud: msg }]); earcon.done(); }
      catch (e) { UI.showHUD([{ ok: false, icon: 'alert', hud: e.message }]); }
    };
    const remove = UI.showUndoSend(r.hud, info.ms, () => finish(true));
    sendTimer = setTimeout(() => finish(false), info.ms);
    return;
  }
  const res = { ok: r.icon !== 'alert', icon: r.icon, hud: r.hud, open: r.open, offer: r.offer, keepOpen: !!(r.open || r.offer) };
  UI.showHUD([res]); UI.addResults([res]);
  (res.ok ? earcon.done : earcon.error)();
}

async function offer(o) {
  if (!o) return;
  if (o.action === 'connect-google') return UI.openSettings('google');
  if (o.command) return runCommand(o.command, { source: 'typed' });
  if (o.download) { const a = document.createElement('a'); a.href = o.download.url; a.download = o.download.name; a.click(); return; }
  if (o.draft) {
    if (state.settings.googleConnected) {
      try {
        const to = await G.findEmailFor(o.draft.to);
        if (to) { await G.gmailCreateDraft({ to, subject: o.draft.subject, body: o.draft.body }); UI.showHUD([{ ok: true, icon: 'mail', hud: L(`Đã tạo bản nháp gửi ${to} trong Gmail — bạn duyệt rồi gửi.`, `Draft to ${to} created in Gmail — review and send.`), open: { url: 'https://mail.google.com/mail/u/0/#drafts' }, keepOpen: true }]); return; }
      } catch (e) { console.warn(e); }
    }
    try { await navigator.clipboard.writeText(o.draft.body); } catch {}
    UI.showHUD([{ ok: true, icon: 'check', hud: L('Đã chép nội dung email — dán vào thư gửi người nhận.', 'Email text copied — paste it into a message.') }]);
  }
}

// ---------------------------------------------------------------------------
function askNotify() {
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {}
}
function onReminder(it) {
  earcon.remind();
  UI.showReminderHUD(it, { onDone: () => updateItem(it.id, { done: true }), onSnooze: () => snooze(it.id, 10) });
  UI.addResults([{ ok: true, icon: 'bell', hud: L(`Nhắc bạn: ${it.text}`, `Reminder: ${it.text}`), chip: it.source?.label || '', open: it.source ? { source: it.source } : null }]);
  const lang = it.lang || state.settings.voiceLang;
  if (state.settings.speakReplies && phase === 'idle') speak(lang === 'en' ? `Reminder: ${it.text}` : `Nhắc bạn: ${it.text}`, { lang, voiceName: state.settings.voiceName, rate: state.settings.speechRate });
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification('ViSO', { body: it.text + (it.source?.label ? `\n${it.source.label}` : ''), icon: 'assets/icon-192.png', tag: it.id, requireInteraction: true });
      n.onclick = () => { window.focus(); n.close(); };
    }
  } catch {}
}

// ---------------------------------------------------------------------------
function setHandsFree(on) {
  if (wake) { wake.stop(); wake = null; }
  if (!on || !sttSupported) return;
  wake = new WakeListener({
    lang: state.settings.voiceLang,
    phrases: state.settings.wakePhrases.split(','),
    onArm: (rest) => {
      if (phase !== 'idle' && phase !== 'wake') return;
      if (phase === 'idle') { phase = 'wake'; hush(); UI.dismissHUD(); UI.showOrb('listening', state.settings.voiceLang); earcon.listen(); }
      UI.setTranscript('', rest);
    },
    onWake: (rest) => {
      if (phase !== 'idle' && phase !== 'wake') return;
      if (rest && rest.split(/\s+/).length >= 2) { phase = 'idle'; runCommand(rest, { source: 'voice' }); }
      else { phase = 'idle'; startListening({}); }
    },
  });
  wake.start();
  if (phase !== 'idle') wake.pause();
  UI.toast(L('Rảnh tay đã bật — nói “Hey ViSO …” bất cứ lúc nào.', 'Hands-free on — say “Hey ViSO …” anytime.'));
}

boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML('beforeend', `<div style="position:fixed;bottom:12px;left:12px;color:#f87171;font:13px system-ui;z-index:999">ViSO failed to start: ${String(e.message || e).replace(/</g, '&lt;')}</div>`); });
