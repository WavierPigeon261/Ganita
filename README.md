<div align="center">

<img src="docs/assets/icon.svg" width="88" height="88" alt="Ganita logo">

# Ganita

**Your AI maths tutor, docked at the edge of your Windows screen.**

[![Build & Release](https://github.com/WavierPigeon261/Ganita/actions/workflows/release.yml/badge.svg)](https://github.com/WavierPigeon261/Ganita/actions/workflows/release.yml)
[![CI](https://github.com/WavierPigeon261/Ganita/actions/workflows/ci.yml/badge.svg)](https://github.com/WavierPigeon261/Ganita/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/WavierPigeon261/Ganita?label=download&color=f2a93b&logo=windows&logoColor=white)](https://github.com/WavierPigeon261/Ganita/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-f2a93b.svg)](LICENSE)

[**Download for Windows**](https://github.com/WavierPigeon261/Ganita/releases/latest/download/GanitaApp-win-Setup.exe) ·
[Website](https://wavierpigeon261.github.io/Ganita/) ·
[Report a problem](https://github.com/WavierPigeon261/Ganita/issues)

<img src="docs/assets/chat-dark.png" width="330" alt="Ganita solving 2x² − 5x − 3 = 0 step by step">&nbsp;&nbsp;
<img src="docs/assets/welcome-light.png" width="330" alt="Ganita welcome screen in light mode">

</div>

Ganita (गणित, "mathematics") is a free, open-source AI maths tutor for Windows 10 and 11. It docks to the
side of your screen so your worksheet, PDF or browser stays in view, and walks you through problems step
by step instead of just handing over answers. It's built to stay quick and light, even on an old 4 GB laptop.

> **🔑 Bring your own key (BYOK).** Ganita doesn't run AI servers of its own. It connects you directly to
> an AI provider you choose, using your own API key. That's what keeps it free, with no account, no
> subscription and no middleman. A free Google Gemini key takes about a minute to get and is plenty for
> everyday studying ([see Install](#install)).

## Features

- **Friendly first start.** A one-minute welcome tour and guided key setup, replayable from Settings.
- **Docks beside your work.** Snaps to the left or right screen edge (other windows resize around it), or floats on top. Show or hide it with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd>.
- **Three ways to learn.** *Tutor* gives guided hints, *Solve* gives a full worked solution with a check, and *Quiz* sets practice problems and marks your answers. A level setting (beginner to university) tunes every explanation.
- **Beautiful maths.** Proper typesetting with KaTeX for `$…$`, `$$…$$`, `\(…\)` and `\[…\]`, rendered while the answer streams. Code blocks get a copy button.
- **Snap a problem.** Paste a screenshot or drop in a photo of a question. It's resized and compressed before sending.
- **Never stuck on "model overloaded".** Automatic failover across models and providers, with no model names to type and no settings to fix (details below).
- **Searchable history.** Chats are saved locally, grouped by day, tagged by topic, searchable instantly, and exportable to Markdown.
- **Quick actions** under every answer: *Explain simpler*, *Show another method*, *Similar practice problem*, *Check my working*.
- **Light and dark** themes that follow Windows, a fresh greeting each time, and keyboard shortcuts throughout.
- **Updates itself** from GitHub Releases, downloading only what changed.
- **Private.** No accounts, no telemetry. API keys are encrypted with Windows DPAPI.
- **Featherweight.** About 45 MB for Ganita itself, and just ~13 MB while it waits in the tray ([numbers below](#-lightweight-by-design)).

## ⚡ Lightweight by design

Ganita was built for an old Intel i3 laptop with 4 GB of RAM, so every part of it is tuned to stay out of
your computer's way. Measured with [`tools/measure-ram.ps1`](tools/measure-ram.ps1) on Windows 11:

| | Memory / size |
|---|---|
| Ganita app process, open and idle | **~45 MB** |
| Hidden in the tray (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd>) | **~13 MB** in RAM |
| Everything, including the Edge WebView2 display engine | ~140 MB |
| Installer download | 62 MB |
| A typical update | under 1 MB (only the changes are downloaded) |

How it stays small:

- **No Electron.** A native .NET 8 window hosts Windows' own WebView2 engine, so there's no bundled Chromium.
- **Sleeps when hidden.** The display engine is suspended and memory is handed back to Windows while Ganita sits in the tray.
- **Cheap rendering.** Streaming text is batched once per frame, only the newest message is redrawn, and maths is typeset once, when each equation is complete.
- **No heavy effects.** No blur, no big shadows, and animation only with GPU-friendly opacity and transforms.
- **Background work stays in the background.** Model lists, greetings and update checks never delay startup or your typing.

## Install

1. Download **[GanitaApp-win-Setup.exe](https://github.com/WavierPigeon261/Ganita/releases/latest/download/GanitaApp-win-Setup.exe)** and run it. It installs for your user only (no admin rights needed) and adds Start menu and desktop shortcuts.
   - Windows may show *"Windows protected your PC"* because the app isn't code-signed yet. Click **More info → Run anyway**. Every release is built from this source code by [GitHub Actions](.github/workflows/release.yml).
   - Windows 11 already includes the Microsoft Edge WebView2 Runtime. On Windows 10, Ganita links you to Microsoft's free download if it's missing.
2. Bring your key: get a free Google Gemini API key at <https://aistudio.google.com/apikey> (sign in with a Google account and click **Create API key**). Keys from OpenRouter, Groq, OpenAI and other OpenAI-compatible services work too.
3. Open **Settings → AI providers**, paste the key, press **Save**, then **Test connection**.

Prefer no installer? Download `GanitaApp-win-Portable.zip` from the same release, unzip it anywhere and run `Ganita.exe`. It updates itself too.

**System requirements:** Windows 10 or 11, 64-bit. Designed for and tested against a 4 GB RAM, Intel i3 laptop.

## Using Ganita

| Action | How |
|---|---|
| Show / hide | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd>, or click the tray icon |
| Dock right / left / float | Tray menu, the ⧉ button in the header, or Settings → Panel |
| Resize | Drag the panel's inner edge (remembered, minimum 320 px) |
| Send / new line | <kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd> |
| New chat / search | <kbd>Ctrl</kbd>+<kbd>N</kbd> / <kbd>Ctrl</kbd>+<kbd>K</kbd> |
| Stop an answer | <kbd>Esc</kbd> or the ■ button |
| Attach a problem image | Paste (<kbd>Ctrl</kbd>+<kbd>V</kbd>), drag and drop, or click 📎 |
| Switch mode | Tutor / Solve / Quiz menu in the header |
| Rename, set topic, export, delete | The **⋯** menu in the header |

### AI providers

Ganita has two built-in adapters:

- **Google Gemini** (primary). Streams via `streamGenerateContent` with the key in the `x-goog-api-key` header.
- **Any OpenAI-compatible API**: OpenRouter (suggested backup), Groq, OpenAI and similar services. Add one in Settings with just a name, a base URL and a key; no code changes needed.

Model lists are fetched from each provider on start and every 24 hours (Gemini `ListModels`, filtered to
text models that support `generateContent`; OpenAI-compatible `GET /models`). Retired models disappear and
new ones appear automatically. You can reorder or disable models in Settings, but the defaults work as they are.

### How failover works

Ganita builds an ordered chain: all enabled Gemini models (flash-lite → flash → newer/stronger), then each
backup provider's models. It starts from the last model that worked.

| What happens | What Ganita does |
|---|---|
| 503 / 500 / "overloaded" / timeout | Retries the same model 3× (1 s, 2 s, 4 s + jitter), then moves on |
| 429 / quota / rate limit | No retry. Honours `Retry-After`, puts the model on a cooldown (2 min, growing), moves on |
| 404 / model not found | Drops the model for the session and refreshes the list in the background |
| Invalid / missing key, out of credit | Skips that provider and shows one clear message saying which key to fix |
| Safety block | Shows the reason, tries one other model once, then stops |
| Connection drops mid-answer | Keeps the partial answer; the next model continues from where it stopped |
| You're offline | Queues the message ("Waiting for connection") and sends it when you're back online |

The full conversation is resent whenever the model changes. A small "answered by &lt;model&gt;" label sits
under each answer, and you only see an error if every option has failed (with a Retry button and a short
summary per provider).

### Privacy

- No telemetry, no accounts, no analytics.
- Chats, settings and history live in a local SQLite database in `%LOCALAPPDATA%\Ganita`.
- API keys are encrypted with Windows DPAPI. In the desktop app, the web UI never sees them: requests go through the native host, which adds the key and only talks to that provider's configured base URL.
- Network traffic: your messages go to the AI providers you configure, and once a day Ganita asks GitHub whether a new version exists (turn this off in Settings → Updates).

## Building from source

**Requirements:** Windows 10/11, the [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) or newer, and
Node.js 18+ (for the tests). Visual Studio is not required.

```powershell
winget install Microsoft.DotNet.SDK.8
git clone https://github.com/WavierPigeon261/Ganita.git
cd Ganita
dotnet run --project src\Ganita\Ganita.csproj
```

Portable, self-contained folder in `dist\Ganita` (ReadyToRun, trimmed, no .NET install needed on the target PC):

```powershell
powershell -ExecutionPolicy Bypass -File tools\build.ps1
```

Installer, portable zip and update packages in `releases\` (needs the Velopack CLI):

```powershell
dotnet tool install -g vpk
powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 1.2.0
```

### Tests

```powershell
# Unit tests: failover (503, 429, 404, bad key, mid-stream failure, offline, safety, …) and greetings
node --test tests/js/failover.test.js tests/js/greetings.test.js

# End-to-end test of the real desktop app (SQLite, search, DPAPI keys, proxy guard, offline welcome)
dotnet build src\Ganita\Ganita.csproj -c Debug
node tests/desktop/smoke.mjs
```

Measure the memory of a running Ganita (host + WebView2 processes):

```powershell
powershell -ExecutionPolicy Bypass -File tools\measure-ram.ps1
```

### The web version

`mathpanel/` is the same UI as a standalone web page (the desktop app ships this folder). Run
`node tools/serve.js` and open <http://127.0.0.1:5173>. It uses the same failover module, but keeps chats
and keys in the browser's localStorage, so it's meant for development rather than shared computers.

### How releases are built

Every release is built from this repository on GitHub's servers by the
[Build & Release workflow](.github/workflows/release.yml), which runs the tests and packages the app with
[Velopack](https://velopack.io). Installed copies of Ganita update themselves from those releases.

## Project layout

```
mathpanel/              Web UI shared by the desktop app and the web version
  index.html, style.css
  js/providers.js       Gemini + OpenAI-compatible adapters, SSE parser, model filtering
  js/failover.js        Router: retries, cooldowns, continuation, offline, error summaries
  js/greetings.js       Welcome greeting + starter chip selection, AI-greeting validation
  js/host.js            Desktop bridge (WebView2 messages) or web fallback (fetch + localStorage)
  js/app.js             Chat UI · js/settings.js Settings · js/render.js Markdown + KaTeX
  data/                 Greeting and starter-question pools
  lib/                  KaTeX and marked, bundled for offline use
src/Ganita/             .NET 8 WPF shell
  Native/               AppBar docking, tray icon, Win32 interop
  Services/             SQLite (WAL + FTS5), DPAPI key store, AI proxy, updater
tests/js/               node:test unit tests
tests/desktop/          End-to-end test of the desktop app
tools/                  build, release, RAM measurement, dev server, icon generator
docs/                   Website (GitHub Pages)
.github/workflows/      CI and Build & Release
```

## Tech stack

.NET 8 WPF hosting Microsoft Edge WebView2 (no Electron) · plain HTML, CSS and JavaScript ·
[KaTeX](https://katex.org) · [marked](https://marked.js.org) · SQLite via Microsoft.Data.Sqlite (WAL, FTS5) ·
Windows DPAPI · [Velopack](https://velopack.io) for installs and updates.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/WavierPigeon261/Ganita/issues). For code
changes, please open a pull request and make sure `node --test tests/js/*.test.js` passes. Ganita targets
low-end hardware, so keep memory and CPU use in mind (no heavy animation, no blur, transforms and opacity only).

## ⭐ Support Ganita

If Ganita helps you (or someone you know) get unstuck on a maths problem, please **star this repository**.
It's free, and it helps other students discover Ganita.

## License

[MIT](LICENSE) © 2026 Sourabh Shet. KaTeX and marked are MIT licensed.
