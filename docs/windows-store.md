# Submit ScholarCal to the Microsoft Store

1. Sign in to [Partner Center](https://partner.microsoft.com/dashboard) with a Microsoft account. Enroll in the Windows apps developer program and complete account verification. In **Apps and games**, select **New product** → **MSIX or PWA app**, enter **ScholarCal**, and select **Reserve product name**. [Microsoft's account and submission guide](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/create-app-submission?pivots=store-installer-msix)
2. Open **Product management** → **Product identity** for ScholarCal. In GitHub, open **Settings** → **Secrets and variables** → **Actions** → **Variables** and create these repository variables. Copy the identity values exactly, including the publisher's full `CN=...` value.

   | Repository variable | Local build placeholder | Value to set |
   | --- | --- | --- |
   | `SCHOLARCAL_STORE_IDENTITY_NAME` | `PLACEHOLDER.ScholarCal` | Partner Center `Package/Identity/Name` |
   | `SCHOLARCAL_STORE_PUBLISHER` | `CN=PLACEHOLDER` | Partner Center `Package/Identity/Publisher` |
   | `SCHOLARCAL_STORE_PUBLISHER_DISPLAY_NAME` | `PLACEHOLDER Publisher` | Partner Center `Package/Properties/PublisherDisplayName` |
   | `SCHOLARCAL_STORE_APPLICATION_ID` | `PLACEHOLDERScholarCal` | `ScholarCal` for the first submission. Keep this manifest application ID for updates. |
   | `SCHOLARCAL_STORE_DISPLAY_NAME` | `PLACEHOLDER Display Name` | `ScholarCal`, the reserved product name |

3. The **windows-store** release job is skipped until all five variables are set. After a stable desktop tag that contains the packaging changes is built, open its **Desktop release** Actions run and download both **scholarcal-store-<tag>-<arch>** artifacts. Extract the x64 and arm64 `.appx` files. Use packages built with the real identity. A package built with placeholders is for build verification only. Use a higher package version for each Store update and keep the revision component at zero. [Microsoft's package version rules](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/package-version-numbering)
4. On the ScholarCal overview, start the submission. Complete **Pricing and availability** and **Properties**, including the privacy policy URL `https://scholarcal.com/privacy`. If asked about the packaged desktop app's `runFullTrust` capability, explain that ScholarCal runs as a Win32 Electron app with its bundled tray companion. Complete the IARC questionnaire in **Age ratings**. In **Packages**, upload both generated `.appx` files and verify both architectures are listed. Partner Center also accepts a properly generated `.msixupload` or `.appxupload` if using an upload container. [Microsoft's package upload guide](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages)
5. In **Store listings**, add the description, listing details, and at least one real Windows screenshot. Review the submission, provide any reviewer instructions needed to access the app, then use **Submit for certification** when ready. Microsoft signs the Store distribution package. [Microsoft's screenshot requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)

## Local package build

On Windows, run from `electron/` after `npm ci`. Set the same five variables in your shell to build with the Partner Center identity. Set them before your first submission and keep them stable for updates.

```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
npx electron-builder --win appx --x64 --arm64 --publish never
```

The files are written to `electron/dist/`. To regenerate the tiles from the committed ScholarCal brand source, run `node scripts/generateAppIcons.mjs --windows-store` from the repository root after installing root dependencies.

The direct-download NSIS installer will still show **Unknown publisher** unless it is code-signed separately. Options include Azure Artifact Signing (formerly Azure Trusted Signing) or an OV/EV code-signing certificate. [Microsoft's code signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options)

## Before the first submission

- The companion's "Add this computer" dialog was invisible on Windows (fixed by PR #109). Ship the Store package from a tag that contains that fix.
- Robot at login (DSK-017): inside a Store (MSIX) install, writes to `HKCU\...\Run` are virtualized, so the direct-download Run entry (CMP-026) can't start the robot. The manifest hook (`electron/build/configure-store-manifest.js`) adds a `windows.startupTask` instead: TaskId `ScholarCalCompanion`, display name **ScholarCal Companion**, `Enabled="true"`, running `app\ScholarCal.exe --scholarcal-companion --at-login` via `uap10:Parameters`.
  - Windows enables it once the app has been launched. Users switch it in Task Manager → Startup apps or Settings → Apps → Startup; the app never calls the StartupTask API, so a task the user disabled stays off. Never rename the TaskId: Windows keys the user's choice to it.
  - The desktop app writes `start-at-login` into the robot's profile (`%APPDATA%\ScholarCal Companion`, redirected into the package's data) while an account is signed in and deletes it on sign-out. A login launch without it quits at once, so a signed-out Store install shows nothing at login.
  - `uap10:Parameters` needs Windows 10 2004 or later and is reported to be ignored by some Windows 10 builds. There Windows starts `ScholarCal.exe` without arguments, which opens the ScholarCal window (it then starts the robot) even when signed out. Windows 11 passes the arguments.
  - Check after installing: `Get-AppxPackage *ScholarCal* | % { (Get-AppxPackageManifest $_).Package.Applications.Application.Extensions.Extension | ? Category -eq 'windows.startupTask' }` lists the task, and it appears under Settings → Apps → Startup.
- Browser sign-in through `scholarcal-desktop://` is macOS-only (DSK-011). On Windows, sign-in stays inside the app window, so the protocol declaration in the package is unused there.
- Packages target Windows 10 1809 (10.0.17763.0) or later.
- To check a package locally, run the Windows App Certification Kit from an elevated prompt: `appcert.exe test -appxpackagepath <file>.appx -reportoutputpath <report>.xml` (`C:\Program Files (x86)\Windows Kits\10\App Certification Kit`).
