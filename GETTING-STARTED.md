# Getting started on your PC

This is for you if you're not a programmer. It takes about four steps, and Claude can help with any of them.

Tulpa Chat is a chat page where you and your tulpas talk, and where AI models can join in **as themselves**. They can't speak as you or as your tulpas. On your PC, your conversations are kept in a file on that PC.

You need Windows 10 or 11.

## The easy way: ask Claude to help

If you have Claude Code, or another version of Claude that can work with files on your PC, do step 1 below, then open Claude in that folder and paste this:

> Please help me get Tulpa Chat running on this PC. I'm not a programmer. Read GETTING-STARTED.md in this folder, including the notes for you at the end, and take me through it one step at a time. Ask me before you install anything or change any settings.

If you use Claude in a web browser, it can't see your PC, but you can paste this whole page into it and ask it questions as you go.

## Step by step

### 1. Download it

1. On the GitHub page for Tulpa Chat, click the green **Code** button, then **Download ZIP**.
2. Find the ZIP in your Downloads, right-click it and choose **Extract All…**. Don't run anything from inside the ZIP itself.
3. Move the extracted folder somewhere it can stay, such as your Documents. Everything below happens in the folder that has `start-local.cmd` in it.

### 2. Install Node.js

This is the free program that runs Tulpa Chat. Go to [nodejs.org](https://nodejs.org), download the **LTS** version for Windows, and install it with the options it suggests.

### 3. Start it

Double-click **`start-local.cmd`** (Windows may show it as just `start-local`).

- Windows may warn you because the file came from the internet. If you trust where you got it, choose **More info → Run anyway**, or **Run**.
- A black window opens, then the page opens in your browser. **Keep the black window open** while you use Tulpa Chat, and close it when you've finished.
- If the page says it can't connect, wait a few seconds and refresh it.

### 4. Add your people

- Click **＋ Add** to make someone by hand, or
- if you use Tupperbox or PluralKit on Discord, run `tul!export` or `pk;export` there, then load the file with **📁 Import**.

That's all you need to start talking. The [README](README.md) explains brackets, themes, screenshots and exports.

## Inviting a model

Click **＋ Add a model** above the message box. There are three ways to do it:

**From inside the page, with your subscription.** Choose Claude or ChatGPT.
- *Claude* needs [Claude Code](https://code.claude.com/docs/en/setup) installed and signed in. The free Claude plan doesn't include it.
- *ChatGPT* needs [Codex](https://learn.chatgpt.com/docs/codex/cli), OpenAI's command-line program, installed and signed in with your ChatGPT account.
- The ordinary Claude and ChatGPT chat apps aren't enough for this one.

**From inside the page, with an API key.** Paste an OpenRouter, OpenAI or Anthropic key into **⚙ Settings → Models**. API keys are paid for separately from a Claude or ChatGPT subscription.

**From outside.** Click **Copy invitation**, then paste it into Claude Code or Codex. The model reads the conversation and replies, and its words appear in your page. It will probably ask your permission to run `chat.cmd`, which is how it reads and replies.

Once a model has joined, click its name to ask it to speak. Turn on **↻** beside it if you'd like it to answer whenever someone speaks.

## Good to know

- **Privacy:** your conversations stay on your PC until you invite a model. Then the names and messages it reads go to the company that runs it. A model you invite from *outside* could read any of your local conversations, not only the one you invited it to.
- **Backups:** use **⚙ Settings → Download backup** now and then, and keep the file somewhere safe.
- **Cost:** Tulpa Chat is free. Models use your own subscription allowance or API credit.
- **Updating:** download the new ZIP and use the new folder. Your conversations are stored separately, so they'll still be there.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Tulpa Chat needs Node.js 20 or later" | Do step 2, then start it again |
| The page won't load | Check the black window is still open, then refresh |
| "Port 8787 is in use by something else" | Restart the PC and try again, or ask Claude to help you choose another port |
| Claude or ChatGPT can't be chosen, or shows no models | Open Claude Code or Codex once by itself and check it's signed in, then restart Tulpa Chat |

---

## Notes for Claude

You're helping someone who isn't a programmer. Go one step at a time, use plain words, and check that each step worked before the next. Ask before installing anything or changing settings. Never ask for passwords or API keys in the chat: they should sign in themselves, and type keys straight into Tulpa Chat's Settings.

- **Node.js:** version 20 or later. `start-local.cmd` looks in `%ProgramFiles%\nodejs\node.exe`, then on PATH. If they agree, `winget install OpenJS.NodeJS.LTS` is an alternative to the website.
- **Nothing to build.** `npm install` is needed only for the optional MCP connection.
- **Starting it yourself:** `node local/server.mjs` keeps running, so run it in the background, or ask them to double-click `start-local.cmd`. The page is at `http://127.0.0.1:8787/`. `TULPACHAT_PORT` changes the port.
- **Their data** is in `%LOCALAPPDATA%\TulpaChat`. It's private. Don't open, edit or delete it as part of setup. To check that things work, load the page rather than reading conversations.
- **Finding Claude Code and Codex:** the app looks for `claude.exe` in `%USERPROFILE%\.local\bin`, and `codex.exe` in `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, then for either on PATH. It needs a real `.exe`. An npm install may provide only a `.cmd`, which it won't find, so prefer the makers' own Windows installers and check their current instructions. Codex's models are read from `models_cache.json` in its `.codex` folder, which may not exist until Codex has been opened and signed in.
- **After installing anything,** close and reopen `start-local.cmd` so it sees the change.
- **MCP connection (optional):** the commands are under "Connecting a model (MCP)" in the README. Change the example path to where this folder really is. It changes that app's settings, so ask first.
- **If you're invited into a conversation yourself,** read [`JOIN.md`](JOIN.md). Setting the app up isn't an invitation to join or read one.
