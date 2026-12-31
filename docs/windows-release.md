# Windows x64 release checklist

## Build and inspect

Use Node.js 24 on a clean Windows checkout. Do not copy local `data/`, `design/`, credentials or signing material into the build workspace.

```powershell
npm ci
npm run typecheck
npm test
npm run test:e2e -- tests/e2e/local-profile-storage.spec.ts tests/e2e/settings.spec.ts tests/e2e/workspace-data.spec.ts tests/e2e/writing-guides.spec.ts
openspec validate --all --strict
npm run dist:win
npm run check:win
```

`dist:win` creates `release/win-unpacked/` and `release/Fiction-Writer-Setup-<version>-x64.exe`; `pack:win` builds only the first. Neither publishes the output. For a runtime preflight, place the whole unpacked directory at `<disposable root>/app/` for an isolated Windows account, rather than copying just the EXE. `check:win` also accepts the installed `app/` directory as an argument:

```powershell
npm run check:win -- 'D:\FictionWriter Acceptance\app'
```

### Windows x64 payload verification

Use a fresh checkout with `core.autocrlf=false` to preserve the original Skill and guide bytes. `npm test` exercises small synthetic packages only: it does not run `pack:win`, launch Setup or download model weights. Check both the preflight and the final package. Keep the explicit `package.json` inclusion in `win.files`: with the locked builder, a platform matcher containing only exclusions also collects unrelated repository files.

- Under `onnxruntime-node/bin/`, expect exactly `napi-v6/win32/x64/` with `onnxruntime_binding.node`, `onnxruntime.dll`, `DirectML.dll` and `dxcompiler.dll`. All four must be x64, listed as unpacked in ASAR and present on disk. Electron's root `dxcompiler.dll` is separate. Investigate new layouts before approving dependency upgrades.
- Follow [B6](optimization-baselines.md#b6-windows-x64-发行显式静态核对) with the final Setup, matching `win-unpacked/`, and either the actual embedded archive or `auto`. Use the baseline checkout's checker for the old release. Compare like-for-like version, lock, x64, compression and signing conditions, not filenames or counts. Check the ASAR contents and container overhead separately. Do not use the installed tree as the archive directory: NSIS adds a marker and uninstaller. Use `--installed` on a separate `app/` snapshot.
- Run the B6 loopback cases via the production UI, preload and worker. Verify direct edits, rereads, discovery, Skill loading, delegation, fetched text, committed edits, offline fonts, guides and TXT/ZIP round trips. On an isolated root with approved pre-staged weights, score short and multi-segment synthetic chapters offline, restart, and repeat without fallback. Record missing environments as unverified, not passed.
- Upgrade from an older version that contains foreign ONNX files. Confirm none remain in the replacement `app/`, and the original sibling `data/`, cached weights and preferences survive uninstall and reinstall. A same-version size comparison is not an upgrade test. On regression, revert the file selection and corresponding checker changes, rebuild cleanly and reverify. Never remove DLLs or author data manually or fetch missing runtime files at startup.

## Required before public release: NSIS lifecycle

The 02A functional checks ran the verified production payload in disposable directories. They did **not** run Setup or the uninstaller. Keep the following checks open until a release candidate passes them on an isolated Windows x64 standard account without Node.js. Record the tested versions, final Setup SHA-256, signature status, environment and result for each item. Do not reuse an earlier candidate's results as approval for a different installer.

- [ ] **Clean install.** Run the actual baseline and candidate installers in separate clean environments. Cover both the default root and a path with spaces and Chinese characters. Verify the wizard, shortcuts, registration and absence of automatic startup. Check each installed `app/` snapshot with its own `check:win` and B6 `--installed`; record the actual size and NSIS-generated files separately.
- [ ] **Installed runtime.** With external networking disconnected, verify Chinese editing, save/reopen, fonts, four Skills, six guides and licenses. Round-trip TXT and ZIP using the native file dialogs. Repeat the [B6 scenarios](optimization-baselines.md#安装验收单独执行) with loopback tools and pre-staged test weights, including offline scoring after restart. Keep the first-open and first-AI observations separate from unpacked runs.
- [ ] **Upgrade.** Install an older version containing the foreign libraries, then run a higher-version Setup with the same identity. Confirm the original root, installed version, shortcuts and registration, exactly four target ONNX binaries and no stale libraries. A directory swap is not an upgrade test.
- [ ] **Uninstall and reinstall.** Verify removal of the owned program, shortcuts and registration only. Reinstall to the same root and confirm the synthetic library, sessions, protected fixture profile, cached weights, preferences and unrelated files remain usable.

## Acceptance on an isolated Windows x64 account

1. Use a normal account without Node.js. Install to the default root, then try a non-default root with spaces and Chinese text in a separate run. The first page should have only the root input and Browse in the path section, without a backdrop or path previews. Check keyboard navigation, the desktop shortcut icon, and that Setup does not launch Writer or create a workspace on its own.
2. Disconnect from the network. Use the shortcut to create, save, reopen and read a novel with Chinese text. Start the EXE again from another working directory and confirm the same data root. Check `app/` contains the program, and `data/` is its sibling. Use only synthetic model credentials and a local protocol fixture to exercise the production preload, worker and one built-in Skill; do not use a real gateway.
3. Save a fixture model profile and restart. Confirm the profile is in `data/state/profiles.json`, the fixture plaintext is absent from that file, and a separate root has no profiles by default. Before startup on an empty root, explicitly migrate a synthetic workspace and profile (in that order); verify the old profile is retained, the copy is byte-identical, and a second explicit migration cannot overwrite it.
4. Install two different versions with the same `appId` into the non-default root. Check upgrade, uninstall, and reinstall into the same root preserve all synthetic `data/` and other files outside `app/`, along with Electron preferences. Check an unowned or redirected `app/` is not removed. Record versions, tested environment and results; only share screenshots that contain no private paths, manuscripts or credentials.

### Writing guide checks

In a disposable installation root, open Settings → Writing Guides offline. Verify the six files appear in order and each file shows its own token estimate. In wide and narrow windows, check that the file selector has no usage totals and the footer shows only the current estimate at the right edge. Check the template tables in split view. Save an edit, disable a guide and the global switch, and restart. Verify the edit and both choices persist. Restore the current guide and check the bundled text appears immediately without a confirmation or undo banner. Confirm restoring all defaults leaves both switches unchanged.

Check that `skills/write-chapter/references/` contains the six originals, with the source notice and MIT license in the parent directory. The archive must exclude `skills/writing-guides/`, developer checkouts and user settings. In `data/state/writing-guides/overrides/`, a legacy `outline.md` must remain separate from `outline-template.md` and survive both restore actions.

## Candidate signing and hash

A local unsigned installer is an internal test artifact. For a signed release, provide signing material outside the repository, then verify the signatures of both the application EXE and Setup EXE. Hash the final Setup _after_ signing. For every distributed candidate record the exact version, x64 architecture, signature status and SHA-256; never mark an unsigned file as signed.

```powershell
$setup = '.\release\Fiction-Writer-Setup-1.0.1-x64.exe'
Get-AuthenticodeSignature -LiteralPath '.\release\win-unpacked\Fiction Writer.exe'
Get-AuthenticodeSignature -LiteralPath $setup
Get-FileHash -LiteralPath $setup -Algorithm SHA256
```

Only send the installer and its verification metadata. Do not share local workspaces, standalone application EXEs, model profiles or signing credentials.
