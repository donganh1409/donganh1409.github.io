import { parseCommand } from '../js/nlu.js';
const now = new Date(2026, 11, 7, 10, 0);
const phrases = [
  'ê mai nhớ ping Khang vụ hợp đồng nha',
  'chiều nay 4h gọi cho mẹ',
  'đừng để tui quên nộp báo cáo thứ 6',
  'tối nay 8 giờ nhắc mình uống thuốc nha',
  'cái này hay nè, lưu lại giúp tui',
  'ghi lại cho tui là API pricing của OpenAI tăng rồi',
  'à mà tuần sau phải hỏi Minh về pricing',
  'rep lại là ok anh, chiều em gửi',
  'nói với chị Lan là em xác nhận lịch phỏng vấn nhé',
  'thứ 5 tui có kẹt gì không',
  'ủa hồi sáng tui lưu cái gì về Q3 ấy nhỉ',
  'quăng đoạn này vô ghi chú luận văn giùm',
  'book giúp tui 1 cuộc call với John tuần sau',
  'hey, remind me to call mom when I get home tonight',
  'can you jot down that the Q3 churn looks weird',
  'tell Minh Anh I agree and will send it by 5',
  'do I have anything Thursday night?',
  'xong vụ test Orb rồi',
  'thôi khỏi',
];
for (const p of phrases) {
  const r = parseCommand(p, { now, uiLang: 'vi' });
  console.log(p.padEnd(62), '→', r.actions.map(a => a.type + (a.text ? `("${a.text}")` : '') + (a.due ? '@' + a.due : '') + (a.inferred ? ' [đoán]' : '')).join(' + '));
}
