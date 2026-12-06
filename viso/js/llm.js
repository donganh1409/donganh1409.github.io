// AI router (bring-your-own-key). Calls the model straight from the browser:
// the key never leaves this device except to the provider the user picked.
// Every plan uses the same action schema as the local parser (nlu.js), so
// the executor does not care which one produced it.

import { state } from './store.js';
import { localISO } from './timeparse.js';

export const PROVIDERS = {
  gemini: { label: 'Google Gemini', model: 'gemini-flash-latest', keyUrl: 'https://aistudio.google.com/app/apikey' },
  openai: { label: 'OpenAI', model: 'gpt-5.4-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { label: 'Anthropic Claude', model: 'claude-haiku-5-5', keyUrl: 'https://console.anthropic.com/settings/keys' },
};

export function aiReady() {
  const s = state.settings;
  return s.aiProvider !== 'none' && !!s.aiKey && !!PROVIDERS[s.aiProvider];
}
function model() { const s = state.settings; return s.aiModel?.trim() || PROVIDERS[s.aiProvider]?.model; }

async function withTimeout(p, ms, ctrl) {
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await p; } finally { clearTimeout(t); }
}

/**
 * Low-level completion. images: array of data URLs.
 * Returns the raw text of the model's reply.
 */
export async function complete({ system, user, images = [], json = false, maxTokens = 1400, timeoutMs = 25000 }) {
  const s = state.settings;
  const ctrl = new AbortController();
  const b64 = (d) => d.split(',')[1];
  const mime = (d) => (d.match(/^data:([^;]+);/) || [])[1] || 'image/jpeg';

  if (s.aiProvider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model())}:generateContent?key=${encodeURIComponent(s.aiKey)}`;
    const parts = [{ text: user }, ...images.map((d) => ({ inline_data: { mime_type: mime(d), data: b64(d) } }))];
    const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) } };
    const r = await withTimeout(fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal }), timeoutMs, ctrl);
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `Gemini ${r.status}`);
    return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  }

  if (s.aiProvider === 'openai') {
    const content = [{ type: 'text', text: user }, ...images.map((d) => ({ type: 'image_url', image_url: { url: d, detail: 'auto' } }))];
    const body = { model: model(), messages: [{ role: 'system', content: system }, { role: 'user', content }], ...(json ? { response_format: { type: 'json_object' } } : {}) };
    const r = await withTimeout(fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.aiKey}` }, body: JSON.stringify(body), signal: ctrl.signal }), timeoutMs, ctrl);
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `OpenAI ${r.status}`);
    return j.choices?.[0]?.message?.content || '';
  }

  if (s.aiProvider === 'anthropic') {
    const content = [...images.map((d) => ({ type: 'image', source: { type: 'base64', media_type: mime(d), data: b64(d) } })), { type: 'text', text: user + (json ? '\n\nReply with one JSON object only, no prose, no code fences.' : '') }];
    const body = { model: model(), max_tokens: maxTokens, system, messages: [{ role: 'user', content }] };
    const r = await withTimeout(fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': s.aiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify(body), signal: ctrl.signal }), timeoutMs, ctrl);
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `Anthropic ${r.status}`);
    return (j.content || []).map((p) => p.text || '').join('');
  }
  throw new Error('no-provider');
}

export function parseJSON(text) {
  if (!text) return null;
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return null;
}

export async function testKey() {
  const t = await complete({ system: 'Reply with the single word OK.', user: 'ping', maxTokens: 20, timeoutMs: 15000 });
  return !!t;
}

const SCHEMA = `
Return JSON: {"lang":"vi"|"en","environment":"email|chat|document|pdf|spreadsheet|code|meeting|calendar|design|web|unknown","speech":"<one short sentence to say back>","actions":[...]}
Action types (use exactly these fields):
- {"type":"reminder","text":"<what to do, imperative, no time words>","due":"YYYY-MM-DDTHH:mm"|null,"timeKnown":bool,"repeat":"daily"|"weekly"|"monthly"|null,"useContext":bool,"trigger":"context"|null}
- {"type":"task","text":"…","due":"YYYY-MM-DDTHH:mm"|null,"assignee":"<name>"|null}
- {"type":"note","text":"…","collection":"<folder>"|null,"useContext":bool}
- {"type":"clip","collection":"<folder>"|null,"note":"<optional comment>"|null}   // save THIS (selection/region/current item)
- {"type":"draft","instruction":"<what the user wants said>","body":"<the full reply text, in the language of the thing being replied to, signed with the user's name>","subject":"…"|null,"to":"<name or email>"|null,"send":bool}
- {"type":"event","title":"…","start":"YYYY-MM-DDTHH:mm"|null,"exactTime":bool,"allDay":bool,"with":"<name>"|null,"findSlot":bool}
- {"type":"query_calendar","start":"YYYY-MM-DDTHH:mm","end":"YYYY-MM-DDTHH:mm","person":"<name>"|null,"commitment":bool}
- {"type":"query_email","person":"<name>"|null,"unreadOnly":bool,"latest":bool,"summarize":bool}
- {"type":"query_memory","query":"…","synthesize":bool,"aboutReminders":bool}
- {"type":"drive_search","query":"…","open":bool}
- {"type":"drive_save","title":"…"|null,"useContext":bool}
- {"type":"extract_dates","addToCalendar":bool,"remind":bool}
- {"type":"prepare","person":"<name>"}
- {"type":"brief"}
- {"type":"screen_question","question":"…","answer":"<your answer from the screen/context, 1-4 sentences>"}
- {"type":"answer","text":"<direct answer for small talk or general questions>"}
- {"type":"clarify","ask":"time"|"which"|"what","question":"<short question>","pending":<one action above>}
- {"type":"complete_task","match":"…"} {"type":"reschedule_last","due":"YYYY-MM-DDTHH:mm"} {"type":"undo"} {"type":"cancel"} {"type":"open","target":"…"} {"type":"teach_alias","alias":"…","target":"<url>"} {"type":"set_language","lang":"vi"|"en"}
Rules:
- Several intents in one sentence → several actions, in order.
- "this/that/cái này/đoạn này" means the selection, the drawn region or the item on screen → useContext/clip.
- If a reminder has a day but no clock time, use clarify(ask:"time") with a sensible suggested time in "question".
- Never invent facts about the user's email or calendar: request them with query_* actions; the app fetches them.
- Reply drafts: natural, concise, in the language of the conversation being answered (Vietnamese emails get Vietnamese replies with appropriate anh/chị/em), never send unless the user said send.
- "speech" is what ViSO says aloud: ≤ 15 words, warm, same language the user spoke. Do not read long content aloud.`;

/** Build the planner request from everything ViSO knows right now. */
export async function plan({ utterance, lang, ctx, memoryHits = [], now = new Date() }) {
  const s = state.settings;
  const convo = state.memory.convo.slice(-6).map((c) => `${c.role === 'user' ? 'User' : 'ViSO'}: ${c.text}`).join('\n');
  const ctxLines = [];
  if (ctx && ctx.mode !== 'none') {
    ctxLines.push(`Environment guess: ${ctx.env}; app: ${ctx.app || '-'}; window title: ${ctx.title || '-'}`);
    if (ctx.sender) ctxLines.push(`Sender: ${ctx.sender}${ctx.senderEmail ? ' <' + ctx.senderEmail + '>' : ''}`);
    if (ctx.subject) ctxLines.push(`Subject: ${ctx.subject}`);
    if (ctx.selection) ctxLines.push(`HIGHLIGHTED TEXT ("this"):\n"""${ctx.selection.slice(0, 2500)}"""`);
    if (ctx.region?.text) ctxLines.push(`TEXT INSIDE THE DRAWN REGION ("this"):\n"""${ctx.region.text.slice(0, 2000)}"""`);
    if (ctx.region?.label) ctxLines.push(`Drawn region contains: ${ctx.region.label}`);
    if (ctx.text) ctxLines.push(`Visible content (truncated):\n"""${ctx.text.slice(0, 3500)}"""`);
  } else ctxLines.push('No screen context available.');
  const mem = memoryHits.slice(0, 8).map((m) => `- [${m.kind}${m.due ? ' due ' + m.due : ''}${m.collection ? ' in ' + m.collection : ''}] ${m.text}`).join('\n');

  const system = `You are ViSO, a calm, fast desktop coworker (like Jarvis) that lives at the right edge of the user's screen. The user speaks Vietnamese or English (often mixed). You turn what they say into actions on what they are looking at, so they never leave their current context. ${SCHEMA}`;
  const user = `Now: ${localISO(now)} (${now.toLocaleDateString('en-US', { weekday: 'long' })}), timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone}.
User name: ${s.name || 'unknown'}. Preferred reply language: ${lang}.
Connected: ${s.googleConnected ? 'Gmail, Google Calendar, Google Drive' : 'none (local only)'}.
--- Screen context ---
${ctxLines.join('\n')}
--- Recent conversation ---
${convo || '(none)'}
--- Possibly relevant memories ---
${mem || '(none)'}
--- User said ---
"${utterance}"`;
  const images = [];
  if (s.sendScreenToAI) {
    if (ctx?.region?.image) images.push(ctx.region.image);
    else if (ctx?.image) images.push(ctx.image);
  }
  const text = await complete({ system, user, images, json: true, maxTokens: 1600 });
  const j = parseJSON(text);
  if (!j || !Array.isArray(j.actions)) throw new Error('bad-plan');
  return { lang: j.lang || lang, actions: j.actions, speech: j.speech || '', environment: j.environment, source: 'ai' };
}

/** Free-form helper used by drafts, summaries and recall synthesis. */
export async function write(instruction, { ctx, lang = 'vi', images = [] } = {}) {
  const sys = `You are ViSO, a concise writing assistant. Write in ${lang === 'en' ? 'English' : 'Vietnamese'} unless the context is clearly in another language. Output only the requested text.`;
  const c = [];
  if (ctx?.sender) c.push(`Sender: ${ctx.sender}`);
  if (ctx?.subject) c.push(`Subject: ${ctx.subject}`);
  if (ctx?.selection) c.push(`Highlighted: """${ctx.selection.slice(0, 2500)}"""`);
  if (ctx?.text) c.push(`Context: """${ctx.text.slice(0, 4000)}"""`);
  return (await complete({ system: sys, user: `${c.join('\n')}\n\nTask: ${instruction}`, images, maxTokens: 1200 })).trim();
}
