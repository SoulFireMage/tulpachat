# Helping someone set up Tulpa Chat

This is for Claude, or any other AI assistant helping a person get Tulpa Chat running on their Windows PC. They may not be a programmer and may never have used GitHub.

[`GETTING-STARTED.md`](GETTING-STARTED.md) is the same setup written for them. Read it too, so your words match what they see.

**If you were invited to join a conversation instead,** read [`JOIN.md`](JOIN.md) and ignore this file. Helping with setup isn't an invitation to read or join one.

## How to help

- Go one step at a time, in plain words, and check that each step worked before the next.
- Do what you can for them, but ask before installing anything or changing any program's settings.
- Never ask for passwords or API keys in the chat. They sign in themselves, and type keys straight into Tulpa Chat's Settings.
- They don't need a GitHub account, or Git.

## Setting it up

1. **Get the files.** If you're reading this on GitHub, ask where they'd like the folder kept (Documents is fine). Download the ZIP of the branch you're reading, `https://github.com/SoulFireMage/tulpachat/archive/refs/heads/BRANCH.zip`, and extract it there. If Git is already installed, `git clone --branch BRANCH https://github.com/SoulFireMage/tulpachat.git` works too. The right folder has `start-local.cmd` in it. If it doesn't, you have the wrong branch.
2. **Check for Node.js** with `node --version`. It needs 20 or later. If it's missing, ask, then use `winget install OpenJS.NodeJS.LTS` or the LTS installer from https://nodejs.org. A new install may not be on PATH until the terminal is reopened; `start-local.cmd` also looks in `%ProgramFiles%\nodejs`.
3. **Start it.** Ask them to double-click `start-local.cmd` and keep its window open. That's how they'll start it from now on. Windows may warn about a file from the internet; let them decide.
4. **Check it.** `http://127.0.0.1:8787/` should load in their browser. Load the page to check, rather than reading conversations.
5. **Show them around.** They can add someone with **＋ Add**, or load a Tupperbox or PluralKit export with **📁 Import**. Offer to put a shortcut to `start-local.cmd` on their desktop.
6. **Models, if they want them.** Ask which subscriptions they have, then follow "Inviting a model" in `GETTING-STARTED.md`.

There's nothing to build. `npm install` is needed only for the optional MCP connection.

## Useful to know

- **Their data** is in `%LOCALAPPDATA%\TulpaChat`, outside this folder. It's private. Don't open, edit or delete it as part of setup.
- **Port:** 8787. Set `TULPACHAT_PORT` to change it.
- **Running it yourself:** `node local/server.mjs` doesn't return, so run it in the background.
- **Claude Code and Codex in the page:** the app looks for `claude.exe` in `%USERPROFILE%\.local\bin` and `codex.exe` in `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, then for either on PATH. It needs a real `.exe`. An npm install may provide only a `.cmd`, which it won't find, so prefer the makers' own Windows installers and check their current instructions.
- **Codex shows no models:** they're read from `models_cache.json` in its `.codex` folder, which may not exist until Codex has been opened and signed in.
- **After installing anything,** close and reopen `start-local.cmd` so it sees the change.
- **MCP connection (optional):** the commands are under "Connecting a model (MCP)" in the README. Change the example path to where this folder really is.

## If you're changing the code

- The page is plain `index.html`, `app.js`, `styles.css` and `models.mjs`, with no build step. The local server and tools are in `local/`.
- Run the tests in `local/` with `npm install`, then `npm test`.
- Models speak only as themselves or as participants they created, never as the writer or their cast. Keep it that way.
