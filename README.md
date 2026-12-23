<div align="center">
  <img src="icons/icon128.png" alt="Onyx AI Agent Logo" width="120"/>
  <h1>Onyx AI Agent</h1>
  <p><strong>Your browser, now an autonomous agent.</strong> Describe any task in plain English — Onyx reads the page, plans, and acts: clicking, typing, navigating, reading and working across tabs, while you stay in control.</p>

  <p>
    <img src="https://img.shields.io/badge/version-3.2.0-blue.svg" alt="Version 3.2.0">
    <img src="https://img.shields.io/badge/issues-welcome-brightgreen.svg" alt="Issues welcome">
    <img src="https://img.shields.io/badge/License-PolyForm%20Strict%201.0.0-lightgrey.svg" alt="License: PolyForm Strict 1.0.0">
    <img src="https://img.shields.io/badge/Manifest-V3-orange.svg" alt="Chrome MV3">
  </p>
</div>

---

> 🎥 **[INSERT LOOM/GIF LINK HERE]** *(Show the agent navigating the DOM or executing a task automatically!)*

---

## Key Features

### ⚡ Flow (new in 3.0): fast, voice-ready, yields to you
- **Thinking control** — "thinking" models (Gemini Flash-class, o-series, gpt-5, Qwen3, gpt-oss…) are asked to skip long reasoning by default (*Settings → Speed & voice → Thinking: Off / Low / Model*). Each provider gets the lowest setting it accepts, and a working choice is remembered per model.
- **Acts while the model is still replying** — answers are streamed and the first safe action starts as soon as it is complete in the stream.
- **No fixed waits** — after each action Onyx waits only until the page actually stops changing (or the navigation completes), not a fixed delay.
- **Prewarm** — while you type or talk, Onyx already reads the page and opens the connection to your provider.
- **Leaner prompts** — a 37% smaller system prompt, short answers, and screenshots only when needed (`look`, after a failure, or on canvas-like pages) in Auto mode.
- **Action speed** — *Calm / Balanced / Fast* pointer animation and pacing.
- **Voice** — tap the mic and speak (sends when you pause), or turn on **Live** to keep listening: talk to start tasks, steer while it works, say "stop" to stop. `Alt+Shift+V` opens the panel and starts listening. Uses the browser's built-in speech recognition when available (free); otherwise your AI provider transcribes the audio. Optional spoken answers.
- **On-page command bar** — a floating bar on the page shows what Onyx is doing, with Steer, Pause and Stop.
- **You can always take over** — move the mouse, click, scroll or type on the page and Onyx pauses; it continues once you've been idle for a few seconds and is told you changed things. **Esc twice** stops it.
- **Review before sending** — sending, posting or publishing gets a 3-second "About to do this — Cancel / Do it now" countdown. Purchases, deletions and payments still need an explicit approval.
- **Annotations** — ask "show me where…" and Onyx circles, boxes or points at things on the page with a label.

### Agent
- **Observe → think → act loop** with a visible **plan**, step-by-step reasoning, and a final Markdown answer (with steps / actions / tokens / time stats and a copy button).
- **Live steering** — type while the agent is running to redirect it ("actually, pick the cheaper one"); it sees your message at its next step.
- **Ask-user** — when it's missing information (which size? which account?) the agent asks instead of guessing.
- **Batched actions** — fills whole forms in one turn; batches automatically stop at anything that changes the page.
- **Self-correction** — failed actions are reported honestly to the model, retried when transient, and the agent is told when it's stuck repeating itself.
- **Context compression** — only the latest page snapshot and screenshot are kept, older tool output is truncated, and a running "progress so far" log keeps long tasks on track.

### Seeing the page
- **Smart element picking** — on big pages Onyx lists the 60–90 controls that matter for *your task* and what's on screen, instead of a generic 200. Repeated buttons say what they belong to (`"Add to cart" in "Product 437"`), popups come first, duplicates are merged, and `find` searches everything that wasn't listed. After the first look only *changes* are sent. Can be switched off in Settings (classic list).
- **Stable ids, safe clicks** — a control keeps its number while the page lives. If a site reuses a row for something else (YouTube, long feeds), Onyx notices and looks for the original instead of clicking the wrong one.
- **Set-of-Mark numbering** — every control is numbered, including **shadow DOM**, **same-origin iframes** and JS "div buttons" (`cursor:pointer`).
- **Annotated screenshots (vision)** — numbered badges drawn on the screenshot match the element ids. Mode: Auto (only when needed, for vision-capable models), Always, or Off; automatically falls back to text-only if a model rejects images.
- **Readable extraction** (`read_page`) — headings, lists and **tables as Markdown**.

### Actions
`click` · `type` · `select` · `hover` · `scroll` (page or inner containers, `to: top|bottom`) · `press_keys` · `click_coordinate` · `drag_and_drop` · `read` · `read_page` · `find` · `look` · `annotate` · `clear_annotations` · `wait` · `wait_for` (text/element) · `navigate` · `go_back` · `go_forward` · `reload` · `open_tab` · `switch_tab` · `close_tab` · `list_tabs` · `copy_to_clipboard` · `remember` · `search_memory` · `ask_user` · `request_permission` · `execute_loop` · `save_macro` · `done`

- **Native input mode (optional)** — real, trusted mouse/keyboard events via the Chrome DevTools Protocol for sites that ignore synthetic events.

### Safety (human-in-the-loop)
| Level | Behaviour |
|---|---|
| **Relaxed** | Asks before risky actions (purchases, deletions, payments, sending, form submits on sensitive pages, using your own tabs). |
| **Moderate** | Same, plus a short cancellable preview before every page-changing action. |
| **Strict** | Asks before every page-changing step. |

"Approve all for this task" is available in the permission dialog. Typing into password fields is always refused. Page text is framed as untrusted data and forged control tags are neutralised (prompt-injection hardening).

### Repetitive tasks & memory
- **Repetitive tasks (loops)** — define steps by element text or selector, set loop count, delays and *stop on error*; the agent can also build and run them itself. **Import / export** as JSON.
- **Macros** — record a successful run and replay it later (`Run task: <name>`).
- **Memory** — remembers pages, notes and task results across sessions (toggleable, keyword + recency search).

### Comfort
- **Providers:** Groq, OpenRouter, Gemini, OpenAI, and any **self-hosted** OpenAI-compatible server (Ollama, LM Studio, vLLM, ngrok…) — API key optional for self-hosted. Keys are remembered **per provider**.
- Searchable model picker (or type any model id) and a **Test connection** button.
- **Right-click menu:** *Ask Onyx about the selection* and *Summarize this page*.
- **Keyboard shortcuts:** `Alt+Shift+O` opens the panel, `Alt+Shift+V` starts talking.
- **Desktop notifications** when a task finishes or needs you while the panel is hidden.
- **Chat history** with search, Markdown export and configurable retention (1 day → never).

---

## Quick Start

1. **Get the code** — download this repository (**Code → Download ZIP**, then unzip) or clone it.
2. **Load in Chrome** (116+) or Edge:
   - Open `chrome://extensions/` and enable **Developer mode**
   - Click **Load unpacked** and select the project folder
3. **Pin** the Onyx icon, then click it (or press `Alt+Shift+O`) to open the side panel.
4. **Connect a model:** choose a provider, paste your key (or base URL for self-hosted), pick a model and click **Connect Agent**.

### Self-hosting tips
- Ollama: base URL `http://localhost:11434`. Start Ollama with `OLLAMA_ORIGINS=chrome-extension://*` so the extension is allowed to call it.
- LM Studio: `http://localhost:1234`. A `/v1` suffix in the URL is fine — it is normalised.
- Use capable instruction-following models (roughly 30B+ parameters) for reliable JSON output.

---

## Architecture

**Vanilla HTML/CSS/JS** — no build step.

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest: permissions, side panel, service worker, context-menu and shortcut. |
| `background.js` | Agent engine: LLM calls (timeouts, retries, JSON-mode fallback), response parsing/repair, safety gate, action dispatch, CDP input, screenshots, loop engine, storage (chats, tasks, memory), context menus and notifications. |
| `content.js` | Injected on demand: element extraction (Set-of-Mark), action execution, readable-text extraction, visual feedback (cursor, aura, highlights, screenshot badges), sensitive-page detection. |
| `sidepanel.*` | UI: onboarding, chat (plan, reasoning, permission dialog, questions, steering, countdown, voice), tasks, history, settings. Talks to the background over a reconnecting port and resyncs state after the service worker restarts. |
| `mic-permission.*` | One-time microphone permission page (Chrome can't show the prompt inside a side panel). |

```
Side Panel ⇄ (port) ⇄ Background service worker ⇄ (tabs.sendMessage) ⇄ Content script
                                │
                                └─ Chrome DevTools Protocol (optional native input)
```

---

## Usage Examples

> *"Search this shop for a standing desk under $300 and tell me the three best-rated ones."*

> *"Open wikipedia.org in a new tab, look up Quantum Computing, summarise the intro and close the tab."*

> *"Fill out this contact form with the name John Doe and email john@test.com — ask me what to write in the message."*

> *"Read the table on this page and copy the name of the highest-selling product to my clipboard."*

> *"Click 'Load more' 10 times, waiting a second between clicks."* (uses a repetitive loop)

---

## Privacy & Security

- **No telemetry, no Onyx servers.** Requests go straight from your browser to the provider you choose.
- API keys are stored in `chrome.storage.local` on this device. They are **not encrypted** (no extension storage is) but are never synced or sent anywhere except your provider.
- No external fonts or scripts are loaded by the UI.
- Fully local option: point it at a local Ollama / LM Studio server.
- Password fields are never typed into; risky actions require your approval; sensitive pages (banking, checkout, billing) are detected and flagged; values of sensitive fields are hidden from the model.
- Voice: speech is turned into text by your browser's speech service or, as a fallback, by your own AI provider (only the spoken segment is sent). Onyx never stores audio or screenshots.

### Permissions explained
| Permission | Why |
|---|---|
| `<all_urls>` host access, `scripting`, `tabs`, `activeTab` | Read and operate the pages you ask it to, and capture screenshots for vision models. |
| `debugger` | Optional native (trusted) mouse/keyboard input. Chrome shows a banner while it's in use. |
| `storage`, `unlimitedStorage` | Settings, chats, tasks and memory — locally. |
| `sidePanel`, `contextMenus`, `notifications`, `clipboardWrite` | Panel UI, right-click entries, completion alerts, copy-to-clipboard. |

---

## Changelog

### 3.2.0 — faster *and* more accurate on heavy pages
- **Smart element picking:** task-aware ranking, card labels for repeated buttons, popup detection, merged duplicates, shortened links, and a `find` action for everything else.
- **Change-only updates:** a full list once per page (refreshed regularly), then only what changed. The unchanged beginning lets providers reuse their prompt cache.
- **Check and continue:** when the model can predict a visible result ("1 item in cart"), Onyx verifies it and carries on without another model call. It must not have been true beforehand, and follow-up actions go through the same safety checks.
- **Players, counters and animations** no longer hold up the next step; new loading spinners are still waited for.
- **Fixed:** results shown outside the main area (a cart counter in the header, a toast) weren't reported to the model; clicking a number could hit the wrong item after a list was re-used or re-ordered.
- **Measured** (v3.1 → 3.2, test pages with 400–8,000 controls): right control identifiable from its own line in 4 → 19 of 19 tasks. YouTube search page: ~4,000 → ~1,700 tokens for the first view. No real model was involved in these measurements.

### 3.1.0
- **Fixed: text typed twice in Discord** (and other Slate-based editors): "yo" became "yoyo". Text is now inserted with exactly one method at a time, verified before trying the next. Clearing and appending in rich editors also work properly. Tested against real Slate, Lexical and plain editable boxes.
- **Fixed: voice failing with "network"** in browsers without Google's speech service (Linux Chromium, Brave…), and Live mode retrying it in a loop. New **Voice engine** setting: *Auto* (falls back automatically and remembers), *Browser speech*, or *Your AI provider* — Onyx records your speech, detects when you stop talking and transcribes it with Groq/OpenAI Whisper, Gemini, an audio-capable OpenRouter model, or a self-hosted Whisper endpoint. Only speech segments are sent, so it stays cheap.

### 3.0.0 — "Flow"
**Faster:** thinking control with per-provider fallback (default Off), streamed replies with early start of the first safe action, event-based page settling instead of fixed sleeps, prewarmed first observation and connection, a 37% smaller system prompt with action-first JSON, screenshots only on demand in Auto mode, and Calm/Balanced/Fast action speed. Measured extension overhead on the test suite: **8.0 s → 3.1 s** (Balanced) / **1.6 s** (Fast).

**New:** voice input (tap or Live), spoken answers, `Alt+Shift+V`; on-page command bar with Steer/Pause/Stop; user takeover (pause on your input, auto-resume) and Esc-Esc stop; 3-second review countdown for send/post/publish; `annotate`, `clear_annotations` and `look` actions; animated UI (live status orb, step timeline, transitions, segmented controls).

### 2.0.0
**Fixed**
- Failed page actions were reported to the model as successful (so batches, retries and *stop on error* never triggered).
- Pressing Stop while a permission dialog was open locked the agent forever.
- Moderate / Strict safety levels were not enforced.
- Race conditions between loop runs and agent runs; loops inside an agent run ended the run in the UI.
- Screenshots: required permission was missing (captures silently failed after navigating), came from the wrong tab, used device pixels instead of CSS pixels, were sent to text-only models, and piled up in the context.
- Navigation races (stale "complete" status), navigating clicks being retried on the next page, `go_back` skipping pages, and the agent being unable to start from a New Tab page.
- Key presses (Enter/Tab/arrows) dispatched without key codes; SVG icons not clickable; `type` on a `<select>` destroyed its options; select matched by value only; inner scroll containers ignored; shadow-DOM elements not resolvable; orphaned content scripts after an extension reload; layout-breaking highlight styles.
- Duplicated user message in history, unbounded context growth, model-list fetch without timeout, only 20 models reachable on setup, settings saving an old provider's model, `/v1` base URLs breaking self-hosted, chat timestamps overwritten, deleted chats reappearing, clipboard writes failing, inaccurate "encrypted" claim, external Google Fonts.

**Added** — OpenAI provider; optional key for self-hosted; per-provider keys; model search & test connection; enforced safety levels with "approve all"; `ask_user`; live steering; plan display; `read_page`, `wait_for`, `go_back`/`go_forward`/`reload`, `list_tabs`, `remember`; annotated screenshots with vision auto/on/off and fallback; stuck detection; native input mode; visual-effects, notifications and memory toggles; context-menu entries; keyboard shortcut; Markdown answers with stats; chat export & search; task import/export with stop-on-error; same-origin iframe support.

---

## License

**Source-available, not open source.** The code is public so you can read it, learn from it and use it — but it is licensed under the [PolyForm Strict License 1.0.0](LICENSE.md):

- ✅ Use it for **noncommercial** purposes: personal use, study, research, hobby projects, education, charities.
- ❌ **No redistribution** — don't re-upload, republish, repackage or sell it (including to extension stores).
- ❌ **No modified versions or derivative works.**
- ❌ No commercial use.

Want to do something the license doesn't allow (distribute, modify, commercial use)? Open an issue to ask for permission. Bug reports and suggestions are welcome.

---

<div align="center">
  <i>"The browser, reimagined as an autonomous workspace."</i>
</div>
