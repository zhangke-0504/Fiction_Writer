![Fiction Writer brand illustration](docs/assets/fiction-writer-brand.png)

[简体中文](README.md) · English

Fiction Writer is a local Markdown editor for writing novels on Windows. You can write offline without setting up an AI model.

## Features

- **Novel library:** Manage multiple novels and organize characters, objects, scenes, foreshadowing notes, and outlines.
- **Chapter editor:** Write in Markdown one chapter at a time. Your manuscript is saved as local files.
- **Optional AI writing assistant (Harness):** Discuss plot ideas, organize story details, or draft chapters and entire novels. Each novel has its own sessions and memory.

## Install on Windows x64

Open `Fiction-Writer-Setup-1.0.1-x64.exe` and choose a writable installation root, for example `D:\FictionWriter`. Writer is installed under `app\` and starts from the desktop or Start menu shortcut. You do not need Node.js or a local web server.

Writer stores novels, sessions, diagnostics, and model profiles in the sibling `data\` directory. Each root has its own `data\state\profiles.json`, which also contains encrypted API keys. Do not share or commit that file. Language and theme preferences still use Electron's user data directory. To upgrade, close Writer and run the new installer; it keeps the current root. Uninstalling leaves `data\` intact. Select the same root when reinstalling to reuse it.

### Bring your existing data

Close Writer and back up your old data outside the program directory. To import both a workspace and model profiles into a new root, **import the workspace first**, before starting Writer normally. Skip the workspace command if you are only importing profiles or the destination already has a workspace you intend to keep.

```powershell
$writer = 'D:\FictionWriter\app\Fiction Writer.exe'
$oldData = 'D:\Backup\FictionWriter\data'
Start-Process -FilePath $writer -ArgumentList ('--migrate-data --from-data "{0}"' -f $oldData) -Wait
Start-Process -FilePath $writer -ArgumentList '--migrate-profiles' -Wait
```

The profile command copies the old Electron `userData\profiles.json` without overwriting the destination or deleting the original. To copy from another root instead, pass an absolute path with `--from-profiles`:

```powershell
$oldProfiles = 'D:\PreviousWriter\data\state\profiles.json'
Start-Process -FilePath $writer -ArgumentList ('--migrate-profiles --from-profiles "{0}"' -f $oldProfiles) -Wait
```

The installer does not move data automatically. Migration does not contact the model provider, and encrypted keys are not guaranteed to work on a different Windows account or computer. Keep the original data and back up new work before rolling back.

## Run from source

Install Node.js 24, then run these commands from the project directory:

```powershell
npm ci
npm run dev
```

This builds and launches the Electron desktop app. No separate web server is needed. Source runs use the checkout's own `data/`. To copy the previous Electron model profiles there, close Writer and run `npm run migrate:profiles`; an existing profile file is not replaced.

Maintainers can build and check the [Windows installer](docs/windows-release.md) from a clean checkout.

## Start writing

Writer defaults to English. Choose your interface language in **Settings** → **Language**. The change takes effect immediately and Writer remembers your choice.

In **Library**, click **New Novel**, fill in **Novel title** and **Summary**, then click **Create Novel**. Open the novel’s **…** menu and select **Edit**. In **Chapters**, click **+** (**New Chapter**), fill in **Chapter title**, and click **Create**. Press `Ctrl+S` to save your writing.

**Want to try the AI assistant?** Go to **Settings** → **Model Configuration** → **New Profile**. Choose a provider preset or **Custom Profile**, then fill in **Name**, **Model ID**, **API Key**, and **API base URL** as needed. Writer appends the endpoint path, such as `/chat/completions`, to the base URL. Click **Save Profile**, open a novel’s workspace, and press `Ctrl+Alt+I` to open Harness. Try asking, “Draft chapter one from the outline.”

To see how the editor and Harness work, or to add your own tools and skills, read the [technical guide (Simplified Chinese)](docs/architecture.md).

See [AGENTS.md](AGENTS.md) for development and contribution guidelines.

## Acknowledgments

Thanks to the maintainers and contributors of the projects Fiction Writer uses or draws inspiration from:

- [Pi](https://github.com/earendil-works/pi): The Harness agent loop uses the Pi SDK. We also took cues from how Pi summarizes older context while keeping recent messages and skips truncated tool calls.
- [OpenCode](https://github.com/anomalyco/opencode): Its separation of run state from events informed the early Harness design.
- [Hermes Agent](https://github.com/NousResearch/hermes-agent): Its use of memory size limits and atomic writes informed how we store book-scoped memory.
- [OpenClaw](https://github.com/openclaw/openclaw): Its separation of candidate evidence from established long-term memory informed book-scoped memory. Its distinction between bounded continuation and resending the same request also informed output-limit recovery.
- [OpenAI Codex](https://github.com/openai/codex): Harness took cues from how Codex distinguishes incomplete model responses from transport retries, budgets tool results separately, and waits for delegated tasks when needed.
- [CC Switch](https://github.com/farion1231/cc-switch): Its provider grouping and two-step flow informed how we add model profiles: choose a preset or the custom option, then fill in the settings.
- [VS Code](https://github.com/microsoft/vscode): Writer took cues from its side-by-side Markdown preview, source-line mapping for synchronized scrolling, and draggable dividers for resizing sidebars. Its chat editor also inspired how Writer lets authors jump between AI edits and keep or undo finished changes while the assistant is still working.
- [GitHub Copilot](https://code.visualstudio.com/docs/editing/ai-powered-suggestions): Writer's inline writing suggestions took cues from how Copilot includes the text before and after the cursor in completion requests.
- [Humanizer](https://github.com/blader/humanizer): Writer’s built-in chapter-polishing Skill adapts Humanizer’s approach to revising formulaic prose while preserving the original story and character voices. See the [MIT license](skills/humanizer/LICENSE).
- Writer’s chapter AI text detection uses **AIGC Text Detector**’s Chinese V3 model and public inference API. [Upstream project](https://github.com/YuchuanTian/AIGC_text_detector) · [Apache 2.0 license](resources/aigc/LICENSE)
- **Bundled fonts:** [Inter](src/assets/fonts/LICENSE-Inter.txt) and [Noto Sans SC](src/assets/fonts/LICENSE-NotoSansSC.txt) are licensed under the SIL Open Font License 1.1.

## Buy me a coffee

If you think Fiction_Writer is pretty good and would like to buy its developer a cup of coffee, I’d be very grateful.

<p align="center">
  <img src="docs/assets/wechat-pay.png" alt="WeChat Pay QR code to buy me a coffee" width="360" />
</p>
