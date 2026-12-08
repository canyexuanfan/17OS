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
Var DesktopChoice
Var MenuChoice
Var LaunchChoice
Var ShortcutStatus
Var UncertainInstall
Var WizardDpi
Var WizardFrameX
Var WizardFrameY
Var WizardClientWidth
Var WizardPageInset
Var WizardBodyFont
Var WizardBodyCjkFont
Var WizardSmallFont
Var WizardActionFont
Var WizardControlsModule
Var WizardThemeControl
Var WizardProgressHeading
Var WizardProgressCaption
Var WizardProgressStep

!define MUI_BGCOLOR "F9F8F4"
!define MUI_TEXTCOLOR "172423"
!define MUI_ICON "desktop-mark.ico"
!define MUI_UNICON "desktop-mark.ico"
!define MUI_ABORTWARNING
!define MUI_CUSTOMFUNCTION_GUIINIT InitWizardLayout
Page custom ShowWelcome
Page custom ShowDestination
!define MUI_PAGE_HEADER_TEXT "正在安装"
!define MUI_PAGE_HEADER_SUBTEXT "正在展开本地程序文件。"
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
    ${If} $0 == $CMDLINE
        ReadRegStr $1 HKCU "${Registration}" "InstallLocation"
        ${If} $1 != ""
            StrCpy $INSTDIR $1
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

; All geometry below uses the approved 96-DPI window coordinates with the
; same nsDialogs controls and NSIS dialog actions under either frame.
!macro WizardScale result pixels
    IntOp ${result} ${pixels} * $WizardDpi
    IntOp ${result} ${result} + 48
    IntOp ${result} ${result} / 96
!macroend

; The fractional argument is expressed in sixteenths of a DIP.
!macro WizardScaleFraction result whole fraction
    !if ${fraction} == 0
        !insertmacro WizardScale ${result} ${whole}
    !else
        IntOp ${result} ${whole} * 16
        IntOp ${result} ${result} + ${fraction}
        IntOp ${result} ${result} * $WizardDpi
        IntOp ${result} ${result} + 768
        IntOp ${result} ${result} / 1536
    !endif
!macroend

!macro WizardPosition control x y width height relative flags
    !insertmacro WizardPositionFraction ${control} ${x} ${y} 0 ${width} ${height} 0 ${relative} ${flags}
!macroend

!macro WizardPositionFraction control x y subY width height subHeight relative flags
    !insertmacro WizardScale $R4 ${x}
    !insertmacro WizardScale $R6 ${width}
    !insertmacro WizardScaleFraction $R7 ${height} ${subHeight}
    IntOp $R4 $R4 - $WizardFrameX
    !if "${relative}" == "outer"
        !insertmacro WizardScaleFraction $R5 ${y} ${subY}
        IntOp $R5 $R5 - $WizardFrameY
    !else
        ; Round the absolute position once before subtracting the page origin.
        IntOp $R4 $R4 - $WizardPageInset
        IntOp $R5 ${y} + 43
        !insertmacro WizardScaleFraction $R5 $R5 ${subY}
        !insertmacro WizardScale $R8 43
        IntOp $R5 $R5 - $R8
    !endif
    System::Call 'user32::SetWindowPos(p ${control}, p 0, i $R4, i $R5, i $R6, i $R7, i ${flags})'
!macroend

!macro WizardAction control left
    !insertmacro WizardPositionFraction ${control} ${left} 338 8 76 34 0 outer 0x14
    SendMessage ${control} ${WM_SETFONT} $WizardActionFont 1
!macroend

!macro ThemeWizardControl control role tooltip
    ${If} $WizardThemeControl != 0
        System::Call '::$WizardThemeControl(p ${control}, i ${role}, w "${tooltip}")'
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
    System::Call 'kernel32::LoadLibraryW(w "$PLUGINSDIR\DesktopWizardControls.dll") p.r0'
    StrCpy $WizardControlsModule $0
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "ThemeControl") p.r0'
        StrCpy $WizardThemeControl $0
    ${EndIf}
    System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i.r0'
    StrCpy $WizardDpi $0
    ${If} $WizardDpi < 1
        StrCpy $WizardDpi 96
    ${EndIf}
    !insertmacro WizardScale $R6 632
    !insertmacro WizardScale $R7 388
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i $R6, i $R7, i 0x16)'
    StrCpy $WizardPageInset 0
    ; The approved web font stack resolves weight 600 to this installed Bold face.
    !insertmacro WizardFont r1 14 700 "Microsoft YaHei UI"
    StrCpy $WizardActionFont $1
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "ThemeFrame") p.r0'
        ${If} $0 != 0
            System::Call '::$0(p $HWNDPARENT, w "${WizardCaption}", p $WizardActionFont) i.r1'
            ${If} $1 != 0
                !insertmacro WizardScale $WizardPageInset 1
            ${EndIf}
        ${EndIf}
    ${EndIf}

    ; Derive the client origin from the actual caption and border.
    System::Call '*(i 0, i 0, i 0, i 0) p.r0'
    System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r0)'
    System::Call '*$0(i .r1, i .r2)'
    System::Call '*(i 0, i 0) p.r3'
    System::Call 'user32::ClientToScreen(p $HWNDPARENT, p r3)'
    System::Call '*$3(i .r4, i .r5)'
    IntOp $WizardFrameX $4 - $1
    IntOp $WizardFrameY $5 - $2
    System::Free $3
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r0)'
    System::Call '*$0(i, i, i .r1)'
    StrCpy $WizardClientWidth $1
    IntOp $WizardClientWidth $WizardClientWidth - $WizardPageInset
    IntOp $WizardClientWidth $WizardClientWidth - $WizardPageInset
    System::Free $0

    !insertmacro WizardFont r1 24 650 "Microsoft YaHei UI"
    StrCpy $HeadingFont $1
    !insertmacro WizardFont r1 14 400 "Segoe UI"
    StrCpy $WizardBodyFont $1
    !insertmacro WizardFont r1 14 400 "Microsoft YaHei UI"
    StrCpy $WizardBodyCjkFont $1
    !insertmacro WizardFont r1 12 400 "Segoe UI"
    StrCpy $WizardSmallFont $1
    SetCtlColors $HWNDPARENT 172423 F9F8F4

    GetDlgItem $0 $HWNDPARENT 1018
    Call LayoutWizardPage

    ${If} $WizardPageInset != 0
        !insertmacro HideWizardControl 1036
        !insertmacro HideWizardControl 1035
    ${Else}
        GetDlgItem $0 $HWNDPARENT 1036
        !insertmacro WizardScale $R5 42
        IntOp $R5 $R5 - $WizardFrameY
        Call LayoutWizardRule
        GetDlgItem $0 $HWNDPARENT 1035
        !insertmacro WizardScale $R5 323
        IntOp $R5 $R5 - $WizardFrameY
        Call LayoutWizardRule
    ${EndIf}

    !insertmacro HideWizardControl 1028
    !insertmacro HideWizardControl 1256
    !insertmacro HideWizardControl 1034
    !insertmacro HideWizardControl 1037
    !insertmacro HideWizardControl 1038
    !insertmacro HideWizardControl 1039
FunctionEnd

Function LayoutWizardPage
    !insertmacro WizardScale $R5 43
    IntOp $R5 $R5 - $WizardFrameY
    !insertmacro WizardScale $R7 323
    !insertmacro WizardScale $R8 43
    IntOp $R7 $R7 - $R8
    System::Call 'user32::SetWindowPos(p r0, p 0, i $WizardPageInset, i $R5, i $WizardClientWidth, i $R7, i 0x14)'
    ${If} $WizardControlsModule != 0
        System::Call 'kernel32::GetProcAddress(p $WizardControlsModule, m "LayoutFramePage") p.R9'
        ${If} $R9 != 0
            System::Call '::$R9(p $HWNDPARENT, p r0)'
        ${EndIf}
    ${EndIf}
FunctionEnd

Function LayoutWizardRule
    System::Call 'user32::GetWindowLongW(p r0, i -16) i.r1'
    IntOp $1 $1 & 0xffffffe0
    System::Call 'user32::SetWindowLongW(p r0, i -16, i r1)'
    SetCtlColors $0 D5DAD7 D5DAD7
    !insertmacro WizardScale $R7 1
    System::Call 'user32::SetWindowPos(p r0, p 0, i $WizardPageInset, i $R5, i $WizardClientWidth, i $R7, i 0x14)'
FunctionEnd

!macro PageLabel text y width height font color
    ${NSD_CreateLabel} 0 0 1 1 "${text}"
    Pop $0
    !insertmacro WizardPosition $0 33 ${y} ${width} ${height} page 0x14
    SendMessage $0 ${WM_SETFONT} ${font} 1
    SetCtlColors $0 ${color} F9F8F4
!macroend

!macro PageHeading title y latin
    !insertmacro PageLabel "${title}" ${y} 566 31 $HeadingFont 172423
    !insertmacro ThemeWizardText ThemeHeading $0 ${latin}
!macroend

!macro PageCopy text y height
    !insertmacro PageLabel "${text}" ${y} 532 ${height} $WizardBodyFont 50615F
    !insertmacro ThemeWizardText ThemeBody $0 $WizardBodyCjkFont
!macroend

!macro PageButtons next nextTip cancel
    GetDlgItem $0 $HWNDPARENT 1
    !insertmacro WizardAction $0 537
    SendMessage $0 ${WM_SETTEXT} 0 "STR:${next}"
    !insertmacro ThemeWizardControl $0 1 "${nextTip}"
    GetDlgItem $0 $HWNDPARENT 2
    !insertmacro WizardAction $0 453
    SendMessage $0 ${WM_SETTEXT} 0 "STR:${cancel}"
    !insertmacro ThemeWizardControl $0 0 "退出安装向导"
    ShowWindow $0 ${SW_SHOWNA}
!macroend

Function LayoutProgress
    !insertmacro PageButtons "完成" "等待本次安装提交完成" "取消"
    !insertmacro HideWizardControl 2
    !insertmacro HideWizardControl 3
    StrCpy $0 $mui.InstFilesPage
    Call LayoutWizardPage

    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "正在安装", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressHeading $0
    !insertmacro WizardPosition $0 33 26 566 31 page 0x14
    SendMessage $0 ${WM_SETFONT} $HeadingFont 1
    SetCtlColors $0 172423 F9F8F4
    !insertmacro ThemeWizardText ThemeHeading $0 0
    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "正在展开本地程序文件。", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressCaption $0
    !insertmacro WizardPosition $0 33 67 532 22 page 0x14
    SendMessage $0 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $0 50615F F9F8F4
    !insertmacro ThemeWizardText ThemeBody $0 $WizardBodyCjkFont

    GetDlgItem $0 $mui.InstFilesPage 1006
    !insertmacro WizardPosition $0 33 111 566 22 page 0x14
    SendMessage $0 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $0 50615F F9F8F4
    GetDlgItem $0 $mui.InstFilesPage 1004
    ; Use the reference progress track offset before rounding to device pixels.
    !insertmacro WizardPositionFraction $0 33 138 9 566 8 0 page 0x14
    System::Call 'uxtheme::SetWindowTheme(p r0, w "", w "")'
    SendMessage $0 0x0409 0 0x006F7B14 ; PBM_SETBARCOLOR
    SendMessage $0 0x2001 0 0x00E2E8DF ; PBM_SETBKCOLOR
    Push $0
    Call LayoutProgressSummary
    SetCtlColors $mui.InstFilesPage 172423 F9F8F4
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
    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "", i 0x40000002, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r1'
    System::Call '::$2(p r3, p r1) i.r0'
    ${If} $0 == 0
        System::Call 'user32::DestroyWindow(p r1)'
        Return
    ${EndIf}
    !insertmacro WizardPosition $1 523 111 76 22 page 0x14
    SendMessage $1 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $1 172423 F9F8F4
    ShowWindow $1 ${SW_SHOWNA}

    GetDlgItem $0 $mui.InstFilesPage 1006
    ShowWindow $0 ${SW_HIDE}
    System::Call 'user32::CreateWindowExW(i 0, w "Static", w "检查安装位置", i 0x50000000, i 0, i 0, i 1, i 1, p $mui.InstFilesPage, p 0, p 0, p 0) p.r0'
    StrCpy $WizardProgressStep $0
    !insertmacro WizardPosition $0 33 111 482 22 page 0x14
    SendMessage $0 ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $0 172423 F9F8F4
    ; MSAA uses the preceding visible label as the progress bar's name.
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
    !insertmacro PageButtons "继续" "选择安装位置" "取消"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == "error"
        Abort
    ${EndIf}
    Call LayoutWizardPage
    SetCtlColors $0 172423 F9F8F4
    ${NSD_CreateIcon} 0 0 1 1 ""
    Pop $0
    !insertmacro WizardPosition $0 33 66 56 56 page 0x14
    !insertmacro ThemeWizardSurface ThemeWelcomeMark $0
    SetCtlColors $0 172423 F9F8F4
    !insertmacro PageHeading "安装 ${ProductName}" 138 $HeadingFont
    !insertmacro PageCopy "安装到当前 Windows 账户。已有任务、设置和项目文件会保留。" 179 28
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

Function ShowDestination
    !insertmacro MUI_HEADER_TEXT "" ""
    Call NormalizeDirectory
    !insertmacro PageButtons "安装" "开始安装程序文件" "取消"
    !insertmacro HideWizardControl 2
    GetDlgItem $0 $HWNDPARENT 3
    !insertmacro WizardAction $0 453
    SendMessage $0 ${WM_SETTEXT} 0 "STR:返回"
    !insertmacro ThemeWizardControl $0 0 "返回欢迎页"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == "error"
        Abort
    ${EndIf}
    Call LayoutWizardPage
    SetCtlColors $0 172423 F9F8F4
    !insertmacro PageHeading "确认安装位置" 26 0
    !insertmacro PageCopy "此处显示实际程序目录。新装使用 ${ProductDirectory} 文件夹。" 67 24
    !insertmacro PageLabel "安装到" 104 566 22 $WizardActionFont 172423
    ${NSD_CreateText} 0 0 1 1 "$INSTDIR"
    Pop $DirectoryBox
    !insertmacro WizardPosition $DirectoryBox 33 133 482 35 page 0x14
    SendMessage $DirectoryBox ${WM_SETFONT} $WizardBodyFont 1
    SetCtlColors $DirectoryBox 172423 FFFEFA
    SendMessage $DirectoryBox ${EM_SETREADONLY} 1 0
    !insertmacro ThemeWizardSurface ThemePath $DirectoryBox
    ${NSD_CreateButton} 0 0 1 1 "更改…"
    Pop $0
    !insertmacro WizardPosition $0 523 133 76 35 page 0x14
    SendMessage $0 ${WM_SETFONT} $WizardActionFont 1
    ${NSD_OnClick} $0 PickDestination
    !insertmacro ThemeWizardControl $0 0 "选择其他安装位置"
    !insertmacro PageLabel "默认位置适用于当前 Windows 账户。" 178 566 20 $WizardSmallFont 50615F
    nsDialogs::Show
FunctionEnd

Function PickDestination
    Pop $0
    StrCpy $0 $FolderPickerSelection
    ${If} $0 == ""
        StrCpy $0 $INSTDIR
    ${EndIf}
    nsDialogs::SelectFolderDialog "选择安装位置" "$0"
    Pop $0
    ${If} $0 != "error"
        StrCpy $FolderPickerSelection $0
        StrCpy $INSTDIR $0
        Call NormalizeDirectory
        ${NSD_SetText} $DirectoryBox "$INSTDIR"
    ${EndIf}
FunctionEnd

Function ShowCompletion
    ; The finish button alone applies completion options.
    SetErrorLevel $Result
    !insertmacro MUI_HEADER_TEXT "" ""
    !insertmacro PageButtons "完成" "应用所选完成选项并关闭向导" "关闭"
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 ${SW_HIDE}
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == "error"
        Abort
    ${EndIf}
    Call LayoutWizardPage
    SetCtlColors $0 172423 F9F8F4

    ${If} $Result == "0"
    ${OrIf} $Result == "14"
        GetDlgItem $0 $HWNDPARENT 2
        ShowWindow $0 ${SW_HIDE}
        !insertmacro PageHeading "安装完成" 26 0
        !insertmacro PageCopy "${ProductName} 已安装。" 67 24
        !insertmacro PageLabel "完成选项" 99 566 22 $WizardActionFont 172423
        ${NSD_CreateCheckbox} 0 0 1 1 "创建桌面快捷方式"
        Pop $DesktopChoice
        !insertmacro WizardPositionFraction $DesktopChoice 33 123 9 566 35 11 page 0x14
        SendMessage $DesktopChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $DesktopChoice 2 "在当前 Windows 账户的桌面创建入口"
        ${NSD_CreateCheckbox} 0 0 1 1 "添加到开始菜单"
        Pop $MenuChoice
        !insertmacro WizardPositionFraction $MenuChoice 33 160 9 566 35 11 page 0x14
        SendMessage $MenuChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $MenuChoice 2 "在当前 Windows 账户的开始菜单创建入口"
        SetCtlColors $DesktopChoice 172423 F9F8F4
        SetCtlColors $MenuChoice 172423 F9F8F4
        IntOp $1 $ShortcutChoices & 1
        ${If} $1 != 0
            ${NSD_Check} $DesktopChoice
        ${EndIf}
        IntOp $1 $ShortcutChoices & 2
        ${If} $1 != 0
            ${NSD_Check} $MenuChoice
        ${EndIf}
        ${NSD_CreateCheckbox} 0 0 1 1 "启动 ${ProductName}"
        Pop $LaunchChoice
        !insertmacro WizardPositionFraction $LaunchChoice 33 197 9 566 35 11 page 0x14
        SendMessage $LaunchChoice ${WM_SETFONT} $WizardBodyCjkFont 1
        !insertmacro ThemeWizardControl $LaunchChoice 2 "完成后打开 ${ProductName}"
        SetCtlColors $LaunchChoice 172423 F9F8F4
        !insertmacro PageLabel "" 234 566 44 $WizardSmallFont 86392D
        StrCpy $ShortcutStatus $0
        ${If} $Result == "14"
            ${NSD_SetText} $ShortcutStatus "$Detail"
        ${EndIf}
    ${Else}
        !insertmacro PageHeading "安装未完成" 26 0
        Call DescribeInstallFailure
        !insertmacro PageCopy "$1" 67 24
        !insertmacro PageLabel "$2" 103 566 160 $WizardBodyFont 86392D
        SetCtlColors $0 86392D F8ECE7
        !insertmacro ThemeWizardSurface ThemeNotice $0
        ${If} $Result == "13"
        ${OrIf} $UncertainInstall == "1"
            !insertmacro PageButtons "关闭" "退出安装向导" "关闭"
            !insertmacro HideWizardControl 2
        ${Else}
            !insertmacro PageButtons "重试" "重新核验并尝试安装" "关闭"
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
    ${EndIf}
FunctionEnd

Section
    Call NormalizeDirectory
!ifndef S17_SETUP_FIXTURE
    ReadRegStr $0 HKCU "${Registration}" "InstallLocation"
    ${If} $0 != ""
    ${AndIf} $0 != $INSTDIR
        StrCpy $Detail "请在已安装的位置升级：$\r$\n$0"
        StrCpy $Result 10
        Goto install_result
    ${EndIf}
    StrCpy $ShortcutMode "initial"
    ${If} $0 == $INSTDIR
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
            ReadRegStr $0 HKCU "${Registration}" "InstallLocation"
            ${If} $0 == ""
            ${OrIf} $0 != $INSTDIR
                StrCpy $Result 10
                StrCpy $Detail "只能在登记的 17 OS 安装目录恢复前版。"
                Goto install_result
            ${EndIf}
!endif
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
    !insertmacro WizardInstallStep "展开安装包"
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
    !insertmacro WizardInstallStep "提交安装"
    nsExec::ExecToStack '"$PLUGINSDIR\DesktopSetupTransaction.exe" install "$INSTDIR" "$Stage"'
    !insertmacro ReadInstallResult
!ifndef S17_SETUP_FIXTURE
    ClearErrors
    WriteRegStr HKCU "${Registration}" "DisplayName" "${ProductName}"
    WriteRegStr HKCU "${Registration}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${Registration}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${Registration}" "DisplayIcon" "$INSTDIR\17OS.exe"
    WriteRegStr HKCU "${Registration}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${Registration}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${Registration}" "NoModify" 1
    WriteRegDWORD HKCU "${Registration}" "NoRepair" 1
    ${If} ${Errors}
        StrCpy $Detail "程序已安装。Windows 未能完整登记卸载入口，请再次运行安装程序。"
        StrCpy $Result 15
        Goto install_result
    ${EndIf}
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
