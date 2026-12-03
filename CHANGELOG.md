# Changelog

All notable changes to Ganita are listed here. Versions follow [Semantic Versioning](https://semver.org).

## [1.1.0] – 2026-12-03

### Added
- **Welcome tour for new users.** The first time Ganita opens, a short tour shows how to open it, ask
  questions (including photos of problems), use the Tutor / Solve / Quiz modes, and find old chats.
  Skip it any time, or replay it later from **Settings → Help → Show the Ganita tour**.
- **Guided API key setup.** After the tour, Ganita explains bring-your-own-key, links to Google AI Studio,
  and checks that your free Gemini key works before you start. You can also choose another provider or
  add a key later.
- **"About you" step.** Optionally tell Ganita your first name and maths level, so greetings and
  explanations fit you from the very first question.

## [1.0.1] – 2026-12-03

### Fixed
- **Black panel after re-opening from the tray.** Hiding Ganita and then clicking its tray icon could show
  the docked panel as a solid black rectangle. Windows reports one tray click as several notifications;
  Ganita reacted to two of them, so a single click showed the panel and immediately started hiding it
  again, and the two steps interleaved. Each click now toggles exactly once, and show/hide can no longer
  overlap. (If you are on 1.0.0 and see the black panel, press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd>
  twice. 1.0.1 installs itself automatically.)
- **Tray menu opening twice.** A right-click on the tray icon could open the menu a second time right after
  you closed it.
- **Hidden panel reappearing.** Background events (display or DPI changes, Explorer restarting, finishing a
  resize) could re-dock and re-show the panel after you had hidden it.
- Double toggles from very quick repeated clicks or hotkey presses are ignored.

### Added
- Automated show/hide regression test (`tests/desktop/show-hide.mjs`) that checks real screen pixels after
  hiding and re-showing the panel by button, hotkey, second launch and real tray clicks.

## [1.0.0] – 2026-12-03

First public release.

- Side panel that docks to the left or right screen edge (Windows AppBar) or floats on top; tray icon and
  <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd> hotkey.
- Streaming chat with KaTeX maths, Tutor / Solve / Quiz modes, quick actions and image input.
- Google Gemini plus any OpenAI-compatible provider, with automatic failover and self-updating model lists.
- Local SQLite history with full-text search, Markdown export and topic tags.
- DPAPI-encrypted API keys, no telemetry.
- Automatic updates from GitHub Releases (Velopack).

[1.1.0]: https://github.com/WavierPigeon261/Ganita/releases/tag/v1.1.0
[1.0.1]: https://github.com/WavierPigeon261/Ganita/releases/tag/v1.0.1
[1.0.0]: https://github.com/WavierPigeon261/Ganita/releases/tag/v1.0.0
