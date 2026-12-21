import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { parse } from 'yaml'

const load = createRequire(import.meta.url)
const { build } = load('../../electron/package.json')
const configureManifest = load('../../electron/build/configure-store-manifest.js')
const { startUpdater } = load('../../electron/updater.js')
const companionUpdates = load('../../companion/updates.js')
const { companionLoginItem, AT_LOGIN_ARGS, STORE_LOGIN_FILE } = load('../../electron/companionAtLogin.js')
const storeLogin = load('../../companion/store-login.js')

afterEach(() => {
  companionUpdates.stop()
  vi.unstubAllEnvs()
})

describe('Windows Store distribution (DSK-016)', () => {
  it('TC-DSK-STORE-01: skips updater setup and companion update prompts even with stale NSIS update state', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sc-store-'))
    const stateDir = join(dir, 'ScholarCal Updates')
    await mkdir(stateDir)
    await writeFile(join(stateDir, 'state.json'), JSON.stringify({ ready: true, version: '1.1.0' }))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const original = Object.getOwnPropertyDescriptor(process, 'windowsStore')
    Object.defineProperty(process, 'windowsStore', { configurable: true, value: true })
    try {
      vi.stubEnv('SCHOLARCAL_UPDATER', '1')
      expect(startUpdater()).toBeNull()
      expect(error).not.toHaveBeenCalled()
      const getPath = vi.fn(() => dir)
      companionUpdates.start({
        app: { isPackaged: true, getPath, getVersion: () => '1.0.0' },
        argv: ['--scholarcal-companion'],
      })
      expect(getPath).not.toHaveBeenCalled()
      expect(companionUpdates.menuItems()).toEqual([])
    } finally {
      error.mockRestore()
      if (original) Object.defineProperty(process, 'windowsStore', original)
      else Reflect.deleteProperty(process, 'windowsStore')
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('TC-DSK-STORE-02: uses the local placeholders or writes configured identity values as XML', async () => {
    const variables = {
      SCHOLARCAL_STORE_IDENTITY_NAME: '12345.ScholarCal',
      SCHOLARCAL_STORE_PUBLISHER: 'CN=12345678-1234-1234-1234-123456789012',
      SCHOLARCAL_STORE_PUBLISHER_DISPLAY_NAME: 'Research & Learning',
      SCHOLARCAL_STORE_APPLICATION_ID: 'ScholarCal',
      SCHOLARCAL_STORE_DISPLAY_NAME: 'ScholarCal',
    }
    for (const name of Object.keys(variables)) vi.stubEnv(name, '')
    const dir = await mkdtemp(join(tmpdir(), 'sc-store-manifest-'))
    const file = join(dir, 'AppxManifest.xml')
    const { identityName, publisher, publisherDisplayName, applicationId, displayName } = build.appx
    const template = `<Package><Identity Name="${identityName}" Publisher="${publisher}"/><Properties><PublisherDisplayName>${publisherDisplayName}</PublisherDisplayName><DisplayName>${displayName}</DisplayName></Properties><Applications><Application Id="${applicationId}" Executable="app\\ScholarCal.exe" DisplayName="${displayName}"></Application></Applications></Package>`
    // Identity only; the startup task (TC-DSK-STORE-06) is left out of this comparison.
    const identity = (xml: string) => xml.replace(/<Extensions>.*<\/Extensions>/, '').replace(/ (xmlns:desktop|xmlns:uap10|IgnorableNamespaces)="[^"]*"/g, '')
    try {
      await writeFile(file, template)
      await configureManifest(file)
      expect(identity(await readFile(file, 'utf8'))).toBe(template)
      for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value)
      await configureManifest(file)
      expect(identity(await readFile(file, 'utf8'))).toBe(
        '<Package><Identity Name="12345.ScholarCal" Publisher="CN=12345678-1234-1234-1234-123456789012"/><Properties><PublisherDisplayName>Research &amp; Learning</PublisherDisplayName><DisplayName>ScholarCal</DisplayName></Properties><Applications><Application Id="ScholarCal" Executable="app\\ScholarCal.exe" DisplayName="ScholarCal"></Application></Applications></Package>',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('TC-DSK-STORE-05: raises the Windows floor to 10.0.17763.0 on both architectures', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sc-store-minversion-'))
    const file = join(dir, 'AppxManifest.xml')
    try {
      for (const builderDefault of ['10.0.14316.0', '10.0.16299.0']) {
        await writeFile(file, `<Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="${builderDefault}" MaxVersionTested="${builderDefault}" /></Dependencies>`)
        await configureManifest(file)
        expect(await readFile(file, 'utf8')).toBe(
          '<Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" /></Dependencies>',
        )
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('TC-DSK-STORE-03: ships the four generated AppX tiles at their required dimensions', async () => {
    const tiles = [
      ['StoreLogo.png', 50, 50],
      ['Square44x44Logo.png', 44, 44],
      ['Square150x150Logo.png', 150, 150],
      ['Wide310x150Logo.png', 310, 150],
    ] as const
    for (const [file, width, height] of tiles) {
      const metadata = await sharp(join('electron', 'build', 'appx', file)).metadata()
      expect(metadata).toMatchObject({ format: 'png', width, height })
    }
  })

  it('TC-DSK-STORE-04: builds both Store architectures as workflow artifacts, only once Partner Center identity is configured, independently of release publishing', async () => {
    const { jobs } = parse(await readFile('.github/workflows/desktop-release.yml', 'utf8'))
    const store = jobs['windows-store']
    expect(build.win.target).toEqual(['nsis', { target: 'appx', arch: ['x64', 'arm64'] }])
    expect(store.strategy.matrix.arch).toEqual(['x64', 'arm64'])
    expect(store.permissions).toEqual({ contents: 'read' })
    // Skipped until Partner Center identity is configured, so no placeholder package is uploaded.
    for (const name of ['IDENTITY_NAME', 'PUBLISHER', 'PUBLISHER_DISPLAY_NAME', 'APPLICATION_ID', 'DISPLAY_NAME']) {
      expect(store.if).toContain(`vars.SCHOLARCAL_STORE_${name} != ''`)
    }
    expect(store.if).toContain("needs.prepare.outputs.prerelease == 'false'")
    expect(store.steps.find((step: { name?: string }) => step.name === 'Build unsigned Store package').run)
      .toBe('npx electron-builder --win appx --${{ matrix.arch }} --publish never')
    expect(store.steps.at(-1)).toMatchObject({
      uses: 'actions/upload-artifact@v4',
      with: { path: 'electron/dist/ScholarCal-Store-*-${{ matrix.arch }}.appx', 'if-no-files-found': 'error' },
    })
    expect(jobs.finalize.needs).toEqual(['prepare', 'mac', 'win', 'linux'])
  })
})

describe('Windows Store robot at login (DSK-017)', () => {
  // The shape electron-builder 24 writes (app-builder-lib/templates/appx/appxmanifest.xml) with the protocol extension this app declares.
  const builderManifest = `<?xml version="1.0" encoding="utf-8"?>
<Package
   xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
   xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
   xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
   xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities">
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.14316.0" MaxVersionTested="10.0.14316.0" />
  </Dependencies>
  <Applications>
    <Application Id="PLACEHOLDERScholarCal" Executable="app\\ScholarCal.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="ScholarCal" />
      <Extensions>
          <uap:Extension Category="windows.protocol">
            <uap:Protocol Name="scholarcal-desktop"><uap:DisplayName>ScholarCal sign-in</uap:DisplayName></uap:Protocol>
          </uap:Extension></Extensions>
    </Application>
  </Applications>
</Package>`

  it('TC-DSK-STORE-06: the package declares one startup task that starts the installed app as the robot, with the Run entry arguments', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sc-store-startup-'))
    const file = join(dir, 'AppxManifest.xml')
    try {
      for (const name of ['IDENTITY_NAME', 'PUBLISHER', 'PUBLISHER_DISPLAY_NAME', 'APPLICATION_ID', 'DISPLAY_NAME']) vi.stubEnv(`SCHOLARCAL_STORE_${name}`, '')
      await writeFile(file, builderManifest)
      await configureManifest(file)
      const manifest = await readFile(file, 'utf8')
      expect(manifest).toContain(
        '<desktop:Extension Category="windows.startupTask" Executable="app\\ScholarCal.exe" EntryPoint="Windows.FullTrustApplication" uap10:Parameters="--scholarcal-companion --at-login">' +
        '<desktop:StartupTask TaskId="ScholarCalCompanion" Enabled="true" DisplayName="ScholarCal Companion" /></desktop:Extension>',
      )
      expect(configureManifest.STARTUP_TASK_ARGS).toBe(AT_LOGIN_ARGS.join(' '))
      // The protocol extension is kept, inside the same Extensions element.
      expect(manifest).toMatch(/<Extensions><desktop:Extension Category="windows\.startupTask"[\s\S]*windows\.protocol[\s\S]*<\/Extensions>\s*<\/Application>/)
      expect(manifest.match(/<Extensions>/g)).toHaveLength(1)
      // uap10 is declared and ignorable, so Windows 10 1809 still installs the package.
      expect(manifest).toMatch(/<Package\b[^>]*xmlns:uap10="http:\/\/schemas\.microsoft\.com\/appx\/manifest\/uap\/windows10\/10"[^>]*IgnorableNamespaces="uap10"[^>]*>/)
      expect(manifest.match(/xmlns:desktop=/g)).toHaveLength(1)
      // Running the hook again (electron-builder runs it per architecture) adds nothing.
      await configureManifest(file)
      expect(await readFile(file, 'utf8')).toBe(manifest)
      // Without an Extensions element one is created inside the Application.
      const bare = configureManifest.addStartupTask(builderManifest.replace(/\s*<Extensions>[\s\S]*<\/Extensions>/, ''))
      expect(bare).toMatch(/<Extensions><desktop:Extension Category="windows\.startupTask"[^]*<\/desktop:Extension><\/Extensions><\/Application>/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('TC-DSK-STORE-07: a Store install marks the robot to start at login while signed in instead of writing the Run entry; direct-download installs keep the Run entry', async () => {
    const appData = await mkdtemp(join(tmpdir(), 'sc-store-appdata-'))
    const marker = join(appData, 'ScholarCal Companion', STORE_LOGIN_FILE)
    try {
      const store = { isPackaged: true, getPath: vi.fn(() => appData), setLoginItemSettings: vi.fn() }
      const item = companionLoginItem({ app: store, platform: 'win32', windowsStore: true, execPath: 'C:\\Program Files\\WindowsApps\\ScholarCal\\app\\ScholarCal.exe' })
      item.enable()
      expect(await readFile(marker, 'utf8')).toBe('1')
      item.enable() // idempotent
      item.disable()
      await expect(readFile(marker, 'utf8')).rejects.toThrow()
      item.disable() // already gone is fine
      expect(store.setLoginItemSettings).not.toHaveBeenCalled()
      expect(store.getPath).toHaveBeenCalledWith('appData')

      const nsis = { isPackaged: true, getPath: vi.fn(), setLoginItemSettings: vi.fn() }
      companionLoginItem({ app: nsis, platform: 'win32', windowsStore: false, execPath: 'C:\\ScholarCal.exe' }).enable()
      expect(nsis.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, path: 'C:\\ScholarCal.exe', args: AT_LOGIN_ARGS })
      expect(nsis.getPath).not.toHaveBeenCalled()
      expect(companionLoginItem({ app: { isPackaged: false }, platform: 'win32', windowsStore: true })).toBeNull()
    } finally {
      await rm(appData, { recursive: true, force: true })
    }
  })

  it('TC-DSK-STORE-08: a Store login launch with no signed-in account quits before showing anything; other launches are unchanged', async () => {
    expect(storeLogin.STORE_LOGIN_FILE).toBe(STORE_LOGIN_FILE)
    const profile = join('C:', 'AppData', 'ScholarCal Companion')
    const markerPath = join(profile, STORE_LOGIN_FILE)
    const none = () => false
    const marked = (file: string) => file === markerPath
    const atLogin = ['ScholarCal.exe', '--scholarcal-companion', '--at-login']
    expect(storeLogin.skipStoreLoginLaunch({ argv: atLogin, windowsStore: true, profile, existsSync: none })).toBe(true)
    expect(storeLogin.skipStoreLoginLaunch({ argv: atLogin, windowsStore: true, profile, existsSync: marked })).toBe(false)
    // Direct-download and Mac installs: their login entry is removed on sign-out instead.
    expect(storeLogin.skipStoreLoginLaunch({ argv: atLogin, windowsStore: undefined, profile, existsSync: none })).toBe(false)
    // Launches from the desktop app are never skipped.
    expect(storeLogin.skipStoreLoginLaunch({ argv: ['ScholarCal.exe', '--scholarcal-companion'], windowsStore: true, profile, existsSync: none })).toBe(false)
    // Checked before the single-instance lock, so a skipped launch never touches a running robot.
    const main = await readFile('companion/main.js', 'utf8')
    const skip = main.indexOf('if (skipStoreLoginLaunch({ argv: process.argv, windowsStore: process.windowsStore, profile, existsSync')
    expect(skip).toBeGreaterThan(0)
    expect(skip).toBeLessThan(main.indexOf('app.requestSingleInstanceLock('))
    expect(main).toMatch(/if \(skipStoreLoginLaunch\(\{[^\n]*\}\)\) \{\s*app\.quit\(\)\s*return\s*\}/)
    // The desktop app still switches the robot's login start with the account (CMP-026).
    expect(await readFile('electron/launchCompanion.js', 'utf8')).toContain('const loginItem = companionLoginItem({ app })')
  })
})
