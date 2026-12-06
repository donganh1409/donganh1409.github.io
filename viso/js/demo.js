// The ViSO workspace: a small, realistic desktop (Mail, Reader, Sheets, Chat,
// Meet, Calendar, Code) so every use case can be tried in 3 minutes without
// connecting anything. Each app tells the context engine exactly what is on
// screen, the same way the desktop build's where.ts / extension does.

import { registerApp, setActiveApp, getActiveApp } from './context.js';
import { state, emit } from './store.js';
import { L } from './i18n.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- dates relative to "now" so the demo is always current -------------------
const now = new Date();
const sod = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const weekday = (dow) => { const t = sod(now); const diff = (dow - t.getDay() + 7) % 7; t.setDate(t.getDate() + diff); return t; };
const at = (d, h, m = 0) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x; };
const tomorrow = () => { const t = sod(now); t.setDate(t.getDate() + 1); return t; };
const iso = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

export const DEMO_EVENTS = [
  { id: 'd1', title: 'Investor call — OWI', start: iso(at(weekday(5), 15)), end: iso(at(weekday(5), 16)), attendees: ['Khang Nguyễn'], source: 'demo' },
  { id: 'd2', title: 'Họp với thầy Minh — paper ICISN', start: iso(at(tomorrow(), 10)), end: iso(at(tomorrow(), 11)), attendees: ['Thầy Minh'], source: 'demo' },
  { id: 'd3', title: 'Product sync', start: iso(at(weekday(2), 9, 30)), end: iso(at(weekday(2), 10, 15)), attendees: ['Subin', 'An'], source: 'demo' },
  { id: 'd4', title: 'Gym', start: iso(at(weekday(4), 19)), end: iso(at(weekday(4), 20)), source: 'demo' },
  { id: 'd5', title: 'User interview #7 — consultant', start: iso(at(weekday(3), 14)), end: iso(at(weekday(3), 14, 45)), source: 'demo' },
];

export const DEMO_MAIL = [
  { id: 'm1', from: 'Khang Nguyễn', email: 'khang.nguyen@owi.vn', subject: 'Contract V2 — payment terms', time: '09:12', unread: true, lang: 'en',
    body: `Hi Đông Anh,\n\nAttached is Contract V2 for the ViSO pilot.\n\nPlease check clause 4.2 (Payment terms): 40% of the fee is due within 7 days of signing, and the remaining 60% on delivery of the pilot report. Late payment carries 1.5% per month.\n\nCould you confirm the payment clause by Friday? Happy to jump on a call.\n\nBest,\nKhang` },
  { id: 'm2', from: 'Minh Anh Trần', email: 'minhanh@viso.team', subject: 'Research report — can we push a bit?', time: '10:40', unread: true, lang: 'en',
    body: `Hey!\n\nThe user research report is taking longer than planned on my side too. Could we push the deadline a little? If you can send your part by 5pm today, that works for me.\n\nThanks a lot,\nMinh Anh` },
  { id: 'm3', from: 'Thầy Minh', email: 'minh.le@huit.edu.vn', subject: 'Re: Bản sửa paper ICISN', time: 'Hôm qua', unread: false, lang: 'vi',
    body: `Chào em,\n\nThầy đã xem bản sửa. Phần 3.2 cần làm rõ cách tính baseline, còn lại ổn rồi.\n\nEm gửi lại bản cuối trước thứ Năm nhé. Nếu cần trao đổi thì thầy rảnh thứ Sáu lúc 3 giờ chiều.\n\nThầy Minh` },
  { id: 'm4', from: 'Chị Lan (HR)', email: 'lan.hr@viso.team', subject: 'Dời lịch phỏng vấn ứng viên', time: 'Thứ 6', unread: false, lang: 'vi',
    body: `Em ơi,\n\nBuổi phỏng vấn ứng viên Product Designer dời sang 10 giờ sáng thứ Tư tuần sau nhé. Em xác nhận giúp chị trước cuối ngày mai.\n\nCảm ơn em!\nLan` },
];

const CHAT = [
  { who: 'Subin', av: 'S', color: '#f59e0b', text: 'Mình đẩy bản build 0.2.5 lên rồi, mọi người test giúp phần Orb nha 🙏', time: '09:02' },
  { who: 'Khang Nguyễn', av: 'K', color: '#22c55e', text: 'Anh gửi Contract V2 qua mail rồi đó, xem điều khoản thanh toán giúp anh.', time: '09:14' },
  { who: 'An (Ops)', av: 'A', color: '#38bdf8', text: 'Team sync thứ Sáu 3PM nhé mọi người? Mình book phòng luôn.', time: '10:05' },
  { who: 'Minh Anh', av: 'M', color: '#f472b6', text: 'Ok với mình. Ai note giúp các ý từ buổi phỏng vấn hôm qua với?', time: '10:07' },
];

const MEET_LINES = [
  ['Khang', 'Bên mình muốn chốt buổi demo cho nhà đầu tư.'],
  ['Khang', 'Thứ Sáu 3 giờ chiều có được không em?'],
  ['Minh Anh', 'Em cần bản báo cáo research trước buổi đó.'],
  ['Khang', 'Nhớ gửi anh deck bản mới trước tối thứ Năm nhé.'],
];

const THESIS = {
  title: 'Luận văn — Chương 2: Tổng quan nghiên cứu.pdf',
  paras: [
    ['h', '2.3 Chi phí chuyển ngữ cảnh trong công việc tri thức'],
    ['p', 'Các nghiên cứu về gián đoạn trong công việc cho thấy người lao động tri thức chuyển đổi giữa các ứng dụng hàng trăm lần mỗi ngày. Mỗi lần chuyển đổi không chỉ tốn vài giây thao tác mà còn kéo theo thời gian định thần lại để quay về mạch suy nghĩ ban đầu.'],
    ['p', 'Mark, Gudith & Klocke (2008) quan sát rằng những người bị gián đoạn hoàn thành công việc nhanh hơn nhưng phải trả giá bằng mức căng thẳng, áp lực thời gian và nỗ lực cao hơn đáng kể. Đây là chi phí cảm xúc ít khi được đo lường trong các công cụ năng suất.'],
    ['fig', 'Hình 2.3: Số lần chuyển ngữ cảnh trung bình mỗi ngày theo vai trò (mẫu khảo sát n = 42)'],
    ['p', 'Hàm ý cho thiết kế: một công cụ hỗ trợ không nên đòi người dùng rời khỏi ngữ cảnh hiện tại. Thay vào đó, hành động cần được thực hiện ngay tại nơi ý định xuất hiện — ghi nhận, đặt lời nhắc hoặc phản hồi — với một xác nhận ngắn rồi biến mất.'],
    ['p', 'Insight for ViSO: the interruption itself is often more painful than the task. Preserving flow may matter more to users than raw speed.'],
  ],
};

const SHEET = {
  title: 'Q3 Metrics — ViSO Alpha.xlsx',
  cols: ['Tuần', 'Người dùng hoạt động', 'Việc giao cho ViSO', 'Lần chuyển app tránh được', 'Giữ chân (W4)'],
  rows: [['W27', 6, 41, 58, '—'], ['W28', 9, 77, 102, '—'], ['W29', 11, 96, 140, '—'], ['W30', 14, 151, 213, '64%'], ['W31', 17, 204, 288, '67%'], ['W32', 19, 238, 331, '71%']],
};

const CODE = `// src/orb/orbMachine.ts
export function orbReducer(state: OrbState, event: OrbEvent): OrbState {
  switch (event.type) {
    case 'HOTKEY':
      // the hotkey doubles as a cancel from any non-idle state
      return state === 'idle' ? 'appearing' : 'idle'
    case 'APPEARED':
      return state === 'appearing' ? 'listening' : state
    case 'SPEECH_END':
      return state === 'listening' || state === 'result' ? 'thinking' : state
    case 'PARSED':
      return state === 'thinking' ? 'result' : state
    // TODO: error state should return to idle after ~2s (spec A12)
    default:
      return state
  }
}`;

// ---------------------------------------------------------------------------
let openMailId = 'm1';
let mailReplyOpen = false;
let meetIdx = 2;

export const APPS = [
  { id: 'mail', name: 'Mail', env: 'email', color: '#3b82f6', icon: 'mail' },
  { id: 'reader', name: L('Tài liệu', 'Reader'), env: 'pdf', color: '#ef4444', icon: 'doc' },
  { id: 'sheets', name: 'Sheets', env: 'spreadsheet', color: '#16a34a', icon: 'sheet' },
  { id: 'chat', name: 'Chat', env: 'chat', color: '#a855f7', icon: 'chat' },
  { id: 'meet', name: 'Meet', env: 'meeting', color: '#0ea5e9', icon: 'video' },
  { id: 'calendar', name: L('Lịch', 'Calendar'), env: 'calendar', color: '#f97316', icon: 'cal' },
  { id: 'code', name: 'Code', env: 'code', color: '#64748b', icon: 'code' },
];

export function mountWorkspace(root, icons) {
  root.innerHTML = `
    <div class="ws-wall" aria-hidden="true"><div class="ws-stars"></div></div>
    <div class="ws-window" id="wsWindow" role="region" aria-label="Workspace app"></div>
    <nav class="ws-dock" id="wsDock" aria-label="Apps">
      ${APPS.map((a) => `<button class="dock-app" data-app="${a.id}" title="${esc(a.name)}" aria-label="${esc(a.name)}" style="--c:${a.color}">${icons[a.icon] || ''}<span class="dock-dot"></span></button>`).join('')}
    </nav>`;
  root.querySelectorAll('.dock-app').forEach((b) => b.addEventListener('click', () => openApp(b.dataset.app)));
  registerProviders();
  openApp('mail');
}

export function openApp(id, ref) {
  const win = $('#wsWindow');
  if (!win) return;
  document.querySelectorAll('.dock-app').forEach((b) => b.classList.toggle('active', b.dataset.app === id));
  const app = APPS.find((a) => a.id === id);
  win.dataset.app = id;
  win.innerHTML = `<div class="win-chrome"><span class="tl r"></span><span class="tl y"></span><span class="tl g"></span><span class="win-title" id="winTitle"></span></div><div class="win-body" id="winBody"></div>`;
  RENDER[id](ref);
  $('#winTitle').textContent = titleFor(id);
  win.classList.remove('win-in'); void win.offsetWidth; win.classList.add('win-in');
  setActiveApp(null); setActiveApp(id);
  emit('app-switch', { id, env: app.env });
}

function titleFor(id) {
  if (id === 'mail') { const m = DEMO_MAIL.find((x) => x.id === openMailId); return `Mail — ${m.subject}`; }
  if (id === 'reader') return THESIS.title;
  if (id === 'sheets') return SHEET.title;
  if (id === 'chat') return 'Chat — #viso-core';
  if (id === 'meet') return 'Meet — Demo sync với OWI';
  if (id === 'calendar') return L('Lịch — Tuần này', 'Calendar — This week');
  if (id === 'code') return 'Code — orbMachine.ts';
  return '';
}

const RENDER = {
  mail(ref) {
    if (ref) openMailId = ref;
    const m = DEMO_MAIL.find((x) => x.id === openMailId);
    m.unread = false;
    $('#winBody').innerHTML = `
      <div class="mail">
        <aside class="mail-list">
          <div class="mail-search">${L('Tìm trong thư', 'Search mail')}</div>
          ${DEMO_MAIL.map((x) => `<button class="mail-row ${x.id === openMailId ? 'sel' : ''} ${x.unread ? 'unread' : ''}" data-id="${x.id}">
            <span class="mr-from">${esc(x.from)}</span><span class="mr-time">${esc(x.time)}</span>
            <span class="mr-sub">${esc(x.subject)}</span><span class="mr-snip">${esc(x.body.split('\n').filter(Boolean)[1] || '').slice(0, 70)}</span></button>`).join('')}
        </aside>
        <article class="mail-read" data-ref="${m.id}">
          <h2 class="mail-subject">${esc(m.subject)}</h2>
          <div class="mail-meta"><span class="avatar">${esc(m.from[0])}</span><div><b>${esc(m.from)}</b> <span class="muted">&lt;${esc(m.email)}&gt;</span><div class="muted">${L('tới tôi', 'to me')} · ${esc(m.time)}</div></div></div>
          <div class="mail-body" id="mailBody">${m.body.split('\n\n').map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>
          <div class="mail-actions"><button class="btn-ghost" id="mailReplyBtn">↩ ${L('Trả lời', 'Reply')}</button><button class="btn-ghost">↪ ${L('Chuyển tiếp', 'Forward')}</button></div>
          <div class="mail-reply ${mailReplyOpen ? 'open' : ''}" id="mailReply">
            <div class="muted">${L('Trả lời', 'Reply to')} ${esc(m.from)}</div>
            <textarea id="mailReplyText" rows="6" placeholder="${L('Viết trả lời…', 'Write a reply…')}"></textarea>
            <div class="mail-reply-bar"><button class="btn-primary" id="mailSend">${L('Gửi', 'Send')}</button><span class="muted" id="mailSent"></span></div>
          </div>
        </article>
      </div>`;
    document.querySelectorAll('.mail-row').forEach((b) => b.addEventListener('click', () => { openMailId = b.dataset.id; mailReplyOpen = false; openApp('mail'); }));
    $('#mailReplyBtn').addEventListener('click', () => { mailReplyOpen = true; $('#mailReply').classList.add('open'); $('#mailReplyText').focus(); });
    $('#mailSend').addEventListener('click', () => { const t = $('#mailReplyText'); if (!t.value.trim()) return; $('#mailSent').textContent = L('Đã gửi (bản demo, không gửi thật)', 'Sent (demo — nothing really sent)'); t.value = ''; });
  },
  reader() {
    $('#winBody').innerHTML = `<div class="reader"><div class="reader-page" id="readerPage">
      ${THESIS.paras.map(([k, t], i) => k === 'h' ? `<h3>${esc(t)}</h3>` : k === 'fig' ? figureSVG(t) : `<p data-p="${i}">${esc(t)}</p>`).join('')}
      <div class="reader-foot">— 14 —</div></div></div>`;
  },
  sheets() {
    $('#winBody').innerHTML = `<div class="sheet"><div class="sheet-bar"><span class="fx">fx</span><span id="sheetFx">=SUM(C2:C7)</span></div>
      <table><thead><tr><th></th>${SHEET.cols.map((c, i) => `<th>${String.fromCharCode(65 + i)}</th>`).join('')}</tr></thead><tbody>
      <tr><td class="rn">1</td>${SHEET.cols.map((c) => `<td class="hd">${esc(c)}</td>`).join('')}</tr>
      ${SHEET.rows.map((r, i) => `<tr><td class="rn">${i + 2}</td>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}
      <tr><td class="rn">8</td><td class="hd">${L('Tổng', 'Total')}</td><td>—</td><td class="sel-cell">${SHEET.rows.reduce((a, r) => a + r[2], 0)}</td><td>${SHEET.rows.reduce((a, r) => a + r[3], 0)}</td><td></td></tr>
      </tbody></table></div>`;
  },
  chat() {
    $('#winBody').innerHTML = `<div class="chat"><aside class="chat-side"><b>ViSO Team</b><div class="ch sel"># viso-core</div><div class="ch"># marketing</div><div class="ch"># alpha-feedback</div></aside>
      <section class="chat-main"><div class="chat-head"># viso-core</div><div class="chat-msgs" id="chatMsgs">
      ${CHAT.map((c) => `<div class="msg"><span class="avatar" style="background:${c.color}">${c.av}</span><div><b>${esc(c.who)}</b> <span class="muted">${c.time}</span><div>${esc(c.text)}</div></div></div>`).join('')}
      </div><div class="chat-input"><input id="chatInput" placeholder="${L('Nhắn #viso-core', 'Message #viso-core')}"/></div></section></div>`;
    $('#chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.value.trim()) {
        CHAT.push({ who: state.settings.name || L('Bạn', 'You'), av: (state.settings.name || 'B')[0], color: '#0071e3', text: e.target.value.trim(), time: new Date().toTimeString().slice(0, 5) });
        e.target.value = ''; RENDER.chat();
      }
    });
  },
  meet() {
    const lines = MEET_LINES.slice(0, meetIdx);
    $('#winBody').innerHTML = `<div class="meet"><div class="meet-grid">
      ${['Khang', 'Minh Anh', state.settings.name || L('Bạn', 'You'), 'An'].map((n, i) => `<div class="tile ${i === 0 ? 'speaking' : ''}"><span class="avatar big">${esc(n[0])}</span><span class="tile-name">${esc(n)}</span></div>`).join('')}
      </div><div class="captions" id="captions">${lines.map(([w, t]) => `<div><b>${esc(w)}:</b> ${esc(t)}</div>`).join('')}</div>
      <div class="meet-bar"><span class="rec">● REC</span><button class="btn-ghost" id="meetNext">${L('Câu tiếp theo ▸', 'Next line ▸')}</button><span class="pill red">${L('Rời', 'Leave')}</span></div></div>`;
    $('#meetNext').addEventListener('click', () => { meetIdx = Math.min(MEET_LINES.length, meetIdx + 1); RENDER.meet(); emit('context-changed'); });
  },
  calendar() {
    const start = sod(now); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
    const all = calendarAll();
    $('#winBody').innerHTML = `<div class="cal"><div class="cal-head">${days.map((d) => `<div class="${sod(d).getTime() === sod(now).getTime() ? 'today' : ''}">${d.toLocaleDateString(state.settings.uiLang === 'en' ? 'en-US' : 'vi-VN', { weekday: 'short' })}<b>${d.getDate()}</b></div>`).join('')}</div>
      <div class="cal-body">${days.map((d) => `<div class="cal-col">${all.filter((e) => sod(new Date(e.start)).getTime() === sod(d).getTime()).map((e) => `<div class="cal-ev ${e.source === 'viso' ? 'viso' : ''}" style="top:${Math.max(0, (new Date(e.start).getHours() - 7) * 34)}px"><b>${new Date(e.start).toTimeString().slice(0, 5)}</b> ${esc(e.title)}</div>`).join('')}</div>`).join('')}</div></div>`;
  },
  code() {
    $('#winBody').innerHTML = `<div class="code"><aside class="code-tree"><div class="muted">EXPLORER</div><div>▾ src</div><div class="sel">&nbsp;&nbsp;orbMachine.ts</div><div>&nbsp;&nbsp;timeParse.ts</div><div>&nbsp;&nbsp;EdgePanel.tsx</div></aside>
      <pre class="code-main" id="codeMain">${esc(CODE).replace(/(\/\/.*)/g, '<span class="c-com">$1</span>').replace(/\b(export|function|switch|case|return|default)\b/g, '<span class="c-kw">$1</span>')}</pre></div>`;
  },
};

function figureSVG(caption) {
  const data = [['Founder', 320], ['PM', 410], ['Designer', 260], ['Engineer', 230], ['Consultant', 380], ['Researcher', 210]];
  const max = 450;
  const bars = data.map(([k, v], i) => `<g><rect x="${40 + i * 72}" y="${190 - (v / max) * 160}" width="44" height="${(v / max) * 160}" rx="5" fill="${i === 1 ? '#0071e3' : '#a9cdf5'}"/><text x="${62 + i * 72}" y="${184 - (v / max) * 160}" text-anchor="middle" font-size="11" fill="#334155">${v}</text><text x="${62 + i * 72}" y="208" text-anchor="middle" font-size="11" fill="#475569">${k}</text></g>`).join('');
  return `<figure class="fig" data-fig="2.3"><svg id="fig23" viewBox="0 0 480 220" role="img" aria-label="${esc(caption)}" xmlns="http://www.w3.org/2000/svg"><rect width="480" height="220" fill="#ffffff"/><line x1="30" y1="190" x2="470" y2="190" stroke="#cbd5e1"/>${bars}</svg><figcaption>${esc(caption)}</figcaption></figure>`;
}

// ---------------------------------------------------------------------------
// Calendar used when Google is not connected: demo events + ViSO's own events.
export function calendarAll() {
  const own = state.items.filter((x) => x.kind === 'event' && x.start).map((x) => ({ id: x.id, title: x.text, start: x.start, end: x.end || x.start, source: 'viso' }));
  const rem = state.items.filter((x) => x.kind === 'reminder' && x.due && !x.done).map((x) => ({ id: x.id, title: '⏰ ' + x.text, start: x.due, end: x.due, source: 'viso', reminder: true }));
  return [...(state.settings.demoCalendar === false ? [] : DEMO_EVENTS), ...own, ...rem].sort((a, b) => new Date(a.start) - new Date(b.start));
}

export function demoMailFrom(person) {
  const p = person.toLowerCase().trim();
  // Vietnamese names are called by the last given name ("Thầy Minh" is Minh;
  // "Minh Anh Trần" is Minh Anh), so a match on the calling name wins.
  const score = (m) => {
    const words = m.from.toLowerCase().replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean);
    const surnames = ['nguyễn', 'trần', 'lê', 'phạm', 'hoàng', 'huỳnh', 'phan', 'vũ', 'võ', 'đặng', 'bùi', 'đỗ', 'hồ', 'ngô', 'dương', 'lý'];
    let given = words.slice();
    if (['thầy', 'cô', 'anh', 'chị', 'em', 'sếp'].includes(given[0]) && given.length > 1) given = given.slice(1); // honorific only in front
    if (given.length > 1 && surnames.includes(given[given.length - 1])) given = given.slice(0, -1);
    else if (given.length > 1 && surnames.includes(given[0])) given = given.slice(1);
    if (given[given.length - 1] === p) return 3;
    if (given.join(' ') === p) return 3;
    if (words.includes(p)) return 2;
    if (m.from.toLowerCase().includes(p) || m.email.toLowerCase().includes(p)) return 1;
    return 0;
  };
  const best = DEMO_MAIL.map((m) => [score(m), m]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])[0];
  return best ? best[1] : null;
}
export function demoUnread() { return DEMO_MAIL.filter((m) => m.unread); }

// ---------------------------------------------------------------------------
// Context providers
function registerProviders() {
  registerApp('mail', () => {
    const m = DEMO_MAIL.find((x) => x.id === openMailId);
    return { app: 'Mail', env: 'email', title: `Inbox — ${m.from} — ${m.subject}`, subject: m.subject, sender: m.from, senderEmail: m.email, text: m.body, ref: m.id, contentLang: m.lang, replyable: true };
  });
  registerApp('reader', () => ({ app: 'Reader', env: 'pdf', title: THESIS.title, text: THESIS.paras.map((p) => p[1]).join('\n'), ref: 'thesis-ch2' }));
  registerApp('sheets', () => ({ app: 'Sheets', env: 'spreadsheet', title: SHEET.title, text: [SHEET.cols.join(' | '), ...SHEET.rows.map((r) => r.join(' | '))].join('\n'), ref: 'q3' }));
  registerApp('chat', () => ({ app: 'Chat', env: 'chat', title: '#viso-core', text: CHAT.map((c) => `${c.who}: ${c.text}`).join('\n'), ref: 'viso-core', sender: CHAT[CHAT.length - 1].who, replyable: true, contentLang: 'vi' }));
  registerApp('meet', () => ({ app: 'Meet', env: 'meeting', title: 'Meet — Demo sync với OWI', text: MEET_LINES.slice(0, meetIdx).map(([w, t]) => `${w}: ${t}`).join('\n'), ref: 'meet-owi', sender: 'Khang' }));
  registerApp('calendar', () => ({ app: 'Calendar', env: 'calendar', title: L('Lịch tuần này', 'This week'), text: calendarAll().map((e) => `${e.start} ${e.title}`).join('\n'), ref: 'week' }));
  registerApp('code', () => ({ app: 'Code', env: 'code', title: 'orbMachine.ts — viso', text: CODE, ref: 'orbMachine.ts' }));
}

/** Called by the capture overlay with a viewport rectangle. */
export async function regionContent(rect) {
  const win = $('#wsWindow');
  if (!win) return null;
  const nodes = win.querySelectorAll('p, h2, h3, li, td, .msg, .mail-meta, .cal-ev, .captions div, pre, figure, .mr-sub');
  const texts = []; let figure = null;
  const inter = (b) => {
    const x = Math.max(0, Math.min(rect.x + rect.w, b.right) - Math.max(rect.x, b.left));
    const y = Math.max(0, Math.min(rect.y + rect.h, b.bottom) - Math.max(rect.y, b.top));
    return (x * y) / Math.max(1, b.width * b.height);
  };
  nodes.forEach((n) => {
    const b = n.getBoundingClientRect();
    if (!b.width || !b.height) return;
    const f = inter(b);
    if (n.tagName === 'FIGURE' && f > 0.15) figure = n;
    else if (f > 0.35 && !n.closest('figure')) texts.push(n.innerText.trim());
  });
  let image = null, label = null;
  if (figure) {
    label = figure.querySelector('figcaption')?.innerText || 'Figure';
    image = await svgToPng(figure.querySelector('svg'));
  }
  const text = [...new Set(texts)].join('\n').slice(0, 3000);
  return { text, label, image };
}

function svgToPng(svg) {
  return new Promise((resolve) => {
    if (!svg) return resolve(null);
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = 960; c.height = 440;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  });
}

/** Use case 4: put the approved draft into the reply box ("paste into the active text box"). */
export function insertDraft(text) {
  const id = getActiveApp();
  if (id === 'mail') {
    mailReplyOpen = true;
    const box = $('#mailReply'); const ta = $('#mailReplyText');
    if (box && ta) { box.classList.add('open'); ta.value = text; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); flash(box); return true; }
  }
  if (id === 'chat') {
    const inp = $('#chatInput'); if (inp) { inp.value = text.replace(/\n+/g, ' '); inp.focus(); flash(inp); return true; }
  }
  return false;
}

/** Return to source: re-open the exact app/item a card came from. */
export function returnTo(source) {
  if (!source || source.mode !== 'workspace') return false;
  openApp(source.appId, source.appId === 'mail' ? source.ref : undefined);
  setTimeout(() => {
    const target = source.snippet ? findText(source.snippet) : $('#wsWindow .win-body');
    if (target) { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); flash(target); }
  }, 120);
  return true;
}
function findText(snippet) {
  const s = snippet.slice(0, 40);
  return [...document.querySelectorAll('#wsWindow p, #wsWindow figure, #wsWindow td, #wsWindow .msg, #wsWindow .captions div')].find((n) => n.innerText.includes(s)) || null;
}
function flash(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }

/** Mark a demo email as replied (for "Minh trả lời email chưa?" realism). */
export function demoMail(id) { return DEMO_MAIL.find((m) => m.id === id); }
