'use client'

import { useEffect, useId, useState } from 'react'
import art from '../../../companion/robot-art.json'
import '../../../companion/robot-parts.css'
import './studio.css'

const choices = {
  shell: ['Mint', 'Lilac', 'Apricot'], head: ['Rounded', 'Boxy', 'Capsule'],
  face: ['Curious', 'Sleepy', 'Cheerful', 'Stern', 'Angry'], accessory: ['Calendar tabs', 'Antenna', 'None'],
}
const defaults = { shell: 'Mint', head: 'Rounded', face: 'Curious', accessory: 'Calendar tabs' }
type Part = keyof typeof choices
const parts = Object.keys(choices) as Part[]
const key = 'scholarcal.robot.appearance'

// Head only: the head rect, visor, face and accessories, framed tightly (y 2..80).
const HEAD_RECT = art.chassis.match(/<rect class="head"[^>]*\/>/)?.[0] ?? ''

export function RobotStudio({ customizable = true, headOnly = false }: { customizable?: boolean; headOnly?: boolean } = {}) {
  const [robot, setRobot] = useState(defaults)
  const finish = 'metal-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}')
      setRobot(Object.fromEntries(parts.map(k => [k, choices[k].includes(saved[k]) ? saved[k] : defaults[k]])) as typeof defaults)
    } catch {}
  }, [])
  function choose(part: Part, value: string) {
    const next = { ...robot, [part]: value }
    setRobot(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch {}
  }
  // The drawing is bundled artwork. User values only select CSS variants.
  const drawing = art.finish + '<g stroke="#24353c" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">' +
    (headOnly ? '<g fill="url(#metal)">' + HEAD_RECT + '</g>' : art.chassis) + art.visorAndAccessories + art.expressions + (headOnly ? '' : art.indicator) + '</g>'
  return <div className="robot-studio">
    <div className="sc-robot" data-shell={robot.shell} data-head={robot.head} data-face={robot.face} data-accessory={robot.accessory}>
      <svg viewBox={headOnly ? '26 2 102 78' : '0 0 156 136'} role="img" aria-label={robot.face + ' ScholarCal robot'} dangerouslySetInnerHTML={{ __html: drawing.replaceAll('metal"', finish+'"').replaceAll('#metal)', '#'+finish+')') }}/>
    </div>
    {customizable && !headOnly && <details><summary>Customize robot</summary>
      {parts.map(part => <label key={part}>{part === 'face' ? 'Expression' : part}
        <select value={robot[part]} onChange={e => choose(part, e.target.value)}>
          {choices[part].map(v => <option key={v}>{v}</option>)}
        </select></label>)}
    </details>}
  </div>
}
