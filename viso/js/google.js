// Google: Gmail, Calendar, Drive — "borrowed permission" through Google's own
// OAuth consent screen (Google Identity Services token model). ViSO never sees
// the user's password; the token lives in memory only and expires in ~1 hour.

import { state, saveSettings } from './store.js';

export const SCOPES = [
  'openid', 'email', 'profile',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/documents',
];

let token = null, tokenExp = 0, client = null, gisLoading = null;
let profile = null;

function loadGIS() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) gisLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = res; s.onerror = () => rej(new Error('gis-load'));
    document.head.appendChild(s);
  });
  return gisLoading;
}

export function googleReady() { return !!state.settings.googleClientId; }
export function connected() { return !!token && Date.now() < tokenExp; }
export function getProfile() { return profile; }

/** Interactive connect (must run from a user gesture). */
export async function connect({ silent = false } = {}) {
  if (!state.settings.googleClientId) throw new Error('no-client-id');
  await loadGIS();
  return new Promise((resolve, reject) => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: state.settings.googleClientId.trim(),
      scope: SCOPES.join(' '),
      prompt: silent ? '' : (state.settings.googleConnected ? '' : 'consent'),
      callback: async (resp) => {
        if (resp.error) return reject(new Error(resp.error));
        token = resp.access_token;
        tokenExp = Date.now() + (Number(resp.expires_in || 3500) - 60) * 1000;
        saveSettings({ googleConnected: true });
        try { profile = await api('https://www.googleapis.com/oauth2/v3/userinfo'); } catch {}
        resolve(profile);
      },
      error_callback: (e) => reject(new Error(e?.type || 'popup')),
    });
    client.requestAccessToken();
  });
}
export function disconnect() {
  try { if (token) google.accounts.oauth2.revoke(token, () => {}); } catch {}
  token = null; tokenExp = 0; profile = null;
  saveSettings({ googleConnected: false });
}
async function ensure() {
  if (connected()) return token;
  if (!state.settings.googleConnected || !state.settings.googleClientId) throw new Error('google-not-connected');
  await connect({ silent: true }); // re-uses the consent already given
  return token;
}

async function api(url, opts = {}) {
  const t = opts.noAuth ? null : await ensure();
  const r = await fetch(url, { ...opts, headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...(opts.body && !(opts.body instanceof Blob) && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Google ${r.status}`);
  return j;
}

// ---------------------------------------------------------------------------
// Gmail
const header = (m, name) => (m.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
function decodeB64(s) { try { return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))); } catch { return ''; } }
function bodyText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return decodeB64(payload.body.data);
  for (const p of payload.parts || []) { const t = bodyText(p); if (t) return t; }
  if (payload.body?.data) return decodeB64(payload.body.data).replace(/<[^>]+>/g, ' ');
  return '';
}
function shapeMsg(m) {
  const from = header(m, 'From');
  const name = (from.match(/^"?([^"<]+)"?\s*</) || [])[1]?.trim() || from;
  return {
    id: m.id, threadId: m.threadId, from, fromName: name, fromEmail: (from.match(/<([^>]+)>/) || [])[1] || from,
    subject: header(m, 'Subject'), date: header(m, 'Date'), snippet: m.snippet || '', messageId: header(m, 'Message-ID'),
    unread: (m.labelIds || []).includes('UNREAD'), body: bodyText(m.payload).slice(0, 4000),
    link: `https://mail.google.com/mail/u/0/#inbox/${m.threadId}`,
  };
}
export async function gmailSearch(q, max = 5, full = false) {
  const list = await api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${max}&q=${encodeURIComponent(q)}`);
  const ids = (list.messages || []).map((m) => m.id);
  const msgs = await Promise.all(ids.map((id) => api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=${full ? 'full' : 'metadata'}&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID`)));
  return msgs.map(shapeMsg);
}
export async function gmailLatestFrom(person) {
  const [m] = await gmailSearch(`from:(${person})`, 1, true);
  if (!m) return null;
  // did they reply after the user's last message in that thread?
  return m;
}
export async function gmailUnread(max = 8) { return gmailSearch('is:unread in:inbox category:primary', max); }

function rfc822({ to, subject, body, inReplyTo }) {
  const lines = [`To: ${to}`, `Subject: ${subject}`, 'Content-Type: text/plain; charset="UTF-8"', 'MIME-Version: 1.0'];
  if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`);
  const raw = lines.join('\r\n') + '\r\n\r\n' + body;
  return btoa(unescape(encodeURIComponent(raw))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function gmailCreateDraft({ to, subject, body, threadId, inReplyTo }) {
  return api('https://gmail.googleapis.com/gmail/v1/users/me/drafts', { method: 'POST', body: JSON.stringify({ message: { raw: rfc822({ to, subject, body, inReplyTo }), ...(threadId ? { threadId } : {}) } }) });
}
export async function gmailSendDraft(draftId) {
  return api('https://gmail.googleapis.com/gmail/v1/users/me/drafts/send', { method: 'POST', body: JSON.stringify({ id: draftId }) });
}
export async function gmailDeleteDraft(draftId) {
  return api(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${draftId}`, { method: 'DELETE' });
}
export async function findEmailFor(name) {
  if (/@/.test(name)) return name;
  try {
    const [m] = await gmailSearch(`from:(${name}) OR to:(${name})`, 1);
    if (!m) return null;
    const re = new RegExp(name.split(/\s+/)[0], 'i');
    if (re.test(m.from)) return m.fromEmail;
    return null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Calendar
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
function rfc3339(local) { return new Date(local).toISOString(); }
export async function calendarEvents(startLocal, endLocal, q = '') {
  const params = new URLSearchParams({ timeMin: rfc3339(startLocal), timeMax: rfc3339(endLocal), singleEvents: 'true', orderBy: 'startTime', maxResults: '25' });
  if (q) params.set('q', q);
  const j = await api(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`);
  return (j.items || []).map((e) => ({
    id: e.id, title: e.summary || '(no title)', start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date,
    allDay: !!e.start?.date, link: e.htmlLink, attendees: (e.attendees || []).map((a) => a.displayName || a.email), location: e.location || '', source: 'google',
  }));
}
export async function calendarInsert({ title, start, end, allDay, description, minutesBefore = 10, attendees = [] }) {
  const body = allDay
    ? { summary: title, description, start: { date: start.slice(0, 10) }, end: { date: (end || start).slice(0, 10) } }
    : { summary: title, description, start: { dateTime: rfc3339(start), timeZone: tz() }, end: { dateTime: rfc3339(end || new Date(new Date(start).getTime() + 30 * 60000)), timeZone: tz() }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: minutesBefore }] } };
  if (attendees.length) body.attendees = attendees.map((email) => ({ email }));
  return api('https://www.googleapis.com/calendar/v3/calendars/primary/events', { method: 'POST', body: JSON.stringify(body) });
}
export async function calendarDelete(id) {
  return api(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Drive
export async function driveSearch(q, max = 6) {
  const safe = q.replace(/'/g, "\\'");
  const query = `trashed = false and (name contains '${safe}' or fullText contains '${safe}')`;
  const j = await api(`https://www.googleapis.com/drive/v3/files?pageSize=${max}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,webViewLink,modifiedTime,iconLink)&q=${encodeURIComponent(query)}`);
  return j.files || [];
}
export async function driveCreateDoc(title, text) {
  const meta = { name: title, mimeType: 'application/vnd.google-apps.document' };
  const boundary = 'viso' + Math.random().toString(36).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
  return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', { method: 'POST', body, headers: { 'content-type': `multipart/related; boundary=${boundary}` } });
}
/** Append a line to the user's "ViSO Notes" Google Doc (created on first use). */
export async function appendToNotesDoc(text) {
  let id = state.settings.driveNotesDocId;
  if (!id) {
    const f = await driveCreateDoc('ViSO Notes', 'ViSO Notes — everything you captured with ViSO.\n');
    id = f.id; saveSettings({ driveNotesDocId: id });
  }
  await api(`https://docs.googleapis.com/v1/documents/${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: {}, text: '\n' + text } }] }) });
  return `https://docs.google.com/document/d/${id}/edit`;
}
