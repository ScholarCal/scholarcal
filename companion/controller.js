const path = require('node:path')
const fs = require('node:fs')
const { macReminders } = require('./mac-reminders')
const { attachMacCountdown } = require('./mac-countdown')
const { dragOverlayPosition, panelBesideRobot, panelPosition, restoreOverlayPosition } = require('./placement')
const { TRAY_BUBBLE, TRAY_BUBBLE_MS, reminderDeduper, trayBubblePosition, trayBubbleText } = require('./tray-bubble')

// CMP-007: a global shortcut opens the companion even when the menu-bar icon is
// hidden behind the notch or by a crowded menu bar. ⌥Space is the ChatGPT
// launcher's default and ⌃Space / ⌃⌥Space switch input sources, so the
// default avoids all of them.
const SHORTCUTS = process.platform === 'darwin'
  ? [['CommandOrControl+Shift+Space', '⌘⇧Space'], ['Control+Shift+Space', '⌃⇧Space'], ['Alt+Space', '⌥Space']]
  : [['CommandOrControl+Shift+Space', 'Ctrl+Shift+Space'], ['Control+Alt+Space', 'Ctrl+Alt+Space']]
const OVERLAY_SIZE = { width: 274, height: 270 }
const PANEL_WIDTH = 340
const PANEL_HEIGHT = { min: 96, max: 560 }

// The Electron modules are injectable so the recording lifecycle can be tested.
function attachCompanion(win, startUrl, electron = require('electron')) {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } = electron
  const prefsFile = path.join(app.getPath('userData'), 'companion.json')
  let prefs = { shell: 'Mint', face: 'Curious', head: 'Rounded', accessory: 'Calendar tabs', voice: false, visible: true, transcriptionBubble: true, studyBubble: true, notificationCenter: true, shortcut: SHORTCUTS[0][0] }
  try { Object.assign(prefs, JSON.parse(fs.readFileSync(prefsFile, 'utf8'))) } catch {}
  if (prefs.shortcut !== 'off' && !SHORTCUTS.some(([accelerator]) => accelerator === prefs.shortcut)) prefs.shortcut = SHORTCUTS[0][0]
  const save = () => { try { fs.writeFileSync(prefsFile, JSON.stringify(prefs)) } catch {} }
  let shortcutActive = null
  let dragOrigin = null
  // CMP-008: which side of the robot the open panel is on ('left'/'right'), so
  // the robot points its arm at it; null when closed or under the menu bar.
  let panelSide = null
  let blurHiddenAt = 0
  // Clicking a prep or deck bubble opens its cards.
  let bubbleTarget = null
  // CMP-015: one bubble per reminder even when two feeds import the same event.
  const firstSighting = reminderDeduper()
  let trayBubble = null
  let trayBubbleTimer
  // A dialog takes focus from the panel; it must not count as clicking away.
  let holdOpen = 0
  // CMP-023: the page's file picker is open (it takes focus from the panel).
  let pickingFile = false
  let overlay, tray, recording = false, busy = false, message = ''
  let notifications, macCountdown
  let onRecordingChange
  let speaking = false
  let observingRecording = false
  let caption = ''
  let clearMessage
  // STD-007: the flashcard the robot is pointing at ({ front, back, label, index, total }),
  // or { done } when the deck is finished; null when not studying.
  let study = null
  let flipped = false
  // After Next the robot waits for the page's next card; more input until then is ignored.
  let awaitingCard = false
  let clearStudy
  // STD-012: a popped-up card (Clippy-style) goes away on its own if left alone.
  let popped = false
  let clearPopped
  let quitting = false
  // Windows grants loopback audio without a picker, so it is only granted to a
  // recording the user confirmed from the tray moments ago (single use).
  let captureGrantUntil = 0
  // Windows without a close button refuse app.quit()'s close, so they are
  // released first or "Quit companion" would do nothing.
  const beginQuit = () => {
    quitting = true
    if (!win.isDestroyed()) win.setClosable?.(true)
    if (overlay && !overlay.isDestroyed?.()) overlay.destroy()
    overlay = null
    closeTrayBubble()
    hideStandby()
  }
  app.on('before-quit', beginQuit)
  // CMP-025: the robot is in the menu bar from the moment the app opens. Until
  // the page reports the account ready (the desktop app hands over its own
  // sign-in, so there is nothing to sign in to here) a standby icon says it is
  // connecting; enable() swaps it for the real robot.
  let standby = null
  function trayIcon() {
    const mac = process.platform === 'darwin'
    const icon = nativeImage.createFromPath(path.join(__dirname, mac ? 'robotTemplate.png' : 'robot.png'))
    if (mac) icon.setTemplateImage(true)
    return icon
  }
  function showStandby() {
    if (tray || standby || quitting || win.isDestroyed()) return
    standby = new Tray(trayIcon())
    standby.setToolTip('ScholarCal companion: connecting…')
    const open = () => { if (!win.isDestroyed()) { win.show(); win.focus() } }
    const standbyMenu = () => Menu.buildFromTemplate([
      { label: 'Connecting to ScholarCal…', enabled: false },
      { label: 'Open ScholarCal companion', click: open },
      { type: 'separator' },
      { label: 'Quit companion', click: () => app.quit() },
    ])
    standby.on('click', open)
    standby.on('right-click', () => standby?.popUpContextMenu(standbyMenu()))
  }
  function hideStandby() {
    standby?.destroy()
    standby = null
  }
  const trusted = event => event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    new URL(event.senderFrame.url).origin === new URL(startUrl).origin
  // CMP-008: the companion is a compact panel under the menu-bar robot.
  // Beside the robot when it is on screen, otherwise under the menu-bar icon.
  function placePanel() {
    if (!tray || !win.setPosition || !win.getSize) return
    const [width, height] = win.getSize()
    if (overlay && prefs.visible && overlay.getPosition) {
      const [ox, oy] = overlay.getPosition()
      const display = screen.getDisplayMatching ? screen.getDisplayMatching({ x: ox, y: oy, ...OVERLAY_SIZE }) : screen.getPrimaryDisplay()
      // A flashcard on the robot is wider than the robot: the panel keeps clear of it.
      const placed = panelBesideRobot({ x: ox, y: oy, ...OVERLAY_SIZE }, { width, height }, display.workArea, Boolean(study))
      panelSide = placed.side
      win.setPosition(placed.x, placed.y)
      return
    }
    panelSide = null
    {
      const bounds = tray.getBounds?.()
      const anchor = bounds && bounds.width > 0 ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        : screen.getCursorScreenPoint?.()
      const display = anchor && screen.getDisplayNearestPoint ? screen.getDisplayNearestPoint(anchor) : screen.getPrimaryDisplay()
      const { x, y } = panelPosition(bounds, { width, height }, display.workArea)
      win.setPosition(x, y)
    }
  }
  const showApp = () => {
    // STD-012: a popped-up card makes way for the panel instead of overlapping it.
    if (popped) stopStudy()
    placePanel()
    if (process.platform === 'darwin') app.focus?.({ steal: true })
    win.show()
    win.focus()
  }
  const togglePanel = () => {
    if (win.isVisible() && (win.isFocused?.() ?? true)) win.hide()
    else showApp()
  }
  async function holding(work) {
    holdOpen++
    try { return await work() } finally { holdOpen-- }
  }
  function applyShortcut() {
    if (shortcutActive) globalShortcut?.unregister(shortcutActive)
    shortcutActive = null
    if (!tray || !globalShortcut || prefs.shortcut === 'off') return true
    let registered = false
    try { registered = globalShortcut.register(prefs.shortcut, togglePanel) } catch {}
    if (registered) shortcutActive = prefs.shortcut
    return registered
  }
  // CMP-006: the robot stays on every Space and full-screen app. Electron's
  // default form of this call turns the process into a regular foreground app,
  // which window managers such as AeroSpace then assign to one workspace.
  function pinToAllSpaces() {
    if (!overlay || overlay.isDestroyed?.()) return
    overlay.setAlwaysOnTop(true, 'floating')
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  }
  const render = () => overlay?.webContents.send('companion:paint', {
    ...prefs, message, caption, recording, speaking, panel: win.isVisible() ? panelSide : null,
    study: study ? { ...study, flipped } : null,
  })
  // STD-007: flashcards are studied on the robot itself, with no panel. A
  // hidden robot comes out for the session and goes back when it ends.
  function startStudy({ auto = false } = {}) {
    if (!tray || recording || busy || observingRecording) return
    popped = auto
    armPopped()
    if (!prefs.visible) overlay?.showInactive()
    study = { done: 'Getting your cards…' }
    flipped = false
    awaitingCard = true
    // Keyboard: Space flips, → shows the next card, Esc stops.
    overlay?.focus?.()
    if (!win.isDestroyed() && win.isVisible()) placePanel()
    render()
    menu()
    win.webContents.send('companion:study', 'start')
  }
  function armPopped() {
    clearTimeout(clearPopped)
    if (popped) clearPopped = setTimeout(() => stopStudy(), 45_000)
  }
  function stopStudy(tellPage = true) {
    clearTimeout(clearStudy)
    clearTimeout(clearPopped)
    popped = false
    if (!study) return
    study = null
    flipped = false
    awaitingCard = false
    if (!prefs.visible) overlay?.hide()
    if (tellPage) win.webContents.send('companion:study', 'stop')
    if (!win.isDestroyed() && win.isVisible()) placePanel()
    render()
    menu()
  }
  // STD-011: the deck panel and the robot's one-card study never show together:
  // opening the decks ends the study card so the two don't overlap.
  function openDecksView(...view) {
    stopStudy()
    showApp()
    win.webContents.send('companion:view', ...view)
  }
  function choose(key, value) {
    prefs[key] = value
    save()
    if (key === 'shortcut' && !applyShortcut()) {
      message = 'That shortcut is in use by another app. Pick another one from the menu.'
      clearTimeout(clearMessage)
      clearMessage = setTimeout(() => { message = ''; render() }, 15_000)
    }
    if (key === 'notificationCenter' && !value) notifications?.clear()
    if (key === 'visible') value ? overlay.showInactive() : overlay.hide()
    if (!prefs.voice || !prefs.visible) win.webContents.send('companion:action', 'silence')
    render()
    menu()
  }
  function options(key, values) {
    return values.map(value => ({ label: value, type: 'radio', checked: prefs[key] === value, click: () => choose(key, value) }))
  }
  async function toggleRecording(requestId) {
    if (!tray || busy) return
    if (!recording) {
      const { response } = await holding(() => dialog.showMessageBox({ type: 'question', message: 'Record this meeting?',
        detail: 'Confirm that participants have agreed to recording and transcription.', buttons: ['Cancel', 'Record'], defaultId: 1, cancelId: 0 }))
      if (response !== 1 || !tray || busy || recording) return
      captureGrantUntil = Date.now() + 60_000
    }
    // The panel's "Record this meeting" passes its request id so the page can
    // title the recording after that event; the tray item passes none.
    if (recording) win.webContents.send('companion:action', 'stop')
    else if (typeof requestId === 'string' && /^[\w-]{1,64}$/.test(requestId)) win.webContents.send('companion:action', 'record', requestId)
    else win.webContents.send('companion:action', 'record')
  }
  function menu() {
    if (!tray) return
    const actions = Menu.buildFromTemplate([
      { label: 'Open agenda and chat', accelerator: shortcutActive ?? undefined, registerAccelerator: false, click: showApp },
      { label: recording ? 'Stop recording' : 'Record meeting…', enabled: !busy, click: () => toggleRecording() },
      { label: 'Flashcard decks…', enabled: !recording && !busy, click: () => {
        openDecksView('decks')
      } },
      // STD-007: the robot points at a flashcard; click flips it, right-click shows the next one.
      study ? { label: 'Stop flashcards', click: () => stopStudy() }
        : { label: 'Study flashcards', enabled: !recording && !busy && !observingRecording, click: startStudy },
      { type: 'separator' },
      { label: 'Show robot on desktop', type: 'checkbox', checked: prefs.visible, click: item => choose('visible', item.checked) },
      ...(notifications ? [{ label: 'Notification Center reminders', type: 'checkbox', checked: prefs.notificationCenter,
        click: item => choose('notificationCenter', item.checked) },
        { label: 'Send test notification', enabled: prefs.notificationCenter, click: () => notifications?.test() }] : []),
      { label: 'Settings…', click: () => { showApp(); win.webContents.send('companion:view', 'settings') } },
      { label: 'Transcription bubble', type: 'checkbox', checked: prefs.transcriptionBubble, click: item => choose('transcriptionBubble', item.checked) },
      // STD-007: the robot pops up short notes from your notes now and then.
      { label: 'Pop up notes', type: 'checkbox', checked: prefs.studyBubble !== false, click: item => choose('studyBubble', item.checked) },
      { label: 'Speak reminders', type: 'checkbox', checked: prefs.voice, click: item => choose('voice', item.checked) },
      { label: 'Agenda and chat shortcut', submenu: [
        ...SHORTCUTS.map(([accelerator, label]) => ({ label: label + (prefs.shortcut === accelerator && shortcutActive !== accelerator ? ' (unavailable)' : ''),
          type: 'radio', checked: prefs.shortcut === accelerator, click: () => choose('shortcut', accelerator) })),
        { label: 'Off', type: 'radio', checked: prefs.shortcut === 'off', click: () => choose('shortcut', 'off') },
      ] },
      { label: 'Shell', submenu: options('shell', ['Mint', 'Lilac', 'Apricot']) },
      { label: 'Head shape', submenu: options('head', ['Rounded', 'Boxy', 'Capsule']) },
      { label: 'Head accessory', submenu: options('accessory', ['Calendar tabs', 'Antenna', 'None']) },
      { label: 'Eyes', submenu: options('face', ['Curious', 'Sleepy', 'Cheerful', 'Stern', 'Angry']) },
      { type: 'separator' },
      // DEV-023/025: this computer in your machines, and the agent connection.
      ...require('./agents').menuItems(),
      // DSK-004: "Restart to update (<version>)" once the desktop app has an update ready.
      ...require('./updates').menuItems(),
      { label: 'Quit companion', click: () => app.quit() },
    ])
    return actions
  }
  function enable() {
    if (tray) return
    hideStandby()
    const mac = process.platform === 'darwin'
    tray = new Tray(trayIcon())
    tray.setToolTip('ScholarCal companion')
    if (mac) {
      macCountdown = attachMacCountdown(win, tray, electron.TouchBar, () => toggleRecording())
      notifications = macReminders(electron.Notification, card => {
        showApp()
        if (card) win.webContents.send('companion:open-reminder', card)
      })
    }
    // CMP-003: clicking the robot opens the companion; the menu (Record
    // meeting…, appearance, quit) is on right-click. No context menu is
    // attached, because on macOS that would swallow the left click.
    tray.on('click', togglePanel)
    tray.on('right-click', () => { if (tray) tray.popUpContextMenu(menu()) })
    applyShortcut()
    const displays = screen.getAllDisplays?.() ?? [screen.getPrimaryDisplay()]
    const { x, y } = restoreOverlayPosition(prefs.position, OVERLAY_SIZE, displays, screen.getPrimaryDisplay().workArea)
    overlay = new BrowserWindow({
      x, y, ...OVERLAY_SIZE,
      show: false, transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true,
      resizable: false, hasShadow: false, fullscreenable: false,
      // A window without close/minimize/zoom buttons is a utility panel, not a
      // document window; tiling managers (AeroSpace) leave it on every workspace.
      closable: false, minimizable: false, maximizable: false,
      // The robot is never focused, so without this macOS spends the first
      // click on activating the window and the press never reaches the page.
      acceptFirstMouse: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true },
    })
    overlay.setContentProtection(true)
    if (['darwin', 'win32'].includes(process.platform)) overlay.setIgnoreMouseEvents(true, { forward: true })
    overlay.on('show', pinToAllSpaces)
    overlay.webContents.on('context-menu', () => menu()?.popup({ window: overlay }))
    overlay.webContents.once('did-finish-load', () => {
      overlay?.webContents.send('companion:art', require('./robot-art.json'))
      render()
      if (prefs.visible) {
        overlay?.showInactive()
        pinToAllSpaces()
      }
    })
    overlay.loadFile(path.join(__dirname, 'robot.html'))
    menu()
    win.setClosable?.(false)
    if (openWhenReady) showApp()
    else win.hide()
    openWhenReady = false
  }
  // Hides the tray UI. Recording state is cleared only when the renderer that
  // owns the recorder is gone (`rendererGone`); otherwise a recording keeps its
  // state so it can still be stopped and saved before any account change.
  function disable(rendererGone = true) {
    const hadTray = Boolean(tray)
    clearTimeout(clearMessage)
    clearTimeout(clearStudy)
    study = null
    flipped = false
    notifications?.clear()
    notifications = null
    macCountdown?.dispose()
    macCountdown = null
    if (shortcutActive) globalShortcut?.unregister(shortcutActive)
    shortcutActive = null
    dragOrigin = null
    closeTrayBubble()
    tray?.destroy()
    overlay?.destroy()
    tray = overlay = null
    if (hadTray && !win.isDestroyed()) win.setClosable?.(true)
    caption = ''
    observingRecording = false
    speaking = false
    if (rendererGone) {
      recording = busy = false
      captureGrantUntil = 0
    }
    message = ''
    if (hadTray && !quitting && !win.isDestroyed() && !win.isVisible()) win.show()
    showStandby()
  }
  const update = (event, state) => {
    if (!trusted(event)) return
    if (onRecordingChange) onRecordingChange(state)
    // A failed account check never hides an active or unsaved recording.
    if (!state?.enabled && !state?.recording && !state?.busy) {
      recording = busy = false
      return disable(false)
    }
    enable()
    const nextObserving = state.observingRecording === true
    // STD-007: a recording in the browser ends flashcards too.
    if (nextObserving && !observingRecording) { observingRecording = true; stopStudy(); menu() }
    observingRecording = nextObserving
    const nextRecording = state.recording === true
    const nextBusy = state.busy === true
    if (recording !== nextRecording || busy !== nextBusy) {
      if (!nextRecording) caption = ''
      // Startup reports busy before recording; keep the grant through it and
      // revoke it once the page is idle again (stopped, or startup failed).
      if ((recording || busy) && !nextRecording && !nextBusy) captureGrantUntil = 0
      if (nextRecording) speaking = false
      if (nextRecording || nextBusy) stopStudy()
      recording = nextRecording
      busy = nextBusy
      message = ''
      menu()
    }
    macCountdown?.update(state.nextEvent, recording, busy)
    render()
  }
  const bubble = (event, kind, value, card) => {
    if (!trusted(event) || !tray || typeof value !== 'string') return
    if (kind === 'insight' && !recording && !observingRecording) return
    if (kind === 'reminder' && (recording || busy)) return
    // STD-007: a note never interrupts a recording or another bubble, and has its own off switch.
    if (kind === 'study' && (recording || observingRecording || busy || message || study || prefs.studyBubble === false)) return
    if (kind === 'reminder' && !firstSighting(value, card, Date.now())) return
    // STD-012: with the robot showing, a study pop-up is a flippable card from the due queue, not a text note.
    if (kind === 'study' && prefs.visible && !win.isVisible()) return startStudy({ auto: true })
    clearTimeout(clearMessage)
    message = value.slice(0, 360)
    bubbleTarget = kind === 'reminder' && ['prep', 'deck'].includes(card?.kind) && typeof card.id === 'string'
      ? { view: card.kind === 'deck' ? 'decks' : 'prep', id: card.id.slice(0, 200) } : null
    clearMessage = setTimeout(() => { message = ''; render() }, kind === 'insight' ? 35_000 : kind === 'study' ? 25_000 : 15_000)
    render()
    // With the robot hidden, the note drops from the menu-bar icon instead.
    if (kind === 'study' && !prefs.visible) showTrayBubble(value)
    if (kind === 'reminder' && prefs.notificationCenter && card && card.kind !== 'prep' && card.kind !== 'deck') notifications?.show(card)
    // CMP-015: with the robot hidden, the reminder drops from the menu-bar icon;
    // if the icon's position is unknown it falls back to Notification Center.
    if (kind === 'reminder' && !prefs.visible && !showTrayBubble(value, card) && !prefs.notificationCenter && card && card.kind !== 'prep' && card.kind !== 'deck') {
      notifications?.show(card)
    }
    if (kind === 'reminder' && prefs.visible && prefs.voice) win.webContents.send('companion:action', 'speak', message)
  }
  function closeTrayBubble() {
    clearTimeout(trayBubbleTimer)
    if (trayBubble && !trayBubble.isDestroyed()) trayBubble.destroy()
    trayBubble = null
  }
  // A small non-activating window under the tray icon; it never takes focus and
  // goes away after 8 seconds. Returns false when the icon can't be located.
  function showTrayBubble(text, card) {
    const displays = screen.getAllDisplays?.() ?? [screen.getPrimaryDisplay()]
    const spot = trayBubblePosition(tray?.getBounds?.(), TRAY_BUBBLE, displays)
    if (!spot) return false
    closeTrayBubble()
    const line = trayBubbleText(text, card, Date.now())
    trayBubble = new BrowserWindow({
      ...spot, ...TRAY_BUBBLE,
      show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
      focusable: false, skipTaskbar: true, alwaysOnTop: true, fullscreenable: false,
      minimizable: false, maximizable: false, acceptFirstMouse: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { preload: path.join(__dirname, 'tray-bubble-preload.js'), sandbox: true },
    })
    const bubbleWindow = trayBubble
    bubbleWindow.setAlwaysOnTop?.(true, 'pop-up-menu')
    bubbleWindow.webContents.once('did-finish-load', () => {
      if (bubbleWindow.isDestroyed()) return
      bubbleWindow.webContents.send('tray-bubble:text', line)
      bubbleWindow.showInactive()
      bubbleWindow.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    })
    bubbleWindow.loadFile(path.join(__dirname, 'tray-bubble.html'))
    trayBubbleTimer = setTimeout(closeTrayBubble, TRAY_BUBBLE_MS)
    return true
  }
  const trayBubbleClick = event => {
    if (!trayBubble || trayBubble.isDestroyed() || event.sender !== trayBubble.webContents) return
    const target = bubbleTarget
    closeTrayBubble()
    if (target?.view === 'decks') openDecksView(target.view, target.id)
    else {
      showApp()
      if (target) win.webContents.send('companion:view', target.view, target.id)
    }
  }
  const pointer = (event, interactive) => {
    if (event.sender !== overlay?.webContents || !['darwin', 'win32'].includes(process.platform)) return
    overlay.setIgnoreMouseEvents(!interactive, { forward: true })
  }
  // CMP-005: the overlay page reports pointer drags of the robot as screen
  // deltas from the press; this process moves the window and saves the spot.
  // A press released without moving is a click that opens the companion.
  const drag = (event, phase, dx, dy) => {
    if (event.sender !== overlay?.webContents) return
    if (phase === 'start') {
      const [x, y] = overlay.getPosition()
      dragOrigin = { x, y }
    } else if (phase === 'move' && dragOrigin) {
      const next = dragOverlayPosition(dragOrigin, { dx, dy }, OVERLAY_SIZE, area => screen.getDisplayMatching(area))
      if (next) overlay.setPosition(next.x, next.y)
    } else if (phase === 'end' && dragOrigin) {
      dragOrigin = null
      const [x, y] = overlay.getPosition()
      prefs.position = { x, y }
      save()
    } else if (phase === 'click') {
      dragOrigin = null
      // Clicking the robot while its panel is open closes it: the press first
      // blurs (and hides) the panel, so a hide just now means "close".
      if (Date.now() - blurHiddenAt < 400) return
      togglePanel()
    }
  }
  const recordRequest = (event, requestId) => {
    if (!trusted(event) || recording) return
    void toggleRecording(requestId)
  }
  // Without a tray there is nothing to reopen the panel from, so closing quits.
  // The page reports its height; the panel stays anchored beside the robot.
  const resizePanel = (event, height) => {
    if (!trusted(event) || !tray || !Number.isFinite(height) || !win.setContentSize) return
    win.setContentSize(PANEL_WIDTH, Math.round(Math.min(PANEL_HEIGHT.max, Math.max(PANEL_HEIGHT.min, height))))
    if (win.isVisible()) placePanel()
  }
  // CMP-023: the chat's file picker blurs the panel; it must not hide under it.
  // Cleared when the panel gets focus back, so a missed "done" cannot pin it open.
  const holdForPicker = (event, active) => {
    if (!trusted(event)) return
    pickingFile = active === true
  }
  // Clicking the speech bubble opens the companion and follows any card target.
  const bubbleClick = event => {
    if (event.sender !== overlay?.webContents || !message) return
    const target = bubbleTarget
    if (target?.view === 'decks') openDecksView(target.view, target.id)
    else {
      showApp()
      if (target) win.webContents.send('companion:view', target.view, target.id)
    }
  }
  const hidePanel = event => {
    if (!trusted(event)) return
    if (tray) win.hide()
    else win.close()
  }
  const onCaption = (event, text) => {
    if (!trusted(event) || !recording || typeof text !== 'string') return
    caption = text.slice(-220)
    render()
  }
  const onSpeaking = (event, active) => {
    if (!trusted(event) || !tray) return
    speaking = active === true && prefs.voice && prefs.visible && !recording
    render()
  }
  // CMP-REC-003: an agent asked (through the owner's ScholarCal account) to
  // record. Same consent dialog as the tray's Record meeting…; nothing starts
  // unless the owner clicks Start.
  let askingRecord = false
  const askRecord = async (event, request) => {
    if (!trusted(event)) return
    const id = typeof request?.id === 'string' ? request.id.slice(0, 64) : ''
    if (!id) return
    const expiresAt = Date.parse(request.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return
    // Not ready to ask (tray not up yet, busy, or another dialog open): let
    // the page ask again on its next poll instead of dropping the request.
    if (!tray || busy || recording || askingRecord) {
      win.webContents.send('companion:action', 'record-request-unavailable', id)
      return
    }
    const text = (value, max, fallback) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback)
    const title = text(request.title, 120, 'a meeting')
    const requester = text(request.requester, 40, 'An agent')
    askingRecord = true
    let response = 0
    try {
      ({ response } = await dialog.showMessageBox({ type: 'question', message: `${requester} asks to record \u201c${title}\u201d \u2014 Start?`,
        detail: 'An agent connected to your ScholarCal account asked to record. Confirm that participants have agreed to recording and transcription.',
        buttons: ['Cancel', 'Start'], defaultId: 1, cancelId: 0 }))
    } finally { askingRecord = false }
    if (response !== 1 || !tray || busy || recording) {
      win.webContents.send('companion:action', 'record-request-declined', id)
      return
    }
    // Start clicked after the request expired: never grant capture.
    if (Date.now() >= expiresAt) {
      win.webContents.send('companion:action', 'record-request-unavailable', id)
      return
    }
    captureGrantUntil = Date.now() + 60_000
    win.webContents.send('companion:action', 'record-request-accepted', id)
  }
  // The page sends the card to show, or { done } once the deck is finished.
  const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '')
  const onStudyCard = (event, card) => {
    if (!trusted(event) || !study) return
    clearTimeout(clearStudy)
    flipped = false
    awaitingCard = false
    if (card && typeof card.front === 'string' && typeof card.back === 'string') {
      study = { front: clip(card.front, 200), back: clip(card.back, 300), label: clip(card.label, 80),
        index: Number.isInteger(card.index) ? card.index : 0, total: Number.isInteger(card.total) ? card.total : 0 }
    } else {
      study = { done: clip(card?.done, 120) || 'All done for now.' }
      clearStudy = setTimeout(() => stopStudy(), 6_000)
    }
    render()
  }
  // The robot's card: click flips, right-click asks for the next card, × closes.
  const onStudyInput = (event, action) => {
    if (event.sender !== overlay?.webContents || !study) return
    if (action === 'close') return stopStudy()
    armPopped()
    // STD-011: the card's Decks button opens the deck picker in the panel.
    if (action === 'decks') {
      openDecksView('decks')
      return
    }
    if (study.done || awaitingCard) return
    if (action === 'flip') { flipped = !flipped; render() }
    if (action === 'next') {
      // Sent once per card, naming it, so a double right-click never grades the card after it.
      awaitingCard = true
      win.webContents.send('companion:study', 'next', flipped, study.index)
    }
  }
  ipcMain.on('companion:study-card', onStudyCard)
  ipcMain.on('companion:study-input', onStudyInput)
  ipcMain.on('companion:request-record', askRecord)
  ipcMain.on('companion:speaking', onSpeaking)
  ipcMain.on('companion:caption', onCaption)
  ipcMain.on('companion:pointer', pointer)
  ipcMain.on('companion:drag', drag)
  ipcMain.on('companion:record', recordRequest)
  ipcMain.on('companion:hide', hidePanel)
  ipcMain.on('companion:resize', resizePanel)
  const openModels = event => {
    if (trusted(event) && new URL(event.senderFrame.url).pathname === '/companion') require('./agents').openModelSettings()
  }
  ipcMain.on('companion:open-models', openModels)
  ipcMain.on('companion:hold-open', holdForPicker)
  ipcMain.on('companion:bubble-click', bubbleClick)
  ipcMain.on('companion:tray-bubble-click', trayBubbleClick)
  // The arm follows the panel: it points while the panel is open.
  win.on('show', render)
  win.on('hide', render)
  ipcMain.on('companion:state', update)
  ipcMain.on('companion:bubble', bubble)
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) disable()
  })
  win.webContents.on('render-process-gone', disable)
  win.on('close', event => { if (tray && !quitting) { event.preventDefault(); win.hide() } })
  win.on('focus', () => { pickingFile = false })
  // Like a menu-bar popover, the panel goes away when you click elsewhere.
  win.on('blur', () => {
    if (tray && !quitting && !holdOpen && !pickingFile && !win.isDestroyed() && !win.webContents.isDevToolsOpened?.()) {
      blurHiddenAt = Date.now()
      win.hide()
    }
  })
  win.once('closed', () => {
    disable()
    hideStandby()
    ipcMain.off('companion:study-card', onStudyCard)
    ipcMain.off('companion:study-input', onStudyInput)
    ipcMain.off('companion:request-record', askRecord)
    ipcMain.off('companion:speaking', onSpeaking)
    ipcMain.off('companion:caption', onCaption)
    ipcMain.off('companion:pointer', pointer)
    ipcMain.off('companion:drag', drag)
    ipcMain.off('companion:record', recordRequest)
    ipcMain.off('companion:hide', hidePanel)
    ipcMain.off('companion:resize', resizePanel)
    ipcMain.off('companion:open-models', openModels)
    ipcMain.off('companion:hold-open', holdForPicker)
    ipcMain.off('companion:bubble-click', bubbleClick)
    ipcMain.off('companion:tray-bubble-click', trayBubbleClick)
    ipcMain.off('companion:state', update)
    ipcMain.off('companion:bubble', bubble)
    app.off('before-quit', beginQuit)
  })
  async function finishRecording() {
    if (!recording && !busy) return
    await new Promise(resolve => {
      let requested = false
      const advance = state => {
        if (state.busy) return
        if (!state.recording) {
          onRecordingChange = undefined
          resolve()
        } else if (!requested) {
          requested = true
          win.webContents.send('companion:action', 'stop')
        } else {
          // A retryable upload remains. Keep its original account credentials
          // until the user saves it or explicitly discards the local copy.
          win.show()
          holdOpen++
          let discard
          try { discard = dialog.showMessageBoxSync(win, { type: 'warning',
            message: 'The recording still needs saving before switching accounts.',
            buttons: ['Retry save', 'Discard unsaved audio'], defaultId: 0, cancelId: 0 }) } finally { holdOpen-- }
          // Discarding must also release the page's retained session (and its
          // leave-page guard); wait until the page reports it is idle.
          if (discard === 1) { discarding = true; win.webContents.send('companion:action', 'discard') }
          else win.webContents.send('companion:action', 'stop')
        }
      }
      let discarding = false
      onRecordingChange = state => {
        if (!discarding) return advance(state)
        if (!state.recording && !state.busy) { onRecordingChange = undefined; resolve() }
      }
      advance({ recording, busy })
    })
  }
  function consumeCaptureGrant() {
    const granted = Boolean(tray) && captureGrantUntil > Date.now()
    captureGrantUntil = 0
    return granted
  }
  // Opens the panel now, or as soon as the signed-in tray is up.
  let openWhenReady = false
  function open() {
    if (tray) showApp()
    else openWhenReady = true
  }
  // Whether the tray (and so a way to open the panel) exists yet.
  const ready = () => Boolean(tray)
  showStandby()
  // A recording (or an unsaved one) in progress, which a same-account handoff must not stop.
  const recordingActive = () => recording || busy
  return { finishRecording, consumeCaptureGrant, open, ready, recordingActive }
}
module.exports = { attachCompanion }
