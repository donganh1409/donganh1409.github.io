// ViSO engine: Context → Intent → Action → Confirmation → Memory.
// One pipeline for voice and typing. Local parser first (instant), AI router
// when the sentence needs judgement (drafts, questions about the screen,
// synthesis) — and an honest short question instead of a guess.

import { state, addItem, updateItem, removeItem, restoreItem, remember, touchPerson, learnAction, bumpStat, logEvent, saveSettings, persist, emit, on } from './store.js';
import { parseCommand, detectLang, templateDraft, canonicalCollection, extractPerson } from './nlu.js';
import { parseWhen, formatWhen, localISO } from './timeparse.js';
import { capture, contextLabel, sourceKey, snapshot, ENV, getActiveApp } from './context.js';
import * as G from './google.js';
import { aiReady, plan as aiPlan, write as aiWrite, complete as aiComplete, parseJSON } from './llm.js';
import { calendarAll, demoMailFrom, demoUnread, insertDraft, returnTo, DEMO_MAIL } from './demo.js';
import { L } from './i18n.js';

let ui = null;                 // injected by app.js
export function setUI(u) { ui = u; }

const undoStack = [];
let pending = null;           // { kind:'clarify'|'confirm', action, suggestion, ... }
let lastTouched = null;       // last item created/changed (for "đổi thành 3 giờ")
let lastCtx = null;

const T = (lang, vi, en) => (lang === 'en' ? en : vi);
const sod = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const inWorkspace = () => state.settings.mode !== 'desktop';
const EXITS = { reminder: 2, task: 2, note: 2, clip: 3, draft: 3, event: 2, query_calendar: 2, query_email: 2, drive_search: 2, drive_save: 3, query_memory: 1, prepare: 4, brief: 3, extract_dates: 3, screen_question: 1 };

// ---------------------------------------------------------------------------
// Calendar access (Google when connected, otherwise the local calendar).
export async function eventsBetween(start, end) {
  const s = new Date(start), e = new Date(end);
  if (G.connected() || (state.settings.googleConnected && state.settings.googleClientId)) {
    try {
      const ev = await G.calendarEvents(localISO(s), localISO(e));
      const own = state.items.filter((x) => x.kind === 'reminder' && x.due && !x.done && new Date(x.due) >= s && new Date(x.due) < e).map((x) => ({ id: x.id, title: x.text, start: x.due, end: x.due, source: 'viso', reminder: true }));
      return [...ev, ...own].sort((a, b) => new Date(a.start) - new Date(b.start));
    } catch (err) { console.warn('calendar', err); }
  }
  const all = inWorkspace() ? calendarAll() : calendarAll().filter((x) => x.source === 'viso');
  return all.filter((x) => new Date(x.end || x.start) > s && new Date(x.start) < e);
}
function overlaps(ev, s, e) {
  if (ev.reminder) return false;
  const a = new Date(ev.start), b = new Date(ev.end || ev.start);
  return a < e && b > s;
}
async function conflictsAt(start, minutes = 60) {
  const s = new Date(start), e = new Date(s.getTime() + minutes * 60000);
  const evs = await eventsBetween(new Date(s.getTime() - 4 * 3600e3), new Date(e.getTime() + 4 * 3600e3));
  return evs.filter((ev) => overlaps(ev, s, e));
}
/** First free slot on a day — "Mai 9AM bạn có 30 phút trống, nhắc lúc đó nhé?" */
async function suggestSlot(day, lang) {
  const base = day ? sod(day) : (() => { const t = sod(new Date()); t.setDate(t.getDate() + 1); return t; })();
  // learned habit = the hour this user picks most often (at least 3 times)
  const habits = state.memory.hourHabits.all || [];
  const counts = {}; habits.forEach((h) => { counts[h] = (counts[h] || 0) + 1; });
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const fav = top && top[1] >= 3 ? +top[0] : null;
  const hours = [...new Set([fav, 9, 10, 14, 16, 20].filter((h) => h != null))];
  const evs = await eventsBetween(base, new Date(base.getTime() + 86400e3));
  for (const h of hours) {
    const s = new Date(base); s.setHours(h, 0, 0, 0);
    if (s <= new Date()) continue;
    const e = new Date(s.getTime() + 30 * 60000);
    if (!evs.some((ev) => overlaps(ev, s, e))) return s;
  }
  const s = new Date(base); s.setHours(9, 0, 0, 0); return s;
}
function noteHourHabit(d) {
  const h = new Date(d).getHours();
  const arr = (state.memory.hourHabits.all ||= []);
  arr.push(h); if (arr.length > 30) arr.shift();
  persist('memory');
}

// ---------------------------------------------------------------------------
function sourceFrom(ctx) {
  if (!ctx || ctx.mode === 'none' || ctx.paused) return null;
  return {
    mode: ctx.mode, appId: ctx.appId, ref: ctx.ref, env: ctx.env, app: ctx.app, title: ctx.title,
    label: contextLabel(ctx, state.settings.uiLang), url: ctx.url || null,
    sender: ctx.sender || null, snippet: (ctx.selection || ctx.region?.text || '').slice(0, 280) || null,
    image: ctx.region?.image || null, key: sourceKey(ctx),
  };
}
function chipOf(src) { return src?.label || ''; }

function pushUndo(label, fn) { undoStack.push({ label, fn, at: Date.now() }); if (undoStack.length > 20) undoStack.shift(); }

async function syncReminderToGoogle(item) {
  if (!state.settings.syncCalendar || !state.settings.googleConnected || !item.due) return;
  try {
    const ev = await G.calendarInsert({ title: item.text, start: item.due, end: localISO(new Date(new Date(item.due).getTime() + 15 * 60000)), description: [item.source?.label, item.source?.url, 'Created by ViSO'].filter(Boolean).join('\n'), minutesBefore: 0 });
    updateItem(item.id, { links: { ...(item.links || {}), gcal: ev.id, gcalLink: ev.htmlLink } });
  } catch (e) { console.warn('gcal', e); }
}

// ---------------------------------------------------------------------------
// The executor. Each returns { ok, icon, hud, chip, speech, card?, list?, keepOpen?, followUp? }
const X = {
  async reminder(a, ctx, lang) {
    const src = a.useContext || a.trigger ? sourceFrom(ctx) : (sourceFrom(ctx) && ctx.mode === 'workspace' ? sourceFrom(ctx) : null);
    let text = a.text || T(lang, 'Xem lại cái này', 'Follow up on this');
    // "nhắc tôi tối thứ Năm" / "để mai xử lý" on an email: the email *is* the task.
    if (/^(xem lại|xử lý|follow up|handle)( (cái này|this|on this))?$/i.test(text.trim()) && (ctx?.subject || ctx?.title) && ctx.mode !== 'none') {
      text = `${text.replace(/\s*(cái này|this|on this)$/i, '')}: ${ctx.subject || ctx.title}`;
    }
    if (a.trigger === 'context') {
      const it = addItem({ kind: 'reminder', text, due: null, trigger: 'context', triggerKey: src?.key || '', source: src, lang });
      lastTouched = it; pushUndo('reminder', () => removeItem(it.id));
      return { ok: true, icon: 'bell', hud: T(lang, `Lần tới mở ${src?.title || 'chỗ này'}, mình sẽ nhắc: ${text}`, `Next time you open ${src?.title || 'this'}, I'll remind you: ${text}`), chip: chipOf(src), speech: T(lang, 'Được, lần tới bạn mở lại đây mình sẽ nhắc.', "Got it — I'll remind you next time you're here."), item: it };
    }
    const due = a.due;
    const it = addItem({ kind: 'reminder', text, due, timeKnown: a.timeKnown !== false, repeat: a.repeat || null, source: src, lang, person: extractPerson(text) });
    lastTouched = it; noteHourHabit(due);
    if (it.person) touchPerson(it.person, { source: text });
    pushUndo('reminder', async () => { removeItem(it.id); if (it.links?.gcal) G.calendarDelete(it.links.gcal).catch(() => {}); });
    syncReminderToGoogle(it);
    const when = formatWhen(due, lang);
    const ctxTag = src ? T(lang, ` [Kèm ngữ cảnh: ${src.label}]`, ` [Attached context: ${src.label}]`) : '';
    return { ok: true, icon: 'bell', hud: T(lang, `Đã đặt nhắc ${when}: ${text}`, `Reminder set for ${when}: ${text}`) + (a.repeat ? T(lang, ` (lặp ${a.repeat === 'daily' ? 'mỗi ngày' : a.repeat === 'weekly' ? 'mỗi tuần' : 'mỗi tháng'})`, ` (${a.repeat})`) : ''), chip: chipOf(src), ctxTag, speech: T(lang, `Được rồi, mình sẽ nhắc bạn ${when}.`, `Okay, I'll remind you ${when}.`), item: it };
  },

  async task(a, ctx, lang) {
    const src = sourceFrom(ctx);
    const it = addItem({ kind: 'task', text: a.text, due: a.due || null, assignee: a.assignee || null, source: src && ctx.mode === 'workspace' ? src : null, lang, person: a.assignee || extractPerson(a.text || '') });
    lastTouched = it; pushUndo('task', () => removeItem(it.id));
    if (a.assignee) touchPerson(a.assignee, { source: a.text });
    const dueTxt = a.due ? ` · ${formatWhen(a.due, lang)}` : '';
    const res = { ok: true, icon: 'check', hud: a.assignee ? T(lang, `Đã giao cho ${a.assignee}: ${a.text}${dueTxt}`, `Assigned to ${a.assignee}: ${a.text}${dueTxt}`) : T(lang, `Đã thêm việc: ${a.text}${dueTxt}`, `Task added: ${a.text}${dueTxt}`), chip: chipOf(it.source), speech: a.assignee ? T(lang, `Đã giao việc cho ${a.assignee}.`, `Assigned to ${a.assignee}.`) : T(lang, 'Đã thêm vào danh sách việc.', 'Added to your tasks.'), item: it };
    if (a.assignee && a.notify) {
      const body = T(lang, `Chào ${a.assignee},\n\nMình nhờ bạn: ${a.text}${a.due ? ` — hạn ${formatWhen(a.due, lang)}` : ''}.\n\nCảm ơn bạn!\n${state.settings.name || ''}`, `Hi ${a.assignee},\n\nCould you take this on: ${a.text}${a.due ? ` — due ${formatWhen(a.due, lang)}` : ''}.\n\nThanks!\n${state.settings.name || ''}`);
      res.offer = { label: T(lang, `Soạn email báo ${a.assignee}`, `Email ${a.assignee}`), draft: { body, to: a.assignee, subject: T(lang, `Việc mới: ${a.text}`, `New task: ${a.text}`) } };
    }
    return res;
  },

  async note(a, ctx, lang) {
    let text = (a.text || '').trim();
    const src = sourceFrom(ctx);
    if (a.useContext && (ctx?.selection || ctx?.region?.text)) text = `${text ? text + ': ' : ''}${ctx.selection || ctx.region.text}`;
    // Auto-organise (Note Criteria doc): a note with a deadline and an obligation is really a task.
    const w = parseWhen(text);
    const person = extractPerson(text);
    if (w.date && /(nhớ|phải|cần|hỏi|gửi|làm|remember to|need to|have to|ask|send)/i.test(text) && !a.collection) {
      const it = addItem({ kind: 'task', text: w.text.replace(/^(note|ghi chú)\s*(là|:)?\s*/i, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase()), due: localISO(w.date), person, source: src && ctx.mode === 'workspace' ? src : null, lang, organized: T(lang, 'Có hạn và việc cần làm → lưu thành Việc', 'Has a deadline and an action → saved as a task') });
      lastTouched = it; pushUndo('task', () => removeItem(it.id));
      if (person) touchPerson(person, { source: text });
      return { ok: true, icon: 'check', hud: T(lang, `Đã lưu thành Việc (${formatWhen(it.due, lang)}): ${it.text}`, `Saved as a task (${formatWhen(it.due, lang)}): ${it.text}`), chip: person ? T(lang, `Người: ${person}`, `Person: ${person}`) : chipOf(src), speech: T(lang, 'Mình lưu thành việc có hạn rồi.', 'Saved as a task with a due date.'), item: it };
    }
    const collection = unifyCollection(a.collection || null);
    const it = addItem({ kind: 'note', text, collection, person, source: src, lang });
    lastTouched = it; pushUndo('note', () => removeItem(it.id));
    if (person) touchPerson(person, { source: text });
    if (state.settings.syncDrive && state.settings.googleConnected) G.appendToNotesDoc(`• ${text}${src ? ` — ${src.label}` : ''} (${new Date().toLocaleString()})`).then((url) => updateItem(it.id, { links: { drive: url } })).catch(() => {});
    const isIdea = /ý tưởng|ideas?/i.test(collection || '');
    return { ok: true, icon: 'spark', hud: isIdea ? T(lang, 'Đã lưu ý tưởng vào Bộ nhớ.', 'Idea saved to Memory.') : T(lang, `Đã lưu ghi chú${collection ? ' vào ' + collection : ''}.`, `Note saved${collection ? ' to ' + collection : ''}.`), sub: text, chip: chipOf(src), speech: isIdea ? T(lang, 'Đã lưu ý tưởng.', 'Idea saved.') : T(lang, 'Đã ghi lại.', 'Noted.'), item: it };
  },

  async clip(a, ctx, lang) {
    const src = sourceFrom(ctx);
    const content = ctx?.selection || ctx?.region?.text || (ctx?.region?.label ? `[${ctx.region.label}]` : '');
    const image = ctx?.region?.image || null;
    let body = content;
    let what = ctx?.selection ? T(lang, 'Đoạn bôi đen', 'Highlight') : ctx?.region ? T(lang, 'Vùng đã khoanh', 'Selected region') : null;
    if (!body && !image) {
      if (ctx?.subject || ctx?.title) { body = `${ctx.subject || ctx.title}${ctx.text ? '\n' + ctx.text.slice(0, 400) : ''}`; what = ctx.env === 'email' ? 'Email' : T(lang, 'Trang hiện tại', 'Current page'); }
      else return { ok: false, icon: 'help', hud: T(lang, 'Bạn muốn lưu phần nào? Bôi đen hoặc khoanh vùng rồi nói lại nhé.', 'Which part? Highlight or draw a box, then say it again.'), speech: T(lang, 'Bạn bôi đen hoặc khoanh vùng phần cần lưu nhé.', 'Highlight or draw around what to save.') };
    }
    const learned = src ? state.memory.sourceCollections[src.key] : null;
    const collection = unifyCollection(a.collection || learned || (ctx?.env === 'pdf' ? T(state.settings.uiLang, 'Đọc', 'Reading') : T(state.settings.uiLang, 'Lưu nhanh', 'Clips')));
    if (src) { state.memory.sourceCollections[src.key] = collection; persist('memory'); }
    const it = addItem({ kind: 'clip', text: (a.note ? a.note + ' — ' : '') + (body || ''), collection, image, source: src, lang });
    lastTouched = it; pushUndo('clip', () => removeItem(it.id));
    const auto = !a.collection && learned ? T(lang, ' (như lần trước)', ' (like last time)') : '';
    return { ok: true, icon: 'bookmark', hud: T(lang, `${what || 'Đã lưu'} → ${collection}${auto}.`, `${what || 'Saved'} saved to ${collection}${auto}.`), chip: chipOf(src), thumb: image, speech: T(lang, `Đã lưu vào ${collection}.`, `Saved to ${collection}.`), item: it };
  },

  async draft(a, ctx, lang) {
    const replyLang = ctx?.contentLang || (ctx?.text ? detectLang(ctx.text, lang) : lang);
    let body = a.body;
    if (!body && aiReady()) {
      try { body = await aiWrite(`Write the reply the user wants to send. The user said: "${a.instruction}". Reply to ${ctx?.sender || 'the sender'} in ${replyLang === 'en' ? 'English' : 'Vietnamese'}, concise, natural, signed "${state.settings.name || ''}". Output only the email body.`, { ctx, lang: replyLang, images: ctx?.image && ctx.mode === 'screen' ? [ctx.image] : [] }); } catch (e) { console.warn(e); }
    }
    if (!body) body = templateDraft({ instruction: a.instruction, sender: ctx?.sender || '', lang: replyLang, userName: state.settings.name });
    const src = sourceFrom(ctx);
    const it = addItem({ kind: 'draft', text: body, source: src, lang: replyLang, to: a.to || ctx?.senderEmail || ctx?.sender || null, subject: a.subject || (ctx?.subject ? 'Re: ' + ctx.subject.replace(/^re:\s*/i, '') : null) });
    lastTouched = it;
    pending = { kind: 'confirm', type: 'draft', item: it, ctx, send: !!a.send, lang };
    return { ok: true, icon: 'pen', keepOpen: true, draft: it, send: !!a.send, hud: T(lang, 'Bản nháp đã sẵn sàng.', 'Draft ready.'), chip: chipOf(src), speech: a.send ? T(lang, 'Bản nháp đây. Gửi luôn nhé?', 'Here is the draft. Send it?') : T(lang, 'Bản nháp đây. Nhấn Enter để dùng.', 'Draft ready. Press Enter to use it.') };
  },

  async event(a, ctx, lang) {
    let title = a.title;
    const src = sourceFrom(ctx);
    if ((!title || a.useContext) && ctx?.subject) title = title || (lang === 'en' ? 'Deadline: ' : 'Hạn: ') + ctx.subject;
    title = title || T(lang, 'Sự kiện', 'Event');
    if (a.with) touchPerson(a.with, { source: title });
    if (!a.start || a.findSlot) {
      const range = a.start ? new Date(a.start) : null;
      const slot = await suggestSlot(range, lang);
      const it = { type: 'event', title, start: localISO(slot), exactTime: true, with: a.with };
      pending = { kind: 'clarify', ask: 'time', action: it, suggestion: localISO(slot), lang };
      return { ok: true, icon: 'cal', keepOpen: true, followUp: true, hud: T(lang, `${formatWhen(slot, lang)} bạn đang trống — đặt "${title}" lúc đó nhé?`, `You're free ${formatWhen(slot, lang)} — book "${title}" then?`), speech: T(lang, `${formatWhen(slot, lang)} bạn trống. Đặt lúc đó nhé?`, `You're free ${formatWhen(slot, lang)}. Book it then?`), chips: [T(lang, 'Được', 'Yes'), T(lang, 'Chọn giờ khác', 'Another time')] };
    }
    const start = a.start;
    const end = localISO(new Date(new Date(start).getTime() + (a.allDay ? 0 : 60 * 60000)));
    const clash = a.allDay ? [] : await conflictsAt(start, 60);
    let gev = null;
    if (state.settings.googleConnected) {
      try { gev = await G.calendarInsert({ title, start, end, allDay: a.allDay, description: [src?.label, 'Created by ViSO'].filter(Boolean).join('\n') }); } catch (e) { console.warn(e); }
    }
    const it = addItem({ kind: 'event', text: title, start, end, allDay: !!a.allDay, with: a.with || null, source: src, lang, links: gev ? { gcal: gev.id, gcalLink: gev.htmlLink } : {} });
    lastTouched = it; pushUndo('event', () => { removeItem(it.id); if (gev) G.calendarDelete(gev.id).catch(() => {}); });
    const warn = clash.length ? T(lang, ` Trùng với "${clash[0].title}" lúc ${new Date(clash[0].start).toTimeString().slice(0, 5)}.`, ` Overlaps "${clash[0].title}" at ${new Date(clash[0].start).toTimeString().slice(0, 5)}.`) : '';
    const whenTxt = a.allDay ? new Date(start).toLocaleDateString(lang === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric' }) : formatWhen(start, lang);
    return { ok: true, icon: 'cal', warn: !!clash.length, hud: T(lang, `Đã thêm vào lịch: ${title} — ${whenTxt}.`, `Added to calendar: ${title} — ${whenTxt}.`) + warn, chip: gev ? 'Google Calendar' : chipOf(src), speech: clash.length ? T(lang, `Đã thêm, nhưng trùng với ${clash[0].title}.`, `Added, but it overlaps ${clash[0].title}.`) : T(lang, 'Đã thêm vào lịch.', 'Added to your calendar.'), item: it };
  },

  async query_calendar(a, ctx, lang) {
    let evs = await eventsBetween(a.start, a.end);
    if (a.person) { const p = a.person.toLowerCase(); evs = evs.filter((e) => (e.title + ' ' + (e.attendees || []).join(' ')).toLowerCase().includes(p)); }
    const s = new Date(a.start);
    const dayTxt = sod(s).getTime() === sod(new Date()).getTime() ? T(lang, 'hôm nay', 'today') : formatWhen(s, lang).replace(/^\d\d:\d\d\s*/, '').replace(/^\S+\s(AM|PM)\s*/, '');
    if (a.point || a.commitment) {
      const clash = evs.filter((ev) => overlaps(ev, new Date(a.start), new Date(a.end)));
      if (clash.length) return { ok: true, icon: 'alert', warn: true, hud: T(lang, `Không trống — bạn có "${clash[0].title}" lúc ${new Date(clash[0].start).toTimeString().slice(0, 5)}.`, `Not free — you have "${clash[0].title}" at ${new Date(clash[0].start).toTimeString().slice(0, 5)}.`), speech: T(lang, `Bạn bận: có ${clash[0].title} lúc đó.`, `You're busy: ${clash[0].title} is at that time.`), list: clash.map(evRow) };
      return { ok: true, icon: 'cal', hud: T(lang, `${formatWhen(a.start, lang)} bạn đang trống.`, `You're free ${formatWhen(a.start, lang)}.`), speech: T(lang, 'Lúc đó bạn đang trống.', "You're free then."), offer: { label: T(lang, 'Giữ chỗ trên lịch', 'Hold this slot'), command: T(lang, `thêm vào lịch ${formatWhen(a.start, 'vi')}`, `add to calendar ${formatWhen(a.start, 'en')}`) } };
    }
    if (!evs.length) return { ok: true, icon: 'cal', hud: a.person ? T(lang, `Không thấy lịch với ${a.person} ${dayTxt}.`, `No meetings with ${a.person} ${dayTxt}.`) : T(lang, `${cap(dayTxt)} bạn chưa có lịch nào.`, `Nothing on your calendar ${dayTxt}.`), speech: a.person ? T(lang, `Không có lịch với ${a.person}.`, `No meeting with ${a.person}.`) : T(lang, 'Lịch trống.', 'Your calendar is clear.') };
    const first = evs[0];
    return { ok: true, icon: 'cal', hud: a.person ? T(lang, `Có — "${first.title}" lúc ${new Date(first.start).toTimeString().slice(0, 5)}.`, `Yes — "${first.title}" at ${new Date(first.start).toTimeString().slice(0, 5)}.`) : T(lang, `${cap(dayTxt)}: ${evs.length} lịch.`, `${cap(dayTxt)}: ${evs.length} event${evs.length > 1 ? 's' : ''}.`), list: evs.slice(0, 6).map(evRow), keepOpen: evs.length > 1, speech: a.person ? T(lang, `Có, ${first.title} lúc ${spokenTime(first.start, lang)}.`, `Yes, ${first.title} at ${spokenTime(first.start, lang)}.`) : T(lang, `Bạn có ${evs.length} lịch, đầu tiên là ${first.title} lúc ${spokenTime(first.start, lang)}.`, `You have ${evs.length}; first is ${first.title} at ${spokenTime(first.start, lang)}.`) };
  },

  async query_email(a, ctx, lang) {
    const google = state.settings.googleConnected;
    if (!google && !inWorkspace()) return { ok: false, icon: 'mail', hud: T(lang, 'Kết nối Gmail để mình kiểm tra thư nhé.', 'Connect Gmail so I can check.'), offer: { label: T(lang, 'Kết nối Google', 'Connect Google'), action: 'connect-google' }, speech: T(lang, 'Bạn kết nối Gmail giúp mình nhé.', 'Please connect Gmail first.') };
    if (a.person) {
      let m = null;
      if (google) { try { const g = await G.gmailLatestFrom(a.person); if (g) m = { from: g.fromName, subject: g.subject, body: g.body || g.snippet, link: g.link, date: g.date }; } catch (e) { console.warn(e); } }
      if (!m && inWorkspace()) { const d = demoMailFrom(a.person); if (d) m = { from: d.from, subject: d.subject, body: d.body, time: d.time, ref: d.id }; }
      if (!m) return { ok: true, icon: 'mail', hud: T(lang, `Chưa thấy email nào từ ${a.person}.`, `No email from ${a.person} yet.`), speech: T(lang, `Chưa, ${a.person} chưa trả lời.`, `Not yet — nothing from ${a.person}.`) };
      let gist = firstSentence(m.body.replace(/^(hi|hey|chào)[^\n]*\n+/i, ''));
      if (aiReady()) { try { gist = await aiWrite(`In one short sentence in ${lang === 'en' ? 'English' : 'Vietnamese'}, what does this email ask or say? Email from ${m.from}, subject "${m.subject}":\n${m.body.slice(0, 2500)}`, { lang }); } catch {} }
      touchPerson(m.from, { source: m.subject });
      return { ok: true, icon: 'mail', hud: T(lang, `Rồi — ${m.from}: ${gist}`, `Yes — ${m.from}: ${gist}`), sub: `“${m.subject}”`, keepOpen: true, speech: T(lang, `Rồi. ${gist}`, `Yes. ${gist}`), open: m.link ? { url: m.link } : (m.ref ? { source: { mode: 'workspace', appId: 'mail', ref: m.ref } } : null) };
    }
    let msgs = [];
    if (google) { try { msgs = (await G.gmailUnread(8)).map((g) => ({ from: g.fromName, subject: g.subject, snippet: g.snippet, link: g.link })); } catch (e) { console.warn(e); } }
    else msgs = (a.unreadOnly ? demoUnread() : DEMO_MAIL).map((d) => ({ from: d.from, subject: d.subject, snippet: firstSentence(d.body.split('\n\n')[1] || d.body), ref: d.id }));
    if (!msgs.length) return { ok: true, icon: 'mail', hud: T(lang, 'Không có thư chưa đọc. Hộp thư gọn gàng!', 'No unread mail. Inbox zero!'), speech: T(lang, 'Không có thư mới.', 'No new mail.') };
    let summary = '';
    if (a.summarize && aiReady()) { try { summary = await aiWrite(`Summarize these emails in 2-3 short bullet lines in ${lang === 'en' ? 'English' : 'Vietnamese'}, mention who needs a reply:\n${msgs.map((m) => `- ${m.from}: ${m.subject} — ${m.snippet}`).join('\n')}`, { lang }); } catch {} }
    return { ok: true, icon: 'mail', hud: T(lang, `${msgs.length} thư chưa đọc.`, `${msgs.length} unread.`), sub: summary, keepOpen: true, list: msgs.slice(0, 6).map((m) => ({ title: m.from, sub: m.subject, open: m.link ? { url: m.link } : { source: { mode: 'workspace', appId: 'mail', ref: m.ref } } })), speech: T(lang, `Bạn có ${msgs.length} thư, mới nhất từ ${msgs[0].from}.`, `You have ${msgs.length}; latest from ${msgs[0].from}.`) };
  },

  async query_memory(a, ctx, lang) {
    const items = state.items.slice();
    if (a.aboutReminders) {
      const rs = items.filter((x) => x.kind === 'reminder').slice(0, 5);
      if (!rs.length) return { ok: true, icon: 'memory', hud: T(lang, 'Bạn chưa nhờ mình nhắc gì cả.', "You haven't asked me to remind you of anything."), speech: T(lang, 'Chưa có lời nhắc nào.', 'No reminders yet.') };
      const r0 = rs[0];
      return { ok: true, icon: 'memory', hud: T(lang, `Bạn nhờ nhắc: ${r0.text}${r0.due ? ' — ' + formatWhen(r0.due, lang) : ''}.`, `You asked me to remind you: ${r0.text}${r0.due ? ' — ' + formatWhen(r0.due, lang) : ''}.`), list: rs.map(itemRow), keepOpen: rs.length > 1, speech: T(lang, `Bạn nhờ mình nhắc ${r0.text}${r0.due ? ', ' + formatWhen(r0.due, lang) : ''}.`, `You asked me to remind you to ${r0.text}${r0.due ? ', ' + formatWhen(r0.due, lang) : ''}.`) };
    }
    const hits = searchMemory(a.query || '');
    if (!hits.length) return { ok: true, icon: 'memory', hud: T(lang, `Mình chưa thấy gì về "${a.query}".`, `Nothing about "${a.query}" yet.`), speech: T(lang, 'Mình chưa tìm thấy gì.', "I couldn't find anything.") };
    let summary = '';
    if (a.synthesize && aiReady()) {
      try { summary = await aiWrite(`Synthesize what the user has captured about "${a.query}" into 3-5 short bullet points in ${lang === 'en' ? 'English' : 'Vietnamese'}. Notes:\n${hits.slice(0, 15).map((h) => `- (${h.kind}, ${h.createdAt.slice(0, 10)}) ${h.text}`).join('\n')}`, { lang }); } catch {}
    } else if (a.synthesize) {
      summary = hits.slice(0, 5).map((h) => '• ' + h.text.slice(0, 120)).join('\n');
    }
    return { ok: true, icon: 'memory', hud: T(lang, `Tìm thấy ${hits.length} mục về "${a.query}".`, `Found ${hits.length} about "${a.query}".`), sub: summary, list: hits.slice(0, 6).map(itemRow), keepOpen: true, speech: a.synthesize ? T(lang, `Mình tổng hợp ${hits.length} mục rồi.`, `Here's a synthesis of ${hits.length} items.`) : T(lang, `Có ${hits.length} mục. Gần nhất: ${hits[0].text.slice(0, 60)}`, `${hits.length} found. Latest: ${hits[0].text.slice(0, 60)}`) };
  },

  async drive_search(a, ctx, lang) {
    if (!state.settings.googleConnected) {
      const hits = searchMemory(a.query);
      return { ok: true, icon: 'drive', hud: T(lang, `Chưa kết nối Drive. Trong ViSO có ${hits.length} mục khớp "${a.query}".`, `Drive isn't connected. ${hits.length} ViSO items match "${a.query}".`), list: hits.slice(0, 5).map(itemRow), offer: { label: T(lang, 'Kết nối Google Drive', 'Connect Google Drive'), action: 'connect-google' }, keepOpen: true, speech: T(lang, 'Bạn kết nối Drive để mình tìm nhé.', 'Connect Drive and I can search it.') };
    }
    const files = await G.driveSearch(a.query);
    if (!files.length) return { ok: true, icon: 'drive', hud: T(lang, `Không thấy file nào khớp "${a.query}".`, `No files match "${a.query}".`), speech: T(lang, 'Mình không tìm thấy file đó.', "I couldn't find that file.") };
    if (a.open) window.open(files[0].webViewLink, '_blank', 'noopener');
    return { ok: true, icon: 'drive', hud: a.open ? T(lang, `Đã mở: ${files[0].name}`, `Opened: ${files[0].name}`) : T(lang, `${files.length} file khớp "${a.query}".`, `${files.length} files match "${a.query}".`), list: files.map((f) => ({ title: f.name, sub: new Date(f.modifiedTime).toLocaleDateString(), open: { url: f.webViewLink } })), keepOpen: !a.open, speech: T(lang, `Thấy rồi: ${files[0].name}.`, `Found it: ${files[0].name}.`) };
  },

  async drive_save(a, ctx, lang) {
    const content = ctx?.selection || ctx?.region?.text || (lastTouched?.text) || '';
    if (!content) return { ok: false, icon: 'help', hud: T(lang, 'Không có gì để lưu — bôi đen hoặc nói nội dung nhé.', 'Nothing to save — highlight something first.'), speech: T(lang, 'Bạn muốn lưu gì?', 'What should I save?') };
    const title = a.title || `ViSO — ${(ctx?.subject || ctx?.title || content).slice(0, 50)}`;
    if (!state.settings.googleConnected) {
      const blob = new Blob([content], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      return { ok: true, icon: 'drive', hud: T(lang, 'Chưa kết nối Drive — mình tạo file để bạn tải.', "Drive isn't connected — here's a file instead."), offer: { label: T(lang, 'Tải file .md', 'Download .md'), download: { url, name: title.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60) + '.md' } }, keepOpen: true, speech: T(lang, 'Bạn kết nối Drive để lưu thẳng lên nhé.', 'Connect Drive to save directly.') };
    }
    const f = await G.driveCreateDoc(title, content + (ctx ? `\n\n— ${contextLabel(ctx, lang)}` : ''));
    const it = addItem({ kind: 'note', text: content.slice(0, 500), collection: 'Drive', source: sourceFrom(ctx), links: { drive: f.webViewLink }, lang });
    lastTouched = it;
    return { ok: true, icon: 'drive', hud: T(lang, `Đã lưu lên Drive: ${f.name}`, `Saved to Drive: ${f.name}`), open: { url: f.webViewLink }, speech: T(lang, 'Đã lưu lên Drive.', 'Saved to Drive.') };
  },

  async extract_dates(a, ctx, lang) {
    const text = ctx?.selection || ctx?.region?.text || ctx?.text || '';
    if (!text) return { ok: false, icon: 'help', hud: T(lang, 'Mình chưa đọc được nội dung trên màn hình. Chia sẻ màn hình hoặc bôi đen giúp mình.', "I can't read the screen yet. Share your screen or highlight the text."), speech: T(lang, 'Mình chưa thấy nội dung nào.', "I can't see any content.") };
    let found = [];
    if (aiReady()) {
      try {
        const j = parseJSON(await aiComplete({ system: 'Extract deadlines and dated commitments. JSON only.', user: `Today is ${localISO(new Date())}. From this text, list up to 5 deadlines/meetings as {"items":[{"title":"…","when":"YYYY-MM-DDTHH:mm","allDay":bool}]}:\n${text.slice(0, 5000)}`, json: true, images: ctx?.mode === 'screen' && ctx.image ? [ctx.image] : [] }));
        found = (j?.items || []).filter((x) => x.when).map((x) => ({ title: x.title, when: x.when, allDay: !!x.allDay }));
      } catch (e) { console.warn(e); }
    }
    if (!found.length) {
      for (const sentence of text.split(/(?<=[.!?\n])\s+/)) {
        const w = parseWhen(sentence);
        if (w.date && w.hasDate) found.push({ title: w.text.slice(0, 80) || sentence.slice(0, 80), when: localISO(w.date), allDay: !w.hasTime });
      }
    }
    found = found.slice(0, 5);
    if (!found.length) return { ok: true, icon: 'cal', hud: T(lang, 'Mình không thấy hạn chót nào trên trang này.', 'No deadlines found here.'), speech: T(lang, 'Không có hạn chót nào.', 'No deadlines found.') };
    const results = [];
    if (a.addToCalendar) for (const f of found.slice(0, 3)) results.push(await X.event({ title: f.title, start: f.when, allDay: f.allDay, exactTime: !f.allDay }, ctx, lang));
    if (a.remind) for (const f of found.slice(0, 3)) { const d = new Date(f.when); d.setDate(d.getDate() - 1); d.setHours(20, 0, 0, 0); if (d > new Date()) results.push(await X.reminder({ text: f.title, due: localISO(d), useContext: true }, ctx, lang)); }
    return { ok: true, icon: 'cal', hud: a.addToCalendar ? T(lang, `Đã thêm ${Math.min(3, found.length)} hạn chót vào lịch.`, `Added ${Math.min(3, found.length)} deadline(s) to your calendar.`) : T(lang, `Tìm thấy ${found.length} hạn chót.`, `Found ${found.length} deadline(s).`), list: found.map((f) => ({ title: f.title, sub: formatWhen(f.when, lang) })), keepOpen: !a.addToCalendar, speech: T(lang, `Có ${found.length} hạn, sớm nhất ${formatWhen(found[0].when, lang)}.`, `${found.length} deadline(s), first ${formatWhen(found[0].when, lang)}.`) };
  },

  async prepare(a, ctx, lang) {
    const who = a.person;
    if (!who) return { ok: false, icon: 'help', hud: T(lang, 'Chuẩn bị cho buổi gặp ai?', 'Prepare for a meeting with whom?'), speech: T(lang, 'Gặp ai vậy?', 'With whom?'), followUp: true };
    const now = new Date(); const wk = new Date(now.getTime() + 7 * 86400e3);
    const evs = (await eventsBetween(now, wk)).filter((e) => (e.title + ' ' + (e.attendees || []).join(' ')).toLowerCase().includes(who.toLowerCase()));
    const mem = searchMemory(who).slice(0, 4);
    let mail = null;
    if (state.settings.googleConnected) { try { mail = await G.gmailLatestFrom(who); } catch {} }
    if (!mail && inWorkspace()) { const d = demoMailFrom(who); if (d) mail = { fromName: d.from, subject: d.subject, snippet: firstSentence(d.body.split('\n\n')[1] || d.body) }; }
    const list = [
      ...evs.slice(0, 2).map(evRow),
      ...(mail ? [{ title: T(lang, 'Email gần nhất', 'Latest email'), sub: `${mail.subject} — ${mail.snippet || ''}`.slice(0, 140) }] : []),
      ...mem.map(itemRow),
    ];
    const next = evs[0];
    return { ok: true, icon: 'brief', hud: T(lang, `Chuẩn bị gặp ${who}: ${next ? next.title + ' ' + formatWhen(next.start, lang) : 'chưa có lịch'}.`, `Prep for ${who}: ${next ? next.title + ' ' + formatWhen(next.start, lang) : 'no meeting booked'}.`), list, keepOpen: true, speech: T(lang, `${next ? 'Bạn gặp ' + who + ' ' + formatWhen(next.start, lang) + '. ' : ''}Mình đã gom email và ghi chú liên quan.`, `${next ? 'You meet ' + who + ' ' + formatWhen(next.start, lang) + '. ' : ''}I've pulled the related emails and notes.`) };
  },

  async brief(a, ctx, lang) {
    const b = await buildBrief();
    return { ok: true, icon: 'sun', hud: T(lang, `Hôm nay: ${b.events.length} lịch · ${b.reminders.length} lời nhắc · ${b.tasks.length} việc${b.unread != null ? ` · ${b.unread} thư chưa đọc` : ''}.`, `Today: ${b.events.length} events · ${b.reminders.length} reminders · ${b.tasks.length} tasks${b.unread != null ? ` · ${b.unread} unread` : ''}.`), list: [...b.events.map(evRow), ...b.reminders.map(itemRow), ...b.tasks.map(itemRow)].slice(0, 8), keepOpen: true, speech: b.events[0] ? T(lang, `Hôm nay bạn có ${b.events.length} lịch, đầu tiên là ${b.events[0].title} lúc ${spokenTime(b.events[0].start, lang)}.`, `You have ${b.events.length} events today, first ${b.events[0].title} at ${spokenTime(b.events[0].start, lang)}.`) : T(lang, 'Hôm nay lịch của bạn khá thoáng.', 'Your day looks open.') };
  },

  async screen_question(a, ctx, lang) {
    if (a.answer) return { ok: true, icon: 'eye', hud: a.answer, keepOpen: true, speech: a.answer.split(/(?<=[.!?])\s/)[0] };
    if (aiReady()) {
      try {
        const ans = await aiWrite(`Answer the user's question about what is on their screen in 1-4 sentences, ${lang === 'en' ? 'English' : 'Vietnamese'}. Question: "${a.question}"`, { ctx, lang, images: ctx?.region?.image ? [ctx.region.image] : ctx?.image ? [ctx.image] : [] });
        return { ok: true, icon: 'eye', hud: ans, keepOpen: true, speech: ans.split(/(?<=[.!?])\s/)[0] };
      } catch (e) { console.warn(e); }
    }
    const txt = ctx?.selection || ctx?.region?.text || ctx?.text || '';
    if (!txt) return { ok: false, icon: 'eye', hud: T(lang, 'Mình chưa nhìn thấy màn hình. Bấm "Chia sẻ màn hình" hoặc thêm khoá AI để mình hiểu hình ảnh.', "I can't see your screen yet. Share your screen or add an AI key so I can understand images."), speech: T(lang, 'Mình chưa nhìn thấy màn hình.', "I can't see your screen yet.") };
    const gist = txt.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ').slice(0, 300);
    return { ok: true, icon: 'eye', hud: T(lang, `Mình đọc được: “${gist}”`, `Here's what I can read: “${gist}”`), sub: T(lang, 'Thêm khoá AI trong Cài đặt để mình giải thích và tóm tắt.', 'Add an AI key in Settings for explanations and summaries.'), keepOpen: true, speech: T(lang, 'Đây là nội dung mình đọc được.', "Here's what I can read.") };
  },

  async answer(a, ctx, lang) { return { ok: true, icon: 'chat', hud: a.text, speech: a.text, keepOpen: a.text.length > 90 }; },

  async complete_task(a, ctx, lang) {
    const q = (a.match || '').toLowerCase();
    const t = state.items.find((x) => (x.kind === 'task' || x.kind === 'reminder') && !x.done && (!q || x.text.toLowerCase().includes(q))) || state.items.find((x) => x.kind === 'task' && !x.done);
    if (!t) return { ok: false, icon: 'help', hud: T(lang, 'Không tìm thấy việc đó.', "Couldn't find that task."), speech: T(lang, 'Việc nào vậy?', 'Which task?') };
    updateItem(t.id, { done: true }); pushUndo('done', () => updateItem(t.id, { done: false }));
    return { ok: true, icon: 'check', hud: T(lang, `Xong: ${t.text}`, `Done: ${t.text}`), speech: T(lang, 'Tuyệt, đã đánh dấu xong.', 'Nice — marked done.') };
  },

  async reschedule_last(a, ctx, lang) {
    const it = lastTouched && state.items.find((x) => x.id === lastTouched.id) || state.items.find((x) => x.kind === 'reminder' && !x.done);
    if (!it) return { ok: false, icon: 'help', hud: T(lang, 'Chưa có gì để đổi giờ.', 'Nothing to reschedule.'), speech: T(lang, 'Đổi giờ cho việc nào?', 'Reschedule what?') };
    const prev = it.due || it.start;
    let due = a.due;
    if (prev) { const p = new Date(prev), n = new Date(due); const w = parseWhen(a.raw || ''); if (!w.hasDate && a.raw) { p.setHours(n.getHours(), n.getMinutes()); due = localISO(p); } }
    updateItem(it.id, it.kind === 'event' ? { start: due } : { due, firedAt: null });
    pushUndo('reschedule', () => updateItem(it.id, it.kind === 'event' ? { start: prev } : { due: prev }));
    if (it.links?.gcal && state.settings.googleConnected) { G.calendarDelete(it.links.gcal).catch(() => {}); syncReminderToGoogle(it); }
    return { ok: true, icon: 'bell', hud: T(lang, `Đã đổi sang ${formatWhen(due, lang)}: ${it.text}`, `Moved to ${formatWhen(due, lang)}: ${it.text}`), speech: T(lang, `Đã đổi sang ${formatWhen(due, lang)}.`, `Moved to ${formatWhen(due, lang)}.`) };
  },

  async undo(a, ctx, lang) {
    const u = undoStack.pop();
    if (!u) return { ok: false, icon: 'undo', hud: T(lang, 'Không có gì để hoàn tác.', 'Nothing to undo.'), speech: T(lang, 'Không có gì để hoàn tác.', 'Nothing to undo.') };
    await u.fn(); bumpStat('undone');
    return { ok: true, icon: 'undo', hud: T(lang, 'Đã hoàn tác.', 'Undone.'), speech: T(lang, 'Đã hoàn tác.', 'Undone.') };
  },

  async open(a, ctx, lang) {
    const key = a.target.toLowerCase().trim();
    let url = state.memory.aliases[key];
    if (!url && /^(https?:\/\/|www\.)|\.[a-z]{2,}(\/|$)/i.test(a.target)) url = a.target.startsWith('http') ? a.target : 'https://' + a.target;
    if (url) { window.open(url, '_blank', 'noopener'); return { ok: true, icon: 'open', hud: T(lang, `Đã mở ${a.target}.`, `Opened ${a.target}.`), speech: T(lang, 'Đây rồi.', 'Here you go.') }; }
    const app = ['mail', 'reader', 'sheets', 'chat', 'meet', 'calendar', 'code'].find((id) => key.includes(id) || (key.includes('lịch') && id === 'calendar') || (key.includes('thư') && id === 'mail'));
    if (app && inWorkspace()) { returnTo({ mode: 'workspace', appId: app }); return { ok: true, icon: 'open', hud: T(lang, `Đã mở ${a.target}.`, `Opened ${a.target}.`), speech: '' }; }
    if (state.settings.googleConnected) return X.drive_search({ query: a.target, open: true }, ctx, lang);
    return { ok: false, icon: 'help', hud: T(lang, `Mình chưa biết "${a.target}". Nói "khi tôi nói ${a.target} thì mở <địa chỉ>" để dạy mình.`, `I don't know "${a.target}" yet. Say "when I say ${a.target} open <link>" to teach me.`), speech: T(lang, `Mình chưa biết ${a.target} là gì.`, `I don't know ${a.target} yet.`) };
  },

  async teach_alias(a, ctx, lang) {
    let url = a.target.trim();
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    state.memory.aliases[a.alias.toLowerCase()] = url; persist('memory');
    return { ok: true, icon: 'memory', hud: T(lang, `Đã nhớ: "${a.alias}" → ${url.replace(/^https?:\/\//, '')}`, `Learned: "${a.alias}" → ${url.replace(/^https?:\/\//, '')}`), speech: T(lang, `Đã nhớ. Lần sau chỉ cần nói mở ${a.alias}.`, `Got it. Next time just say open ${a.alias}.`) };
  },

  async set_language(a, ctx, lang) {
    saveSettings({ voiceLang: a.lang, uiLang: a.lang });
    return { ok: true, icon: 'lang', hud: a.lang === 'en' ? 'Switched to English.' : 'Đã chuyển sang tiếng Việt.', speech: a.lang === 'en' ? "Sure, let's speak English." : 'Được, mình nói tiếng Việt nhé.', lang: a.lang };
  },

  async clarify(a, ctx, lang) {
    if (a.ask === 'time' && a.pending) {
      const day = a.day ? new Date(a.day) : null;
      const slot = await suggestSlot(day, lang);
      pending = { kind: 'clarify', ask: 'time', action: a.pending, suggestion: localISO(slot), day: a.day, lang, ctx };
      const dayWord = day ? formatWhen(day, lang).replace(/^\d\d:\d\d\s*/, '').replace(/^\d{1,2}:\d\d\s(AM|PM)\s*/, '') : T(lang, 'mấy giờ', 'what time');
      const q = a.question || (day ? T(lang, `${cap(dayWord)} mấy giờ? ${spokenTime(slot, lang)} bạn trống — mình nhắc lúc đó nhé?`, `What time ${dayWord}? You're free at ${spokenTime(slot, lang)} — remind you then?`) : T(lang, `Bạn muốn mình nhắc lúc mấy giờ? ${formatWhen(slot, lang)} được không?`, `When should I remind you? ${formatWhen(slot, lang)}?`));
      return { ok: true, icon: 'help', hud: q, speech: q, keepOpen: true, followUp: true, chips: [T(lang, 'Được', 'Sounds good'), T(lang, '15 phút nữa', 'In 15 minutes'), T(lang, 'Tối nay 8 giờ', 'Tonight 8pm')] };
    }
    const q = a.question || T(lang, 'Bạn nói rõ hơn giúp mình nhé?', 'Could you say a bit more?');
    pending = { kind: 'clarify', ask: a.ask, action: a.pending, lang, ctx };
    return { ok: true, icon: 'help', hud: q, speech: q, keepOpen: true, followUp: true };
  },

  async greet(a, ctx, lang) { const n = state.settings.name; const t = T(lang, `Chào${n ? ' ' + n : ''}! Mình đây. Cần gì cứ nói nhé.`, `Hi${n ? ' ' + n : ''}! I'm here — just say what you need.`); return { ok: true, icon: 'wave', hud: t, speech: t, followUp: true }; },
  async thanks(a, ctx, lang) { const t = T(lang, 'Không có gì!', 'Anytime!'); return { ok: true, icon: 'wave', hud: t, speech: t }; },
  async who(a, ctx, lang) { const t = T(lang, 'Mình là ViSO — đồng nghiệp ở mép màn hình. Bạn nói, mình làm, bạn không phải rời chỗ đang làm.', "I'm ViSO — your coworker at the edge of the screen. You say it, I do it, you stay where you are."); return { ok: true, icon: 'wave', hud: t, speech: t }; },
  async help(a, ctx, lang) {
    const list = lang === 'en'
      ? ['"Remind me to check this clause Friday at 2pm"', '"Save this idea: …"', '"Save this to my thesis notes" (highlight or draw a box first)', '"Draft a reply saying I agree and will send it by 5"', '"Did Minh reply?" · "What\'s on Thursday evening?"', '"Add Friday to my calendar, remind me Thursday night"', '"What did I ask you to remind me?" · "Summarize my notes about X"']
      : ['"Nhắc tôi kiểm tra điều khoản này thứ Sáu lúc 2 giờ chiều"', '"Lưu ý tưởng: …"', '"Lưu đoạn này vào ghi chú luận văn" (bôi đen hoặc khoanh vùng trước)', '"Trả lời là tôi đồng ý và sẽ gửi trước 5 giờ"', '"Minh trả lời email chưa?" · "Tối thứ Năm tôi có lịch gì?"', '"Thêm thứ Sáu vào lịch, nhắc tôi tối thứ Năm"', '"Hồi nãy tôi nhờ nhắc gì?" · "Tổng hợp ghi chú về X"'];
    return { ok: true, icon: 'help', hud: T(lang, 'Bạn có thể nói tự nhiên, ví dụ:', 'Just talk naturally, for example:'), list: list.map((t) => ({ title: t })), keepOpen: true, speech: T(lang, 'Bạn cứ nói tự nhiên, ví dụ: nhắc tôi gọi Khang lúc 3 giờ.', 'Just talk naturally — for example, remind me to call Khang at 3.') };
  },
  async cancel(a, ctx, lang) { pending = null; return { ok: true, icon: 'close', silent: true, hud: T(lang, 'Đã huỷ.', 'Cancelled.'), speech: '' }; },
  async hide(a, ctx, lang) { pending = null; ui?.collapse?.(); return { ok: true, icon: 'close', silent: true, hud: '', speech: '' }; },
};

function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
/** "Thesis" and "Luận văn" are one folder: reuse whichever already exists. */
function unifyCollection(name) {
  if (!name) return name;
  const existing = [...new Set(state.items.map((x) => x.collection).filter(Boolean))];
  const low = name.toLowerCase();
  const same = existing.find((c) => c.toLowerCase() === low);
  if (same) return same;
  const vi = canonicalCollection(name, 'vi'), en = canonicalCollection(name, 'en');
  return existing.find((c) => c === vi || c === en) || canonicalCollection(name, state.settings.uiLang) || name;
}
function firstSentence(t = '') { return (t.replace(/\s+/g, ' ').trim().match(/^.{10,220}?[.!?](\s|$)/) || [t.slice(0, 160)])[0].trim(); }
function spokenTime(d, lang) {
  const x = new Date(d); const h = x.getHours(), m = x.getMinutes();
  if (lang === 'en') return x.toLocaleTimeString('en-US', { hour: 'numeric', minute: m ? '2-digit' : undefined });
  const h12 = h % 12 || 12;
  const part = h < 11 ? 'sáng' : h < 13 ? 'trưa' : h < 18 ? 'chiều' : 'tối';
  return `${h12} giờ${m === 30 ? ' rưỡi' : m ? ' ' + m : ''} ${part}`;
}
function evRow(e) { return { title: e.title, sub: e.allDay ? new Date(e.start).toLocaleDateString() : formatWhen(e.start, state.settings.uiLang), open: e.link ? { url: e.link } : null, kind: 'event' }; }
function itemRow(it) { return { title: it.text.slice(0, 120), sub: [kindLabel(it.kind), it.due ? formatWhen(it.due, state.settings.uiLang) : '', it.collection || ''].filter(Boolean).join(' · '), open: it.source ? { source: it.source } : null, itemId: it.id, kind: it.kind }; }
export function kindLabel(k, lang = state.settings.uiLang) { return ({ note: L('Ghi chú', 'Note', lang), task: L('Việc', 'Task', lang), reminder: L('Lời nhắc', 'Reminder', lang), clip: L('Đã lưu', 'Clip', lang), event: L('Lịch', 'Event', lang), draft: L('Nháp', 'Draft', lang) })[k] || k; }

// ---------------------------------------------------------------------------
export function searchMemory(q) {
  const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const terms = norm(q).split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !['the', 'and', 'cua', 've', 'toi', 'minh', 'cai', 'nay', 'la', 'co', 'gi'].includes(t));
  const scored = state.items.map((it) => {
    const hay = norm([it.text, it.collection, it.person, it.assignee, it.source?.label, it.source?.snippet].join(' '));
    let s = 0; for (const t of terms) if (hay.includes(t)) s += t.length > 3 ? 2 : 1;
    if (!terms.length) s = 1;
    s += Math.max(0, 1 - (Date.now() - new Date(it.createdAt).getTime()) / (14 * 86400e3)) * 0.5;
    return { it, s };
  }).filter((x) => x.s >= (terms.length ? Math.min(2, terms.length) : 1)).sort((a, b) => b.s - a.s);
  return scored.map((x) => x.it);
}

export async function buildBrief() {
  const s = sod(new Date()), e = new Date(s.getTime() + 86400e3);
  const events = (await eventsBetween(new Date(), e)).filter((x) => !x.reminder);
  const reminders = state.items.filter((x) => x.kind === 'reminder' && !x.done && x.due && new Date(x.due) < e);
  const tasks = state.items.filter((x) => x.kind === 'task' && !x.done && (!x.due || new Date(x.due) < e)).slice(0, 6);
  let unread = null;
  if (state.settings.googleConnected) { try { unread = (await G.gmailUnread(20)).length; } catch {} }
  else if (inWorkspace()) unread = demoUnread().length;
  return { events, reminders, tasks, unread };
}

// ---------------------------------------------------------------------------
// The pipeline
function needsAI(local, ctx) {
  if (!aiReady()) return false;
  if (state.settings.aiMode === 'smart') return true;
  return local.actions.some((a) => a.inferred || ['draft', 'screen_question', 'extract_dates', 'answer'].includes(a.type) || (a.type === 'query_memory' && (a.synthesize || a.open)) || (a.type === 'clip' && ctx?.mode === 'screen' && !ctx.selection && !ctx.region));
}

function resolvePending(text, lang) {
  if (!pending) return null;
  const low = text.toLowerCase().trim();
  if (/^(thôi|huỷ|hủy|cancel|never ?mind|không cần|bỏ qua)\b/.test(low)) { pending = null; return [{ type: 'cancel' }]; }
  if (pending.kind === 'confirm') return null; // drafts are confirmed by keys/buttons or "gửi"/"chép"
  const yes = /^(ok|okay|được|đươc|ừ|ừm|uh|vâng|dạ|có|yes|yeah|yep|sure|đồng ý|chốt|nhất trí|sounds good|được đó|ok luôn)\b/.test(low);
  const w = parseWhen(text);
  // A real answer is short ("được", "3 giờ chiều"). A long sentence is a new command.
  const words = low.split(/\s+/).filter(Boolean).length;
  const leftover = (w.text || '').split(/\s+/).filter(Boolean).length;
  if (!yes && words > 6 && leftover > 2) { pending = null; return null; }
  if (pending.ask === 'time') {
    let due = null;
    if (yes && pending.suggestion) due = pending.suggestion;
    else if (w.date) {
      const d = new Date(w.date);
      if (pending.day && !w.hasDate) { const base = new Date(pending.day); base.setHours(d.getHours(), d.getMinutes(), 0, 0); due = localISO(base); }
      else due = localISO(d);
    }
    if (due) {
      const a = { ...pending.action };
      if (a.type === 'event') a.start = due, a.findSlot = false, a.exactTime = true; else a.due = due, a.timeKnown = true;
      const keep = pending.ctx; pending = null;
      return { actions: [a], ctx: keep };
    }
  }
  if (yes && pending.action) { const a = pending.action; pending = null; return [a]; }
  pending = null;
  return null; // treat as a fresh command
}

export function hasPendingConfirm() { return pending?.kind === 'confirm'; }
export function hasPending() { return !!pending; }
export function clearPending() { pending = null; }

/** Draft confirmation: Enter → insert/copy, S → send (Gmail), Esc → discard. */
export async function confirmDraft(choice, editedText) {
  if (!pending || pending.kind !== 'confirm') return null;
  const { item, ctx, lang } = pending; pending = null;
  const text = editedText ?? item.text;
  updateItem(item.id, { text });
  if (choice === 'discard') { removeItem(item.id); return { hud: T(lang, 'Đã bỏ bản nháp.', 'Draft discarded.'), icon: 'close' }; }
  if (choice === 'insert') {
    const inserted = inWorkspace() && insertDraft(text);
    if (!inserted) { try { await navigator.clipboard.writeText(text); } catch {} }
    bumpStat('delegated'); bumpStat('exitsAvoided', 2);
    return { hud: inserted ? T(lang, 'Đã chèn vào ô trả lời — bạn duyệt rồi gửi nhé.', 'Inserted into the reply box — review and send.') : T(lang, 'Đã chép — dán bằng ⌘V / Ctrl+V vào ô trả lời.', 'Copied — paste with ⌘V / Ctrl+V.'), icon: 'check' };
  }
  if (choice === 'gmail' || choice === 'send') {
    if (!state.settings.googleConnected) { try { await navigator.clipboard.writeText(text); } catch {} return { hud: T(lang, 'Chưa kết nối Gmail — mình đã chép bản nháp.', 'Gmail not connected — copied the draft.'), icon: 'check', offer: { label: T(lang, 'Kết nối Google', 'Connect Google'), action: 'connect-google' } }; }
    let to = item.to, threadId, inReplyTo, subject = item.subject || T(lang, 'Từ ViSO', 'From ViSO');
    try {
      if (ctx?.sender) { const m = await G.gmailLatestFrom(ctx.sender); if (m) { to = m.fromEmail; threadId = m.threadId; inReplyTo = m.messageId; subject = 'Re: ' + m.subject.replace(/^re:\s*/i, ''); } }
      if (to && !/@/.test(to)) to = (await G.findEmailFor(to)) || to;
      if (!to || !/@/.test(to)) return { hud: T(lang, 'Mình chưa biết địa chỉ email người nhận.', "I don't know the recipient's email address."), icon: 'help' };
      const d = await G.gmailCreateDraft({ to, subject, body: text, threadId, inReplyTo });
      updateItem(item.id, { links: { gmailDraft: d.id } });
      if (choice === 'gmail') return { hud: T(lang, `Đã tạo bản nháp trong Gmail cho ${to}.`, `Draft created in Gmail for ${to}.`), icon: 'mail', open: { url: 'https://mail.google.com/mail/u/0/#drafts' } };
      // send with a 5-second undo window (MVE: "gửi xong vẫn có vài giây để rút lại")
      return { hud: T(lang, `Đang gửi tới ${to}…`, `Sending to ${to}…`), icon: 'send', undoSend: { ms: 5000, draftId: d.id, to, lang } };
    } catch (e) { return { hud: T(lang, 'Gmail báo lỗi: ', 'Gmail error: ') + e.message, icon: 'alert' }; }
  }
  return null;
}
export async function finishSend(info, cancelled) {
  if (cancelled) { try { await G.gmailDeleteDraft(info.draftId); } catch {} return T(info.lang, 'Đã rút lại — chưa gửi.', 'Unsent — nothing went out.'); }
  await G.gmailSendDraft(info.draftId);
  bumpStat('delegated'); bumpStat('exitsAvoided', 3);
  return T(info.lang, `Đã gửi tới ${info.to}.`, `Sent to ${info.to}.`);
}

/**
 * Main entry: a sentence from voice or keyboard.
 * opts: { source:'voice'|'typed', ctx (pre-captured), selection, region }
 */
export async function handle(text, opts = {}) {
  const t0 = performance.now();
  text = (text || '').trim();
  if (!text) return { results: [], lang: state.settings.voiceLang };
  const lang = detectLang(text, state.settings.voiceLang);
  remember('user', text, lang);
  bumpStat(opts.source === 'voice' ? 'voice' : 'typed');

  // A short answer to ViSO's own question ("9 giờ", "được", "ok")
  let actions = null, ctx = opts.ctx, plan = null;
  const p = resolvePending(text, lang);
  if (p) { if (Array.isArray(p)) actions = p; else { actions = p.actions; ctx = ctx || p.ctx; } }

  if (!ctx) ctx = await capture({ selection: opts.selection, region: opts.region, needText: false });
  lastCtx = ctx;

  if (!actions) {
    const local = parseCommand(text, { uiLang: lang });
    plan = local;
    // Screen mode: deictic/screen questions need the pixels read.
    if (ctx.mode === 'screen' && !aiReady() && local.actions.some((a) => ['draft', 'clip', 'extract_dates', 'screen_question', 'note'].includes(a.type) && (a.useContext !== false))) {
      ui?.thinking?.(T(lang, 'Đang đọc màn hình…', 'Reading your screen…'));
      ctx = await capture({ selection: opts.selection, region: opts.region, needText: true });
    }
    if (needsAI(local, ctx)) {
      ui?.thinking?.(T(lang, 'Đang hiểu…', 'Thinking…'));
      try {
        const hits = searchMemory(text).slice(0, 8);
        plan = await aiPlan({ utterance: text, lang, ctx, memoryHits: hits });
      } catch (e) {
        console.warn('AI plan failed, using local', e);
        ui?.toast?.(T(lang, 'AI không phản hồi — dùng chế độ trên máy.', 'AI unavailable — using on-device mode.'));
        plan = local;
      }
    }
    actions = plan.actions;
  }
  // keep raw text for "đổi thành 3 giờ" so only the time changes
  actions.forEach((a) => { if (a.type === 'reschedule_last') a.raw = text; });

  const results = [];
  for (const a of actions.slice(0, 5)) {
    const fn = X[a.type];
    if (!fn) continue;
    try {
      const r = await fn(a, ctx, lang);
      r.type = a.type;
      results.push(r);
      if (r.ok && EXITS[a.type]) { bumpStat('delegated'); bumpStat('exitsAvoided', EXITS[a.type]); learnAction(ctx?.env, a.type); }
    } catch (e) {
      console.error(a.type, e);
      results.push({ ok: false, type: a.type, icon: 'alert', hud: T(lang, 'Có lỗi khi thực hiện: ', 'Something went wrong: ') + (e.message || e), speech: T(lang, 'Xin lỗi, có lỗi xảy ra.', 'Sorry, something went wrong.') });
    }
  }
  const speech = (plan?.source === 'ai' && plan.speech && results.every((r) => r.ok && !r.list && !r.followUp && !r.draft)) ? plan.speech : results.map((r) => r.speech).filter(Boolean).join(' ');
  const outLang = results.find((r) => r.lang)?.lang || lang;
  remember('assistant', results.map((r) => r.hud).join(' | '), outLang);
  logEvent({ type: 'command', source: opts.source || 'typed', text, lang, env: ctx?.env, mode: ctx?.mode, planner: plan?.source || 'pending', actions: actions.map((a) => a.type), ok: results.every((r) => r.ok), ms: Math.round(performance.now() - t0), selection: !!ctx?.selection, region: !!ctx?.region });
  return { results, speech, lang: outLang, ctx, ms: Math.round(performance.now() - t0) };
}

// ---------------------------------------------------------------------------
// Reminders: a tick every 10s; context-triggered reminders on every app switch.
export function startScheduler() {
  const tick = () => {
    const now = Date.now();
    for (const it of state.items) {
      if (it.kind !== 'reminder' || it.done || !it.due || it.firedAt) continue;
      if (new Date(it.due).getTime() <= now) fire(it);
    }
  };
  setInterval(tick, 10000); setTimeout(tick, 1500);
  on('context', (snap) => {
    if (!snap) return;
    const key = sourceKey(snap);
    for (const it of state.items) {
      if (it.kind === 'reminder' && it.trigger === 'context' && !it.done && it.triggerKey && it.triggerKey === key) fire(it);
    }
  });
}
function fire(it) {
  updateItem(it.id, { firedAt: new Date().toISOString(), ...(it.trigger === 'context' ? { done: true } : {}) });
  if (it.repeat && it.due) {
    const d = new Date(it.due);
    if (it.repeat === 'daily') d.setDate(d.getDate() + 1); else if (it.repeat === 'weekly') d.setDate(d.getDate() + 7); else d.setMonth(d.getMonth() + 1);
    updateItem(it.id, { due: localISO(d), firedAt: null });
  }
  emit('reminder-fired', it);
}
export function snooze(id, minutes = 10) {
  const d = new Date(Date.now() + minutes * 60000);
  updateItem(id, { due: localISO(d), firedAt: null, done: false });
}

// ---------------------------------------------------------------------------
// Adaptive suggestions (by workplace environment, re-ranked by what this user does).
const SUGGEST = {
  email: [['reminder', 'Nhắc tôi trả lời email này lúc 4 giờ chiều', 'Remind me to reply to this at 4pm'], ['draft', 'Trả lời là tôi đồng ý và sẽ gửi trước 5 giờ', 'Reply that I agree and will send it by 5'], ['clip', 'Lưu email này vào dự án OWI', 'Save this email to the OWI project'], ['extract_dates', 'Tìm hạn chót trong email này rồi thêm vào lịch', 'Find the deadline here and add it to my calendar']],
  chat: [['query_calendar', 'Thứ Sáu 3 giờ chiều tôi rảnh không?', 'Am I free Friday at 3pm?'], ['draft', 'Trả lời: ok mình tham gia', 'Reply: count me in'], ['task', 'Thêm việc: test phần Orb bản 0.2.5', 'Add a task: test the Orb in build 0.2.5']],
  meeting: [['query_calendar', 'Thứ Sáu 3 giờ chiều tôi rảnh không?', 'Am I free Friday at 3pm?'], ['reminder', 'Nhắc tôi gửi deck cho Khang tối thứ Năm', 'Remind me to send Khang the deck Thursday evening'], ['note', 'Ghi lại: Khang muốn chốt demo với nhà đầu tư', 'Note: Khang wants to lock the investor demo']],
  pdf: [['clip', 'Lưu đoạn này vào ghi chú luận văn', 'Save this to my thesis notes'], ['screen_question', 'Tóm tắt trang này', 'Summarize this page'], ['reminder', 'Nhắc tôi đọc tiếp chương này tối nay', 'Remind me to keep reading tonight']],
  document: [['clip', 'Lưu đoạn này vào ghi chú', 'Save this to my notes'], ['screen_question', 'Tóm tắt tài liệu này', 'Summarize this document'], ['reminder', 'Cái này để mai tôi xử lý', 'Handle this tomorrow']],
  spreadsheet: [['note', 'Lưu ý tưởng: so sánh dữ liệu Q3 bằng chỉ số mới', 'Save this idea: compare the Q3 datasets using the new metric'], ['reminder', 'Nhắc tôi cập nhật số liệu thứ Hai 9 giờ', 'Remind me to update these numbers Monday 9am'], ['clip', 'Lưu bảng này vào dự án Alpha', 'Save this table to the Alpha project']],
  calendar: [['query_calendar', 'Tối thứ Năm tôi có lịch gì?', "What's on Thursday evening?"], ['event', 'Đặt lịch họp với John tuần sau', 'Schedule a meeting with John next week'], ['brief', 'Hôm nay tôi có gì?', "What's on today?"]],
  code: [['task', 'Thêm việc: sửa trạng thái lỗi của Orb', "Add a task: fix the Orb's error state"], ['clip', 'Lưu đoạn code này', 'Save this snippet'], ['reminder', 'Khi tôi mở file này lần tới, nhắc tôi viết test', 'Next time I open this file, remind me to write tests']],
  web: [['clip', 'Lưu trang này', 'Save this page'], ['extract_dates', 'Tìm hạn chót trên trang này rồi thêm vào lịch', 'Find deadlines on this page and add them to my calendar'], ['reminder', 'Nhắc tôi đọc lại bài này tối nay', 'Remind me to reread this tonight']],
  unknown: [['brief', 'Hôm nay tôi có gì?', "What's on today?"], ['note', 'Lưu ý tưởng: …', 'Save this idea: …'], ['query_memory', 'Hồi nãy tôi nhờ nhắc gì?', 'What did I ask you to remind me?']],
};
export function suggestionsFor(env, lang = state.settings.uiLang) {
  const base = SUGGEST[env] || SUGGEST.unknown;
  const learned = state.memory.envActions[env] || {};
  const ranked = base.map((s, i) => ({ type: s[0], text: lang === 'en' ? s[2] : s[1], score: (learned[s[0]] || 0) * 2 + (base.length - i) * 0.1, learned: (learned[s[0]] || 0) >= 2 }));
  return ranked.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Insights — only shown in the panel, never as an interruption.
export async function insights(snap, lang = state.settings.uiLang) {
  const out = [];
  const now = new Date();
  const overdue = state.items.filter((x) => (x.kind === 'task' || x.kind === 'reminder') && !x.done && x.due && new Date(x.due) < now && (x.kind === 'task' || x.firedAt));
  if (overdue.length) out.push({ kind: 'warn', text: L(`${overdue.length} việc đã quá hạn`, `${overdue.length} item(s) overdue`, lang), command: L('Hồi nãy tôi nhờ nhắc gì?', 'What did I ask you to remind me?', lang) });
  // the same thing captured twice, still not acted on
  const notes = state.items.filter((x) => (x.kind === 'note' || x.kind === 'task') && !x.done);
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter((w) => w.length > 2);
  for (let i = 0; i < notes.length && out.length < 4; i++) for (let j = i + 1; j < notes.length; j++) {
    const a = new Set(norm(notes[i].text)), b = norm(notes[j].text);
    const inter = b.filter((w) => a.has(w)).length;
    if (a.size >= 3 && inter / Math.max(a.size, b.length) > 0.6) { out.push({ kind: 'info', text: L(`Bạn đã ghi "${notes[i].text.slice(0, 40)}" 2 lần nhưng chưa xử lý`, `You captured "${notes[i].text.slice(0, 40)}" twice but haven't acted on it`, lang), command: L(`Nhắc tôi ${notes[i].text.slice(0, 60)} sáng mai 9 giờ`, `Remind me to ${notes[i].text.slice(0, 60)} tomorrow 9am`, lang) }); i = notes.length; break; }
  }
  // a cluster of notes on one topic
  const words = {};
  for (const n of notes) for (const w of new Set(norm(n.text).filter((w) => w.length > 4))) words[w] = (words[w] || 0) + 1;
  const topic = Object.entries(words).sort((a, b) => b[1] - a[1])[0];
  if (topic && topic[1] >= 3) out.push({ kind: 'info', text: L(`${topic[1]} ghi chú về "${topic[0]}" — tổng hợp?`, `${topic[1]} notes about "${topic[0]}" — synthesize?`, lang), command: L(`Tổng hợp những gì tôi đã note về ${topic[0]}`, `Summarize my notes about ${topic[0]}`, lang) });
  // what is on screen mentions a time → conflict or reminder opportunity
  if (snap?.text && !snap.private) {
    const lines = snap.text.split(/(?<=[.!?\n])\s+/).slice(-8);
    for (const line of lines.reverse()) {
      const w = parseWhen(line);
      if (!w.date || !w.hasDate || new Date(w.date) < now) continue;
      if (w.hasTime) {
        const clash = await conflictsAt(w.date, 60);
        if (clash.length) { out.push({ kind: 'warn', text: L(`"${line.trim().slice(0, 50)}" trùng với ${clash[0].title} (${formatWhen(clash[0].start, lang)})`, `"${line.trim().slice(0, 50)}" clashes with ${clash[0].title} (${formatWhen(clash[0].start, lang)})`, lang), command: null }); break; }
      }
      if (snap.env === 'email' || snap.env === 'chat' || snap.env === 'meeting') {
        out.push({ kind: 'tip', text: L(`Có mốc thời gian: ${formatWhen(w.date, lang)} — đặt nhắc?`, `Mentions ${formatWhen(w.date, lang)} — set a reminder?`, lang), command: L(`Nhắc tôi ${w.text.slice(0, 50)} ${formatWhen(w.date, 'vi')}`, `Remind me to ${w.text.slice(0, 50)} ${formatWhen(w.date, 'en')}`, lang) });
        break;
      }
    }
  }
  return out.slice(0, 3);
}

export function getLastCtx() { return lastCtx; }
export function openSource(src) { if (!src) return false; if (src.mode === 'workspace') { if (state.settings.mode === 'desktop') saveSettings({ mode: 'workspace' }); return returnTo(src); } if (src.url) { window.open(src.url, '_blank', 'noopener'); return true; } return false; }
