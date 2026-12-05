; Older Windows packages can fail during silent uninstall after Desktop exits.
; Preserve affected default per-user installs and replace their program files in place.
!macro customCheckAppRunning
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R6
  ${While} $R6 == 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +3
    SetErrorLevel 2
    Quit
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R6
  ${EndWhile}
  ${If} $R6 != 603
    DetailPrint "Cannot verify whether MAZETTO Desktop is running."
    SetErrorLevel 2
    Quit
  ${EndIf}

  !ifndef BUILD_UNINSTALLER
    ReadRegStr $R6 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ReadRegStr $R7 HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${If} $installMode == "CurrentUser"
    ${AndIf} $R6 == "$LOCALAPPDATA\Programs\${PRODUCT_NAME}"
    ${AndIf} $INSTDIR == $R6
      ${If} $R7 == "0.1.115"
      ${OrIf} $R7 == "0.1.116"
      ${OrIf} $R7 == "0.1.117"
      ${OrIf} $R7 == "0.1.118"
      ${OrIf} $R7 == "0.1.119"
      ${OrIf} $R7 == "0.1.120"
      ${OrIf} $R7 == "0.1.121"
        ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
          System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .s'
          Pop $R9
          IntOp $R9 $R9 & 0x400
          ${If} $R9 != 0
            MessageBox MB_OK|MB_ICONEXCLAMATION "Cannot preserve an installation directory that is a Windows link." /SD IDOK
            SetErrorLevel 2
            Quit
          ${EndIf}
          StrCpy $R8 "$INSTDIR.previous-$R7"
          ${If} ${FileExists} "$R8"
            MessageBox MB_OK|MB_ICONEXCLAMATION "A MAZETTO Desktop rollback folder already exists. Move that copy before retrying." /SD IDOK
            SetErrorLevel 2
            Quit
          ${EndIf}

          ; Rename within the same user directory. This also refuses files
          ; Windows still has open. Application data lives in AppData separately.
          SetOutPath "$TEMP"
          ClearErrors
          Rename "$INSTDIR" "$R8"
          ${If} ${Errors}
            MessageBox MB_OK|MB_ICONEXCLAMATION "Could not preserve the old MAZETTO Desktop installation. Close Desktop and retry." /SD IDOK
            SetErrorLevel 2
            Quit
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
  !endif
!macroend
