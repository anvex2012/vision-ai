# Vision AI

Created by **anvex2012**

See what AI coding agents do on your computer, in real time, and approve or deny risky actions before they happen. Vision AI runs on macOS, Windows and Linux. It works locally and sends no data anywhere, apart from DNS lookups to name the servers agents connect to.

The interface is currently in Italian.

> **Status:** tested on macOS. The Windows and Linux packages build correctly but have not been run on real machines yet. Live blocking has been verified with Claude Code; Codex, Copilot and Cursor have only been tested with simulated requests.

## Features

- **Activity:** commands, files read, changed or deleted, their results, and why each action was allowed or denied
- **Processes:** everything an agent is running, with a button to stop the whole process tree
- **Folders and permissions:** where agents work, and what they can and cannot access
- **Protection:** three modes, from asking about everything to never asking. The consent window has **Nega** (Deny) and **Acconsenti** (Allow). No answer within 2 minutes means deny
- **Log:** everything that happens in the terminal, live: commands with their results, every process with its exit code, and connections. Includes your own terminal windows. Download the last 24 hours, 7 days or everything, as text or JSON
- **Terminal command:** `vision` shows the same data in your terminal, with a full-screen view and commands for scripts
- **Network:** which servers agents and their programs connect to, with a notification for unknown ones
- **Disk check:** spots files that disappear without any command declaring it

## Install

Download the package for your system from [Releases](https://github.com/anvex2012/vision-ai/releases/latest):

| System | File |
|---|---|
| macOS | `.dmg` (Apple Silicon or Intel) |
| Windows | `.exe` |
| Linux | `.deb` or `.tar.gz` |

Packages are not signed with a developer certificate, so macOS and Windows may warn you or block the first launch.

Protection is off by default. Turn it on with **Attiva protezione** on the first screen. In Codex, you must also approve the hook with `/hooks`.

## Modes

Choose a mode on the first screen, under **Protezione**, or from the menu bar icon.

| Mode | What happens |
|---|---|
| **Manuale** (Manual) | Every agent action waits for your consent, including reads and internet access |
| **Automatica** (Automatic) | Safe actions go through. Risky actions and unknown servers need your consent |
| **Accesso completo** (Full access) | Vision AI never asks, but records everything. The agent's own prompts still apply |

Switching to a less strict mode, or adding a known server, needs your confirmation. Settings from version 3.0.0 are kept: "risky actions only" becomes Automatic, the two stricter levels become Manual.

## Terminal command

On macOS and Linux, click **Installa vision** at the top right of the app window. From then on, the same button opens `vision` in a new terminal window. You can also type `vision` yourself, and remove it under **Protezione**, then **Comando per il terminale**. Installing adds a link named `vision` in a folder your terminal already searches, and never replaces an existing command. If Vision AI is closed, `vision` starts it in the background.

| Command | What it does |
|---|---|
| `vision` | Opens the full-screen view: overview, live log, processes and protection |
| `vision stato` | Protection, today's activity and running agents |
| `vision log [words]` | Latest log entries. `-f` follows live, `-n` sets how many, `--completo` prints full results |
| `vision processi`, `vision rete` | Programs started by agents, and the servers they connect to |
| `vision modalita [name]` | Shows or changes the mode: `manuale`, `automatica`, `completo` |
| `vision protezione [agent] [accendi\|spegni]` | Shows or changes which agents are protected |
| `vision scarica [file]` | Saves the log of the last 7 days. `--giorni 30`, `--tutto` and `--json` are available |
| `vision aiuto` | All commands and options |

In the full-screen view, scroll with the arrow keys, the trackpad or the mouse wheel. The log goes back to its first entry: press `-` and `+` to move by day, or click a day or an hour under **Cronologia** when the window is at least 150 columns wide. Press `?` for all keys. To select text, hold `fn` in Apple Terminal, `alt` in iTerm2 or `shift` in most other terminals.

`vision stato`, `vision log` and `vision processi` accept `--json` for use in scripts.

You cannot approve actions or reduce protection from the terminal alone: an agent could do that too. The consent window in the app always has the last word.

## How protection works

Vision AI adds a hook to each agent's settings. The agent runs it before every action, and it asks the app when an action needs your consent. If the app is closed, the hook starts it. If anything fails, the action is denied.

| Agent | File changed |
|---|---|
| Claude Code | `~/.claude/settings.json` |
| Codex | `~/.codex/hooks.json` |
| Copilot | `~/.copilot/hooks/vision-ai.json` |
| Cursor | `~/.cursor/hooks.json` |

An existing file is backed up once with the extension `.prima-di-vision-ai`. Vision AI keeps its own data in `~/.vision-ai`.

**Turn protection off and remove the `vision` command before you uninstall the app or delete `~/.vision-ai`.** Otherwise the hooks stay in place and can block your agents.

## Development

Requires Node.js 22.12 or later. Native parts are compiled with Xcode Command Line Tools on macOS, a C++ compiler on Linux, or [Zig](https://ziglang.org) (`pip install ziglang`) on Windows.

```sh
npm install
npx install-electron
npm start                              # build and run
npm run build:native && npm test       # tests
npm run package                        # package for this system
npm run package:all                    # all systems, from a Mac with Zig
```

| Folder | Language | Purpose |
|---|---|---|
| `app/` | JavaScript (Electron) | Windows, tray icon, notifications |
| `ui/` | React | Interface and consent window |
| `core/` | JavaScript | Agent logs, command analysis, rules, hook |
| `core/python/` | Python | Inspects Python scripts without running them |
| `native/*.cpp` | C++ | Watches and stops processes |
| `native/signal.S` | Assembly | Signals a whole process tree quickly on macOS and Linux |

## Limitations

- Vision AI is a safety aid, not a sandbox. Obfuscated code and compiled programs can escape the analysis.
- Once you allow a script, what it does next is not blocked. You can still stop its process.
- Modes apply to AI agents only, not to Finder or other apps.
- In Full access an agent can also change Vision AI's own files.
- For commands you type yourself, the Log shows the programs that start, not their output. Commands built into the shell, such as `cd`, do not appear.
- Process and connection history is kept for 30 days, up to 300 MB. Full command output is read from the agents' own logs, so it is lost if an agent deletes them.
- A connection opened from inside a program is recorded but not blocked in advance. Very short ones can be missed, especially on Windows and Linux, where they are checked every 2 seconds.
- Server names are worked out from the address using your system's DNS, so they can be wrong or missing.
- In Automatic, deletions inside system temporary folders do not ask for consent.
- File reads made inside a script are not visible.
- The disk check works only while the app is open, and skips folders such as `node_modules` and `.git`.
- On Windows and Linux, processes that last less than about 80 ms can be missed. Exit codes are recorded only on macOS. Windows does not show open files.
- On Linux with Wayland, the consent window may not stay above other windows.
- Recognized secrets are redacted, but not every secret is guaranteed to be caught.
- AI tools used in a browser are not covered.

## License

[MIT](LICENSE) © 2026 anvex2012
