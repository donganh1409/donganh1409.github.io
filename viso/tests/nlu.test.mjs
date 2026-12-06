import { parseCommand, templateDraft } from '../js/nlu.js';
const now = new Date(2026, 11, 7, 10, 0);
const T = (text, check, label) => ({ text, check, label });
const cases = [
  T('Remind me to check this payment clause on Friday at 2 PM', (r) => r.actions[0].type === 'reminder' && r.actions[0].due === '2026-12-11T14:00' && /payment clause/i.test(r.actions[0].text) && r.actions[0].useContext),
  T('Nhắc tôi kiểm tra điều khoản thanh toán này lúc 2 giờ chiều thứ Sáu', (r) => r.actions[0].type === 'reminder' && r.actions[0].due === '2026-12-11T14:00'),
  T('Save this idea: compare the Q3 datasets using the new metric.', (r) => r.actions[0].type === 'note' && /^Compare the Q3 datasets/.test(r.actions[0].text)),
  T('Lưu ý tưởng: so sánh dữ liệu Q3 bằng chỉ số mới', (r) => r.actions[0].type === 'note' && /^So sánh dữ liệu Q3/.test(r.actions[0].text)),
  T('Save this to my thesis notes', (r) => r.actions[0].type === 'clip' && r.actions[0].collection === 'Thesis'),
  T('Lưu đoạn này vào ghi chú luận văn', (r) => r.actions[0].type === 'clip' && r.actions[0].collection === 'Luận văn'),
  T('Draft a quick reply saying I agree and will send it by 5', (r) => r.actions[0].type === 'draft' && /agree/.test(r.actions[0].instruction)),
  T('Trả lời là tôi gửi file thứ Sáu', (r) => r.actions[0].type === 'draft'),
  T('Minh trả lời email chưa?', (r) => r.actions[0].type === 'query_email' && r.actions[0].person === 'Minh'),
  T('Thêm thứ Sáu vào lịch, nhắc tôi tối thứ Năm', (r) => r.actions.length === 2 && r.actions[0].type === 'event' && r.actions[1].type === 'reminder' && r.actions[1].due === '2026-12-10T20:00'),
  T('Kiểm tra mai mình có họp với thầy Minh không, xem email cuối, và nhắc mình tối nay gửi bản paper đã sửa.', (r) => r.actions.length === 3 && r.actions[0].type === 'query_calendar' && r.actions[0].person === 'Minh' && r.actions[1].type === 'query_email' && r.actions[1].person === 'Minh' && r.actions[2].type === 'reminder' && r.actions[2].due === '2026-12-07T20:00'),
  T('Tối thứ năm tôi có lịch gì?', (r) => r.actions[0].type === 'query_calendar' && r.actions[0].start.startsWith('2026-12-10T17')),
  T('Thứ sáu 3 giờ tôi rảnh', (r) => r.actions[0].type === 'query_calendar' && r.actions[0].commitment),
  T('Cái này để mai tôi xử lý', (r) => r.actions[0].type === 'clarify' && r.actions[0].pending.type === 'reminder'),
  T('Hồi nãy tôi nhờ bạn nhắc tôi làm gì ấy nhỉ?', (r) => r.actions[0].type === 'query_memory'),
  T('Đặt lịch họp với John tuần sau', (r) => r.actions[0].type === 'event' && r.actions[0].with === 'John' && r.actions[0].findSlot),
  T('Khi tôi mở dự án này lần tới, nhắc tôi hỏi John', (r) => r.actions[0].type === 'reminder' && r.actions[0].trigger === 'context' && /hỏi John/i.test(r.actions[0].text)),
  T('Giao việc làm slide pitch cho Minh trước thứ 6', (r) => r.actions[0].type === 'task' && r.actions[0].assignee === 'Minh' && r.actions[0].due),
  T('Tổng hợp những gì tôi đã note về API pricing', (r) => r.actions[0].type === 'query_memory' && r.actions[0].synthesize && /API pricing/i.test(r.actions[0].query)),
  T('Tìm deadline trên trang này rồi thêm vào lịch', (r) => r.actions[0].type === 'extract_dates' && r.actions[0].addToCalendar),
  T('Hôm nay tôi có gì?', (r) => r.actions[0].type === 'brief'),
  T('Tìm file business plan trên drive', (r) => r.actions[0].type === 'drive_search' && /business plan/i.test(r.actions[0].query)),
  T('tóm tắt email chưa đọc', (r) => r.actions[0].type === 'query_email' && r.actions[0].unreadOnly),
  T('Note là tuần sau nhớ hỏi Minh về pricing của API', (r) => r.actions[0].type === 'note' || r.actions[0].type === 'reminder'),
  T('đổi thành 3 giờ chiều', (r) => r.actions[0].type === 'reschedule_last' && r.actions[0].due.endsWith('15:00')),
  T('speak English', (r) => r.actions[0].type === 'set_language' && r.actions[0].lang === 'en'),
  T('thôi', (r) => r.actions[0].type === 'cancel'),
  T('mở LMS', (r) => r.actions[0].type === 'open' && r.actions[0].target === 'LMS'),
  T('khi tôi nói LMS thì mở https://lms.hcmut.edu.vn', (r) => r.actions[0].type === 'teach_alias' && r.actions[0].alias === 'LMS'),
  T('Chuẩn bị cho buổi gặp Minh', (r) => r.actions[0].type === 'prepare' && r.actions[0].person === 'Minh'),
  T('uống thuốc lúc 9 giờ tối nhé', (r) => r.actions[0].type === 'reminder'),
  T('Cái này là gì?', (r) => r.actions[0].type === 'screen_question'),
  T('Hey ViSO, remind me in 20 minutes to call Khang', (r) => r.actions[0].type === 'reminder' && r.actions[0].due === '2026-12-07T10:20' && r.actions[0].text === 'Call Khang'),
];
let fail = 0;
for (const c of cases) {
  let r; try { r = parseCommand(c.text, { now, uiLang: 'vi' }); } catch (e) { r = { err: e.message }; }
  let ok = false; try { ok = !r.err && c.check(r); } catch {}
  if (!ok) { fail++; console.log('FAIL', JSON.stringify(c.text), '→', JSON.stringify(r)); }
}
console.log(`${cases.length - fail}/${cases.length} intent cases pass`);
console.log(templateDraft({ instruction: 'I agree and will send it by 5', sender: 'Minh Anh Tran', lang: 'en', userName: 'Đông Anh' }));
process.exitCode = fail ? 1 : 0;
