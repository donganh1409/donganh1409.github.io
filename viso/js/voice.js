// ViSO voice layer: streaming speech recognition (vi-VN / en-US), spoken
// replies, a "Hey ViSO" wake phrase, earcons and a live mic level for the Orb.
//
// Built on the Web Speech API that Chrome, Edge and Safari ship. Recognition
// streams interim words so the Orb can show what it hears while you talk,
// and ends itself on a short silence — the way Siri does — so there is no
// "stop" button to press.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const sttSupported = !!SR;
export const ttsSupported = 'speechSynthesis' in window;

const LANG_CODE = { vi: 'vi-VN', en: 'en-US' };

// ---------------------------------------------------------------------------
// Earcons — synthesised, so there is nothing to download.
let actx = null;
function ac() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { actx = null; } }
  if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
function tone(freq, start, dur, gain = 0.06, type = 'sine') {
  const c = ac(); if (!c) return;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, c.currentTime + start);
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start); o.stop(c.currentTime + start + dur + 0.05);
}
export const earcon = {
  listen() { tone(880, 0, 0.12, 0.05); tone(1318.5, 0.07, 0.18, 0.045); },
  done() { tone(1046.5, 0, 0.09, 0.05); tone(1568, 0.06, 0.16, 0.04); },
  error() { tone(330, 0, 0.16, 0.05, 'triangle'); tone(247, 0.1, 0.22, 0.05, 'triangle'); },
  close() { tone(987.8, 0, 0.08, 0.03); tone(659.3, 0.05, 0.12, 0.03); },
  remind() { [0, 0.18, 0.36].forEach((t, i) => tone([784, 988, 1175][i], t, 0.22, 0.05)); },
};

// ---------------------------------------------------------------------------
// Mic level for the Orb (a separate, lightweight stream).
let levelStream = null, levelRAF = 0;
export async function startLevel(onLevel) {
  stopLevel();
  try {
    levelStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const c = ac(); if (!c) return;
    const src = c.createMediaStreamSource(levelStream);
    const an = c.createAnalyser(); an.fftSize = 512; src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    const loop = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
      levelRAF = requestAnimationFrame(loop);
    };
    loop();
    return true;
  } catch { return false; }
}
export function stopLevel() {
  cancelAnimationFrame(levelRAF);
  if (levelStream) { levelStream.getTracks().forEach((t) => t.stop()); levelStream = null; }
}

export async function micPermission() {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// One listening turn. Resolves with the final transcript (or '' on silence).
export class Turn {
  constructor({ lang = 'vi', onInterim, onFinal, silenceMs = 1300, maxMs = 20000, prefill = '' }) {
    this.lang = lang; this.onInterim = onInterim; this.onFinal = onFinal;
    this.silenceMs = silenceMs; this.maxMs = maxMs;
    this.finalText = prefill; this.interim = '';
    this.done = false; this.rec = null; this.heard = !!prefill;
  }
  start() {
    return new Promise((resolve) => {
      this.resolve = resolve;
      if (!SR) return resolve({ text: '', error: 'unsupported' });
      const rec = new SR();
      this.rec = rec;
      rec.lang = LANG_CODE[this.lang] || 'vi-VN';
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) this.finalText = (this.finalText + ' ' + r[0].transcript).trim();
          else interim += r[0].transcript;
        }
        this.interim = interim.trim();
        this.heard = true;
        this.onInterim && this.onInterim((this.finalText + ' ' + this.interim).trim(), !!this.interim);
        this.armSilence();
      };
      rec.onerror = (e) => {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        this.error = e.error;
      };
      rec.onend = () => this.finish();
      try { rec.start(); } catch (e) { this.error = 'start-failed'; this.finish(); return; }
      this.armSilence(this.heard ? this.silenceMs : 7000); // a little longer to start talking
      this.maxTimer = setTimeout(() => this.stop(), this.maxMs);
    });
  }
  armSilence(ms = this.silenceMs) {
    clearTimeout(this.silTimer);
    this.silTimer = setTimeout(() => this.stop(), ms);
  }
  stop() { // graceful: keep what we heard
    if (this.done) return;
    try { this.rec && this.rec.stop(); } catch {}
    setTimeout(() => this.finish(), 450); // onend normally fires first
  }
  abort() {
    this.aborted = true;
    try { this.rec && this.rec.abort(); } catch {}
    this.finish();
  }
  finish() {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.silTimer); clearTimeout(this.maxTimer);
    const text = this.aborted ? '' : (this.finalText + ' ' + this.interim).trim();
    this.resolve && this.resolve({ text, error: this.error });
  }
}

// ---------------------------------------------------------------------------
// Hands-free: an always-on recogniser that only reacts to the wake phrase.
// Everything it hears before the phrase is discarded on the spot.
export class WakeListener {
  constructor({ lang = 'vi', phrases = [], onWake, onArm }) {
    this.lang = lang; this.onWake = onWake; this.onArm = onArm; this.active = false; this.paused = false;
    const fuzzy = ['vi so', 'visa', 'vi sô', 'vi xô', 'wiso', 'veso', 'vizo', 'visor', 'vi sơ', 'vì sao'];
    const words = [...new Set(phrases.map((p) => p.trim().toLowerCase()).filter(Boolean))];
    const parts = [];
    for (const w of words) {
      parts.push(w.replace(/viso/g, '(?:viso|' + fuzzy.join('|') + ')'));
    }
    this.re = new RegExp('(?:^|\\s)(' + parts.join('|') + ')[\\s,.!]*(.*)$', 'iu');
  }
  setLang(l) { this.lang = l; if (this.active) { this.stop(); this.start(); } }
  start() {
    if (!SR || this.active) return;
    this.active = true;
    this.spawn();
  }
  spawn() {
    if (!this.active || this.paused) return;
    const rec = new SR();
    this.rec = rec;
    rec.lang = LANG_CODE[this.lang] || 'vi-VN';
    rec.continuous = true; rec.interimResults = true;
    // "Hey ViSO, nhắc tôi…" is one breath: show the Orb as soon as the phrase
    // appears in the interim words, then run the command when the sentence is final.
    let armed = false, lastRest = '', armTimer = 0;
    const fireNow = (rest) => { clearTimeout(armTimer); armed = false; this.pause(); this.onWake && this.onWake(rest); };
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = r[0].transcript;
        const m = t.match(this.re);
        if (!m && !armed) continue;
        const rest = m ? (m[2] || '').trim() : (lastRest + ' ' + t).trim();
        if (!armed) { armed = true; this.onArm && this.onArm(rest); }
        else this.onArm && this.onArm(rest);
        lastRest = rest;
        clearTimeout(armTimer);
        if (r.isFinal) return fireNow(rest);
        armTimer = setTimeout(() => fireNow(lastRest), 1600); // engine never finalised: act on what we heard
      }
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.active = false; this.denied = true; } };
    rec.onend = () => { if (this.active && !this.paused) setTimeout(() => this.spawn(), 250); };
    try { rec.start(); } catch { setTimeout(() => this.spawn(), 1000); }
  }
  pause() { this.paused = true; try { this.rec && this.rec.abort(); } catch {} }
  resume() { if (!this.active) return; this.paused = false; this.spawn(); }
  stop() { this.active = false; this.paused = false; try { this.rec && this.rec.abort(); } catch {} }
}

// ---------------------------------------------------------------------------
// Spoken replies.
let voices = [];
function loadVoices() { voices = ttsSupported ? speechSynthesis.getVoices() : []; }
if (ttsSupported) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }

export function listVoices(lang) {
  const code = LANG_CODE[lang] || lang;
  return voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith(code.slice(0, 2).toLowerCase()));
}
export function bestVoice(lang, preferredName = '') {
  const pool = listVoices(lang);
  if (preferredName) { const p = pool.find((v) => v.name === preferredName); if (p) return p; }
  const score = (v) => (/natural|neural|online|premium|enhanced|siri/i.test(v.name) ? 4 : 0)
    + (/google/i.test(v.name) ? 2 : 0) + (/hoaimy|namminh|linh|an\b/i.test(v.name) ? 1 : 0)
    + (v.lang === LANG_CODE[lang] ? 1 : 0) + (v.localService ? 0 : 1);
  return pool.sort((a, b) => score(b) - score(a))[0] || null;
}

let speaking = false;
export function isSpeaking() { return speaking; }
export function speak(text, { lang = 'vi', voiceName = '', rate = 1.05, onEnd } = {}) {
  if (!ttsSupported || !text) { onEnd && onEnd(); return; }
  try { speechSynthesis.cancel(); } catch {}
  const u = new SpeechSynthesisUtterance(text.replace(/[✓✔⚠️•·]/g, '').replace(/\s+/g, ' '));
  u.lang = LANG_CODE[lang] || lang;
  const v = bestVoice(lang, voiceName); if (v) u.voice = v;
  u.rate = rate; u.pitch = 1;
  speaking = true;
  const end = () => { if (!speaking) return; speaking = false; onEnd && onEnd(); };
  u.onend = end; u.onerror = end;
  speechSynthesis.speak(u);
  // Chrome sometimes never fires onend for long text — safety net.
  setTimeout(end, Math.min(20000, 1500 + text.length * 75));
}
export function hush() { speaking = false; try { speechSynthesis.cancel(); } catch {} }
