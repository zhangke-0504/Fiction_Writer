![Fiction Writer brand illustration](docs/assets/fiction-writer-brand.png)

[简体中文](README.md) · English

Fiction Writer is an AI Harness writing tool designed for authors of Chinese-language novels.

## Features

- **Novel library:** Manage multiple novels and organize characters, objects, scenes, foreshadowing notes, and outlines.
- **Chapter editor:** Write in Markdown one chapter at a time. Your manuscript is saved as local files.
- **AI writing assistant (Harness):** Discuss plot ideas, organize story details, or draft chapters and entire novels. Each novel has its own sessions and memory.

## Customize writing guides

Open **Settings → Writing Guides**, select a file, and choose source, split, or preview mode. Save the current guide with **Save** or Ctrl+S. **Restore Default** immediately replaces that guide’s saved edits and draft with the bundled version. There is no undo button for this action. To restore all six guides, open the file list’s **⋯** menu and confirm. Both actions keep your selections.

Guides are on by default. Uncheck individual files or turn off **Settings → General → Writing Guides** to reduce context use. You can still generate novels, story materials, and chapters. Changes apply to new requests across all books in the same data directory. You can edit offline without a model. When enabled, relevant guide text can be sent to your selected model.

Each file shows its own token estimate. The estimate at the bottom right of the editor updates as you type, even when guides are off. Generation uses saved versions of enabled guides.

- **Chapter Prose** covers the first five guides. Writer reserves space for the manuscript and output, gives priority to selected custom guides, and skips files that cannot fit in full.
- **Outline Planning** covers the sixth guide, **Outline & Setting Glossary Template**. The assistant can use it when planning a novel or drafting, expanding, or revising an outline. Writer skips the template if it cannot fit. Chapters can still draw on the book’s saved outline without receiving the template again.

Chapter selection and disclosure rules also work with guides off. Link the chapter in its table cell, or keep the chapter number and a unique title in sync with the catalog. Use `## 可见线索` for an initial clue and `## 回收真相` for the payoff. Put later developments in the plan for the chapter where they should appear. See the [examples in Chinese](docs/architecture.md#章节关联和伏笔).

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
