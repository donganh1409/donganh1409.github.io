import { parseWhen, localISO } from '../js/timeparse.js';

const now = new Date(2026, 11, 7, 10, 0); // Monday 7 Dec 2026, 10:00
const cases = [
  ['nhắc tôi kiểm tra điều khoản thanh toán thứ 6 lúc 2 giờ chiều', '2026-12-11T14:00', 'nhắc tôi kiểm tra điều khoản thanh toán'],
  ['Remind me to check this payment clause on Friday at 2 PM', '2026-12-11T14:00', 'Remind me to check this payment clause'],
  ['gọi cho Khang lúc 3 giờ chiều mai', '2026-12-08T15:00', 'gọi cho Khang'],
  ['mai 9h họp team', '2026-12-08T09:00', 'họp team'],
  ['uống thuốc 9 giờ sáng', '2026-12-08T09:00', 'uống thuốc'],
  ['gửi báo cáo trước 5 giờ', '2026-12-07T17:00', 'gửi báo cáo'],
  ['send the report by 5', '2026-12-07T17:00', 'send the report'],
  ['nhắc tôi 20 phút nữa gọi lại', '2026-12-07T10:20', 'nhắc tôi gọi lại'],
  ['remind me in 2 hours to stretch', '2026-12-07T12:00', 'remind me to stretch'],
  ['ba giờ rưỡi chiều nay gặp chị Lan', '2026-12-07T15:30', 'gặp chị Lan'],
  ['tối mai xem lại slide', '2026-12-08T20:00', 'xem lại slide'],
  ['thứ 6 tuần sau nộp hồ sơ', '2026-12-18T09:00', 'nộp hồ sơ'],
  ['next friday at 10am demo', '2026-12-18T10:00', 'demo'],
  ['ngày 15/12 họp nhà đầu tư', '2026-12-15T09:00', 'họp nhà đầu tư'],
  ['tomorrow morning call mom', '2026-12-08T09:00', 'call mom'],
  ['14:30 review PR', '2026-12-07T14:30', 'review PR'],
  ['gặp Mai lúc 4 giờ', '2026-12-07T16:00', 'gặp Mai'],
  ['tối ưu landing page chiều nay', '2026-12-07T15:00', 'tối ưu landing page'],
  ['lát nữa nhắc tôi uống nước', '2026-12-07T10:30', 'nhắc tôi uống nước'],
  ['chủ nhật đi chợ', '2026-12-13T09:00', 'đi chợ'],
  ['compare the Q3 datasets using the new metric', null, 'compare the Q3 datasets using the new metric'],
  ['mua 5 cái bút', null, 'mua 5 cái bút'],
  ['2 giờ kém 15 chiều mai họp', '2026-12-08T13:45', 'họp'],
  ['Dec 20 at 7pm dinner', '2026-12-20T19:00', 'dinner'],
];

let fail = 0;
for (const [input, want, wantText] of cases) {
  const r = parseWhen(input, now);
  const got = r.date ? localISO(r.date) : null;
  const ok = got === want && (wantText == null || r.text === wantText);
  if (!ok) { fail++; console.log('FAIL', JSON.stringify(input), '→', got, JSON.stringify(r.text), 'want', want, JSON.stringify(wantText)); }
}
console.log(`${cases.length - fail}/${cases.length} time cases pass`);
process.exitCode = fail ? 1 : 0;
