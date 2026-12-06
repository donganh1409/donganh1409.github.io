// ViSO local intent parser (vi + en). Produces the same action schema the LLM
// router produces, so the executor never cares where a plan came from.
// This is what makes every core use case work with no API key and no network.

import { parseWhen, localISO, formatWhen } from './timeparse.js';

const VI_CHARS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi;
const VI_WORDS = /\b(toi|minh|nhac|luu|cai|nay|giup|cho|khong|duoc|lam|viec|ghi|chu)\b/gi;

export function detectLang(text, fallback = 'vi') {
  if (!text) return fallback;
  const vi = (text.match(VI_CHARS) || []).length + (text.match(VI_WORDS) || []).length;
  const words = text.trim().split(/\s+/).length;
  if (vi >= 2 || (vi >= 1 && words <= 4)) return 'vi';
  if (/[a-z]/i.test(text) && vi === 0) return 'en';
  return fallback;
}

const has = (re, s) => re.test(s);

// ---------------------------------------------------------------------------
// Casual speech → something the intent layer can read. People talk to ViSO the
// way they talk to a colleague: "ê mai nhớ ping Khang nha", "quăng đoạn này vô
// ghi chú luận văn giùm", "rep lại là ok anh". None of that should need a script.
const W_ = '\\p{L}\\p{N}';
const wb = (src) => new RegExp(`(?<![${W_}])(?:${src})(?![${W_}])`, 'giu');
const LEAD_FILLERS = /^(?:(?:ê|ê này|à|à mà|à quên|ừ|ừm|ờ|ơ|uhm|ủa|này|nè|hey|hey there|hi|ok|okay|so|um|uh|well|oh|mà|thì|viso|hey viso|ok viso|này viso|viso ơi)[\s,!.:;-]+)+/iu;
const POLITE_LEAD = /^(?:(?:can|could|would|will) you(?: please)?|please|pls|làm ơn|(?:giúp|giùm|dùm) (?:tôi|tui|mình|em|tao|tớ)|bạn (?:có thể|ơi)(?: giúp)?|cho (?:tôi|tui|mình|em) hỏi)[\s,]+/iu;
const TRAIL = /[\s,]*(?:nha|nhé|nhá|nhen|nghen|nè|đi|giùm|dùm|giúp|hộ|với|giùm (?:tôi|tui|mình|em)|giúp (?:tôi|tui|mình|em)|please|pls|thanks|thank you|cảm ơn|cám ơn|nhỉ|ha|hen)[\s!.]*$/iu;
export function casual(text) {
  let t = (text || '').normalize('NFC').trim();
  for (let i = 0; i < 3; i++) { const b = t; t = t.replace(LEAD_FILLERS, '').replace(POLITE_LEAD, ''); if (t === b) break; }
  t = t.replace(wb('tui|tao|tớ'), 'tôi');
  t = t.replace(wb('giùm|dùm'), 'giúp');
  t = t.replace(wb('rep lại|rep|reply lại|rì ?ply|phản hồi lại|trả lời lại'), 'trả lời');
  t = t.replace(wb('(?:quăng|ném|thả|bỏ|đẩy|nhét|cất)( (?:cái|đoạn|chỗ|phần|hình|ảnh|bảng|email|mail|trang) ?(?:này|đó|kia)| nó)? (?:vô|vào)'), (m, obj) => `lưu${obj || ' cái này'} vào`);
  t = t.replace(wb('vô'), 'vào');
  t = t.replace(/^(?:ghi lại|note lại|ghi giúp|ghi nhanh|ghi|note|take note|jot down|write down|make a note)\s*(?:giúp\s*)?(?:cho\s+tôi|cho\s+mình|for me|giúp)?\s*(?:là|rằng|that|:)\s*/iu, 'ghi chú: ');
  t = t.replace(/^(?:thôi khỏi|thôi bỏ đi|thôi không cần|khỏi đi|khỏi|bỏ đi|nah|nope|forget about it)\s*[.!]?$/iu, 'thôi');
  for (let i = 0; i < 2; i++) t = t.replace(TRAIL, '');
  return t.trim();
}
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const rx = (src) => new RegExp(src, 'iu');

const CUE = {
  cancel: rx(`^\\s*(thôi|hủy|huỷ|bỏ qua|không có gì|cancel|never ?mind|stop|forget it|dừng lại|thôi nha|thôi được rồi)\\s*[.!]?\\s*$`),
  tell: rx(`^(?:nói với|nói cho|bảo|nhắn(?: cho| với)?|báo(?: cho| với)?|tell|let|message|text|email|mail(?: cho)?)\\s+(.+?)\\s+(?:là|rằng|that|know that|know|biết là)\\s+(.+)$`),
  tellEn: rx(`^(?:tell|message|text)\\s+((?:\\p{Lu}\\p{L}*\\s?){1,3})\\s+(.+)$`),
  done: rx(`^(?:xong|đã xong|làm xong|done(?: with)?|finished|hoàn thành)\\s+(?:vụ|việc|cái|phần|task)?\\s*(.+?)(?:\\s+rồi)?$|^(?:vụ|việc|cái|phần)?\\s*(.+?)\\s+(?:xong rồi|đã xong|done|is done)$`),
  hide: rx(`^\\s*(ẩn đi|ẩn|đi ngủ đi|go away|hide|close|đóng lại)\\s*[.!]?\\s*$`),
  langEn: rx(`${B}(speak english|switch to english|in english|nói tiếng anh|chuyển sang tiếng anh|dùng tiếng anh)${E}`),
  langVi: rx(`${B}(speak vietnamese|switch to vietnamese|in vietnamese|nói tiếng việt|chuyển sang tiếng việt|dùng tiếng việt)${E}`),
  undo: rx(`${B}(hoàn tác|undo|xoá cái vừa|xóa cái vừa|xoá cái đó|xóa cái đó|nhầm rồi|bỏ cái vừa|delete that|remove that|scratch that)${E}`),
  resched: rx(`${B}(đổi|dời|chuyển|sửa|change|move|make|reschedule|push)${E}.*${B}(thành|sang|qua|lại|to|it|at|nó|lời nhắc|reminder)${E}`),
  help: rx(`${B}(bạn làm được gì|làm được gì|giúp được gì|what can you do|help me|hướng dẫn|how do i use|bạn có thể làm gì)${E}`),
  who: rx(`${B}(bạn là ai|who are you|what are you|viso là gì|what is viso)${E}`),
  greet: rx(`^\\s*(xin chào|chào|hello|hi|hey|alo|chào bạn|good morning|good afternoon|good evening)(\\s+(viso|bạn|you|there))?\\s*[!.]*\\s*$`),
  thanks: rx(`^\\s*(cảm ơn|cám ơn|thanks|thank you|thank u|tks|thx)(\\s+\\p{L}+){0,3}\\s*[!.]*\\s*$`),
  draft: rx(`${B}(soạn|viết thư|viết mail|viết email|viết trả lời|viết phản hồi|trả lời|phản hồi|hồi âm|reply|draft|respond|write back|write a reply|write an email|answer (him|her|them|this))${E}`),
  send: rx(`${B}(gửi luôn|gửi ngay|rồi gửi đi|rồi gửi luôn|send it now|send now|send right away|and send( it)?\\s*$)${E}`),
  remind: rx(`${B}(nhắc|remind|reminder|đừng để (tôi|mình|em|anh) quên|đừng quên|don'?t let me forget|don'?t forget|báo thức|set an alarm|alarm|nhớ (ping|gọi|gửi|nộp|làm|hỏi|mua|check|kiểm tra|trả lời|đi|uống|mang|đóng|chuyển|xem|đọc|báo|nhắn|email|mail|họp|đặt|book|in|ký|review|sửa|update|cập nhật))${E}`),
  deictic: rx(`${B}(cái này|đoạn này|chỗ này|phần này|hình này|ảnh này|biểu đồ này|bảng này|trang này|email này|mail này|thư này|tin nhắn này|cái đó|đoạn đó|this|that|these|it)${E}`),
  saveVerb: rx(`${B}(lưu|lưu lại|save|add|thêm|đưa|put|pin|ghim|clip|keep|giữ|stash|store)${E}`),
  note: rx(`${B}(ý tưởng|ghi chú|ghi lại|ghi nhớ|note|take a note|jot|jot down|write down|idea|remember that|nhớ giúp|nhớ hộ|nhớ là|lưu lại ý|capture)${E}`),
  task: rx(`${B}(thêm việc|việc cần làm|tạo việc|tạo task|thêm task|add (a )?task|to-?do|todo|việc phải làm|i need to|i have to|i must|tôi cần|mình cần|tôi phải|mình phải)${E}`),
  calendar: rx(`${B}(lịch|schedule|agenda|calendar|cuộc họp|họp gì|có họp|meetings?|rảnh|free|bận|busy|kẹt|vướng|có hẹn|appointments?|anything on|have anything|got anything|plans?)${E}`),
  email: rx(`${B}(email|e-mail|mail|thư|inbox|hộp thư)${E}`),
  emailQuery: rx(`${B}(chưa đọc|unread|mới|new|tóm tắt|summari[sz]e|check|kiểm tra|đọc|read|có gì|any)${E}`),
  driveFind: rx(`${B}(tìm|find|search|mở|open|look for|lấy)${E}.*${B}(file|tệp|tài liệu|document|doc|docs|slide|slides|sheet|bảng tính|drive|pdf|folder|thư mục)${E}`),
  driveSave: rx(`${B}(lưu|save|export|đẩy|upload|đưa)${E}.*${B}(lên|to|vào|into|onto)\\s+(google )?drive${E}`),
  memory: rx(`${B}(hồi nãy|lúc nãy|vừa rồi|vừa nãy|hồi sáng|hồi trưa|hồi chiều|hồi tối|lúc sáng|hôm qua|earlier today|this morning|đã lưu|đã ghi|đã nhờ|tôi lưu|tôi ghi|tôi note|what did i|did i save|did i note|what was|what were|nhắc (tôi|mình) gì|nhắc gì|có ghi chú nào|tìm ghi chú|tìm lại|search (my )?notes|find (my )?notes?|my notes (about|on)|ghi chú về|notes about|anything about|có gì về|deadline (là|is) (ngày|khi) nào)${E}`),
  screen: rx(`${B}(màn hình|on (my|the) screen|cái này là gì|đây là gì|what is this|what's this|explain|giải thích|tóm tắt|summari[sz]e|dịch|translate|đọc giúp|read this|what does (this|it) say)${E}`),
  complete: rx(`${B}(xong|đã xong|hoàn thành|done|finished|mark .* (done|complete)|đánh dấu .* xong|tick)${E}`),
  schedule: rx(`${B}(đặt lịch|lên lịch|xếp lịch|đặt hẹn|hẹn gặp|hẹn|book|schedule|set up a (meeting|call)|arrange a (meeting|call)|plan a (meeting|call|lunch))${E}`),
  ctxTrigger: rx(`${B}(khi|lần tới|lần sau|next time|whenever|when)${E}.{0,40}${B}(mở|open|quay lại|vào lại|vào|come back to|return to|switch to|xem)${E}`),
  assign: rx(`${B}(giao|assign|delegate|phân công)${E}`),
  commit: rx(`${B}((tôi|mình|em|anh|i'?m|i am|we'?re)\\s+(rảnh|free|available|có thể|can do)|(họ|they|he|she|khách|sếp|anh ấy|chị ấy|team)\\s+(vừa )?(đề xuất|đề nghị|muốn|hẹn|proposed|suggested|wants?))${E}`),
  defer: rx(`${B}(để (mai|sau|chiều|tối|tuần sau|thứ)|xử lý sau|làm sau|tính sau|handle (this|it|that) (tomorrow|later|on)|deal with (this|it|that)|do (this|it|that) (tomorrow|later)|để .{0,15} (tôi|mình) (xử lý|làm|tính))${E}`),
  brief: rx(`${B}(brief|tóm tắt hôm nay|hôm nay (có gì|thế nào|tôi có gì|mình có gì)|today'?s (brief|agenda|plan)|morning brief|what'?s (on )?(my )?(day|today)|what do i have today|bản tin sáng|điểm tin)${E}`),
  replied: rx(`${B}(trả lời (email|mail|thư)? ?chưa|đã trả lời chưa|rep chưa|phản hồi chưa|reply (yet|back)|replied( yet)?|get back to me|email (cuối|mới nhất|gần nhất)|last email|latest email|email from)${E}`),
  prepare: rx(`${B}(chuẩn bị (cho|mọi thứ|buổi)|prepare (for|me for|everything)|prep (for|me))${E}`),
  synth: rx(`${B}(tổng hợp|synthesi[sz]e|tóm tắt (các|tất cả|những)|summari[sz]e (all|my)|gom lại)${E}`),
  teach: rx(`${B}(khi (tôi|mình) nói|when i say)${E}\\s+(.+?)\\s+${B}(thì|then|,)?\\s*(mở|open|là|means|go to)${E}\\s+(\\S+)`),
  openApp: rx(`^\\s*(mở|open|vào|go to|launch|bật)\\s+(.{2,40})$`),
  addCal: rx(`${B}(thêm|add|đưa|put|ghi)${E}.{0,40}${B}(vào lịch|lên lịch|to (my )?calendar|in (my )?calendar|on (my )?calendar)${E}`),
  findDeadline: rx(`${B}(tìm|find|lấy|extract)${E}.{0,20}${B}(deadline|hạn chót|hạn nộp|ngày hết hạn|due date|dates?)${E}`),
  question: rx(`(\\?\\s*$)|^(${'(cái gì|gì|ai|khi nào|bao giờ|ở đâu|sao|tại sao|thế nào|như thế nào|mấy giờ|có .* không|what|when|where|who|why|how|which|is there|do i|did i|are there|can you)'})${E}`),
};

const COLLECTION = rx(`${B}(?:vào|lên|to|into|in|under|cho)\\s+(?:my |the |mục |phần |thư mục |danh sách |nhóm |dự án |project )?([\\p{L}\\p{N} _-]{2,40}?)(?:\\s+(?:notes|ghi chú|list|folder|collection))?\\s*[.!]?$`);
const COLLECTION2 = rx(`${B}(?:vào|to|into|in)\\s+(?:my |the )?(?:ghi chú|notes?|mục|dự án|project)\\s+([\\p{L}\\p{N} _-]{2,40}?)\\s*[.!]?$`);

const COLL_SYNONYMS = [
  [/luận văn|thesis|khóa luận|khoá luận|dissertation/i, { vi: 'Luận văn', en: 'Thesis' }],
  [/marketing/i, { vi: 'Marketing', en: 'Marketing' }],
  [/ý tưởng|ideas?/i, { vi: 'Ý tưởng', en: 'Ideas' }],
  [/nghiên cứu|research/i, { vi: 'Nghiên cứu', en: 'Research' }],
];

export function canonicalCollection(name, lang = 'vi') {
  if (!name) return null;
  let n = name.trim().replace(/^(my|the)\s+/i, '').replace(/\s+(notes?|ghi chú|list|folder)$/i, '').trim();
  for (const [re, label] of COLL_SYNONYMS) if (re.test(n)) return label[lang] || label.vi;
  if (!n) return null;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

function extractCollection(text, lang) {
  const t = text.trim();
  const m = t.match(COLLECTION2) || t.match(COLLECTION);
  if (!m) return null;
  const raw = m[1].trim();
  if (/^(ngày|lúc|thứ|tomorrow|today|friday|monday|it|this|that|đây|đó)\b/i.test(raw)) return null;
  if (raw.split(/\s+/).length > 5) return null;
  return canonicalCollection(raw, lang);
}

function stripCues(text, cues) {
  let t = ' ' + text + ' ';
  for (const c of cues) t = t.replace(new RegExp(`${B}${c}${E}`, 'giu'), ' ');
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s,:;.-]+|[\s,:;-]+$/g, '').trim();
}

const HONORIFIC = '(?:anh|chị|thầy|cô|bạn|em|sếp|mr\\.?|ms\\.?|mrs\\.?|dr\\.?|prof\\.?)';
export function extractPerson(raw) {
  const m = raw.match(rx(`(?:với|with|gặp|meet(?:ing)?(?: with)?|từ|from|của|cho|to|tới|gửi)\\s+(?:${HONORIFIC}\\s+)?([\\p{Lu}][\\p{L}]+(?:\\s+[\\p{Lu}][\\p{L}]+)?)`))
    || raw.match(rx(`${HONORIFIC}\\s+([\\p{Lu}][\\p{L}]+)`));
  if (!m) return null;
  const name = m[1].trim().split(/\s+/).filter((w) => /^\p{Lu}/u.test(w)).join(' ');
  if (!name) return null;
  if (/^(Friday|Monday|Tuesday|Wednesday|Thursday|Saturday|Sunday|Google|Drive|Gmail|ViSO|Thứ|Chủ|Q\d)$/i.test(name.split(' ')[0])) return null;
  return name;
}

function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

/** Turn "remind me to check this payment clause" into "Check this payment clause". */
function reminderText(raw, lang) {
  let t = raw;
  t = t.replace(/^(hey |ok |này |ê )?(viso[,]?\s*)/i, '');
  t = t.replace(rx(`^(please |làm ơn |nhớ |hãy )?(nhắc|remind)\\s*(lại\\s*)?(tôi|mình|em|anh|me|tui|tao)?\\s*(là|rằng|that|to|về|about|việc|để)?\\s*`), '');
  t = t.replace(rx(`^(set (a |an )?(reminder|alarm)( for| to)?|đặt (lời )?nhắc( nhở)?( là| để)?|đừng để (tôi|mình) quên( là)?|don'?t let me forget( to)?)\\s*`), '');
  t = t.replace(rx(`^(đừng quên|don'?t forget( to)?|nhớ|nhớ là)\\s+`), '');
  t = t.replace(/^(to|phải|cần)\s+/i, '');
  t = t.replace(/[\s,]*(nhé|nha|nhá|với|giùm|giúp|hộ|please|đi)\s*[.!]?$/iu, '');
  return cap(t.trim().replace(/[.!]+$/, ''));
}

function noteText(raw) {
  let t = raw;
  t = t.replace(rx(`^(hey |ok |này )?(viso[,]?\\s*)`), '');
  t = t.replace(rx(`^(please |làm ơn |hãy )?(ghi chú|lưu|save|ghi|note|take a note|jot down|capture|remember|nhớ)\\s*(lại|giúp|hộ|down)?\\s*(tôi|mình|me)?\\s*(this |cái |một |an |a |the )?(ý tưởng|idea|ghi chú|note|là|rằng|that)?\\s*[:,-]?\\s*(là|rằng|that)?\\s*`), '');
  t = t.replace(/[\s,]*(nhé|nha|với|giùm|giúp|hộ|please)\s*[.!]?$/iu, '');
  return cap(t.trim().replace(/[.!]+$/, ''));
}

function taskText(raw) {
  let t = raw;
  t = t.replace(rx(`^(hey |ok )?(viso[,]?\\s*)`), '');
  t = t.replace(rx(`^(please |hãy )?(thêm việc|tạo việc|tạo task|thêm task|add (a )?task( to)?|add to (my )?(to-?do|todo)( list)?|to-?do|việc cần làm|tôi cần phải|tôi cần|mình cần|tôi phải|mình phải|i need to|i have to|i must)\\s*[:,-]?\\s*(là|that|to)?\\s*`), '');
  t = t.replace(/[\s,]*(nhé|nha|với|please)\s*[.!]?$/iu, '');
  return cap(t.trim().replace(/[.!]+$/, ''));
}

function draftInstruction(raw) {
  const m = raw.match(rx(`${B}(saying|say|that|telling (him|her|them)|nói là|nói rằng|rằng|là|bảo là|với nội dung|nội dung)${E}\\s*(.+)$`));
  return (m ? m[m.length - 1] : raw).trim();
}

/** Range for calendar questions: "tối thứ năm", "today", "this week". */
function calendarRange(text, now) {
  const low = text.toLowerCase();
  const sod = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  if (/tuần này|this week/.test(low)) {
    const s = sod(now); const e = new Date(s); e.setDate(s.getDate() + (7 - ((s.getDay() + 6) % 7)));
    return { start: localISO(now), end: localISO(e) };
  }
  if (/tuần sau|tuần tới|next week/.test(low)) {
    const s = sod(now); s.setDate(s.getDate() + (7 - ((s.getDay() + 6) % 7))); const e = new Date(s); e.setDate(s.getDate() + 7);
    return { start: localISO(s), end: localISO(e) };
  }
  const w = parseWhen(text, now);
  if (!w.date) { const s = sod(now); const e = new Date(s); e.setDate(s.getDate() + 1); return { start: localISO(now), end: localISO(e) }; }
  const d = new Date(w.date);
  // a specific clock time → "am I free at X?" → one-hour window
  if (/\d|giờ|am|pm|:\d/.test(low) && w.hasTime && !/^(sáng|trưa|chiều|tối|đêm|morning|afternoon|evening)$/.test(low)) {
    const hasClock = /(\d{1,2})\s*(giờ|h|:|am|pm)/i.test(text) || /(một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\s+giờ/i.test(text);
    if (hasClock) { const e = new Date(d.getTime() + 60 * 60000); return { start: localISO(d), end: localISO(e), point: true }; }
  }
  const s = sod(d); const e = new Date(s);
  if (/tối|evening|tonight/.test(low)) { s.setHours(17); e.setHours(23, 59); }
  else if (/chiều|afternoon/.test(low)) { s.setHours(12); e.setHours(18); }
  else if (/sáng|morning/.test(low)) { s.setHours(6); e.setHours(12); }
  else e.setDate(e.getDate() + 1);
  return { start: localISO(s), end: localISO(e) };
}

/**
 * @param {string} text  what the user said / typed
 * @param {object} ctx   { uiLang, env, hasSelection, hasRegion, sender, contextLang, now }
 * @returns {{lang:string, actions:object[], source:'local'}}
 */
export function parseCommand(text, ctx = {}) {
  const now = ctx.now || new Date();
  const raw = casual((text || '').normalize('NFC').trim().replace(/^(hey|ok|này|ê|alo|hi)\s+viso[,!.]?\s*/i, '').replace(/^viso\s+ơi[,!.]?\s*/i, ''));
  const lang = detectLang(raw, ctx.uiLang || 'vi');
  const low = raw.toLowerCase();
  const out = (actions) => ({ lang, actions, source: 'local' });
  if (!raw) return out([{ type: 'cancel' }]);

  if (has(CUE.cancel, low)) return out([{ type: 'cancel' }]);
  if (has(CUE.hide, low)) return out([{ type: 'hide' }]);
  if (has(CUE.langEn, low)) return out([{ type: 'set_language', lang: 'en' }]);
  if (has(CUE.langVi, low)) return out([{ type: 'set_language', lang: 'vi' }]);
  if (has(CUE.undo, low)) return out([{ type: 'undo' }]);
  if (has(CUE.who, low)) return out([{ type: 'who' }]);
  if (has(CUE.help, low)) return out([{ type: 'help' }]);
  if (has(CUE.greet, low)) return out([{ type: 'greet' }]);
  if (has(CUE.thanks, low)) return out([{ type: 'thanks' }]);

  // "đổi thành 3 giờ" / "make it 3pm" — only when a time is present and there is no new cue
  if (has(CUE.resched, low) && !has(CUE.remind, low) && !has(CUE.draft, low)) {
    const w = parseWhen(raw, now);
    if (w.date) return out([{ type: 'reschedule_last', due: localISO(w.date) }]);
  }

  // An explicit "note: …" is a note, even if it mentions "nhớ hỏi…" inside
  if (/^ghi chú\s*:/i.test(raw)) {
    const body = raw.replace(/^ghi chú\s*:\s*/i, '').replace(/^(là|rằng|that)\s+/i, '');
    return out([{ type: 'note', text: cap(body), collection: extractCollection(body, lang), useContext: false }]);
  }

  // --- Teach a shortcut: "khi tôi nói LMS thì mở lms.hcmut.edu.vn" -----------
  { const t = raw.match(CUE.teach); if (t) return out([{ type: 'teach_alias', alias: t[3].replace(/^["“']|["”']$/g, '').trim(), target: t[6].trim() }]); }

  // --- Contextual trigger: "lần tới mở dự án này, nhắc tôi hỏi John" ----------
  if (has(CUE.ctxTrigger, low) && has(CUE.remind, low)) {
    const body = reminderText(raw.replace(rx(`^.*?${B}(nhắc|remind)${E}`), '$1'), lang);
    return out([{ type: 'reminder', text: body, due: null, trigger: 'context', useContext: true }]);
  }

  // --- "Tìm deadline trên trang này rồi thêm vào lịch" ------------------------------
  if (has(CUE.findDeadline, low)) return out([{ type: 'extract_dates', addToCalendar: has(CUE.addCal, low) || /lịch|calendar/.test(low), remind: has(CUE.remind, low) }]);

  // Memory questions win over cue words inside them ("hồi nãy tôi nhờ bạn nhắc gì?")
  if (has(CUE.memory, low) && (has(CUE.question, low) || /\?\s*$|nhỉ|nhở|ấy\s*$/.test(low))) {
    const q = stripCues(raw, ['hồi nãy', 'lúc nãy', 'vừa rồi', 'vừa nãy', 'hồi sáng', 'hồi trưa', 'hồi chiều', 'hồi tối', 'lúc sáng', 'hôm qua', 'earlier today', 'this morning', 'cái gì', 'cái', 'tôi', 'mình', 'đã', 'nhờ bạn', 'bạn', 'nhắc', 'lưu', 'ghi', 'gì', 'về', 'what did i', 'did i', 'save', 'note', 'about', 'ấy nhỉ', 'nhỉ', 'nhờ', 'có', 'không', 'làm', 'ấy', 'search', 'find', 'my', 'notes?', 'ghi chú', 'tìm', 'lại', 'nào', 'what was', 'anything', 'is', 'the', 'ask(ed)? you to', 'remind me']).replace(/[?]/g, '').trim();
    return out([{ type: 'query_memory', query: q, aboutReminders: /nhắc|remind/.test(low) }]);
  }

  // Multi-intent: "lưu ý tưởng này rồi nhắc tôi gửi cho Khang lúc 4 giờ"
  const parts = raw.split(rx(`\\s*(?:,\\s*)?${B}(?:rồi|sau đó|và sau đó|and then|then|xong rồi|và|and)${E}\\s*(?=(?:nhắc|remind|lưu|save|thêm|add|xem|check|kiểm tra|tìm|find|soạn|draft|trả lời|reply|gửi|send|đặt|book|schedule|ghi|note|tạo|create|mở|open)${E})|\\s*[,;]\\s*(?=(?:nhắc|remind|lưu|save|thêm|add|xem|check|kiểm tra|tìm|find|soạn|draft|trả lời|reply|đặt|schedule|ghi|tạo|create)${E})`)).filter((x) => x && x.trim());
  if (parts.length > 1 && parts.length <= 3) {
    const all = [];
    let person = null;
    for (const p of parts) {
      const r = parseCommand(p, { ...ctx, uiLang: lang });
      for (const a of r.actions) {
        if (a.type === 'cancel') continue;
        if (a.person) person = a.person;
        else if (person && (a.type === 'query_email' || a.type === 'query_calendar' || a.type === 'prepare')) a.person = person;
        all.push(a);
      }
    }
    // only a real multi-command if every part was understood on its own;
    // "cái này hay nè, lưu lại giúp tôi" is one thought, not two
    const guessed = all.some((a) => a.inferred);
    if (all.length && !guessed) return out(all);
  }

  // --- "Nói với chị Lan là…" / "tell Minh Anh I agree…" → a message draft -------
  {
    const tm = raw.match(CUE.tell) || raw.match(new RegExp('^(?:tell|message|text)\\s+((?:\\p{Lu}\\p{L}*\\s?){1,3}?)\\s+(?=(?:I|I\'m|I\'ll|we|that|we\'re|it|thanks|ok|sure|yes|no)\\b)(.+)$', 'u'));
    if (tm && !has(CUE.remind, low)) return out([{ type: 'draft', instruction: tm[2].trim(), to: tm[1].trim(), send: has(CUE.send, low) }]);
  }

  // --- "Xong vụ test Orb rồi" → tick it off ------------------------------------
  {
    const dm = raw.match(CUE.done);
    if (dm && !has(CUE.remind, low) && raw.split(/\s+/).length <= 10) return out([{ type: 'complete_task', match: (dm[1] || dm[2] || '').replace(/\s+rồi$/, '').trim() }]);
  }

  // --- Morning brief ------------------------------------------------------------
  if (has(CUE.brief, low)) return out([{ type: 'brief' }]);

  // --- "Minh trả lời email chưa?" — ask without leaving ------------------------
  if (has(CUE.replied, low) && !has(CUE.draft, low) || (/(trả lời|reply|replied|rep)/.test(low) && /chưa\s*\??$|yet\s*\??$/.test(low))) {
    const who = (raw.match(rx(`^(?:(?:anh|chị|thầy|cô|bạn|em)\\s+)?([\\p{Lu}][\\p{L}]+)`)) || raw.match(rx(`(?:from|của|từ)\\s+([\\p{Lu}][\\p{L}]+)`)) || raw.match(rx(`(?:has|did|đã)\\s+([\\p{Lu}][\\p{L}]+)`)) || [])[1] || null;
    return out([{ type: 'query_email', person: who && /^\p{Lu}/u.test(who) ? who : null, latest: true }]);
  }

  // --- "Chuẩn bị cho buổi gặp Minh" ----------------------------------------------
  if (has(CUE.prepare, low)) {
    const who = (raw.match(rx(`(?:với|with|gặp|meeting|meet)\\s+(?:(?:anh|chị|thầy|cô|bạn)\\s+)?([\\p{Lu}][\\p{L}]+)`)) || [])[1] || null;
    return out([{ type: 'prepare', person: who }]);
  }

  // --- "Tổng hợp những gì tôi đã note về API pricing" -----------------------------
  if (has(CUE.synth, low) && /(note|ghi chú|ý tưởng|idea|research|nghiên cứu|đã lưu|saved|về|about)/.test(low)) {
    const q = stripCues(raw, ['tổng hợp', 'synthesi[sz]e', 'tóm tắt', 'summari[sz]e', 'gom lại', 'tất cả', 'các', 'những', 'all', 'my', 'gì', 'tôi', 'mình', 'đã', 'note', 'notes', 'ghi chú', 'ý tưởng', 'ideas?', 'research', 'nghiên cứu', 'về', 'about', 'on', 'từng', 'lưu', 'saved', 'cho tôi', 'giúp tôi', 'that i', 'i']);
    return out([{ type: 'query_memory', query: q, synthesize: true }]);
  }

  // --- "Thêm thứ Sáu vào lịch, nhắc tôi tối thứ Năm" handled by multi-intent split ---
  if (has(CUE.addCal, low) && !has(CUE.remind, low)) {
    const w = parseWhen(raw, now);
    const title = stripCues(w.text || raw, ['thêm', 'add', 'đưa', 'put', 'ghi', 'vào lịch', 'lên lịch', 'to my calendar', 'to calendar', 'in my calendar', 'on my calendar', 'calendar', 'lịch', 'cái này', 'this', 'it', 'nó']);
    return out([{ type: 'event', title: cap(title) || null, start: w.date ? localISO(w.date) : null, exactTime: w.hasTime, allDay: !w.hasTime, useContext: !title || has(CUE.deictic, low) }]);
  }

  // --- "mở LMS" — a learned shortcut (resolved by the executor) -------------------
  { const o = raw.match(CUE.openApp); if (o && !has(CUE.driveFind, low) && o[2].split(/\s+/).length <= 4) return out([{ type: 'open', target: o[2].replace(/[.!?]$/, '').trim() }]); }

  // --- Assign a task to someone ------------------------------------------------
  if (has(CUE.assign, low)) {
    const w = parseWhen(raw, now);
    const t = w.text || raw;
    const m = t.match(rx(`${B}(?:giao|assign|delegate|phân công)${E}\\s*(?:việc|task)?\\s*(.+?)\\s+${B}(?:cho|to)${E}\\s+([\\p{Lu}][\\p{L}]*(?:\\s+[\\p{Lu}][\\p{L}]*)?|[\\p{L}]+)`))
      || t.match(rx(`${B}(?:giao|assign|delegate|phân công)${E}\\s+(?:cho\\s+)?([\\p{Lu}][\\p{L}]*)\\s+(?:việc\\s+|to\\s+)?(.+)`));
    let what = raw, who = null;
    if (m) {
      if (/cho|to/i.test(t.slice(t.indexOf(m[1]) + m[1].length, t.indexOf(m[2])))) { what = m[1]; who = m[2]; }
      else { who = m[1]; what = m[2]; }
    }
    return out([{ type: 'task', text: cap((what || '').replace(/^(việc|task)\s+/i, '').trim()), due: w.date ? localISO(w.date) : null, assignee: who ? cap(who.trim()) : null, notify: true }]);
  }

  // --- Schedule a meeting: "đặt lịch họp với John tuần sau" --------------------
  if (has(CUE.schedule, low) && !has(CUE.remind, low)) {
    const w = parseWhen(raw, now);
    const withM = raw.match(rx(`${B}(?:với|with)${E}\\s+([\\p{L}]+(?:\\s+[\\p{Lu}][\\p{L}]*)?)`));
    const titleRaw = stripCues(w.text || raw, ['đặt lịch', 'lên lịch', 'xếp lịch', 'đặt hẹn', 'hẹn gặp', 'hẹn', 'book', 'schedule', 'set up', 'arrange', 'plan', 'a', 'an', 'giúp tôi', 'cho tôi', 'giúp mình']);
    return out([{ type: 'event', title: cap(titleRaw) || (lang === 'vi' ? 'Cuộc họp' : 'Meeting'), start: w.date ? localISO(w.date) : null, exactTime: w.hasTime && !w.relative, with: extractPerson(raw) || (withM && /^\p{Lu}/u.test(withM[1]) ? withM[1].split(/\s+/)[0] : null), findSlot: !w.hasTime }]);
  }

  // --- Commitment / conflict check: "thứ sáu 3 giờ tôi rảnh", "họ đề xuất 3PM thứ năm"
  if (has(CUE.commit, low) && !has(CUE.remind, low)) {
    const w = parseWhen(raw, now);
    if (w.date) {
      const s = new Date(w.date); const e = new Date(s.getTime() + 60 * 60000);
      return out([{ type: 'query_calendar', start: localISO(s), end: localISO(e), point: true, commitment: true }]);
    }
  }

  // --- "Cái này để mai tôi xử lý" → reminder about the context, asks for a time
  if (has(CUE.defer, low) && !has(CUE.draft, low)) {
    const w = parseWhen(raw, now);
    const a = { type: 'reminder', text: lang === 'vi' ? 'Xử lý cái này' : 'Handle this', due: w.date ? localISO(w.date) : null, timeKnown: w.hasTime, useContext: true };
    if (!w.date || !w.hasTime) return out([{ type: 'clarify', ask: 'time', pending: a, day: w.date ? localISO(w.date) : null }]);
    return out([a]);
  }

  // --- Use case 4: draft a reply from context --------------------------------
  if (has(CUE.draft, low) && !has(CUE.remind, low)) {
    const instruction = draftInstruction(raw);
    return out([{ type: 'draft', instruction, send: has(CUE.send, low) }]);
  }

  // --- Use case 1: reminder ---------------------------------------------------
  if (has(CUE.remind, low)) {
    const w = parseWhen(raw, now);
    let body = reminderText(w.text || raw, lang);
    const tail = body.match(rx(`^(.+?)[,;]?\\s*(?:nhắc|remind)\\s*(?:tôi|mình|me|em)?\\s*$`));
    if (tail) body = cap(tail[1].trim());
    const useContext = has(CUE.deictic, low) || !body || body.split(/\s+/).length <= 3;
    const a = { type: 'reminder', text: body || (lang === 'vi' ? 'Xem lại cái này' : 'Follow up on this'), due: w.date ? localISO(w.date) : null, repeat: w.repeat, useContext, timeKnown: w.hasTime };
    if (!w.date || !w.hasTime) return out([{ type: 'clarify', ask: 'time', pending: a, day: w.date ? localISO(w.date) : null }]);
    return out([a]);
  }

  // --- Calendar / email / drive / memory questions ----------------------------
  if (has(CUE.driveSave, low)) return out([{ type: 'drive_save', title: null, useContext: has(CUE.deictic, low) }]);
  if (has(CUE.driveFind, low)) {
    const q = stripCues(raw, ['tìm( giúp| hộ)?( tôi| mình)?', 'find( me)?', 'search( for)?', 'look for', 'mở', 'open', 'lấy', 'cái', 'file', 'tệp', 'tài liệu', 'the', 'my', 'on google drive', 'trên google drive', 'trên drive', 'on drive', 'in drive', 'trong drive', 'drive', 'document', 'doc', 'docs']);
    return out([{ type: 'drive_search', query: q, open: /\b(mở|open)\b/i.test(low) }]);
  }
  if (has(CUE.email, low) && has(CUE.emailQuery, low) && !has(CUE.saveVerb, low)) {
    return out([{ type: 'query_email', unreadOnly: /chưa đọc|unread|mới|new/.test(low), summarize: /tóm tắt|summari/.test(low) }]);
  }
  if (has(CUE.calendar, low) && (has(CUE.question, low) || /\?$/.test(low) || /không\s*[?.]?$/.test(low) || /^(tôi|mình|i|am i|do i|kiểm tra|check|xem|cho (tôi|mình) xem|show)/i.test(low))) {
    return out([{ type: 'query_calendar', ...calendarRange(raw, now), person: extractPerson(raw) }]);
  }
  if (has(CUE.memory, low)) {
    const q = stripCues(raw, ['hồi nãy', 'lúc nãy', 'vừa rồi', 'vừa nãy', 'tôi', 'mình', 'đã', 'nhờ bạn', 'bạn', 'nhắc', 'lưu', 'ghi', 'gì', 'về', 'what did i', 'did i', 'save', 'note', 'about', 'ấy nhỉ', 'nhỉ', 'nhờ', 'có', 'không', 'search', 'find', 'my', 'notes?', 'ghi chú', 'tìm', 'lại', 'nào', 'what was', 'anything', 'is', 'the']).replace(/[?]/g, '').trim();
    return out([{ type: 'query_memory', query: q }]);
  }

  if (/ý tưởng|idea/.test(low) && has(CUE.note, low)) {
    return out([{ type: 'note', text: noteText(raw) || raw, collection: canonicalCollection('ideas', lang) }]);
  }

  // --- Use case 3: contextual "this" -----------------------------------------
  if (has(CUE.saveVerb, low) && has(CUE.deictic, low) && !has(CUE.task, low)) {
    const collection = extractCollection(raw, lang);
    return out([{ type: 'clip', collection, note: null }]);
  }

  // --- Use case 2: quick capture ----------------------------------------------
  if (has(CUE.note, low)) {
    const collection = /ý tưởng|idea/i.test(low) ? canonicalCollection('ideas', lang) : extractCollection(raw, lang);
    let t = noteText(raw);
    if (collection && extractCollection(raw, lang)) t = t.replace(COLLECTION, '').trim();
    return out([{ type: 'note', text: t || raw, collection, useContext: has(CUE.deictic, low) && t.split(/\s+/).length < 4 }]);
  }

  if (has(CUE.task, low)) {
    const w = parseWhen(raw, now);
    return out([{ type: 'task', text: taskText(w.text || raw), due: w.date ? localISO(w.date) : null }]);
  }

  if (has(CUE.complete, low) && /việc|task|todo|to-do|cái/.test(low)) {
    const m = stripCues(raw, ['đánh dấu', 'mark', 'xong', 'đã xong', 'hoàn thành', 'done', 'as', 'complete', 'finished', 'việc', 'task', 'là', 'rồi', 'tick']);
    return out([{ type: 'complete_task', match: m }]);
  }

  if (has(CUE.screen, low) || (has(CUE.deictic, low) && has(CUE.question, low))) {
    return out([{ type: 'screen_question', question: raw }]);
  }

  // Bare "save" with no deixis: treat the utterance as a note
  if (has(CUE.saveVerb, low)) {
    return out([{ type: 'note', text: noteText(raw) || raw, collection: extractCollection(raw, lang) }]);
  }

  if (has(CUE.question, low)) return out([{ type: 'query_memory', query: raw.replace(/[?]/g, ''), open: true }]);

  // A sentence with a time in it and no cue is almost always a reminder/commitment
  const w = parseWhen(raw, now);
  if (w.date && w.text && w.text.split(/\s+/).length >= 2) {
    const body = w.text.replace(/^(nhớ|phải|cần|tôi phải|tôi cần|mình phải)\s+/i, '');
    if (/^(phải|cần|tôi phải|tôi cần|mình phải|mình cần|must|need to|have to)\s/i.test(w.text)) return out([{ type: 'task', text: cap(body), due: localISO(w.date), person: extractPerson(body), inferred: true }]);
    return out([{ type: 'reminder', text: cap(body), due: localISO(w.date), repeat: w.repeat, useContext: false, timeKnown: w.hasTime, inferred: true }]);
  }
  // Default, like the extension: keep it as a note rather than lose it.
  return out([{ type: 'note', text: cap(raw.replace(/[.!]+$/, '')), collection: null, inferred: true }]);
}

const SURNAMES = ['nguyễn', 'trần', 'lê', 'phạm', 'hoàng', 'huỳnh', 'phan', 'vũ', 'võ', 'đặng', 'bùi', 'đỗ', 'hồ', 'ngô', 'dương', 'lý', 'nguyen', 'tran', 'le', 'pham', 'hoang', 'huynh', 'vu', 'vo', 'dang', 'bui', 'do', 'ho', 'ngo', 'duong', 'ly'];
function dayOnly(d, lang) {
  const x = new Date(d), now = new Date();
  const dd = Math.round((new Date(x).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
  if (lang === 'en') return dd === 0 ? 'today' : dd === 1 ? 'tomorrow' : x.toLocaleDateString('en-US', { weekday: 'long' });
  return dd === 0 ? 'hôm nay' : dd === 1 ? 'ngày mai' : ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'][x.getDay()];
}
/** How you'd greet someone: "Thầy Minh", "chị Lan", "Minh Anh" (not "Minh" + surname). */
export function callName(sender = '') {
  const clean = sender.replace(/\(.*?\)/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (!words.length) return { name: '', title: null };
  const t = words[0].toLowerCase();
  if (['thầy', 'cô', 'anh', 'chị', 'em', 'sếp'].includes(t)) return { name: words.slice(1).join(' '), title: t };
  let given = words;
  if (SURNAMES.includes(words[words.length - 1].toLowerCase())) given = words.slice(0, -1);
  else if (SURNAMES.includes(t) && words.length >= 2) given = words.slice(-1);
  return { name: given.join(' '), title: null };
}

/** Template drafts for when no AI model is configured. */
export function templateDraft({ instruction, sender, lang, userName }) {
  const ins = (instruction || '').trim();
  const low = ins.toLowerCase();
  const { name, title } = callName(sender || '');
  const w = parseWhen(ins);
  const agree = /đồng ý|ok|okay|được|agree|sounds good|yes|fine|chấp nhận|accept/.test(low);
  const decline = /từ chối|không thể|không được|can'?t|cannot|decline|no,|unable/.test(low);
  const willSend = /gửi|send|nộp|submit/.test(low);
  const thanks = /cảm ơn|thank/.test(low);
  if (lang === 'vi') {
    const respectful = title === 'thầy' || title === 'cô' || title === 'anh' || title === 'chị' || title === 'sếp';
    const me = respectful ? 'em' : 'mình';
    const you = title === 'thầy' || title === 'cô' ? title : title === 'anh' || title === 'chị' ? title : 'bạn';
    const hi = title === 'thầy' || title === 'cô' ? `Dạ em chào ${title} ${name},` : title ? `Chào ${title} ${name},` : name ? `Chào ${name},` : 'Chào bạn,';
    const when = w.date ? (w.hasTime ? formatWhen(w.date, 'vi') : dayOnly(w.date, 'vi')) : null;
    let body;
    if (decline) body = `Cảm ơn ${you} đã hỏi. Rất tiếc lần này ${me} chưa thể đáp ứng được.`;
    else if (agree && willSend) body = `${cap(me)} đồng ý ạ. ${cap(me)} sẽ gửi ${when ? 'trước ' + when : 'sớm nhất có thể'}.`;
    else if (agree) body = `${cap(me)} đồng ý ạ, cứ theo hướng đó nhé.`;
    else if (willSend) body = `${cap(me)} sẽ gửi ${when ? 'trước ' + when : 'sớm nhất có thể'}.`;
    else if (thanks) body = `${cap(me)} cảm ơn ${you} nhiều ạ!`;
    else body = cap(ins.replace(/^(là|rằng)\s+/, '').replace(/\btôi\b/g, me)) + '.';
    if (!respectful) body = body.replace(/ ạ([.,!])/g, '$1');
    const sign = respectful ? `Em ${userName || ''}`.trim() : (userName || '');
    return `${hi}\n\n${body}${thanks && !/cảm ơn/i.test(body) ? ` Cảm ơn ${you}!` : ''}\n\n${respectful ? 'Trân trọng,' : 'Thân,'}\n${sign}`.trim();
  }
  let when = null;
  if (w.date) {
    const d = new Date(w.date), now = new Date();
    const dd = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
    const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined });
    when = !w.hasTime ? dayOnly(d, 'en') : dd === 0 ? `${t} today` : dd === 1 ? `${t} tomorrow` : `${t} on ${d.toLocaleDateString('en-US', { weekday: 'long' })}`;
  }
  const hi = name ? `Hi ${name},` : 'Hi,';
  let body;
  if (decline) body = "Thanks for asking. Unfortunately I won't be able to make this one work.";
  else if (agree && willSend) body = `Sounds good — I agree, and I'll send it ${when ? 'by ' + when : 'as soon as I can'}.`;
  else if (agree) body = 'Sounds good — I agree, let’s go with that.';
  else if (willSend) body = `I'll send it ${when ? 'by ' + when : 'as soon as I can'}.`;
  else if (thanks) body = 'Thank you so much!';
  else body = cap(ins.replace(/^(that|saying)\s+/i, '')) + '.';
  return `${hi}\n\n${body}\n\nBest,\n${userName || ''}`.trim();
}
