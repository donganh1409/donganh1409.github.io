# ViSO Beta (web) — Say it. Stay where you are.

**Live:** https://donganh1409.github.io/viso/

ViSO is a voice coworker that lives at the right edge of your screen (Jarvis/Siri-style).
Speak Vietnamese or English; ViSO reads what you are looking at, acts on it, confirms in a
1.5-second HUD, says one line back, and disappears. You never leave the app you are in.

This web build mirrors the ViSO desktop app (edge tab 4px → 44×76 tile → panel, the Orb,
the Dynamic-Island HUD, `Ctrl+Space`, indigo→violet tokens) and runs in any modern
Chrome/Edge with nothing to install.

## Use it in 3 minutes

1. Open the link in **Chrome or Edge on a computer**, allow the microphone.
2. In **Workspace** (a small desktop with Mail, Reader, Sheets, Chat, Meet, Calendar, Code), press
   **Ctrl+Space** (Windows) / **⌥Space** (macOS) — or tap the Orb — and say:
   *“Nhắc tôi kiểm tra điều khoản thanh toán này thứ Sáu lúc 2 giờ chiều.”*
3. For real use, switch to **My desktop**:
   - **Pop out ViSO** → an always-on-top window (Document Picture-in-Picture). Drag it to the right edge.
   - **Share screen** → ViSO reads one frame only when you summon it (OCR on-device, or your AI model).
   - **Connect Google** → Gmail, Calendar, Drive, Docs via Google's own consent screen.
   - Turn on **Hands-free** and say *“Hey ViSO …”* from any app.

Hold the hotkey to talk and release to send; tap it once and ViSO listens until you pause.
While listening, drag the mouse to draw around “this”. `Esc` cancels, `Enter` uses a draft.

## What it does (every use case from the ViSO docs)

| Use case | Say | What happens |
|---|---|---|
| UC1 Instant reminder with context | “Remind me to check this payment clause on Friday at 2 PM” | Reminder 14:00 Fri, attached to the open email; click the card to return to it |
| UC2 Quick capture | “Lưu ý tưởng: so sánh dữ liệu Q3 bằng chỉ số mới” | “✓ Idea saved to Memory.” |
| UC3 Contextual “this” | highlight text or draw a box → “Lưu đoạn này vào ghi chú luận văn” | Saves the text / cropped region (with thumbnail) to the folder, learns the folder for that source |
| UC4 Draft from context | “Trả lời là tôi đồng ý và sẽ gửi trước 5 giờ” | Editable draft HUD → Enter inserts/copies, ⇧Enter Gmail draft, ⌘/Ctrl+Enter send with 5 s undo |
| Ask without leaving | “Minh trả lời email chưa?” · “Tối thứ Năm tôi có lịch gì?” | Answer from Gmail/Calendar (or the demo inbox) |
| Remember for me | “Thêm thứ Sáu vào lịch, nhắc tôi tối thứ Năm” | Event + reminder in one sentence |
| Multi-step | “Kiểm tra mai mình có họp với thầy Minh không, xem email cuối, và nhắc mình tối nay gửi bản paper đã sửa” | 3 actions, person carried across |
| Conflict detection | “Thứ Sáu 3 giờ tôi rảnh” · in Meet: “thứ Sáu 3 giờ chiều có được không?” | “You have Investor call at 15:00” |
| Handle later | “Cái này để mai tôi xử lý” | “Mai mấy giờ? 9 giờ sáng bạn trống — nhắc lúc đó nhé?” → “được” |
| Context-triggered reminder | “Khi tôi mở file này lần tới, nhắc tôi viết test” | Fires when you return to that file |
| Scheduling | “Đặt lịch họp với John tuần sau” | Finds a free slot, asks, books |
| Assign | “Giao việc làm slide pitch cho Minh trước thứ 6” | Task with assignee + offer to email Minh |
| Recall & synthesis | “Hồi nãy tôi nhờ nhắc gì?” · “Tổng hợp ghi chú về API pricing” | From ViSO memory (AI synthesis if a key is set) |
| Deadlines on a page | “Tìm hạn chót trên trang này rồi thêm vào lịch” | Extracts dates → calendar |
| Brief | “Hôm nay tôi có gì?” | Events, reminders, tasks, unread mail |
| Learned shortcuts | “Khi tôi nói LMS thì mở lms.hcmut.edu.vn” → “mở LMS” | Remembers and opens |
| Undo / change | “Hoàn tác” · “Đổi thành 3 giờ chiều” · “Thôi” | Every action is undoable |

**Adapts to the workplace:** ViSO classifies what is on screen (email, chat, meeting, PDF, document,
spreadsheet, code, calendar, web) and changes its suggestions; it re-ranks them by what *you* do in
each environment (★ learned), files clips into the folder you used last time for that source, learns
your preferred reminder hour, and surfaces insights only inside the panel (overdue items, the same
note captured twice, a cluster of notes to synthesize, a time on screen that clashes with your calendar)
— never as an interruption.

## Architecture

```
index.html            shell: menubar, stage (workspace | desktop home), ViSO root (moves into PiP)
js/app.js             controller: hotkey (hold/tap), Capture State, voice turns, follow-up, PiP, reminders
js/engine.js          Context → Intent → Action → Confirmation → Memory; executors, undo, scheduler, insights
js/nlu.js             on-device vi/en intent parser (33 tested intents) + template drafts with vi politeness
js/timeparse.js       vi/en time parser (24 tested forms: "2 giờ kém 15 chiều mai", "next friday at 10am"…)
js/voice.js           Web Speech streaming recognition, silence end, wake phrase, TTS, earcons, mic level
js/context.js         environment detection, workspace providers, screen capture + region crop, OCR, clipboard, privacy
js/llm.js             optional AI router (Gemini / OpenAI / Claude, your own key), same action schema
js/google.js          Google Identity Services token + Gmail / Calendar / Drive / Docs
js/demo.js            the Workspace apps and their context providers
js/ui.js              edge panel, Orb, HUD, overlay, settings, onboarding, help
```

Data lives in this browser (IndexedDB). It leaves the device only if you add an AI key (to that provider)
or connect Google (your own account). Tests: `node tests/timeparse.test.mjs && node tests/nlu.test.mjs`.

## Google setup (once)

Settings → Google shows the 5 steps: create a Cloud project, enable Gmail/Calendar/Drive/Docs APIs,
OAuth consent screen in *Testing* with your email as a test user, create a *Web application* OAuth
client with `https://donganh1409.github.io` as an authorized JavaScript origin, paste the Client ID.

## Limits of the web build (vs. the desktop app)

- A web page cannot register a system-wide hotkey or read other apps directly. ViSO covers this with the
  always-on-top PiP window, the “Hey ViSO” wake phrase, screen sharing and the clipboard. The desktop
  build (Electron, `where.ts`, local Whisper) remains the path to true global capture.
- Speech recognition uses the browser's service (Chrome/Edge). Safari works; Firefox has no speech input (typing works).
- Reminders fire while ViSO is open; with Google connected they are also Calendar events.
