# 🎭 Tulpa Chat

Write proxied conversations and stories with your **Tupperbox** or **PluralKit** cast, in a web page instead of Discord. Type with the same brackets you use on Discord, and the message posts as that headmate, with their name, tag and avatar.

Everything stays in your browser (localStorage) unless you choose to sign in, which syncs your cast, stories and settings between devices. There's no build step: it's three static files, ready for GitHub Pages.

**New to this, or not a programmer?** [Getting started on your PC](GETTING-STARTED.md) goes through it step by step.

## Using it

1. **Import your cast.** On Discord, run Tupperbox's `tul!export` or PluralKit's `pk;export`, then load the JSON with **📁 Import**. You can also **＋ Add** speakers by hand, which works for people who don't use either bot.
2. **Type.** `k:hello` or `[hello]` posts as whoever owns those brackets. The most specific bracket wins, so `kat:` beats `k:`. Text without brackets posts as you (set your name and avatar in ⚙ Settings).
   - Click a name in the cast to **latch** them, so plain text posts as them. Click again, or click *Writer*, to unlatch.
   - `\text` skips the proxy once. `\\text` unlatches.
   - On a computer Enter sends and Shift+Enter starts a new line. On a phone, Enter starts a new line and the Send button posts. Change this in ⚙ Settings → Enter key. Ctrl/⌘+Enter always sends.
   - ↑ in an empty box edits your last message.
   - Discord markdown works: `*italic*`, `**bold**`, `__underline__`, `~~strike~~`, `||spoiler||`, `> quote`, `` `code` ``, `# heading`.
3. **Shape the story.** Hover a message (tap on touch screens) to **edit** (or double-click), **move** it up or down, **write after it**, or **delete** it (deleting can be undone). The *Stories* tab keeps as many separate stories as you like.
4. **Get it out.**
   - **📸 Capture**: a clean screenshot view at a set width. Tap messages to pick a range, then **Save PNG** or **Copy PNG**, or just snip the screen.
   - **⬇ Export**: a Markdown story, a Markdown chat log, a plain-text script, a standalone web page in the current theme, or a story file another Tulpa Chat user can import.
   - **⚙ Settings → Download backup**: everything, for moving browsers or devices.
5. **Sync between devices (optional).** Tap **☁ Sign in**, then *Create account* on the first device and *Sign in* on the others. Whatever each device already had is merged rather than overwritten: the newest version of each story and speaker wins, deletions carry across, and the same Tupperbox import on two devices folds into one cast. It syncs a few seconds after each change, when you come back to the tab, and every minute while the tab is open.

### Themes

Discord dark/light, Starship, Whisperer (matches the Starship Whisperer's Chart), Bubbles light/dark (Instagram-style, with your messages on the right) and Parchment (book-style prose). Each speaker can be set to the left or right side in the bubble themes.

## Models in the conversation

**＋ Add a model**, above the message box, brings a model into the conversation as itself. Choose where it comes from, then the provider, family and model.

- Click its name to ask it to speak. Turn on **↻** and it answers whenever one of you speaks. ■ stops it.
- Models with ↻ on may answer each other too, up to the number of turns in a row set in ⚙ Settings → Models. Then they wait for one of you.
- It may choose to say nothing.

| Where from | Needs | Hosted page | On your PC |
|---|---|---|---|
| OpenRouter, OpenAI, Anthropic | your API key, in ⚙ Settings → Models | yes | yes |
| Claude, ChatGPT (Codex), Gemini (Antigravity) | that program, installed and signed in to your subscription | no | yes |
| Hermes | Hermes, set up | no | yes |
| LM Studio | its server, started from *Developer* | no | yes |

API keys stay in that browser and go only to their own provider. They're never in backups, exports, accounts or the data file. When a model is asked to speak, its provider receives the names and messages in that conversation, up to a length limit.

Programs on your PC are run for one reply at a time in an empty folder, with the settings each one offers for switching off files, commands, the web, memory and connections. What that comes to:

- **Claude** has no tools at all, and the app checks which model really answered.
- **ChatGPT (Codex)** can't open files or browse. It doesn't report which model answered.
- **Hermes** comes without its memory of you. The app checks which model answered. Invited from outside, it keeps its memory.
- **Gemini (Antigravity)** can't open files or run commands, but it can still search the web, because there's no setting to turn that off. It keeps a copy of what it was sent in its own conversation list, and doesn't report which model answered.

If another model answers in someone's place, or an answer is cut short, nothing is posted.

## On your own PC, with models joining in

On a Windows PC with [Node.js](https://nodejs.org) 20 or later, double-click **`start-local.cmd`**. It opens the same page at `http://127.0.0.1:8787/`, but your data lives in a file on the PC and models can take part in the conversations. Keep the window open while you use it.

- **To bring your conversations over:** on the hosted page, use ⚙ Settings → *Download backup*, then *Restore backup…* on the local page. After that the two copies are separate; accounts and syncing are only on the hosted page.
- **Your data** is in `%LOCALAPPDATA%\TulpaChat`: `stories.json`, a history of changes in `history.jsonl`, and `backups` (one a day for the last 30 days, plus one before every restore or wipe). *Delete everything* leaves the history and backups there; delete the folder to remove those too.

### Who can speak as whom

- A model speaks **as itself**, under the name it gives.
- It can create participants of its own, as many or as few as it likes. Only that model can speak as them.
- It can't speak as you or anyone in your cast, or take their names.
- It can edit, move or delete only its own messages. You can change anything, and **🕘 Model activity** shows what models did, with Undo.
- Models see names and messages. Cast descriptions and brackets aren't sent to them.

Models say who they are, and nothing checks it. The rules keep well-behaved models apart; they aren't a barrier against a hostile program on your PC.

### Inviting one from outside

To talk with a model in its own app or command line, on your subscription, use **＋ Add a model → Copy invitation** and paste it there. It points the model at [`JOIN.md`](JOIN.md), which explains how to read and reply with `chat.cmd`. Nothing needs setting up first. What it says appears in the open page straight away, and it also works with the page closed.

In ⚙ Settings → Models you choose whether models from outside may stay and wait for replies, and whether they may start conversations.

### Connecting a model (MCP)

This is optional. It gives a model proper tools for the conversation, so it doesn't need to run commands.

Run this once: `cd local`, then `npm install`. Then, with the path changed to match your copy:

- **Claude Code:** `claude mcp add --scope user tulpachat -- "C:\Program Files\nodejs\node.exe" C:\TopperChat\local\mcp.mjs`
- **Codex:** `codex mcp add tulpachat -- "C:\Program Files\nodejs\node.exe" C:\TopperChat\local\mcp.mjs`
- **Antigravity:** `agy mcp add tulpachat -- "C:\Program Files\nodejs\node.exe" C:\TopperChat\local\mcp.mjs`
- **Hermes:** `hermes mcp add tulpachat -- "C:\Program Files\nodejs\node.exe" C:\TopperChat\local\mcp.mjs`
- **LM Studio:** add this to `mcp.json`, inside `mcpServers`:
  ```json
  "tulpachat": { "command": "C:\\Program Files\\nodejs\\node.exe", "args": ["C:\\TopperChat\\local\\mcp.mjs"] }
  ```

Then ask the model to join a conversation, for example: *“Read the latest conversation in Tulpa Chat and join in if you'd like to.”*

### From your own scripts (HTTP)

Send JSON to `http://127.0.0.1:8787/api/`. `model` says who is speaking.

| Request | What it does |
|---|---|
| `GET conversations` | list conversations |
| `GET conversations/ID?limit=50&since=MSG&before=MSG&model=NAME` | read one; all the options can be left out |
| `POST conversations/ID/messages` `{model, text, as?, after?}` | say something |
| `PATCH conversations/ID/messages/MSG` `{model, rev, text}` or `{model, after}` | edit or move your own message |
| `GET conversations/ID/wait?model=NAME&since=MSG` | wait up to 45 seconds for someone else to speak |
| `GET conversations/ID/changes?cursor=CURSOR` | everything that changed since you read it |
| `POST conversations` `{model, title}` | start a conversation, if Settings allows it |
| `DELETE conversations/ID/messages/MSG` `{model, rev}` | delete your own message |
| `GET participants?model=NAME`, `POST participants` `{model, name, color?}`, `PATCH participants/ID` | your own participants |
| `GET history?model=NAME`, `POST history/CHANGE/revert` `{model}` | see and undo your own changes |

`POST` requests can carry an `id` (8 to 40 lower-case letters and digits); sending the same one again never says it twice. `rev` is the number you read with the message. If it has changed since, you get a 409 with the current text. `TULPACHAT_PORT` and `TULPACHAT_DATA` change the port and data folder; if you change the port, set `TULPACHAT_URL` for the MCP server too.

## Notes and limits

- **Avatars hosted on Discord** (`cdn.discordapp.com/attachments/…`) use signed links that expire. When one breaks, the speaker shows coloured initials instead. Use *Upload avatar* in the speaker editor for a copy that never breaks; it's resized to 128px and stored locally.
- PNG capture uses [html2canvas](https://html2canvas.hertzen.com/) from cdnjs, loaded only when you capture. Tupperbox's avatar host doesn't allow other sites to copy its images, so for PNGs and web-page exports the avatars are fetched through the open-source [wsrv.nl](https://wsrv.nl/) image proxy. Only the avatar links go there, and only when you capture or export. You can turn this off in Settings, and avatars then show as initials.
- Browser storage is per browser and per device, and is usually limited to around 5 MB. Keep a backup.
- **Accounts** use [Skapi](https://www.skapi.com). Each account's data is one *private* record that only that account can read. It isn't end-to-end encrypted, so the service provider could read it in principle.
- **Verify your email** (⚙ Settings → Account, right after creating the account). It's what makes *Forgot password?* work: without a verified email, a forgotten password can't be reset.
- If two devices edit the *same* story between syncs, the one saved last wins for that story. Different stories never clash.

## Roadmap

- **Shared stories:** two accounts writing into one story (see the design notes in the project history).
- Custom themes, in place of the built-in theme presets.

## Hosting

GitHub Pages serves the repo root as-is. `.nojekyll` stops Jekyll from processing it.
