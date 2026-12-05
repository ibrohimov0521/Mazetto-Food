; Older Windows packages can fail during silent uninstall after Desktop exits.
; Preserve affected default per-user installs and replace their program files in place.
Var MAZETTO_USER_INSTALL_DIR
Var MAZETTO_MACHINE_INSTALL_DIR
Var MAZETTO_RETRY_INSTALL_DIR

!macro customInit
  ; Cache paths before an old uninstaller can remove its registry entries.
  ReadRegStr $MAZETTO_USER_INSTALL_DIR HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ReadRegStr $MAZETTO_MACHINE_INSTALL_DIR HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
!macroend

; electron-builder's normal retry uses the system TEMP drive. A second retry on the old
; installation's own volume can recover updates when those drives differ.
Function MAZETTO_RetryFailedUninstall
  Pop $MAZETTO_RETRY_INSTALL_DIR
  ${If} $R0 != 0
    ${If} $MAZETTO_RETRY_INSTALL_DIR == ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "Eski MAZETTO Desktop joylashuvi topilmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${IfNot} ${FileExists} "$PLUGINSDIR\old-uninstaller.exe"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Eski MAZETTO Desktop o'chirgichi ishga tushmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}

    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Eski dastur fayllari odatdagi usulda yangilanmadi (xato $R0). Shu diskda xavfsiz qayta urinib ko'rilsinmi? Sozlamalar saqlanadi." /SD IDCANCEL IDRETRY mazetto_retry_same_volume
    SetErrorLevel 2
    Quit

  mazetto_retry_same_volume:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R7
    ${If} $R7 == 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "MAZETTO Desktop hali ishlayapti. Uni yoping va o'rnatishni qayta boshlang."
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R7 != 603
      MessageBox MB_OK|MB_ICONEXCLAMATION "MAZETTO Desktop holatini tekshirib bo'lmadi. O'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}

    ClearErrors
    GetFullPathName $R2 "$MAZETTO_RETRY_INSTALL_DIR\.."
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Xavfsiz yangilash yo'li tayyorlanmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}

    ReadEnvStr $R3 "TEMP"
    ReadEnvStr $R4 "TMP"
    System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", w "$R2") i .s'
    Pop $R5
    System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", w "$R2") i .s'
    Pop $R6
    ${If} $R5 == 0
    ${OrIf} $R6 == 0
      System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", w "$R3") i .s'
      Pop $R5
      System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", w "$R4") i .s'
      Pop $R6
      MessageBox MB_OK|MB_ICONEXCLAMATION "Xavfsiz yangilash yo'li tayyorlanmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}

    DetailPrint "Retrying the previous MAZETTO Desktop uninstaller on its installation volume."
    ClearErrors
    ExecWait '"$PLUGINSDIR\old-uninstaller.exe" /S /KEEP_APP_DATA $0 _?=$MAZETTO_RETRY_INSTALL_DIR' $R0
    ${If} ${Errors}
      StrCpy $R0 "launch-failed"
    ${EndIf}

    System::Call 'kernel32::SetEnvironmentVariableW(w "TEMP", w "$R3") i .s'
    Pop $R5
    System::Call 'kernel32::SetEnvironmentVariableW(w "TMP", w "$R4") i .s'
    Pop $R6
    ClearErrors

    ${If} $R0 != 0
      DetailPrint "Same-volume uninstall retry failed with code $R0."
      MessageBox MB_OK|MB_ICONEXCLAMATION "Eski MAZETTO Desktop fayllarini yangilab bo'lmadi (xato $R0). Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}
    DetailPrint "Previous MAZETTO Desktop files were removed successfully on retry."
  ${EndIf}
FunctionEnd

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

!macro customUnInstallCheck
  ${If} $installMode == "CurrentUser"
    Push "$MAZETTO_USER_INSTALL_DIR"
  ${Else}
    Push "$MAZETTO_MACHINE_INSTALL_DIR"
  ${EndIf}
  Call MAZETTO_RetryFailedUninstall
!macroend

!macro customUnInstallCheckCurrentUser
  Push "$MAZETTO_USER_INSTALL_DIR"
  Call MAZETTO_RetryFailedUninstall
!macroend
