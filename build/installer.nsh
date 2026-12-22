; Extra installer page, shown after the folder is chosen (see nsis in electron-builder.yml).
; - Uninstalling deletes the whole install folder, so the app always gets a folder of its own.
;   electron-builder only checks that the path contains the app name somewhere.
; - A folder that cannot be written to is reported here, before anything is copied.
!macro customPageAfterChangeDir
  ; "D:\" may be chosen: useOwnFolder turns it into "D:\<app name>".
  AllowRootDirInstall true

  Page custom confirmFolderPage

  ; $0 = "1" when $INSTDIR is missing or empty
  Function installFolderIsEmpty
    StrCpy $0 "1"
    FindFirst $1 $2 "$INSTDIR\*.*"
    ${DoUntil} $2 == ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        StrCpy $0 "0"
        ${ExitDo}
      ${EndIf}
      FindNext $1 $2
    ${Loop}
    FindClose $1
  FunctionEnd

  Function useOwnFolder
    ${Do}
      ; an earlier installation of this app
      ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
        ${ExitDo}
      ${EndIf}

      Call installFolderIsEmpty
      ${GetFileName} "$INSTDIR" $1
      ${If} $0 == "1"
      ${AndIf} $1 == "${APP_FILENAME}"
        ${ExitDo}
      ${EndIf}

      ; "D:\" keeps its backslash, other paths have none
      StrCpy $1 $INSTDIR 1 -1
      ${If} $1 == "\"
        StrCpy $INSTDIR $INSTDIR -1
      ${EndIf}
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${Loop}
  FunctionEnd

  ; $0 = "1" when files can be created in $INSTDIR
  Function installFolderIsWritable
    StrCpy $0 "0"
    StrCpy $2 "0"
    ${IfNot} ${FileExists} "$INSTDIR\*.*"
      StrCpy $2 "1"
    ${EndIf}
    ClearErrors
    CreateDirectory "$INSTDIR"
    GetTempFileName $1 "$INSTDIR"
    ${IfNot} ${Errors}
    ${AndIf} ${FileExists} "$1"
      StrCpy $0 "1"
      Delete "$1"
    ${EndIf}
    ; leave no empty folder behind if the person goes back or cancels
    ${If} $2 == "1"
      RMDir "$INSTDIR"
    ${EndIf}
    ClearErrors
  FunctionEnd

  Function confirmFolderPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    Call useOwnFolder
    Call installFolderIsWritable
    StrCpy $3 $0

    ${If} $LANGUAGE == 2052
    ${OrIf} $LANGUAGE == 1028
      StrCpy $4 "确认安装位置"
      StrCpy $5 "应用会安装到它自己的文件夹里。"
      StrCpy $6 "安装到："
      StrCpy $7 "点击“安装”开始。想换位置，请点击“上一步”。"
      StrCpy $8 "无法写入这个文件夹。请点击“上一步”换一个文件夹，或者选择为所有用户安装（需要管理员权限）。"
    ${Else}
      StrCpy $4 "Confirm the install location"
      StrCpy $5 "The app is installed in a folder of its own."
      StrCpy $6 "Install to:"
      StrCpy $7 "Click Install to start. To change the location, click Back."
      StrCpy $8 "This folder cannot be written to. Click Back and choose another folder, or install for all users (administrator rights required)."
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "$4" "$5"
    nsDialogs::Create 1018
    Pop $1
    ${NSD_CreateLabel} 0 0 100% 12u "$6"
    Pop $1
    ${NSD_CreateText} 0 14u 100% 13u "$INSTDIR"
    Pop $1
    SendMessage $1 ${EM_SETREADONLY} 1 0
    ${If} $3 == "1"
      ${NSD_CreateLabel} 0 38u 100% 30u "$7"
    ${Else}
      ${NSD_CreateLabel} 0 38u 100% 30u "$8"
    ${EndIf}
    Pop $1

    GetDlgItem $1 $HWNDPARENT 1
    EnableWindow $1 $3
    nsDialogs::Show
  FunctionEnd
!macroend
