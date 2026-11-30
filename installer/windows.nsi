; electron-builder supplies the product metadata, icons and embedded x64 archive.
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"
!include "x64.nsh"
!include "nsProcess.nsh"

!define FW_EXE "${PRODUCT_FILENAME}.exe"
!define FW_UNINSTALLER "Uninstall ${PRODUCT_FILENAME}.exe"
!define FW_INSTALL_KEY "Software\${APP_GUID}"
!define FW_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_GUID}"
!define FW_MARKER ".fiction-writer-install"
!define FW_OWNER "Fiction Writer app layout v1: ${APP_ID}"

Name "${PRODUCT_NAME}"
BrandingText "${PRODUCT_NAME} ${VERSION}"
RequestExecutionLevel user
ShowInstDetails nevershow
ShowUninstDetails nevershow

Var FWRoot
Var FWRegistered
Var FWProblem
Var FWStage
Var FWMutex
Var FWPathInput

Page custom FWShowRoot FWAcceptRoot
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString FWTitle ${LANG_ENGLISH} "Choose where to install"
LangString FWTitle ${LANG_SIMPCHINESE} "选择安装位置"
LangString FWSubtitle ${LANG_ENGLISH} "Select a writable folder for Fiction Writer."
LangString FWSubtitle ${LANG_SIMPCHINESE} "请选择 Fiction Writer 的安装根目录。"
LangString FWUpgrade ${LANG_ENGLISH} "This update keeps the existing installation location."
LangString FWUpgrade ${LANG_SIMPCHINESE} "覆盖升级将沿用原来的安装位置。"
LangString FWFolder ${LANG_ENGLISH} "Installation root"
LangString FWFolder ${LANG_SIMPCHINESE} "安装根目录"
LangString FWBrowse ${LANG_ENGLISH} "Browse…"
LangString FWBrowse ${LANG_SIMPCHINESE} "浏览…"
LangString FWStart ${LANG_ENGLISH} "Install"
LangString FWStart ${LANG_SIMPCHINESE} "安装"
LangString FWBadRoot ${LANG_ENGLISH} "Choose an absolute folder on a local drive (not the drive itself). The folder path must be at most 200 characters."
LangString FWBadRoot ${LANG_SIMPCHINESE} "请选择本地磁盘上的完整目录路径，不要直接选择盘符根目录。路径不得超过 200 字符。"
LangString FWUnsafe ${LANG_ENGLISH} "Installation stopped: a required path is not an accessible regular directory, or contains a junction or symbolic link."
LangString FWUnsafe ${LANG_SIMPCHINESE} "操作已停止：路径不可访问、不是普通目录，或含有目录联接／符号链接。"
LangString FWNotOwned ${LANG_ENGLISH} "The app folder already exists or is not a verified Fiction Writer installation. Choose a different root for a fresh install. If this is an older installation, back it up and remove it separately."
LangString FWNotOwned ${LANG_SIMPCHINESE} "app 文件夹已存在，或无法验证现有安装的归属。全新安装请选择其他根目录；如果这是旧安装，请先备份并单独处理。"
LangString FWCloseApp ${LANG_ENGLISH} "Close Fiction Writer and try again."
LangString FWCloseApp ${LANG_SIMPCHINESE} "请关闭 Fiction Writer 后再试。"
LangString FWFailed ${LANG_ENGLISH} "Could not write the program files. Check available space, permissions, and whether the program directory is in use."
LangString FWFailed ${LANG_SIMPCHINESE} "无法写入程序文件。请检查磁盘空间、写入权限以及程序目录是否正在使用。"
LangString FWRestore ${LANG_ENGLISH} "Could not finish the update. The previous program is in the following temporary directory; do not delete it."
LangString FWRestore ${LANG_SIMPCHINESE} "无法完成升级。旧版程序保留在以下暂存目录，请勿删除。"
LangString FWBusy ${LANG_ENGLISH} "Another Fiction Writer installer or uninstaller is running."
LangString FWBusy ${LANG_SIMPCHINESE} "另一个 Fiction Writer 安装程序或卸载程序正在运行。"
LangString FWInteractive ${LANG_ENGLISH} "Run Setup interactively to choose or confirm the installation root."
LangString FWInteractive ${LANG_SIMPCHINESE} "请打开安装向导，选择或确认安装根目录。"
LangString FW64 ${LANG_ENGLISH} "This installer requires 64-bit Windows."
LangString FW64 ${LANG_SIMPCHINESE} "此安装包需要 64 位 Windows。"

!macro FWReject MESSAGE
  MessageBox MB_OK|MB_ICONSTOP "${MESSAGE}" /SD IDOK
  SetErrorLevel 1
  Quit
!macroend

; Use the same checks on the install and uninstall code paths. The latter is a
; different NSIS program and cannot call the installer's functions directly.
!macro FWValidation PREFIX PARENT
Function ${PREFIX}FWLock
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\FictionWriterSetup-${APP_GUID}")p.r0 ?e'
  Pop $1
  StrCpy $FWMutex $0
  ${If} $FWMutex == 0
  ${OrIf} $1 == 183
    !insertmacro FWReject "$(FWBusy)"
  ${EndIf}
FunctionEnd

Function ${PREFIX}FWNoRunningApp
  ${nsProcess::FindProcess} "${FW_EXE}" $0
  ${nsProcess::Unload}
  ${If} $0 != 603 ; nsProcess: process not found
    !insertmacro FWReject "$(FWCloseApp)"
  ${EndIf}
FunctionEnd

; Validate the directory and its ancestors, including the existing part of a
; prospective path. Only ERROR_FILE/PATH_NOT_FOUND may be treated as missing.
Function ${PREFIX}FWDirectoryChain
  Exch $0
  Push $1
  Push $2
  ${Do}
    System::Call 'kernel32::GetFileAttributesW(w r0)i.r1 ?e'
    Pop $2
    ${If} $1 == -1
      ${If} $2 != 2
      ${AndIf} $2 != 3
        StrCpy $FWProblem "$(FWUnsafe)$\r$\n$0"
        ${ExitDo}
      ${EndIf}
    ${Else}
      IntOp $2 $1 & 0x410 ; DIRECTORY set; REPARSE_POINT clear
      ${If} $2 != 16
        StrCpy $FWProblem "$(FWUnsafe)$\r$\n$0"
        ${ExitDo}
      ${EndIf}
    ${EndIf}
    StrLen $2 $0
    ${If} $2 <= 3
      ${ExitDo}
    ${EndIf}
    ${PARENT} "$0" $0
    StrLen $2 $0
    ${If} $2 == 2
      StrCpy $0 "$0\"
    ${EndIf}
  ${LoopWhile} $0 != ""
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

; Before moving or recursively removing an owned tree, refuse any reparse point
; beneath it too. In particular, never walk into a junction from `app` to `data`.
Function ${PREFIX}FWPlainTree
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  ClearErrors
  FindFirst $1 $2 "$0\*"
  ${If} ${Errors}
    StrCpy $FWProblem "$(FWUnsafe)$\r$\n$0"
  ${Else}
    ${While} $2 != ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        StrCpy $3 "$0\$2"
        System::Call 'kernel32::GetFileAttributesW(w r3)i.r4'
        IntOp $3 $4 & 0x400
        ${If} $4 == -1
        ${OrIf} $3 != 0
          StrCpy $FWProblem "$(FWUnsafe)$\r$\n$0\$2"
          ${Break}
        ${EndIf}
        IntOp $3 $4 & 0x10
        ${If} $3 != 0
          Push "$0\$2"
          Call ${PREFIX}FWPlainTree
          ${If} $FWProblem != ""
            ${Break}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      FindNext $1 $2
    ${EndWhile}
    FindClose $1
  ${EndIf}
  ClearErrors
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function ${PREFIX}FWValidate
  StrCpy $FWProblem "$(FWBadRoot)"
  StrCpy $0 $FWRoot 2 1
  ${If} $0 != ":\"
    Return
  ${EndIf}
  StrCpy $0 $FWRoot 3
  System::Call 'kernel32::GetDriveTypeW(w r0)i.r1'
  ${If} $1 != 3 ; fixed
  ${AndIf} $1 != 2 ; removable
    Return
  ${EndIf}
  ClearErrors
  GetFullPathName $1 "$FWRoot"
  ${If} ${Errors}
    Return
  ${EndIf}
  StrCpy $FWRoot $1
  StrLen $0 $FWRoot
  ${If} $0 <= 3
  ${OrIf} $0 > 200
    Return
  ${EndIf}
  ${If} $FWRoot != ""
    StrCpy $0 $FWRoot 1 -1
    ${If} $0 == "\"
      StrCpy $FWRoot $FWRoot -1
    ${EndIf}
  ${EndIf}
  StrCpy $INSTDIR "$FWRoot\app"
  StrCpy $FWProblem ""
  Push "$INSTDIR"
  Call ${PREFIX}FWDirectoryChain
  ${If} $FWProblem != ""
    Return
  ${EndIf}
  Push "$FWRoot\data"
  Call ${PREFIX}FWDirectoryChain
  ${If} $FWProblem != ""
    Return
  ${EndIf}

  ${If} $FWRegistered == ""
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR")i.r0'
    ${If} $0 != -1
      StrCpy $FWProblem "$(FWNotOwned)$\r$\n$INSTDIR"
    ${EndIf}
    Return
  ${EndIf}
  ${If} $INSTDIR != $FWRegistered
    StrCpy $FWProblem "$(FWNotOwned)$\r$\n$FWRegistered"
    Return
  ${EndIf}
  Push "$INSTDIR"
  Call ${PREFIX}FWPlainTree
  ${If} $FWProblem != ""
    Return
  ${EndIf}
  ClearErrors
  FileOpen $0 "$INSTDIR\${FW_MARKER}" r
  ${If} ${Errors}
    StrCpy $FWProblem "$(FWNotOwned)$\r$\n$INSTDIR"
    Return
  ${EndIf}
  FileRead $0 $1
  FileClose $0
  ${If} $1 != "${FW_OWNER}"
    StrCpy $FWProblem "$(FWNotOwned)$\r$\n$INSTDIR"
  ${EndIf}
FunctionEnd
!macroend

!insertmacro FWValidation "" "${GetParent}"
!insertmacro FWValidation "un." "${un.GetParent}"

Function .onInit
  SetRegView 64
  SetShellVarContext current
  ${IfNot} ${RunningX64}
    !insertmacro FWReject "$(FW64)"
  ${EndIf}
  ${If} ${Silent}
    !insertmacro FWReject "$(FWInteractive)"
  ${EndIf}
  Call FWLock
  ReadRegStr $FWRegistered HKCU "${FW_INSTALL_KEY}" "InstallLocation"
  ${If} $FWRegistered == ""
    StrCpy $FWRoot "$LOCALAPPDATA\Programs\${PRODUCT_NAME}"
  ${Else}
    ${GetParent} "$FWRegistered" $FWRoot
    Call FWValidate
    ${If} $FWProblem != ""
      !insertmacro FWReject "$FWProblem"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function FWShowRoot
  ${If} $FWRegistered == ""
    !insertmacro MUI_HEADER_TEXT "$(FWTitle)" "$(FWSubtitle)"
  ${Else}
    !insertmacro MUI_HEADER_TEXT "$(FWTitle)" "$(FWUpgrade)"
  ${EndIf}
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    !insertmacro FWReject "$(FWInteractive)"
  ${EndIf}
  ${NSD_CreateLabel} 5% 20u 90% 11u "$(FWFolder)"
  Pop $0
  ${NSD_CreateDirRequest} 5% 34u 69% 14u "$FWRoot"
  Pop $FWPathInput
  ${NSD_CreateBrowseButton} 76% 34u 19% 14u "$(FWBrowse)"
  Pop $0
  ${NSD_OnClick} $0 FWBrowseForRoot
  ${If} $FWRegistered != ""
    EnableWindow $0 0
    SendMessage $FWPathInput ${EM_SETREADONLY} 1 0
  ${EndIf}

  GetDlgItem $0 $HWNDPARENT 1
  ${NSD_SetText} $0 "$(FWStart)"
  ${NSD_SetFocus} $FWPathInput
  nsDialogs::Show
FunctionEnd

Function FWBrowseForRoot
  Pop $0
  ${NSD_GetText} $FWPathInput $0
  nsDialogs::SelectFolderDialog "$(FWFolder)" "$0"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $FWPathInput "$0"
  ${EndIf}
FunctionEnd

Function FWAcceptRoot
  ${NSD_GetText} $FWPathInput $FWRoot
  Call FWValidate
  ${If} $FWProblem != ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "$FWProblem"
    Abort
  ${EndIf}
FunctionEnd

; The staging tree is created by this one invocation under the validated root.
; Do not follow links on cleanup, and retain it if update rollback fails.
Function FWCleanStage
  ${If} $FWStage == ""
    Return
  ${EndIf}
  ${GetParent} "$FWStage" $0
  ${If} $0 != $FWRoot
    Return
  ${EndIf}
  StrCpy $FWProblem ""
  Push "$FWStage"
  Call FWDirectoryChain
  ${If} $FWProblem == ""
    Push "$FWStage"
    Call FWPlainTree
  ${EndIf}
  ${If} $FWProblem == ""
    SetOutPath "$TEMP"
    RMDir /r "$FWStage"
  ${EndIf}
FunctionEnd

Section "Install"
  Call FWValidate
  ${If} $FWProblem != ""
    !insertmacro FWReject "$FWProblem"
  ${EndIf}
  Call FWNoRunningApp
  ClearErrors
  CreateDirectory "$FWRoot"
  IfErrors writeFailed
  GetTempFileName $FWStage "$FWRoot"
  IfErrors writeFailed
  Delete "$FWStage" ; GetTempFileName creates this file exclusively.
  IfErrors writeFailed
  CreateDirectory "$FWStage\next"
  IfErrors writeFailed
  InitPluginsDir
  SetOutPath "$FWStage\next"
  SetCompress off
  File /oname=$PLUGINSDIR\app-64.7z "${APP_64}"
  SetCompress auto
  ClearErrors
  Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
  IfErrors writeFailed
  IfFileExists "$FWStage\next\${FW_EXE}" 0 writeFailed
  IfFileExists "$FWStage\next\resources\app.asar" 0 writeFailed
  WriteUninstaller "$FWStage\next\${FW_UNINSTALLER}"
  IfErrors writeFailed
  FileOpen $0 "$FWStage\next\${FW_MARKER}" w
  IfErrors writeFailed
  FileWrite $0 "${FW_OWNER}"
  FileClose $0
  IfErrors writeFailed

  ; Check again before moving the previously installed program. No prior
  ; uninstaller or unverified registry command is executed on upgrade.
  Call FWValidate
  ${If} $FWProblem != ""
    Push $FWProblem
    Call FWCleanStage
    Pop $FWProblem
    !insertmacro FWReject "$FWProblem"
  ${EndIf}
  SetOutPath "$FWRoot"
  ClearErrors
  ${If} $FWRegistered != ""
    Rename "$INSTDIR" "$FWStage\previous"
    IfErrors writeFailed
  ${EndIf}
  Rename "$FWStage\next" "$INSTDIR"
  ${If} ${Errors}
    ${If} $FWRegistered != ""
      ClearErrors
      Rename "$FWStage\previous" "$INSTDIR"
      ${If} ${Errors}
        !insertmacro FWReject "$(FWRestore)$\r$\n$FWStage\previous"
      ${EndIf}
    ${EndIf}
    Goto writeFailed
  ${EndIf}
  Call FWCleanStage
  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "${FW_INSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${FW_UNINSTALL_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${FW_UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${FW_UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${FW_UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${FW_EXE},0"
  WriteRegStr HKCU "${FW_UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\${FW_UNINSTALLER}"'
  WriteRegDWORD HKCU "${FW_UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${FW_UNINSTALL_KEY}" "NoRepair" 1
  CreateShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${FW_EXE}" "" "$INSTDIR\${FW_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${SHORTCUT_NAME}.lnk" "$INSTDIR\${FW_EXE}" "" "$INSTDIR\${FW_EXE}" 0
  Goto installDone

  writeFailed:
    Call FWCleanStage
    !insertmacro FWReject "$(FWFailed)$\r$\n$FWRoot"
  installDone:
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  Call un.FWLock
  ReadRegStr $FWRegistered HKCU "${FW_INSTALL_KEY}" "InstallLocation"
  GetFullPathName $0 "$INSTDIR"
  ${If} $FWRegistered == ""
  ${OrIf} $FWRegistered != $0
    !insertmacro FWReject "$(FWNotOwned)"
  ${EndIf}
  ${un.GetParent} "$FWRegistered" $FWRoot
  Call un.FWValidate
  ${If} $FWProblem != ""
    !insertmacro FWReject "$FWProblem"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  Call un.FWNoRunningApp
  Call un.FWValidate
  ${If} $FWProblem != ""
    !insertmacro FWReject "$FWProblem"
  ${EndIf}
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "$INSTDIR" ; exactly the registered, verified <root>\app, never its parent
  ${If} ${Errors}
    !insertmacro FWReject "$(FWFailed)$\r$\n$INSTDIR"
  ${EndIf}
  Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
  DeleteRegKey HKCU "${FW_INSTALL_KEY}"
  DeleteRegKey HKCU "${FW_UNINSTALL_KEY}"
SectionEnd
