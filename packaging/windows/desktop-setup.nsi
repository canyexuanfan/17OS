Unicode true
RequestExecutionLevel user
ManifestDPIAware true
CRCCheck force
SetCompressor zlib
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "nsDialogs.nsh"

!ifndef S17_PROGRAM_DIRECTORY
    !define S17_PROGRAM_DIRECTORY "17 OS"
!endif
!define ProductDirectory "${S17_PROGRAM_DIRECTORY}"
!define DataDirectoryName "${S17_PROGRAM_DIRECTORY} Data"
!define LegacyProductDirectory "17 Desktop"
!ifndef S17_INSTALLER_FILENAME
    !define S17_INSTALLER_FILENAME "17-OS-${VERSION}-x64-setup.exe"
!endif
!define ProductName "十七°OS"
!define WizardCaption "${ProductName} 安装"
!define Registration "Software\Microsoft\Windows\CurrentVersion\Uninstall\Shiqi17OS"
Name "${ProductName}"
Caption "${WizardCaption}"
BrandingText " "
ShowInstDetails nevershow
AutoCloseWindow true
OutFile "${S17_INSTALLER_FILENAME}"
InstallDir "$LOCALAPPDATA\Programs\${ProductDirectory}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${ProductName}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "${ProductName} Setup"
VIAddVersionKey "LegalCopyright" "${ProductName}"

Var Stage
Var Result
Var Detail
Var ShortcutChoices
Var ShortcutMode
Var HeadingFont
Var DirectoryBox
Var FolderPickerSelection
Var OldInstDir
Var OldDataDir
Var DataDir
Var DataDirCustom
Var DataDirectoryBox
Var DataPickerSelection
Var DesktopChoice
Var MenuChoice
Var LaunchChoice
Var ShortcutStatus
Var UncertainInstall
Var WizardDpi
Var WizardClientWidth
Var WizardPageInset
Var WizardPage
Var WizardBodyFont
Var WizardBodyCjkFont
Var WizardSmallFont
Var WizardActionFont
Var WizardControlsModule
Var WizardThemeControl
Var WizardSetStage
Var WizardSetBackdrop
Var WizardProgressHeading
Var WizardProgressCaption
Var WizardProgressStep

!define MUI_BGCOLOR "FAF9F5"
!define MUI_TEXTCOLOR "13201E"
!define MUI_ICON "desktop-mark.ico"
!define MUI_UNICON "desktop-mark.ico"
!define MUI_ABORTWARNING
!define MUI_CUSTOMFUNCTION_GUIINIT InitWizardLayout
Page custom ShowWelcome
Page custom ShowDestination
!define MUI_PAGE_HEADER_TEXT "正在安装 ${ProductName}"
!define MUI_PAGE_HEADER_SUBTEXT "正在展开核心运行环境并校验完整性签名。"
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "查看安装结果"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "程序事务已返回状态。"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LayoutProgress
!insertmacro MUI_PAGE_INSTFILES
Page custom ShowCompletion FinishCompletion "" /ENABLECANCEL
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
    ${IfNot} ${RunningX64}
        MessageBox MB_OK|MB_ICONSTOP "此安装包需要 Windows x64。" /SD IDOK
        SetErrorLevel 10
        Quit
    ${EndIf}
    SetRegView 64
    SetShellVarContext current
    StrCpy $OldInstDir ""
    StrCpy $OldDataDir ""
    StrCpy $DataDir ""
    StrCpy $DataDirCustom "0"
!ifndef S17_SETUP_FIXTURE
    ReadRegStr $1 HKCU "${Registration}" "DataLocation"
    ${If} $1 != ""
        StrCpy $OldDataDir $1
        StrCpy $DataDir $1
    ${EndIf}
!endif
!ifndef S17_SETUP_FIXTURE
    ; NSIS consumes the trailing /D= before .onInit and removes it from $CMDLINE.
    System::Call 'kernel32::GetCommandLineW() w.r0'
    StrLen $1 $0
    IntOp $2 ${NSIS_MAX_STRLEN} - 1
    ${If} $1 >= $2
        MessageBox MB_OK|MB_ICONSTOP "无法确认安装位置参数。" /SD IDOK
        SetErrorLevel 10
        Quit
    ${EndIf}
    ReadRegStr $1 HKCU "${Registration}" "InstallLocation"
    ${If} $1 != ""
        StrCpy $OldInstDir $1
    ${EndIf}
    ${If} $0 == $CMDLINE
        ${If} $OldInstDir != ""
            StrCpy $INSTDIR $OldInstDir
        ${EndIf}
    ${Else}
        StrLen $1 $CMDLINE
        StrCpy $2 $0 $1
        StrCpy $0 $0 "" $1
        StrCpy $1 $0 4
        StrCpy $0 $0 "" 4
        StrLen $3 $0
        System::Call 'shlwapi::StrSpnW(w r0, w " $\t") i.r4'
        ${If} $2 != $CMDLINE
        ${OrIf} $1 != " /D="
        ${OrIf} $3 == $4
            MessageBox MB_OK|MB_ICONSTOP "无法确认安装位置参数。" /SD IDOK
            SetErrorLevel 10
            Quit
        ${EndIf}
    ${EndIf}
!endif
FunctionEnd

Function .onGUIEnd
    ; Native HWND destruction has removed the module callbacks and tooltips.
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::FreeLibrary(p $WizardControlsModule)'
    ${EndIf}
    System::Call 'gdi32::DeleteObject(p $HeadingFont)'
    System::Call 'gdi32::DeleteObject(p $WizardBodyFont)'
    System::Call 'gdi32::DeleteObject(p $WizardBodyCjkFont)'
    System::Call 'gdi32::DeleteObject(p $WizardSmallFont)'
    System::Call 'gdi32::DeleteObject(p $WizardActionFont)'
FunctionEnd

; Direct DIP scaling macros for the 660x428 outer window and 632x320 Studio Island page.
!macro WizardScale result pixels
    IntOp ${result} ${pixels} * $WizardDpi
    IntOp ${result} ${result} + 48
    IntOp ${result} ${result} / 96
!macroend

!macro PagePos control x y width height
    !insertmacro WizardScale $R4 ${x}
    !insertmacro WizardScale $R5 ${y}
    !insertmacro WizardScale $R6 ${width}
    !insertmacro WizardScale $R7 ${height}
    System::Call 'user32::SetWindowPos(p ${control}, p 0, i $R4, i $R5, i $R6, i $R7, i 0x14)'
!macroend

!macro WizardAction control left width
    !insertmacro WizardScale $R4 ${left}
    !insertmacro WizardScale $R5 378
    !insertmacro WizardScale $R6 ${width}
    !insertmacro WizardScale $R7 40
    System::Call 'user32::SetWindowPos(p ${control}, p 0, i $R4, i $R5, i $R6, i $R7, i 0x14)'
    SendMessage ${control} ${WM_SETFONT} $WizardActionFont 1
!macroend

!macro ThemeWizardControl control role tooltip
    ${If} $WizardThemeControl != 0
        System::Call '::$WizardThemeControl(p ${control}, i ${role}, w "${tooltip}")'
    ${EndIf}
!macroend

!macro SetStage stage
    ${If} $WizardSetStage != 0
        System::Call '::$WizardSetStage(p $HWNDPARENT, i ${stage}, w "v${VERSION}")'
    ${EndIf}
!macroend

!macro SetBackdrop page kind meta
    ${If} $WizardSetBackdrop != 0
        System::Call '::$WizardSetBackdrop(p ${page}, i ${kind}, w "${meta}")'
    ${EndIf}
!macroend

!macro ThemeWizardSurface entry control
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "${entry}") p.R9'
        ${If} $R9 != 0
            System::Call '::$R9(p ${control})'
        ${EndIf}
    ${EndIf}
!macroend

!macro HideWizardControl id
    GetDlgItem $0 $HWNDPARENT ${id}
    ShowWindow $0 ${SW_HIDE}
!macroend

!macro ThemeWizardText entry control font
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "${entry}") p.R9'
        ${If} $R9 != 0
            System::Call '::$R9(p ${control}, p ${font})'
        ${EndIf}
    ${EndIf}
!macroend

!macro WizardFont font size weight family
    !insertmacro WizardScale $R4 ${size}
    IntOp $R4 0 - $R4
    System::Call 'gdi32::CreateFontW(i $R4, i 0, i 0, i 0, i ${weight}, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, w "${family}") p.${font}'
!macroend

Function InitWizardLayout
    InitPluginsDir
    File "/oname=$PLUGINSDIR\DesktopWizardControls.dll" "DesktopWizardControls.dll"
    StrCpy $WizardThemeControl 0
    StrCpy $WizardSetStage 0
    StrCpy $WizardSetBackdrop 0
    System::Call 'kernel32::LoadLibraryW(w "$PLUGINSDIR\DesktopWizardControls.dll") p.r0'
    StrCpy $WizardControlsModule $0
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "ThemeControl") p.r0'
        StrCpy $WizardThemeControl $0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "SetWizardStage") p.r0'
        StrCpy $WizardSetStage $0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "SetPageBackdrop") p.r0'
        StrCpy $WizardSetBackdrop $0
    ${EndIf}
    System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i.r0'
    StrCpy $WizardDpi $0
    ${If} $WizardDpi < 1
        StrCpy $WizardDpi 96
    ${EndIf}
    !insertmacro WizardScale $R6 660
    !insertmacro WizardScale $R7 428
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i $R6, i $R7, i 0x16)'
    StrCpy $WizardPageInset 0
    !insertmacro WizardFont r1 14 700 "Microsoft YaHei UI"
    StrCpy $WizardActionFont $1
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "ThemeFrame") p.r0'
        ${If} $0 != 0
            System::Call '::$0(p $HWNDPARENT, w "${WizardCaption}", p $WizardActionFont) i.r1'
            ${If} $1 != 0
                !insertmacro WizardScale $WizardPageInset 14
            ${EndIf}
        ${EndIf}
    ${EndIf}

    ${If} $WizardPageInset == 0
        ; High-contrast fallback: ensure client area holds 660x428 DIPs under system caption.
        System::Call '*(i 0, i 0, i $R6, i $R7) p.r0'
        System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i.r1'
        System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i.r2'
        System::Call 'user32::AdjustWindowRectEx(p r0, i r1, i 0, i r2)'
        System::Call '*$0(i .r1, i .r2, i .r3, i .r4)'
        System::Free $0
        IntOp $3 $3 - $1
        IntOp $4 $4 - $2
        System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i r3, i r4, i 0x16)'
    ${EndIf}

    !insertmacro WizardScale $WizardClientWidth 632

    !insertmacro WizardFont r1 22 700 "Microsoft YaHei UI"
    StrCpy $HeadingFont $1
    !insertmacro WizardFont r1 14 400 "Segoe UI"
    StrCpy $WizardBodyFont $1
    !insertmacro WizardFont r1 14 400 "Microsoft YaHei UI"
    StrCpy $WizardBodyCjkFont $1
    !insertmacro WizardFont r1 12 400 "Microsoft YaHei UI"
    StrCpy $WizardSmallFont $1
    SetCtlColors $HWNDPARENT 13201E F3F2ED

    GetDlgItem $0 $HWNDPARENT 1018
    Call LayoutWizardPage

    !insertmacro HideWizardControl 1036
    !insertmacro HideWizardControl 1035
    !insertmacro HideWizardControl 1028
    !insertmacro HideWizardControl 1256
    !insertmacro HideWizardControl 1034
    !insertmacro HideWizardControl 1037
    !insertmacro HideWizardControl 1038
    !insertmacro HideWizardControl 1039
FunctionEnd

Function LayoutWizardPage
    !insertmacro WizardScale $R4 14
    !insertmacro WizardScale $R5 46
    !insertmacro WizardScale $R6 632
    !insertmacro WizardScale $R7 320
    System::Call 'user32::SetWindowPos(p r0, p 0, i $R4, i $R5, i $R6, i $R7, i 0x14)'
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "LayoutFramePage") p.R9'
        ${If} $R9 != 0
            System::Call '::$R9(p $HWNDPARENT, p r0)'
        ${EndIf}
    ${EndIf}
FunctionEnd

!macro PageLabelAt text x y width height font color bg
    ${NSD_CreateLabel} 0 0 1 1 "${text}"
    Pop $0
    !insertmacro PagePos $0 ${x} ${y} ${width} ${height}
    SendMessage $0 ${WM_SETFONT} ${font} 1
    SetCtlColors $0 ${color} ${bg}
!macroend

!macro PageHeadingAt title x y width latin
    !insertmacro PageLabelAt "${title}" ${x} ${y} ${width} 32 $HeadingFont 13201E FAF9F5
    !insertmacro ThemeWizardText ThemeHeading $0 ${latin}
!macroend

!macro PageCopyAt text x y width height
    !insertmacro PageLabelAt "${text}" ${x} ${y} ${width} ${height} $WizardBodyFont 4E5E5B FAF9F5
    !insertmacro ThemeWizardText ThemeBody $0 $WizardBodyCjkFont
!macroend

!macro PageButtons next nextRole nextTip cancel
    GetDlgItem $0 $HWNDPARENT 1
    !insertmacro WizardAction $0 532 116
    SendMessage $0 ${WM_SETTEXT} 0 "STR:${next}"
    !insertmacro ThemeWizardControl $0 ${nextRole} "${nextTip}"
    GetDlgItem $0 $HWNDPARENT 2
    !insertmacro WizardAction $0 430 96
    SendMessage $0 ${WM_SETTEXT} 0 "STR:${cancel}"
    !insertmacro ThemeWizardControl $0 0 "退出安装向导（未提交的文件不会改动系统）"
    ShowWindow $0 ${SW_SHOWNA}
!macroend

Function LayoutProgress
    !insertmacro SetStage 3
    !insertmacro PageButtons "等待完成" 1 "正在执行原子安装事务，完成后自动进入下一步" "取消"
    !insertmacro HideWizardControl 2
    !insertmacro HideWizardControl 3
    StrCpy $0 $mui.InstFilesPage
    Call LayoutWizardPage
    SetCtlColors $mui.InstFilesPage 13201E FAF9F5
    !insertmacro SetBackdrop $mui.InstFilesPage 3 ""

    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "正在安装 ${ProductName}", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressHeading $0
    !insertmacro PagePos $0 28 18 576 32
    SendMessage $0 ${WM_SETFONT} $HeadingFont 1
    SetCtlColors $0 13201E FAF9F5
    !insertmacro ThemeWizardText ThemeHeading $0 0

    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "正在展开核心运行环境并提交完整性校验事务，请勿关闭窗口…", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressCaption $0
    !insertmacro PagePos $0 28 56 576 24
    SendMessage $0 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $0 4E5E5B FAF9F5
    !insertmacro ThemeWizardText ThemeBody $0 $WizardBodyCjkFont

    GetDlgItem $0 $mui.InstFilesPage 1006
    !insertmacro PagePos $0 46 122 456 24
    SendMessage $0 ${WM_SETFONT} $WizardBodyCjkFont 1
    SetCtlColors $0 13201E FFFFFF

    GetDlgItem $0 $mui.InstFilesPage 1004
    !insertmacro PagePos $0 46 162 540 10
    System::Call 'uxtheme::SetWindowTheme(p r0, w "", w "")'
    SendMessage $0 0x0409 0 0x006A760F ; PBM_SETBARCOLOR
    SendMessage $0 0x2001 0 0x00E5E9E0 ; PBM_SETBKCOLOR
    Push $0
    Call LayoutProgressSummary
FunctionEnd

Function LayoutProgressSummary
    Pop $3
    StrCpy $WizardProgressStep 0
    ${If} $WizardControlsModule == 0
        Return
    ${EndIf}
    System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "ThemeProgress") p.r2'
    ${If} $2 == 0
        Return
    ${EndIf}
    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "0%", i 0x40000001, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r1'
    System::Call '::$2(p r3, p r1) i.r0'
    ${If} $0 == 0
        System::Call 'user32::DestroyWindow(p r1)'
        Return
    ${EndIf}
    !insertmacro PagePos $1 514 120 72 26
    SendMessage $1 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $1 0F766A FFFFFF
    ShowWindow $1 ${SW_SHOWNA}

    GetDlgItem $0 $mui.InstFilesPage 1006
    ShowWindow $0 ${SW_HIDE}
    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "正在核验目标安装环境…", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressStep $0
    !insertmacro PagePos $0 46 122 456 24
    SendMessage $0 ${WM_SETFONT} $WizardBodyCjkFont 1
    SetCtlColors $0 13201E FFFFFF
    ; MSAA uses the preceding visible label as the progress bar's accessible name.
    System::Call 'user32::SetWindowPos(p r3, p r0, i 0, i 0, i 0, i 0, i 0x13)'
FunctionEnd

!macro WizardInstallStep text
    ${IfNot} ${Silent}
    ${AndIf} $WizardProgressStep != 0
        SendMessage $WizardProgressStep ${WM_SETTEXT} 0 "STR:${text}"
    ${EndIf}
!macroend

Function ShowWelcome
    !insertmacro MUI_HEADER_TEXT "" ""
    !insertmacro SetStage 1
    !insertmacro PageButtons "继续安装" 6 "进入下一步选择安装磁盘与目录" "取消"
    nsDialogs::Create 1018
    Pop $WizardPage
    ${If} $WizardPage == "error"
        Abort
    ${EndIf}
    StrCpy $0 $WizardPage
    Call LayoutWizardPage
    SetCtlColors $WizardPage 13201E FAF9F5
    !insertmacro SetBackdrop $WizardPage 1 ""
    nsDialogs::Show
FunctionEnd

Function NormalizeDirectory
    normalize_trailing:
    StrLen $0 "$INSTDIR"
    ${If} $0 > 3
        StrCpy $0 "$INSTDIR" 1 -1
        ${If} $0 == "\"
            StrCpy $INSTDIR "$INSTDIR" -1
            Goto normalize_trailing
        ${EndIf}
    ${EndIf}
    ${GetFileName} "$INSTDIR" $0
    ${If} $0 == "${LegacyProductDirectory}"
        ReadRegStr $1 HKCU "${Registration}" "InstallLocation"
        ${If} $1 == $INSTDIR
            Return
        ${EndIf}
        ${GetParent} "$INSTDIR" $INSTDIR
        ${GetFileName} "$INSTDIR" $0
    ${EndIf}
    ${If} $0 != "${ProductDirectory}"
        StrCpy $0 "$INSTDIR" 1 -1
        ${If} $0 == "\"
            StrCpy $INSTDIR "$INSTDIR${ProductDirectory}"
        ${Else}
            StrCpy $INSTDIR "$INSTDIR\${ProductDirectory}"
        ${EndIf}
    ${EndIf}
FunctionEnd

Function NormalizeDataDirectory
    normalize_data_trailing:
    StrLen $0 "$DataDir"
    ${If} $0 > 3
        StrCpy $0 "$DataDir" 1 -1
        ${If} $0 == "\"
            StrCpy $DataDir "$DataDir" -1
            Goto normalize_data_trailing
        ${EndIf}
    ${EndIf}
    ${GetFileName} "$DataDir" $0
    ${If} $0 != "${DataDirectoryName}"
    ${AndIf} $0 != "17OS"
        StrCpy $0 "$DataDir" 1 -1
        ${If} $0 == "\"
            StrCpy $DataDir "$DataDir${DataDirectoryName}"
        ${Else}
            StrCpy $DataDir "$DataDir\${DataDirectoryName}"
        ${EndIf}
    ${EndIf}
    ${If} $DataDir == $INSTDIR
        ${GetParent} "$INSTDIR" $0
        StrCpy $0 "$0" 1 -1
        ${If} $0 == "\"
            ${GetParent} "$INSTDIR" $0
            StrCpy $DataDir "$0${DataDirectoryName}"
        ${Else}
            ${GetParent} "$INSTDIR" $0
            StrCpy $DataDir "$0\${DataDirectoryName}"
        ${EndIf}
    ${EndIf}
FunctionEnd

Function SyncDefaultDataDirectory
    ${If} $DataDir != ""
        Call NormalizeDataDirectory
        Return
    ${EndIf}
    ${If} $OldDataDir != ""
        StrCpy $DataDir $OldDataDir
        Call NormalizeDataDirectory
        Return
    ${EndIf}
    ${If} $INSTDIR != "$LOCALAPPDATA\Programs\${ProductDirectory}"
        ${GetParent} "$INSTDIR" $2
        StrCpy $3 "$2" 1 -1
        ${If} $3 == "\"
            StrCpy $DataDir "$2${DataDirectoryName}"
        ${Else}
            StrCpy $DataDir "$2\${DataDirectoryName}"
        ${EndIf}
    ${Else}
        StrCpy $DataDir "$LOCALAPPDATA\17OS"
    ${EndIf}
    Call NormalizeDataDirectory
FunctionEnd

Function FollowInstallDirectoryForData
    ${If} $DataDirCustom == "1"
        Return
    ${EndIf}
    ${GetParent} "$INSTDIR" $2
    StrCpy $3 "$2" 1 -1
    ${If} $3 == "\"
        StrCpy $DataDir "$2${DataDirectoryName}"
    ${Else}
        StrCpy $DataDir "$2\${DataDirectoryName}"
    ${EndIf}
    Call NormalizeDataDirectory
FunctionEnd

Function ShowDestination
    !insertmacro MUI_HEADER_TEXT "" ""
    Call NormalizeDirectory
    Call SyncDefaultDataDirectory
    !insertmacro SetStage 2
    !insertmacro PageButtons "开始安装" 6 "将程序与数据目录部署至所选位置" "取消"
    !insertmacro HideWizardControl 2
    GetDlgItem $0 $HWNDPARENT 3
    !insertmacro WizardAction $0 430 96
    SendMessage $0 ${WM_SETTEXT} 0 "STR:返回"
    !insertmacro ThemeWizardControl $0 0 "返回上一页查看产品特性概览"
    ShowWindow $0 ${SW_SHOWNA}
    nsDialogs::Create 1018
    Pop $WizardPage
    ${If} $WizardPage == "error"
        Abort
    ${EndIf}
    StrCpy $0 $WizardPage
    Call LayoutWizardPage
    SetCtlColors $WizardPage 13201E FAF9F5
    !insertmacro SetBackdrop $WizardPage 2 "$INSTDIR"

    ${NSD_CreateText} 0 0 1 1 "$INSTDIR"
    Pop $DirectoryBox
    !insertmacro PagePos $DirectoryBox 42 132 446 36
    SendMessage $DirectoryBox ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $DirectoryBox 13201E F5F5F0
    SendMessage $DirectoryBox ${EM_SETREADONLY} 1 0
    !insertmacro ThemeWizardSurface ThemePath $DirectoryBox
    ${NSD_CreateButton} 0 0 1 1 "浏览更改…"
    Pop $0
    !insertmacro PagePos $0 494 130 96 40
    SendMessage $0 ${WM_SETFONT} $WizardActionFont 1
    ${NSD_OnClick} $0 PickDestination
    !insertmacro ThemeWizardControl $0 0 "浏览并选择程序本体安装目录（推荐选择固态硬盘分区）"

    ${NSD_CreateText} 0 0 1 1 "$DataDir"
    Pop $DataDirectoryBox
    !insertmacro PagePos $DataDirectoryBox 42 242 446 36
    SendMessage $DataDirectoryBox ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $DataDirectoryBox 13201E F5F5F0
    SendMessage $DataDirectoryBox ${EM_SETREADONLY} 1 0
    !insertmacro ThemeWizardSurface ThemePath $DataDirectoryBox
    ${NSD_CreateButton} 0 0 1 1 "更改数据…"
    Pop $0
    !insertmacro PagePos $0 494 240 96 40
    SendMessage $0 ${WM_SETFONT} $WizardActionFont 1
    ${NSD_OnClick} $0 PickDataDestination
    !insertmacro ThemeWizardControl $0 0 "单独指定本地数据、缓存与已安装插件包的保存目录"

    nsDialogs::Show
FunctionEnd

Function PickDestination
    Pop $0
    StrCpy $0 $FolderPickerSelection
    ${If} $0 == ""
        StrCpy $0 $INSTDIR
    ${EndIf}
    nsDialogs::SelectFolderDialog "选择程序安装位置" "$0"
    Pop $0
    ${If} $0 != "error"
        StrCpy $2 $INSTDIR
        StrCpy $INSTDIR $0
        Call NormalizeDirectory
        ${If} $DataDirCustom == "1"
        ${AndIf} $INSTDIR == $DataDir
            StrCpy $INSTDIR $2
            MessageBox MB_OK|MB_ICONEXCLAMATION "程序安装目录不能与已选定的数据存储目录相同，请选择其他目录。"
            Return
        ${EndIf}
        StrCpy $FolderPickerSelection $0
        Call FollowInstallDirectoryForData
        ${NSD_SetText} $DirectoryBox "$INSTDIR"
        ${NSD_SetText} $DataDirectoryBox "$DataDir"
        !insertmacro SetBackdrop $WizardPage 2 "$INSTDIR"
    ${EndIf}
FunctionEnd

Function PickDataDestination
    Pop $0
    StrCpy $0 $DataPickerSelection
    ${If} $0 == ""
        StrCpy $0 $DataDir
    ${EndIf}
    nsDialogs::SelectFolderDialog "选择数据与插件存储位置" "$0"
    Pop $0
    ${If} $0 != "error"
        StrCpy $2 $DataDir
        StrCpy $DataDir $0
        Call NormalizeDataDirectory
        ${If} $DataDir == $INSTDIR
            StrCpy $DataDir $2
            MessageBox MB_OK|MB_ICONEXCLAMATION "数据存储目录不能与程序安装目录相同，请选择其他目录。"
            Return
        ${EndIf}
        StrCpy $DataPickerSelection $0
        StrCpy $DataDirCustom "1"
        ${NSD_SetText} $DataDirectoryBox "$DataDir"
    ${EndIf}
FunctionEnd

Function ShowCompletion
    ; The finish button alone applies completion options.
    SetErrorLevel $Result
    !insertmacro MUI_HEADER_TEXT "" ""
    !insertmacro PageButtons "完成" 1 "应用快捷入口选项并关闭安装向导" "关闭"
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 ${SW_HIDE}
    nsDialogs::Create 1018
    Pop $WizardPage
    ${If} $WizardPage == "error"
        Abort
    ${EndIf}
    StrCpy $0 $WizardPage
    Call LayoutWizardPage
    SetCtlColors $WizardPage 13201E FAF9F5

    ${If} $Result == "0"
    ${OrIf} $Result == "14"
        !insertmacro SetStage 4
        !insertmacro SetBackdrop $WizardPage 4 ""
        GetDlgItem $0 $HWNDPARENT 2
        ShowWindow $0 ${SW_HIDE}
        ${NSD_CreateCheckbox} 0 0 1 1 "创建桌面快捷方式 — 在当前账户桌面生成快速启动图标"
        Pop $DesktopChoice
        !insertmacro PagePos $DesktopChoice 32 98 568 45
        SendMessage $DesktopChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $DesktopChoice 2 "在当前 Windows 账户桌面创建十七°OS 快捷启动图标"
        ${NSD_CreateCheckbox} 0 0 1 1 "添加到开始菜单 — 固定至开始菜单应用列表，支持系统搜索"
        Pop $MenuChoice
        !insertmacro PagePos $MenuChoice 32 148 568 45
        SendMessage $MenuChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $MenuChoice 2 "将十七°OS 添加到开始菜单应用列表，支持系统搜索启动"
        SetCtlColors $DesktopChoice 13201E FFFFFF
        SetCtlColors $MenuChoice 13201E FFFFFF
        IntOp $1 $ShortcutChoices & 1
        ${If} $1 != 0
            ${NSD_Check} $DesktopChoice
        ${EndIf}
        IntOp $1 $ShortcutChoices & 2
        ${If} $1 != 0
            ${NSD_Check} $MenuChoice
        ${EndIf}
        ${NSD_CreateCheckbox} 0 0 1 1 "立即启动 ${ProductName} — 关闭安装向导并直接打开主工作台"
        Pop $LaunchChoice
        !insertmacro PagePos $LaunchChoice 32 199 568 45
        SendMessage $LaunchChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $LaunchChoice 2 "关闭安装向导后立即启动十七°OS 主工作台"
        SetCtlColors $LaunchChoice 13201E FFFFFF
        ${NSD_Check} $LaunchChoice
        !insertmacro PageLabelAt "" 28 256 576 46 $WizardSmallFont 86392D FAF9F5
        StrCpy $ShortcutStatus $0
        ${If} $Result == "14"
            ${NSD_SetText} $ShortcutStatus "$Detail"
        ${EndIf}
    ${Else}
        !insertmacro SetStage 5
        Call DescribeInstallFailure
        !insertmacro SetBackdrop $WizardPage 5 "$1	$2"
        ${If} $Result == "13"
        ${OrIf} $UncertainInstall == "1"
            !insertmacro PageButtons "关闭" 0 "退出安装向导并保留现场" "关闭"
            !insertmacro HideWizardControl 2
        ${Else}
            !insertmacro PageButtons "重试" 1 "重新核验目标环境并再次尝试安装" "关闭"
        ${EndIf}
    ${EndIf}
    nsDialogs::Show
FunctionEnd

Function DescribeInstallFailure
    StrCpy $1 "未能完成本次安装。"
    StrCpy $2 "$Detail"
    ${If} $Result == "13"
        StrCpy $1 "安装状态需要核对。请保留现场。"
        StrCpy $2 "请检查程序目录及恢复位置后再继续。$\r$\n$INSTDIR.previous"
    ${ElseIf} $UncertainInstall == "1"
        StrCpy $1 "无法确认安装事务的结果。"
        StrCpy $2 "请核对实际的程序位置。$\r$\n$INSTDIR"
    ${ElseIf} $Result == "11"
        StrCpy $1 "安装位置暂时被占用。"
        StrCpy $2 "请先关闭正在运行的 ${ProductName}，或等待其他安装完成，再重试。"
    ${ElseIf} $Result == "10"
        StrCpy $1 "安装位置或安装文件未通过核验。"
    ${ElseIf} $Result == "12"
        StrCpy $0 $Detail 28
        ${If} $0 == "S17_SETUP_PREVIOUS_RESTORED:"
            StrCpy $1 "上一版本已恢复，可以继续使用。"
            StrCpy $2 "Windows 阻止了程序文件替换。关闭使用该目录的程序后再试。"
        ${EndIf}
    ${ElseIf} $Result == "15"
        StrCpy $1 "程序文件已安装，卸载入口登记未完成。"
    ${ElseIf} $Result == "16"
        StrCpy $1 "未能检查现有快捷方式。程序文件尚未更改。"
    ${EndIf}
FunctionEnd

Function FinishCompletion
    ${If} $Result != "0"
    ${AndIf} $Result != "14"
        ${If} $Result != "13"
        ${AndIf} $UncertainInstall != "1"
            ${If} $Result == "12"
            ${AndIf} $Stage != ""
                StrCpy $0 $Detail 28
                ${If} $0 == "S17_SETUP_PREVIOUS_RESTORED:"
                    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" discard-empty-stage "$INSTDIR" "$Stage"'
                    Pop $0
                    Pop $1
                    ${If} $0 != "0"
                        DetailPrint "$1"
                    ${EndIf}
                ${EndIf}
            ${EndIf}
            ClearErrors
            Exec '"$EXEPATH" /D=$INSTDIR'
            ${If} ${Errors}
                MessageBox MB_OK|MB_ICONEXCLAMATION "无法重新打开安装向导。"
                Abort
            ${EndIf}
        ${EndIf}
        SetErrorLevel $Result
        Return
    ${EndIf}
    ${NSD_GetState} $DesktopChoice $0
    ${NSD_GetState} $MenuChoice $1
    StrCpy $ShortcutChoices $0
    ${If} $1 == ${BST_CHECKED}
        IntOp $ShortcutChoices $ShortcutChoices | 2
    ${EndIf}
!ifndef S17_SETUP_FIXTURE
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" shortcut-apply "$INSTDIR" $ShortcutChoices $ShortcutMode'
    Pop $0
    Pop $1
    ${If} $0 != "0"
        ${NSD_SetText} $ShortcutStatus "无法更新快捷方式。$\r$\n$1"
        Abort
    ${EndIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!endif
    ${NSD_GetState} $LaunchChoice $0
    ${If} $0 == ${BST_CHECKED}
        SetOutPath "$INSTDIR"
        ClearErrors
        Exec '"$INSTDIR\17OS.exe"'
        ${If} ${Errors}
            ${NSD_SetText} $ShortcutStatus "程序已安装。Windows 未能启动 ${ProductName}。"
            Abort
        ${EndIf}
    ${EndIf}
    SetErrorLevel $Result
FunctionEnd

!macro ExtractTransaction
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "DesktopSetupTransaction.exe"
!macroend

!macro RequireSuccess
    Pop $Result
    Pop $Detail
    ${If} $Result != "0"
    ${AndIf} $Result != "14"
        DetailPrint "$Detail"
        MessageBox MB_OK|MB_ICONSTOP "${ProductName} 未能继续。$\r$\n$Detail" /SD IDOK
        ${If} $Result == "error"
        ${OrIf} $Result == "timeout"
            StrCpy $Result 12
        ${EndIf}
        SetErrorLevel $Result
        Quit
    ${EndIf}
!macroend

!macro ReadInstallResult
    Pop $Result
    Pop $Detail
    ${If} $Result != "0"
    ${AndIf} $Result != "14"
        ${If} $Result == "error"
        ${OrIf} $Result == "timeout"
            StrCpy $UncertainInstall "1"
            StrCpy $Result 12
            StrCpy $Detail "无法取得安装事务结果。请核对程序位置。"
        ${EndIf}
        Goto install_result
    ${EndIf}
!macroend

!macro ReportCleanup
    ${If} $Result == "14"
        DetailPrint "$Detail"
        MessageBox MB_OK|MB_ICONEXCLAMATION "$Detail" /SD IDOK
        SetErrorLevel 14
    ${EndIf}
!macroend

!macro VerifyRegistration message
    ${If} ${Errors}
        MessageBox MB_OK|MB_ICONEXCLAMATION "${message}" /SD IDOK
        SetErrorLevel 15
        Quit
    ${EndIf}
!macroend

!macro VerifyShortcuts message
    Pop $0
    Pop $1
    ${If} $0 != "0"
        DetailPrint "$1"
        MessageBox MB_OK|MB_ICONEXCLAMATION "${message}$\r$\n$1" /SD IDOK
        SetErrorLevel 15
        Quit
    ${EndIf}
!macroend

!macro ReadShortcutOption option mask without
    ClearErrors
    ${GetOptions} "$0" "${option}" $1
    ${IfNot} ${Errors}
        ${If} $1 == 1
            IntOp $ShortcutChoices $ShortcutChoices | ${mask}
        ${ElseIf} $1 == 0
            IntOp $ShortcutChoices $ShortcutChoices & ${without}
        ${Else}
            DetailPrint "无效的快捷方式选项：${option}$1"
            SetErrorLevel 10
            Quit
        ${EndIf}
    ${EndIf}
!macroend

!ifndef S17_SETUP_FIXTURE
Function ReadShortcutChoices
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" shortcut-plan "$INSTDIR"'
    Pop $Result
    Pop $Detail
    ; DesktopSetupShortcuts reserves exit codes 32 through 35 for the four plans.
    ${If} $Result >= 32
    ${AndIf} $Result <= 35
        IntOp $ShortcutChoices $Result - 32
        StrCpy $Result 0
        Return
    ${EndIf}
    ${If} $Detail == ""
        StrCpy $Detail "Windows 无法完成快捷方式检查。请重试。"
    ${EndIf}
    StrCpy $Result 16
FunctionEnd
!endif

Function ReadSilentShortcutOptions
    ${If} ${Silent}
        ${GetParameters} $0
        !insertmacro ReadShortcutOption "/DesktopShortcut=" 1 2
        !insertmacro ReadShortcutOption "/StartMenuShortcut=" 2 1
        ClearErrors
        ${GetOptions} "$0" "/DataDir=" $1
        ${IfNot} ${Errors}
        ${AndIf} $1 != ""
            StrCpy $DataDir $1
            StrCpy $DataDirCustom "1"
            Call NormalizeDataDirectory
        ${EndIf}
    ${EndIf}
FunctionEnd

Section
    Call NormalizeDirectory
    Call SyncDefaultDataDirectory
    StrCpy $ShortcutMode "initial"
!ifndef S17_SETUP_FIXTURE
    ${If} $OldInstDir != ""
        StrCpy $ShortcutMode "upgrade"
    ${EndIf}
!endif
    !insertmacro ExtractTransaction
    ${If} ${Silent}
        ${GetParameters} $0
        ClearErrors
        ${GetOptions} "$0" "/RestorePrevious=" $1
        ${IfNot} ${Errors}
            ${If} $1 != "1"
                StrCpy $Result 10
                StrCpy $Detail "无效的前版恢复参数。"
                Goto install_result
            ${EndIf}
!ifndef S17_SETUP_FIXTURE
            ${If} $OldInstDir == ""
            ${OrIf} $OldInstDir != $INSTDIR
                StrCpy $Result 10
                StrCpy $Detail "只能在登记的 17 OS 安装目录恢复前版。"
                Goto install_result
            ${EndIf}
!endif
            nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" stop-owned "$INSTDIR"'
            Pop $0
            Pop $1
            nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" restore-previous "$INSTDIR"'
            Pop $Result
            Pop $Detail
!ifndef S17_SETUP_FIXTURE
            ${If} $Result == "0"
                ClearErrors
                WriteRegStr HKCU "${Registration}" "DisplayVersion" "$Detail"
                ${If} ${Errors}
                    StrCpy $Result 15
                    StrCpy $Detail "前版程序已恢复。Windows 未能更新版本登记。"
                ${EndIf}
            ${EndIf}
!endif
            Goto install_result
        ${EndIf}
    ${EndIf}
    !insertmacro WizardInstallStep "正在检查并平滑关闭运行中的旧版实例…"
!ifndef S17_SETUP_FIXTURE
    ${If} $OldInstDir != ""
    ${AndIf} $OldInstDir != $INSTDIR
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" stop-owned "$OldInstDir"'
        Pop $0
        Pop $1
    ${EndIf}
!endif
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" stop-owned "$INSTDIR"'
    Pop $0
    Pop $1
    !insertmacro WizardInstallStep "正在核验目标安装环境…"
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" check "$INSTDIR"'
    !insertmacro ReadInstallResult
!ifndef S17_SETUP_FIXTURE
    Call ReadShortcutChoices
    ${If} $Result != 0
        Goto install_result
    ${EndIf}
!else
    StrCpy $ShortcutChoices 2
!endif
    Call ReadSilentShortcutOptions
    ${GetParent} "$INSTDIR" $0
    ClearErrors
    GetTempFileName $Stage "$0"
    ${IfNot} ${Errors}
        Delete "$Stage"
        System::Call 'kernel32::CreateDirectoryW(w "$Stage", p 0) i .r1'
    ${Else}
        StrCpy $1 0
    ${EndIf}
    ${If} $1 != 1
        StrCpy $Detail "无法在目标卷上创建安装暂存目录。"
        StrCpy $Result 12
        Goto install_result
    ${EndIf}
    !insertmacro WizardInstallStep "正在展开签名核心运行文件…"
    ClearErrors
    !include "payload-files.nsh"
    SetOutPath "$Stage"
    File "desktop-install.tsv"
    WriteUninstaller "$Stage\Uninstall.exe"
    SetOutPath "$PLUGINSDIR"
    ${If} ${Errors}
        StrCpy $Detail "无法完成安装文件展开。暂存目录：$\r$\n$Stage"
        StrCpy $Result 12
        Goto install_result
    ${EndIf}
    !insertmacro WizardInstallStep "正在提交原子安装与回滚保护事务…"
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" install "$INSTDIR" "$Stage"'
    !insertmacro ReadInstallResult
!ifndef S17_SETUP_FIXTURE
    ${If} $OldInstDir != ""
    ${AndIf} $OldInstDir != $INSTDIR
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" shortcut-remove "$OldInstDir"'
        Pop $0
        Pop $1
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" uninstall "$OldInstDir"'
        Pop $0
        Pop $1
    ${EndIf}
    ${If} $OldDataDir != ""
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" write-storage-root "$INSTDIR" "$LOCALAPPDATA\17OS\storage-root.txt" "$DataDir" "$OldDataDir"'
    ${Else}
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" write-storage-root "$INSTDIR" "$LOCALAPPDATA\17OS\storage-root.txt" "$DataDir"'
    ${EndIf}
    !insertmacro ReadInstallResult
    ClearErrors
    WriteRegStr HKCU "${Registration}" "DisplayName" "${ProductName}"
    WriteRegStr HKCU "${Registration}" "Publisher" "${ProductName}"
    WriteRegStr HKCU "${Registration}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${Registration}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${Registration}" "DataLocation" "$DataDir"
    WriteRegStr HKCU "${Registration}" "DisplayIcon" "$INSTDIR\17OS.exe,0"
    WriteRegStr HKCU "${Registration}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${Registration}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${Registration}" "NoModify" 1
    WriteRegDWORD HKCU "${Registration}" "NoRepair" 1
    ${If} ${Errors}
        StrCpy $Detail "程序已安装。Windows 未能完整登记卸载入口，请再次运行安装程序。"
        StrCpy $Result 15
        Goto install_result
    ${EndIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    ${If} ${Silent}
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" shortcut-apply "$INSTDIR" $ShortcutChoices $ShortcutMode'
        !insertmacro VerifyShortcuts "程序已安装。Windows 未能更新所选快捷方式，请再次运行安装程序。"
    ${EndIf}
!endif
    install_result:
    ${If} $Result != "0"
        DetailPrint "$Detail"
    ${EndIf}
    ${If} ${Silent}
        SetErrorLevel $Result
    ${Else}
        SetAutoClose true
        !insertmacro WizardInstallStep "程序事务已返回"
        SendMessage $WizardProgressHeading ${WM_SETTEXT} 0 "STR:查看安装结果"
        SendMessage $WizardProgressCaption ${WM_SETTEXT} 0 "STR:程序事务已返回状态。"
    ${EndIf}
SectionEnd

Function un.onInit
    SetRegView 64
    SetShellVarContext current
FunctionEnd

Section "Uninstall"
    !insertmacro ExtractTransaction
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" uninstall "$INSTDIR"'
    !insertmacro RequireSuccess
!ifndef S17_SETUP_FIXTURE
    ReadRegStr $0 HKCU "${Registration}" "InstallLocation"
    ${If} $0 == $INSTDIR
        nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" shortcut-remove "$INSTDIR"'
        !insertmacro VerifyShortcuts "程序文件已移除。Windows 未能完成所属快捷方式的清理。"
        ClearErrors
        DeleteRegKey HKCU "${Registration}"
        !insertmacro VerifyRegistration "程序文件已移除。Windows 未能删除已安装应用登记。"
    ${EndIf}
!endif
    !insertmacro ReportCleanup
SectionEnd
