# Windows x64 release checklist

## Build and inspect

Use Node.js 24 on a clean Windows checkout. Do not copy local `data/`, `design/`, credentials or signing material into the build workspace.

```powershell
npm ci
npm run typecheck
npm test
npm run test:e2e -- tests/e2e/local-profile-storage.spec.ts tests/e2e/settings.spec.ts tests/e2e/workspace-data.spec.ts
openspec validate --all --strict
npm run dist:win
npm run check:win
```

`dist:win` creates `release/win-unpacked/` and `release/Fiction-Writer-Setup-<version>-x64.exe`; `pack:win` builds only the first. Neither publishes the output. For a runtime preflight, place the whole unpacked directory at `<disposable root>/app/` for an isolated Windows account, rather than copying just the EXE. `check:win` also accepts the installed `app/` directory as an argument:

```powershell
npm run check:win -- 'D:\FictionWriter Acceptance\app'
```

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
