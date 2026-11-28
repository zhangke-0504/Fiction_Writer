# Fiction Writer

[简体中文](README.zh-CN.md) · English

Fiction Writer is a local Markdown editor for writing novels on Windows. You can write offline without setting up an AI model.

## Features

- **Novel library:** Manage multiple novels and organize characters, objects, scenes, foreshadowing notes, and outlines.
- **Chapter editor:** Write in Markdown one chapter at a time. Your manuscript is saved as local files.
- **Optional AI writing assistant (Harness):** Discuss plot ideas, organize story details, or draft chapters and entire novels. Each novel has its own sessions and memory.

## Quick Start (Windows)

If you are upgrading an existing checkout, complete the migration before the first launch. [Local data and migration](#local-data-and-migration)

Install Node.js 24, then run these commands from the project directory:

```powershell
npm ci
npm run dev
```

This builds and launches the Electron desktop app. No separate web server is needed.

Writer defaults to English. Choose your interface language in **Settings** → **Language**. The change takes effect immediately and Writer remembers your choice.

In **Library**, click **New Novel**, fill in **Novel title** and **Summary**, then click **Create Novel**. Open the novel’s **…** menu and select **Edit**. In **Chapters**, click **+** (**New Chapter**), fill in **Chapter title**, and click **Create**. Press `Ctrl+S` to save your writing.

**Want to try the AI assistant?** Go to **Settings** → **Model Configuration** → **New Profile**. Choose a provider preset or **Custom Profile**, then fill in **Name**, **Model ID**, **API Key**, and **API base URL** as needed. Writer appends the endpoint path, such as `/chat/completions`, to the base URL. Click **Save Profile**, open a novel’s workspace, and press `Ctrl+Alt+I` to open Harness. Try asking, “Draft chapter one from the outline.”

## Local data and migration

Source builds store novels in `data/library/` and session history in `data/state/sessions/` under the project root. Copy the entire `data/` directory to back up both, including book memory. Model profiles, credentials, interface preferences and diagnostic logs live in Electron's user data directory, typically `%APPDATA%\fiction-writer` on Windows.

If you are upgrading an existing checkout, close Fiction Writer and run `npm run migrate:data` after `npm ci` and before the first normal launch. The command copies the old `Fiction_Writer/library` in Windows Documents and `sessions/` in Electron's user data directory, checks both copies, and puts them into `data/`. The original folders are retained. If `data/` already exists, the command reports the conflict and preserves both locations. To return to the old version, first back up any newer work under `data/`, then open the original folders with that version.

The Windows installation layout uses the same `data/` paths beside the installed EXE. When creating the installer, allow users to select a directory they can write to and exclude `data/` and `.data-migration/` from the distributable. Both directories are ignored by Git.

See [AGENTS.md](AGENTS.md) for development and contribution guidelines.

## Acknowledgments

Thanks to the maintainers and contributors of these open-source projects:

- [Pi](https://github.com/earendil-works/pi): The Harness agent loop uses the Pi SDK. We also took cues from how Pi summarizes older context while keeping recent messages and skips truncated tool calls.
- [OpenCode](https://github.com/anomalyco/opencode): Its separation of run state from events informed the early Harness design.
- [Hermes Agent](https://github.com/NousResearch/hermes-agent): Its use of memory size limits and atomic writes informed how we store book-scoped memory.
- [OpenClaw](https://github.com/openclaw/openclaw): Its separation of candidate evidence from established long-term memory informed book-scoped memory. Its distinction between bounded continuation and resending the same request also informed output-limit recovery.
- [OpenAI Codex](https://github.com/openai/codex): Harness took cues from how Codex distinguishes incomplete model responses from transport retries, budgets tool results separately, and waits for delegated tasks when needed.
- [CC Switch](https://github.com/farion1231/cc-switch): Its provider grouping and two-step flow informed how we add model profiles: choose a preset or the custom option, then fill in the settings.
- Writer’s Markdown split view, synchronized scrolling, and sidebar resizing draw on [VS Code](https://github.com/microsoft/vscode).
