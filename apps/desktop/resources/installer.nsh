; Replace a registered standard per-user installation on its own volume.
; Legacy uninstallers can fail even after Desktop has released its executable.
!ifndef BUILD_UNINSTALLER
Var MAZETTO_PREVIOUS_INSTALL_DIR

; Optional CI diagnostics: fixed file in the installer TEMP directory, no
; account details, registry values, paths or application data in the trace.
!macro mazettoInstallTrace MESSAGE
  Push $R0
  Push $R1
  ReadEnvStr $R0 "MAZETTO_INSTALLER_DIAGNOSTICS"
  ${If} $R0 == "1"
    ClearErrors
    FileOpen $R1 "$TEMP\mazetto-desktop-installer-ci.log" a
    ${IfNot} ${Errors}
      FileSeek $R1 0 END
      FileWrite $R1 "${MESSAGE}$\r$\n"
      FileClose $R1
    ${EndIf}
  ${EndIf}
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

; electron-builder's normal retry uses the system TEMP drive. A second retry on the old
; installation's own volume can recover updates when those drives differ.
!macro retryFailedUninstall INSTALL_DIR RETRY_LABEL
  ${If} $R0 != 0
    !insertmacro mazettoInstallTrace "Previous uninstaller failed ($R0)."
    StrCpy $R1 "${INSTALL_DIR}"
    ${If} $R1 == ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "Eski MAZETTO Desktop joylashuvi topilmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${IfNot} ${FileExists} "$PLUGINSDIR\old-uninstaller.exe"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Eski MAZETTO Desktop o'chirgichi ishga tushmadi. Sozlamalar saqlanadi, o'rnatish to'xtatildi."
      SetErrorLevel 2
      Quit
    ${EndIf}

    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Eski dastur fayllari odatdagi usulda yangilanmadi (xato $R0). Shu diskda xavfsiz qayta urinib ko'rilsinmi? Sozlamalar saqlanadi." /SD IDCANCEL IDRETRY ${RETRY_LABEL}
    SetErrorLevel 2
    Quit

  ${RETRY_LABEL}:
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
    GetFullPathName $R2 "$R1\.."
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
    ExecWait '"$PLUGINSDIR\old-uninstaller.exe" /S /KEEP_APP_DATA $0 _?=$R1' $R0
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
!macroend
!endif

!macro customCheckAppRunning
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R6
  !ifndef BUILD_UNINSTALLER
    ; Desktop opens the installer after draining its runtime, just before exiting.
    ; Give Windows a moment to release the executable before offering Retry.
    !insertmacro mazettoInstallTrace "Initial Desktop process status: $R6."
    StrCpy $R5 0
    ${While} $R6 == 0
      ${If} $R5 >= 60
        ${Break}
      ${EndIf}
      Sleep 250
      IntOp $R5 $R5 + 1
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R6
    ${EndWhile}
  !endif
  ${While} $R6 == 0
    !ifndef BUILD_UNINSTALLER
      !insertmacro mazettoInstallTrace "Desktop process still running after wait."
    !endif
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +3
    SetErrorLevel 2
    Quit
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R6
  ${EndWhile}
  ${If} $R6 != 603
    !ifndef BUILD_UNINSTALLER
      !insertmacro mazettoInstallTrace "Unable to verify Desktop process status ($R6)."
    !endif
    DetailPrint "Cannot verify whether MAZETTO Desktop is running."
    SetErrorLevel 2
    Quit
  ${EndIf}

  !ifndef BUILD_UNINSTALLER
    ReadRegStr $MAZETTO_PREVIOUS_INSTALL_DIR SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ReadRegStr $R6 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $installMode == "CurrentUser"
    ${AndIf} $R6 == "$LOCALAPPDATA\Programs\${PRODUCT_NAME}"
    ${AndIf} $INSTDIR == $R6
    ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${AndIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      !insertmacro mazettoInstallTrace "Standard per-user installation found; preserving rollback."
      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .s'
      Pop $R9
      IntOp $R9 $R9 & 0x400
      ${If} $R9 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "MAZETTO Desktop papkasi Windows havolasi orqali ochilgan. O'rnatish to'xtatildi." /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}

      ; Keep each rollback available without overwriting an earlier backup.
      StrCpy $R8 "$INSTDIR.previous-upgrade"
      StrCpy $R7 0
      ${While} ${FileExists} "$R8"
        IntOp $R7 $R7 + 1
        StrCpy $R8 "$INSTDIR.previous-upgrade-$R7"
      ${EndWhile}

      ; Move only the program directory. The old uninstaller is no longer
      ; at its registered path, so electron-builder skips it. AppData is separate.
      SetOutPath "$TEMP"
      StrCpy $R5 0
      ${Do}
        ClearErrors
        Rename "$INSTDIR" "$R8"
        ${IfNot} ${Errors}
          !insertmacro mazettoInstallTrace "Previous program directory moved after $R5 retries."
          DetailPrint "Previous MAZETTO Desktop files preserved in $R8."
          ${Break}
        ${EndIf}
        IntOp $R5 $R5 + 1
        ; File handles from the old bundled runtime or Windows scanning can
        ; outlive the app process. Stop after 20 seconds without touching AppData.
        ${If} $R5 >= 80
          !insertmacro mazettoInstallTrace "Program directory still locked after $R5 attempts."
          MessageBox MB_OK|MB_ICONEXCLAMATION "Windows eski MAZETTO fayllarini band qilib turibdi. Windows'ni qayta ishga tushirib, MAZETTO'ni ochmasdan o'rnatgichni qayta ishga tushiring." /SD IDOK
          SetErrorLevel 2
          Quit
        ${EndIf}
        Sleep 250
      ${Loop}
    ${Else}
      !insertmacro mazettoInstallTrace "Using standard Electron installer handling for this location."
    ${EndIf}
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
!macro customUnInstallCheck
  !insertmacro retryFailedUninstall "$MAZETTO_PREVIOUS_INSTALL_DIR" mazetto_retry_same_volume
!macroend
!endif
