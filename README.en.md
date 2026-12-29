![Fiction Writer brand illustration](docs/assets/fiction-writer-brand.png)

[简体中文](README.md) · English

Fiction Writer is an AI Harness writing tool designed for authors of Chinese-language novels.

## Features

- **Local library:** Organize chapters, outlines, characters, items, scenes, and foreshadowing by novel.
- **Markdown editor:** Write offline with autosave and side-by-side preview. No AI model required.
- **AI writing assistant (Harness):** Plan plots, draft chapters or entire novels, and resume saved work.
- **Book-specific memory:** Each novel keeps its own chats, story details, and writing preferences.
- **Parallel research:** Subagents consult your manuscript and the web, cite sources, and flag open questions.
- **Custom writing guides:** Edit and enable the five prose guides and the outline template individually.
- **Suggestions and review:** Accept inline suggestions with `Tab` and keep or undo individual AI edits.
- **Revision tools:** Check story continuity, polish prose, and see AI detection estimates by chapter.
- **Import and export:** Use TXT for chapter text or ZIP to include the outline and story notes.

## Install on Windows x64

Open `Fiction-Writer-Setup-V1.0.7-x64.exe` and choose a writable installation root, for example `D:\FictionWriter`. Writer is installed under `app\` and starts from the desktop or Start menu shortcut. You do not need Node.js or a local web server.

Writer stores novels, sessions, diagnostics, and model profiles in the sibling `data\` directory. Each root has its own `data\state\profiles.json`, which also contains encrypted API keys. Do not share or commit that file. Language and theme preferences still use Electron's user data directory. To upgrade, close Writer and run the new installer; it keeps the current root. Uninstalling leaves `data\` intact. Select the same root when reinstalling to reuse it.

## Run from source

Install Node.js 24, then run these commands from the project directory:

```powershell
npm ci
npm run dev
```

This builds and launches the Electron desktop app. No separate web server is needed. Source runs use the checkout's own `data/`.

Maintainers can build and check the [Windows installer](docs/windows-release.md) from a clean checkout.

To see how the editor and Harness work, or to add your own tools and skills, read the [technical guide (Simplified Chinese)](docs/architecture.md).

See [AGENTS.md](AGENTS.md) for development and contribution guidelines.

## Quick Start

https://github.com/user-attachments/assets/70d46307-ff01-495a-a059-740134504a61

## Acknowledgments

Thanks to the maintainers and contributors of the projects Fiction Writer uses or draws inspiration from:

- [Pi](https://github.com/earendil-works/pi): The Harness agent loop uses the Pi SDK. We also took cues from how Pi summarizes older context while keeping recent messages and skips truncated tool calls.
- [OpenCode](https://github.com/anomalyco/opencode): Its separation of run state from events informed the early Harness design.
- [Hermes Agent](https://github.com/NousResearch/hermes-agent): Its use of memory size limits and atomic writes informed how we store book-scoped memory.
- [OpenClaw](https://github.com/openclaw/openclaw): Its separation of candidate evidence from established long-term memory informed book-scoped memory. Its distinction between bounded continuation and resending the same request also informed output-limit recovery.
- [OpenAI Codex](https://github.com/openai/codex): Harness took cues from how Codex distinguishes incomplete model responses from transport retries, budgets tool results separately, and waits for delegated tasks when needed.
- [CC Switch](https://github.com/farion1231/cc-switch): Its vendor presets, activation, and model catalog informed our model settings. The reused vendor icons are bundled with Writer; see the [credits and license](public/cc-switch-vendor-logos-license.txt).
- [VS Code](https://github.com/microsoft/vscode): Writer took cues from its side-by-side Markdown preview, source-line mapping for synchronized scrolling, and draggable dividers for resizing sidebars. Its chat editor also inspired how Writer lets authors jump between AI edits and keep or undo finished changes while the assistant is still working.
- [GitHub Copilot](https://code.visualstudio.com/docs/editing/ai-powered-suggestions): Writer's inline writing suggestions took cues from how Copilot includes the text before and after the cursor in completion requests.
- [chinese-novelist-skill](https://github.com/PenglongHuang/chinese-novelist-skill) provides the five Chinese prose guides and the outline and setting glossary template. See the [source notice](skills/write-chapter/NOTICE.md) and [MIT license](skills/write-chapter/LICENSE).
- [Humanizer](https://github.com/blader/humanizer): Writer’s built-in chapter-polishing Skill adapts Humanizer’s approach to revising formulaic prose while preserving the original story and character voices. See the [MIT license](skills/humanizer/LICENSE).
- [AIGC Text Detector](https://github.com/YuchuanTian/AIGC_text_detector): Writer uses its Chinese V3 model and public inference API to detect AI-generated text in chapters. See the [Apache 2.0 license](resources/aigc/LICENSE).

If you think Fiction_Writer is pretty good and would like to buy its developer a cup of coffee, I’d be very grateful.

<p align="center">
  <img src="docs/assets/wechat-pay.png" alt="WeChat Pay QR code to buy me a coffee" width="360" />
</p>
