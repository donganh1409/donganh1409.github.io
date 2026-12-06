// ViSO time parser — Vietnamese + English.
// Pulls a date/time out of spoken or typed text and returns the cleaned text
// (the part that is the actual task), so "nhắc tôi gọi Khang lúc 3 giờ chiều mai"
// becomes { text: "gọi Khang", date: <tomorrow 15:00> }.
//
// Rule-based on purpose (same posture as ViSO desktop's timeParse.ts): recognise
// the common forms confidently, return null for the rest instead of guessing.
// Every pattern needs real word boundaries — "thu" must never match inside
// "thuốc" (a bug the desktop build already paid for).

const W = '\\p{L}\\p{N}';
const B = `(?<![${W}])`;   // left word boundary (unicode-aware)
const E = `(?![${W}])`;    // right word boundary

const VI_NUM = {
  'một': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'tư': 4, 'năm': 5, 'sáu': 6, 'bảy': 7, 'bẩy': 7,
  'tám': 8, 'chín': 9, 'mười': 10, 'mười một': 11, 'mười hai': 12, 'mười lăm': 15,
  'hai mươi': 20, 'ba mươi': 30, 'bốn mươi lăm': 45, 'bốn lăm': 45, 'nửa': 0.5,
};
const EN_NUM = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45, 'forty-five': 45,
  a: 1, an: 1, half: 0.5,
};
// Longest first so "mười hai" wins over "mười".
const NUM_WORDS = [...Object.keys(VI_NUM), ...Object.keys(EN_NUM).filter((k) => k !== 'a' && k !== 'an' && k !== 'half')]
  .sort((a, b) => b.length - a.length)
  ;
const NUM = `(\\d{1,2}|${NUM_WORDS.join('|')})`;

function toNum(s) {
  if (s == null) return null;
  s = String(s).toLowerCase().trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s in VI_NUM) return VI_NUM[s];
  if (s in EN_NUM) return EN_NUM[s];
  return null;
}

const WEEKDAYS = [
  { re: '(?:chủ nhật|chu nhat|cn|sunday|sun\\.)', day: 0 },
  { re: '(?:thứ hai|thứ 2|thu hai|t2|monday|mon\\.)', day: 1 },
  { re: '(?:thứ ba|thứ 3|thu ba|t3|tuesday|tue\\.)', day: 2 },
  { re: '(?:thứ tư|thứ 4|thu tu|t4|wednesday|wed\\.)', day: 3 },
  { re: '(?:thứ năm|thứ 5|thu nam|t5|thursday|thu\\.)', day: 4 },
  { re: '(?:thứ sáu|thứ 6|thu sau|t6|friday|fri\\.)', day: 5 },
  { re: '(?:thứ bảy|thứ bẩy|thứ 7|thu bay|t7|saturday|sat\\.)', day: 6 },
];

const MONTHS_EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const PERIOD = '(sáng|buổi sáng|trưa|buổi trưa|chiều|buổi chiều|tối|buổi tối|đêm|khuya|am|a\\.m\\.|pm|p\\.m\\.|in the morning|in the afternoon|in the evening|at night|morning|afternoon|evening|tonight)';

function periodKind(p) {
  if (!p) return null;
  p = p.toLowerCase();
  if (/sáng|am|a\.m\.|morning/.test(p)) return 'am';
  if (/trưa/.test(p)) return 'noon';
  if (/chiều|pm|p\.m\.|afternoon/.test(p)) return 'pm';
  if (/tối|evening|tonight/.test(p)) return 'eve';
  if (/đêm|khuya|night/.test(p)) return 'night';
  return null;
}
const PERIOD_DEFAULT = { am: 9, noon: 12, pm: 15, eve: 20, night: 22 };

function applyPeriod(h, kind) {
  if (kind === 'am') return h === 12 ? 0 : h;
  if (kind === 'noon') return h >= 11 ? h : h + 12;
  if (kind === 'pm' || kind === 'eve') return h < 12 ? h + 12 : h;
  if (kind === 'night') return h >= 8 && h < 12 ? h + 12 : (h === 12 ? 0 : h);
  return h;
}

const sod = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

/**
 * @param {string} input
 * @param {Date} [now]
 * @returns {{date: Date|null, hasDate: boolean, hasTime: boolean, repeat: string|null,
 *            relative: boolean, text: string, spans: number[][]}}
 */
export function parseWhen(input, now = new Date()) {
  const original = (input || '').normalize('NFC');
  const low = original.toLowerCase();
  const used = [];
  const overlaps = (s, e) => used.some(([a, b]) => s < b && e > a);
  const claim = (s, e) => { used.push([s, e]); };

  let day = null;          // Date at 00:00
  let hour = null, minute = 0, period = null, hourExplicitPeriod = false;
  let relativeMs = null;
  let repeat = null;
  let weekShift = 0;        // "tuần sau" / "next week" without weekday
  let pendingWeekday = null;
  let monthShift = 0;

  function scan(pattern, fn) {
    const re = new RegExp(pattern, 'giu');
    let m;
    while ((m = re.exec(low))) {
      const s = m.index, e = m.index + m[0].length;
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (overlaps(s, e)) continue;
      if (fn(m, s, e, original.slice(s, e)) !== false) claim(s, e);
    }
  }

  // ---- repeats -----------------------------------------------------------
  scan(`${B}(mỗi ngày|hằng ngày|hàng ngày|every day|daily|everyday)${E}`, () => { repeat = 'daily'; });
  scan(`${B}(mỗi tuần|hằng tuần|hàng tuần|every week|weekly)${E}`, () => { repeat = 'weekly'; });
  scan(`${B}(mỗi tháng|hằng tháng|hàng tháng|every month|monthly)${E}`, () => { repeat = 'monthly'; });

  // ---- lead time: "nhắc mình trước 15 phút", "30 minutes before" -----------
  let leadMs = 0;
  scan(`${B}(?:trước|sớm hơn|before)\\s*${NUM}\\s*(phút|tiếng|minutes?|mins?|hours?)${E}|${B}${NUM}\\s*(phút|tiếng|minutes?|mins?|hours?)\\s*(?:trước|before|early|sớm)${E}`, (m) => {
    const n = toNum(m[1] || m[3]); const unit = m[2] || m[4];
    if (n == null) return false;
    leadMs = n * (/phút|min/.test(unit) ? 1 : 60) * 60000;
  });

  // ---- relative durations (must run before clock times: "2 giờ nữa") ------
  scan(`${B}(?:trong|sau|in|after)?\\s*${NUM}\\s*(phút|tiếng|giờ|minutes?|mins?|hours?|hrs?)\\s*(nữa|later|from now)?${E}`, (m) => {
    const hasLead = /^(trong|sau|in|after)/.test(m[0].trim());
    const hasTail = !!m[3];
    if (!hasLead && !hasTail) return false;
    // "trong 2 giờ" without "nữa" is fine; but "sau 3 giờ" (after 3 o'clock) is a clock time
    if (/^sau/.test(m[0].trim()) && /giờ/.test(m[2]) && !hasTail) return false;
    const n = toNum(m[1]);
    if (n == null) return false;
    const unitMin = /phút|min/.test(m[2]) ? 1 : 60;
    relativeMs = n * unitMin * 60000;
  });
  scan(`${B}(?:trong |sau )?(nửa tiếng|nửa giờ)( nữa)?${E}|${B}in half an hour${E}`, () => { relativeMs = 30 * 60000; });
  scan(`${B}(lát nữa|chút nữa|một lát nữa|một chút nữa|tí nữa|later today|in a bit|in a while)${E}`, () => { relativeMs = 30 * 60000; });

  // ---- explicit dates ----------------------------------------------------
  scan(`${B}(\\d{1,2})[/\\-.](\\d{1,2})(?:[/\\-.](\\d{2,4}))?${E}`, (m) => {
    let a = +m[1], b = +m[2];
    let d, mo;
    if (b > 12 && a <= 12) { mo = a; d = b; } else { d = a; mo = b; }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    let y = m[3] ? +m[3] : now.getFullYear();
    if (y < 100) y += 2000;
    let cand = new Date(y, mo - 1, d);
    if (!m[3] && cand < startOfDay(now)) cand = new Date(y + 1, mo - 1, d);
    day = cand;
  });
  scan(`${B}(?:ngày\\s*)?(\\d{1,2})\\s*tháng\\s*(\\d{1,2})(?:\\s*năm\\s*(\\d{4}))?${E}`, (m) => {
    const d = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    const y = m[3] ? +m[3] : now.getFullYear();
    let cand = new Date(y, mo - 1, d);
    if (!m[3] && cand < startOfDay(now)) cand = new Date(y + 1, mo - 1, d);
    day = cand;
  });
  scan(`${B}(${MONTHS_EN.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${E}|${B}(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS_EN.join('|')})[a-z]*${E}`, (m) => {
    const monStr = (m[1] || m[4]).slice(0, 3);
    const d = +(m[2] || m[3]);
    const mo = MONTHS_EN.indexOf(monStr);
    if (mo < 0 || d < 1 || d > 31) return false;
    let cand = new Date(now.getFullYear(), mo, d);
    if (cand < startOfDay(now)) cand = new Date(now.getFullYear() + 1, mo, d);
    day = cand;
  });
  scan(`${B}ngày\\s+(\\d{1,2})${E}(?!\\s*tháng)`, (m) => {
    const d = +m[1];
    if (d < 1 || d > 31) return false;
    let cand = new Date(now.getFullYear(), now.getMonth(), d);
    if (cand < startOfDay(now)) cand = new Date(now.getFullYear(), now.getMonth() + 1, d);
    day = cand;
  });

  // ---- clock times -------------------------------------------------------
  // 14:30, 2:30pm, 9h15 sáng, 2h30
  scan(`${B}(\\d{1,2})\\s*(?::|h|g)\\s*(\\d{2})(?:\\s*${PERIOD})?${E}`, (m) => {
    const h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return false;
    hour = h; minute = mi;
    if (m[3]) { period = periodKind(m[3]); hourExplicitPeriod = true; }
  });
  // 3 giờ chiều, ba giờ rưỡi, 9 giờ 15, 2 giờ kém 15, 3h chiều
  scan(`${B}(?:lúc|vào lúc|vào|trước|tới|đến)?\\s*${NUM}\\s*(?:giờ|h|g)(?:\\s*(rưỡi|${NUM}(?:\\s*phút)?|kém\\s*${NUM}(?:\\s*phút)?))?(?:\\s*${PERIOD})?${E}`, (m) => {
    let h = toNum(m[1]);
    if (h == null || h > 23 || h !== Math.floor(h)) return false;
    let mi = 0;
    if (m[2]) {
      if (m[2] === 'rưỡi') mi = 30;
      else if (/^kém/.test(m[2])) { const k = toNum(m[4]); if (k == null) return false; h -= 1; mi = 60 - k; }
      else { const v = toNum(m[3]); if (v == null || v > 59) return false; mi = v; }
    }
    hour = h; minute = mi;
    if (m[5]) { period = periodKind(m[5]); hourExplicitPeriod = true; }
  });
  // 2 pm, 2:30 pm (handled above), five pm, 5 o'clock
  scan(`${B}(?:at |by |before |around )?${NUM}\\s*(am|a\\.m\\.|pm|p\\.m\\.|o'clock|oclock)(?![${W}])`, (m) => {
    const h = toNum(m[1]);
    if (h == null || h > 12 || h < 1) return false;
    hour = h; minute = 0;
    if (/o'?clock/.test(m[2])) return;
    period = periodKind(m[2]); hourExplicitPeriod = true;
  });
  // "at 5", "by 5", "lúc 5" (bare number after a time preposition)
  scan(`${B}(at|by|before|around|lúc|trước)\\s+${NUM}(?:\\s*${PERIOD})?${E}(?!\\s*(?:người|cái|việc|phần|%|ngày|tuần|tháng|năm|days?|weeks?|months?|people|items?))`, (m) => {
    const h = toNum(m[2]);
    if (h == null || h < 1 || h > 23 || h !== Math.floor(h)) return false;
    hour = h; minute = 0;
    if (m[3]) { period = periodKind(m[3]); hourExplicitPeriod = true; }
  });
  scan(`${B}(noon|midday|giữa trưa|12 giờ trưa)${E}`, () => { hour = 12; minute = 0; hourExplicitPeriod = true; period = 'noon'; });
  scan(`${B}(midnight|nửa đêm)${E}`, () => { hour = 0; minute = 0; hourExplicitPeriod = true; });
  // ---- relative days -----------------------------------------------------
  scan(`${B}(ngày kia|ngày mốt|day after tomorrow)${E}`, () => { day = addDays(startOfDay(now), 2); });
  scan(`${B}(ngày mai|tomorrow|tmr|tmrw)${E}`, () => { day = addDays(startOfDay(now), 1); });
  scan(`${B}(sáng|trưa|chiều|tối|đêm) (mai|mốt|nay)${E}`, (m) => {
    const k = periodKind(m[1]);
    period = k; hourExplicitPeriod = true;
    day = addDays(startOfDay(now), m[2] === 'mai' ? 1 : m[2] === 'mốt' ? 2 : 0);
  });
  scan(`${B}(hôm nay|today|tonight|this morning|this afternoon|this evening)${E}`, (m) => {
    day = startOfDay(now);
    const k = periodKind(m[1]);
    if (k) { period = k; hourExplicitPeriod = true; }
  });
  scan(`${B}nay${E}`, (m, s) => {
    const prevEnd = Math.max(-1, ...used.map(([, e]) => e).filter((e) => e <= s));
    if (prevEnd < 0 || low.slice(prevEnd, s).trim() !== '') return false;
    if (!day) day = startOfDay(now);
  });
  // bare "mai" = tomorrow, but "Mai" capitalised mid-sentence is a name.
  scan(`${B}mai${E}`, (m, s, e, orig) => {
    if (orig === 'Mai' && s > 0) return false;
    if (/(hoa|chị|anh|em|cô|bạn|với|cho|gặp)\s+$/.test(low.slice(Math.max(0, s - 6), s))) return false;
    day = addDays(startOfDay(now), 1);
  });
  scan(`${B}mốt${E}`, (m, s) => {
    if (/(mươi|hai|ba|bốn|năm|sáu|bảy|tám|chín)\s+$/.test(low.slice(Math.max(0, s - 6), s))) return false;
    day = addDays(startOfDay(now), 2);
  });

  // ---- weekdays ------------------------------------------------------------
  for (const wd of WEEKDAYS) {
    scan(`${B}(next |this |coming )?${wd.re}( tuần sau| tuần tới| tuần này| này| tới| next week| this week)?${E}`, (m) => {
      const pre = (m[1] || '').trim();
      const post = (m[2] || '').trim();
      pendingWeekday = { day: wd.day, next: /next|sau|tới/.test(pre + ' ' + post) && !/this|này/.test(pre + post), thisWeek: /this|này/.test(pre + post) };
      // "thứ 6 tuần sau" — explicit next week
      if (/tuần sau|tuần tới|next week/.test(post)) pendingWeekday.forceNextWeek = true;
    });
  }
  scan(`${B}(cuối tuần|weekend|this weekend)${E}`, () => { pendingWeekday = { day: 6 }; if (hour == null) { hour = 10; } });
  scan(`${B}(đầu tuần sau|đầu tuần tới|early next week)${E}`, () => { pendingWeekday = { day: 1, forceNextWeek: true }; });
  scan(`${B}(tuần sau|tuần tới|next week)${E}`, () => { weekShift = 1; });
  scan(`${B}(tháng sau|tháng tới|next month)${E}`, () => { monthShift = 1; });
  scan(`${B}(cuối ngày|end of day|eod|cuối giờ chiều)${E}`, () => { hour = 17; minute = 0; hourExplicitPeriod = true; });

  // bare period words, if no hour so far: "chiều thứ 6", "tomorrow morning", "tối"
  scan(`${B}(buổi sáng|buổi trưa|buổi chiều|buổi tối|sáng|trưa|chiều|tối|đêm|morning|afternoon|evening|tonight)${E}`, (m, s) => {
    // avoid "sáng tạo", "tối ưu", "chiều cao", "đêm qua"
    const after = low.slice(m.index + m[0].length, m.index + m[0].length + 6);
    if (/^\s*(tạo|ưu|cao|rộng|dài|qua|kiến|suốt)/.test(after)) return false;
    period = period || periodKind(m[1]);
    hourExplicitPeriod = true;
  });

  // ---- assemble ----------------------------------------------------------
  const hasClock = hour != null;
  const hasPeriodOnly = !hasClock && period != null;
  let date = null;

  if (relativeMs != null && !day && !hasClock) {
    date = new Date(now.getTime() + relativeMs);
  } else {
    let base = day;
    if (pendingWeekday) {
      const today = startOfDay(now);
      let diff = (pendingWeekday.day - today.getDay() + 7) % 7;
      if (pendingWeekday.forceNextWeek) {
        // the weekday in next calendar week (weeks start Monday)
        const dow = (today.getDay() + 6) % 7; // 0=Mon
        const nextMon = addDays(today, 7 - dow);
        diff = Math.round((addDays(nextMon, (pendingWeekday.day + 6) % 7) - today) / 86400000);
      } else if (pendingWeekday.next) {
        if (diff === 0) diff = 7;
        else {
          const dow = (today.getDay() + 6) % 7;
          const target = (pendingWeekday.day + 6) % 7;
          if (target > dow) diff += 7; // "next friday" said on monday → friday of next week
        }
      } else if (diff === 0 && !pendingWeekday.thisWeek) {
        diff = 0; // same weekday: today if the time is still ahead (resolved below)
      }
      base = addDays(today, diff);
      if (pendingWeekday.day === today.getDay() && !pendingWeekday.next && !pendingWeekday.forceNextWeek) base = today;
    } else if (weekShift) {
      const today = startOfDay(now);
      const dow = (today.getDay() + 6) % 7;
      base = addDays(today, 7 - dow); // next Monday
    } else if (monthShift) {
      base = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    }

    if (base || hasClock || hasPeriodOnly) {
      let h, mi = minute;
      if (hasClock) {
        if (period) h = applyPeriod(hour, period);
        else if (hour >= 13 || hour === 0) h = hour;
        else if (base) h = hour <= 6 ? hour + 12 : hour; // a day was given: 1–6 means afternoon
        else {
          // no day: choose the nearest future of h / h+12
          const c1 = new Date(now); c1.setHours(hour, mi, 0, 0);
          const c2 = new Date(now); c2.setHours(hour + 12, mi, 0, 0);
          if (hour === 12) h = 12;
          else if (c1 > now && hour >= 7) h = hour;
          else if (c1 > now && hour < 7) h = hour + 12; // "lúc 2" at 10am → 14:00
          else if (c2 > now) h = hour + 12;
          else h = hour <= 6 ? hour + 12 : hour; // rolls to tomorrow below
        }
      } else if (hasPeriodOnly) {
        h = PERIOD_DEFAULT[period] ?? 9; mi = 0;
      } else {
        h = 9; mi = 0;
      }
      const d = new Date(base || startOfDay(now));
      d.setHours(h, mi, 0, 0);
      if (!base && d <= now) d.setDate(d.getDate() + 1);
      // "tối nay" said at 21:05 means "later tonight", not 20:00 that already passed
      if (base && hasPeriodOnly && !pendingWeekday && d <= now && sod(d) === sod(now)) {
        d.setTime(now.getTime() + 30 * 60000); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
      }
      if (base && pendingWeekday && d <= now && !pendingWeekday.thisWeek) d.setDate(d.getDate() + 7);
      if (relativeMs != null && !hasClock) date = new Date(now.getTime() + relativeMs);
      else date = d;
    }
  }

  if (date && leadMs && relativeMs == null) date = new Date(date.getTime() - leadMs);

  // ---- strip matched spans (plus a connector right before them) ----------
  const spans = used.slice().sort((a, b) => a[0] - b[0]);
  const connectors = /(?:^|\s)(lúc|vào lúc|vào|vào ngày|ngày|hôm|at|on|by|for|in|trước|before|around|tới|đến|until)\s*$/iu;
  let text = '';
  let cursor = 0;
  for (const [s0, e] of spans) {
    let s = s0;
    const before = original.slice(cursor, s);
    const cm = before.match(connectors);
    if (cm) s = cursor + before.length - cm[0].trimStart().length;
    if (s < cursor) s = cursor;
    text += original.slice(cursor, s) + ' ';
    cursor = Math.max(cursor, e);
  }
  text += original.slice(cursor);
  text = text.replace(/\s+([,.;!?])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s,;:.-]+|[\s,;:-]+$/g, '').trim();

  return {
    date,
    hasDate: !!(day || pendingWeekday || weekShift || monthShift),
    hasTime: hasClock || hasPeriodOnly || relativeMs != null,
    relative: relativeMs != null,
    repeat,
    text,
    spans,
  };
}

/** Human label for a due date, in vi or en. */
export function formatWhen(date, lang = 'vi', now = new Date()) {
  if (!date) return '';
  const d = new Date(date);
  const sod = (x) => { const y = new Date(x); y.setHours(0, 0, 0, 0); return y; };
  const dayDiff = Math.round((sod(d) - sod(now)) / 86400000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  if (lang === 'vi') {
    const wd = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()];
    if (dayDiff === 0) return `${time} hôm nay`;
    if (dayDiff === 1) return `${time} ngày mai`;
    if (dayDiff === -1) return `${time} hôm qua`;
    if (dayDiff > 1 && dayDiff < 7) return `${time} ${wd}`;
    return `${time} ${wd}, ${d.getDate()}/${d.getMonth() + 1}`;
  }
  const wd = d.toLocaleDateString('en-US', { weekday: 'long' });
  const t12 = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (dayDiff === 0) return `today ${t12}`;
  if (dayDiff === 1) return `tomorrow ${t12}`;
  if (dayDiff === -1) return `yesterday ${t12}`;
  if (dayDiff > 1 && dayDiff < 7) return `${wd} ${t12}`;
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} ${t12}`;
}

/** Local ISO without timezone suffix: 2026-12-11T14:00 */
export function localISO(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
