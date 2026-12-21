const { ipcRenderer } = require('electron')
ipcRenderer.on('companion:art', (_event, art) => {
  document.querySelector('svg').innerHTML = art.finish + '<g stroke="#24353c" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">' +
    art.chassis + art.visorAndAccessories + art.expressions + art.indicator + '</g>'
})
ipcRenderer.on('companion:paint', (_event, state) => {
  const robot = document.body
  robot.dataset.shell = state.shell
  robot.dataset.head = state.head
  robot.dataset.accessory = state.accessory
  robot.dataset.speaking = String(state.speaking)
  robot.dataset.face = state.face
  robot.dataset.recording = String(state.recording)
  robot.dataset.panel = state.panel || ''
  const bubble = document.querySelector('output')
  bubble.textContent = state.message || ''
  bubble.hidden = !bubble.textContent
  // STD-007: the flashcard the robot points at.
  const card = document.querySelector('.card')
  const study = state.study
  card.hidden = !study
  robot.dataset.study = String(Boolean(study && !study.done))
  if (study) {
    card.dataset.done = String(Boolean(study.done))
    card.dataset.flipped = String(Boolean(study.flipped))
    const count = study.total > 0 ? ` · ${study.index + 1} of ${study.total}` : ''
    card.querySelector('.side').textContent = study.done ? 'Flashcards' : study.flipped ? study.front : (study.label || 'Flashcard') + count
    card.querySelector('.text').textContent = study.done || (study.flipped ? study.back : study.front)
    card.querySelector('.hint').textContent = study.done ? '' : study.flipped ? 'Right-click for the next card' : 'Click to flip · right-click to skip'
    const controls = card.querySelector('.controls')
    if (controls) controls.hidden = false
    for (const button of card.querySelectorAll('.flip, .next')) button.hidden = Boolean(study.done)
  }
  const live = document.querySelector('.live')
  live.textContent = state.recording && state.transcriptionBubble !== false ? state.caption || 'Listening to your meeting…' : ''
  live.hidden = !live.textContent
  live.scrollTop = live.scrollHeight
})
let interactive = false
function setInteractive(next) {
  if (interactive === next) return
  interactive = next
  ipcRenderer.send('companion:pointer', next)
}
// CMP-005: drag the robot. Drag regions don't fire while mouse events are
// forwarded or on SVG children, so the page tracks the press itself and sends
// screen deltas; the main process moves (and clamps) the window.
const DRAG_THRESHOLD = 4
let press = null
window.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.target.closest?.('svg')) return
  press = { id: event.pointerId, x: event.screenX, y: event.screenY, moved: false }
  event.target.setPointerCapture?.(event.pointerId)
  setInteractive(true)
  ipcRenderer.send('companion:drag', 'start')
})
window.addEventListener('pointermove', event => {
  if (!press || event.pointerId !== press.id) return
  const dx = event.screenX - press.x
  const dy = event.screenY - press.y
  if (!press.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
  press.moved = true
  ipcRenderer.send('companion:drag', 'move', dx, dy)
})
function release(event) {
  if (!press || event.pointerId !== press.id) return
  const clicked = !press.moved && event.type === 'pointerup'
  press = null
  ipcRenderer.send('companion:drag', clicked ? 'click' : 'end')
}
window.addEventListener('pointerup', release)
// STD-007: click the flashcard to flip it, right-click for the next one, × to stop.
window.addEventListener('click', event => {
  if (event.target.closest?.('.card .close')) ipcRenderer.send('companion:study-input', 'close')
  else if (event.target.closest?.('.card .next')) ipcRenderer.send('companion:study-input', 'next')
  // STD-011: Decks leaves the due queue for the deck picker, so other decks are one click away.
  else if (event.target.closest?.('.card .decks')) ipcRenderer.send('companion:study-input', 'decks')
  else if (event.target.closest?.('.card')) ipcRenderer.send('companion:study-input', 'flip')
})
// Keyboard: Space or Enter flips, → or N shows the next card, Esc stops.
window.addEventListener('keydown', event => {
  if (document.querySelector('.card')?.hidden !== false) return
  const action = event.key === 'Escape' ? 'close' : event.key === 'ArrowRight' || event.key === 'n' ? 'next'
    : (event.key === ' ' || event.key === 'Enter') && !event.target.closest?.('.close, .next, .decks') ? 'flip' : null
  if (!action) return
  event.preventDefault()
  ipcRenderer.send('companion:study-input', action)
})
window.addEventListener('contextmenu', event => {
  if (!event.target.closest?.('.card')) return
  event.preventDefault()
  ipcRenderer.send('companion:study-input', 'next')
})
// CMP-010: clicking the reminder bubble opens the companion (a prep bubble opens its cards).
window.addEventListener('click', event => {
  if (event.target.closest?.('.bubbles output:not(.live)')) ipcRenderer.send('companion:bubble-click')
})
window.addEventListener('pointercancel', release)
window.addEventListener('mousemove', event => {
  if (!press) setInteractive(Boolean(event.target.closest?.('path, rect, ellipse, circle, output, .card')))
})
window.addEventListener('mouseout', event => {
  if (!event.relatedTarget && !press) setInteractive(false)
})
