'use client'

import { useEffect, useRef, useState } from 'react'
import type { Mesh, LineBasicMaterial } from 'three'
import { useSceneClock, runScene } from './HomeAppearance'

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

export function HolographicCalendar3D() {
  const clock = useSceneClock()
  const containerRef = useRef<HTMLDivElement>(null)
  const [webglSupported, setWebglSupported] = useState<boolean | null>(null)

  useEffect(() => {
    setWebglSupported(hasWebGL())
  }, [])

  useEffect(() => {
    if (webglSupported !== true) return
    const container = containerRef.current
    if (!container) return

    let renderer: import('three').WebGLRenderer
    let disposed = false

    async function init() {
      const THREE = await import('three')
      if (disposed) return

      const width = container!.clientWidth
      const height = container!.clientHeight

      const scene = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 200)
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
      } catch {
        setWebglSupported(false)
        return
      }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setSize(width, height)
      renderer.setClearColor(0x000000, 0) // transparent background
      container!.appendChild(renderer.domElement)
      camera.position.set(0, 1.5, 10)
      camera.lookAt(0, 0, 0)

      scene.add(new THREE.AmbientLight(0x111a33, 2))
      const cyanLight = new THREE.PointLight(0x4f8cff, 3, 25)
      cyanLight.position.set(-4, 4, 5)
      scene.add(cyanLight)
      const pinkLight = new THREE.PointLight(0x8b5cf6, 2, 20)
      pinkLight.position.set(4, -3, 4)
      scene.add(pinkLight)

      /* Canvas texture helpers */
      function makeTexture(draw: (ctx: CanvasRenderingContext2D) => void) {
        const c = document.createElement('canvas')
        c.width = c.height = 128
        draw(c.getContext('2d')!)
        return new THREE.CanvasTexture(c)
      }

      function headerTexture(label: string) {
        return makeTexture(ctx => {
          ctx.fillStyle = 'rgba(0,15,40,0.92)'; ctx.fillRect(0, 0, 128, 128)
          ctx.strokeStyle = '#4F8CFF'; ctx.lineWidth = 2; ctx.strokeRect(3, 3, 122, 122)
          ctx.fillStyle = '#77A7FF'
          ctx.font = 'bold 26px "Courier New"'
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.shadowColor = '#4F8CFF'; ctx.shadowBlur = 8
          ctx.fillText(label, 64, 64)
        })
      }

      function dayTexture(num: number, isToday: boolean, isWeekend: boolean) {
        return makeTexture(ctx => {
          const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 80)
          if (isToday) { g.addColorStop(0, 'rgba(139,92,246,0.35)'); g.addColorStop(1, 'rgba(7,11,20,0.97)') }
          else if (isWeekend) { g.addColorStop(0, 'rgba(0,80,180,0.25)'); g.addColorStop(1, 'rgba(0,5,25,0.97)') }
          else { g.addColorStop(0, 'rgba(0,40,80,0.25)'); g.addColorStop(1, 'rgba(0,5,25,0.97)') }
          ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128)
          const bc = isToday ? '#8B5CF6' : (isWeekend ? '#397CE8' : '#4F8CFF')
          ctx.strokeStyle = bc; ctx.lineWidth = isToday ? 3.5 : 1.8
          ctx.strokeRect(3, 3, 122, 122)
          const a = 14; ctx.lineWidth = 2.5; ctx.beginPath()
          ctx.moveTo(3, 3 + a); ctx.lineTo(3, 3); ctx.lineTo(3 + a, 3)
          ctx.moveTo(125, 3 + a); ctx.lineTo(125, 3); ctx.lineTo(125 - a, 3)
          ctx.moveTo(3, 125 - a); ctx.lineTo(3, 125); ctx.lineTo(3 + a, 125)
          ctx.moveTo(125, 125 - a); ctx.lineTo(125, 125); ctx.lineTo(125 - a, 125)
          ctx.stroke()
          ctx.fillStyle = isToday ? '#A78BFA' : '#e8efff'
          ctx.font = 'bold 52px "Courier New"'
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.shadowColor = isToday ? '#8B5CF6' : bc; ctx.shadowBlur = isToday ? 18 : 6
          ctx.fillText(String(num), 64, 64)
        })
      }

      function emptyTexture() {
        return makeTexture(ctx => {
          ctx.strokeStyle = 'rgba(79,140,255,0.12)'; ctx.lineWidth = 1
          ctx.strokeRect(3, 3, 122, 122)
        })
      }

      /* Calendar data */
      const today = new Date()
      const firstDay = new Date(today.getFullYear(), today.getMonth(), 1).getDay()
      const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
      const DAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
      const COLS = 7, ROWS = 6, CELL = 0.88, GAP = 0.07, STEP = CELL + GAP

      const calGroup = new THREE.Group()
      scene.add(calGroup)
      calGroup.rotation.x = -0.12

      const animatedCells: Mesh[] = []

      DAY_LABELS.forEach((lbl, i) => {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(CELL, CELL * 0.5),
          new THREE.MeshBasicMaterial({ map: headerTexture(lbl), transparent: true })
        )
        m.position.set((i - 3) * STEP, (ROWS * 0.5 + 0.15) * STEP, 0)
        calGroup.add(m)
      })

      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const idx = row * COLS + col, dayNum = idx - firstDay + 1
          const x = (col - 3) * STEP, y = ((ROWS - 1) * 0.5 - row) * STEP
          const geo = new THREE.PlaneGeometry(CELL, CELL)
          if (dayNum >= 1 && dayNum <= daysInMonth) {
            const isToday = dayNum === today.getDate(), isWeekend = col === 0 || col === 6
            const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: dayTexture(dayNum, isToday, isWeekend), transparent: true }))
            mesh.position.set(x, y, 0)
            mesh.userData = { isToday, phase: Math.random() * Math.PI * 2 }
            animatedCells.push(mesh); calGroup.add(mesh)
          } else {
            const em = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: emptyTexture(), transparent: true }))
            em.position.set(x, y, 0); calGroup.add(em)
          }
        }
      }

      /* HUD frame */
      const fw = (COLS * STEP) / 2 + 0.35, fh = ((ROWS + 0.75) * STEP) / 2 + 0.2
      const fv = [-fw, fh, 0, fw, fh, 0, fw, fh, 0, fw, -fh, 0, fw, -fh, 0, -fw, -fh, 0, -fw, -fh, 0, -fw, fh, 0]
      const fgeo = new THREE.BufferGeometry(); fgeo.setAttribute('position', new THREE.Float32BufferAttribute(fv, 3))
      calGroup.add(new THREE.LineSegments(fgeo, new THREE.LineBasicMaterial({ color: 0x4f8cff })))

      function corner(px: number, py: number, sx: number, sy: number) {
        const v = [px, py + sy * 0.4, 0, px, py, 0, px + sx * 0.4, py, 0]
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
        calGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x4f8cff })))
      }
      corner(-fw, fh, 1, -1); corner(fw, fh, -1, -1); corner(-fw, -fh, 1, 1); corner(fw, -fh, -1, 1)

      /* Scan line */
      const scanGeo = new THREE.BufferGeometry()
      scanGeo.setAttribute('position', new THREE.Float32BufferAttribute([-fw, 0, 0.01, fw, 0, 0.01], 3))
      const scanLine = new THREE.Line(scanGeo, new THREE.LineBasicMaterial({ color: 0x77a7ff, transparent: true, opacity: 0.4 }))
      calGroup.add(scanLine)

      let t = 0
      function animate(step: number) {
        t += 0.010 * step

        calGroup.position.y = Math.sin(t * 0.5) * 0.18
        calGroup.rotation.y = Math.sin(t * 0.25) * 0.06

        animatedCells.forEach(c => {
          const amp = c.userData.isToday ? 0.08 : 0.025
          c.position.z = Math.sin(t * (c.userData.isToday ? 2.5 : 1.8) + c.userData.phase) * amp
        })

        scanLine.position.y = fh - ((t * 0.6) % (fh * 2 + 0.01)) - 0.005
        ;(scanLine.material as LineBasicMaterial).opacity = 0.15 + Math.sin(t * 3) * 0.12

        cyanLight.intensity = 3 + Math.sin(t * 1.8) * 0.8
        pinkLight.intensity = 2 + Math.sin(t * 2.3 + 1) * 0.5

        renderer.render(scene, camera)
      }
      const stop = runScene(clock, animate)

      function onResize() {
        if (!container) return
        const w = container.clientWidth, h = container.clientHeight
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h)
        renderer.render(scene, camera)
      }
      window.addEventListener('resize', onResize)
      return () => { stop(); window.removeEventListener('resize', onResize) }
    }

    const cleanupPromise = init()

    return () => {
      disposed = true
      cleanupPromise.then(c => c?.())
      if (renderer) {
        renderer.dispose()
        if (container.contains(renderer.domElement)) container.removeChild(renderer.domElement)
      }
    }
  }, [webglSupported, clock])

  if (webglSupported === false) {
    // CSS fallback: static holographic calendar hint
    return (
      <div className="relative w-full h-full flex items-center justify-center" aria-label="Holographic calendar preview">
        <div className="relative h-56 w-64 rounded border border-[#4F8CFF]/30 bg-[#070B14]/60 p-4 backdrop-blur-sm">
          <div className="mb-3 text-center font-mono text-[10px] tracking-widest text-[#77A7FF] opacity-70">
            SCHOLARCAL v1
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <div key={i} className="text-center font-mono text-[8px] text-[#4F8CFF]/60">{d}</div>
            ))}
            {Array.from({ length: 28 }, (_, i) => (
              <div
                key={i}
                className={`text-[9px] font-mono text-center py-0.5 rounded-sm ${
                  i + 1 === new Date().getDate()
                    ? 'border border-[#8B5CF6]/40 text-[#A78BFA] shadow-[0_0_4px_rgba(139,92,246,0.3)]'
                    : 'border border-[#4F8CFF]/10 text-[#77A7FF]/50'
                }`}
              >
                {i + 1}
              </div>
            ))}
          </div>
          {/* Scan line */}
          <div className="absolute left-4 right-4 h-px bg-[#77A7FF]/20 motion-safe:animate-pulse" style={{ top: '60%' }} />
          {/* Corner brackets */}
          <div className="absolute left-0 top-0 h-3 w-3 border-l-2 border-t-2 border-[#4F8CFF]/40" />
          <div className="absolute right-0 top-0 h-3 w-3 border-r-2 border-t-2 border-[#4F8CFF]/40" />
          <div className="absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-[#4F8CFF]/40" />
          <div className="absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-[#4F8CFF]/40" />
        </div>
      </div>
    )
  }

  return <div ref={containerRef} className="w-full h-full" />
}
