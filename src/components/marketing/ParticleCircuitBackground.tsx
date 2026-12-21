'use client'

import { useEffect, useRef, useState } from 'react'
import { useSceneClock, runScene, useSceneSpeed } from './HomeAppearance'

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

function CssFallback() {
  const speed = useSceneSpeed()
  const nodes = [
    { x: 10, y: 15, color: 'cyan', size: 3 },
    { x: 30, y: 25, color: 'cyan', size: 2.5 },
    { x: 55, y: 12, color: 'magenta', size: 2.5 },
    { x: 75, y: 30, color: 'cyan', size: 3 },
    { x: 90, y: 18, color: 'blue', size: 2 },
    { x: 20, y: 50, color: 'magenta', size: 2.5 },
    { x: 45, y: 45, color: 'cyan', size: 3 },
    { x: 65, y: 55, color: 'cyan', size: 2 },
    { x: 85, y: 48, color: 'magenta', size: 2.5 },
    { x: 15, y: 75, color: 'cyan', size: 2.5 },
    { x: 35, y: 70, color: 'blue', size: 2 },
    { x: 60, y: 80, color: 'cyan', size: 3 },
    { x: 80, y: 72, color: 'magenta', size: 2.5 },
    { x: 50, y: 90, color: 'cyan', size: 2 },
    { x: 25, y: 38, color: 'cyan', size: 2 },
    { x: 70, y: 65, color: 'blue', size: 2.5 },
  ]

  const lines = [
    [0, 1], [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8],
    [9, 10], [10, 11], [11, 12], [1, 6], [6, 10], [3, 7], [7, 12],
    [5, 9], [2, 7], [14, 6], [15, 12],
  ]

  const colorMap = {
    cyan: 'rgba(79,140,255,',
    magenta: 'rgba(139,92,246,',
    blue: 'rgba(57,124,232,',
  }

  return (
    <div className="absolute inset-0 -z-10 overflow-hidden" aria-hidden="true">
      {/* Grid */}
      <div
        className="absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage: `linear-gradient(rgba(79,140,255,0.38) 1px, transparent 1px), linear-gradient(90deg, rgba(79,140,255,0.38) 1px, transparent 1px)`,
          backgroundSize: '48px 48px',
        }}
      />
      {/* SVG connection lines + nodes */}
      <svg className="absolute inset-0 w-full h-full" xmlns="http://www.w3.org/2000/svg">
        {lines.map(([a, b], i) => (
          <line
            key={i}
            x1={`${nodes[a].x}%`} y1={`${nodes[a].y}%`}
            x2={`${nodes[b].x}%`} y2={`${nodes[b].y}%`}
            stroke="rgba(79,140,255,0.15)"
            strokeWidth="1"
          >
            <animate attributeName="stroke-opacity" values="0.08;0.2;0.08" dur={speed ? `${(3 + i * 0.3) / speed}s` : 'indefinite'} repeatCount="indefinite" />
          </line>
        ))}
        {nodes.map((n, i) => (
          <circle key={i} cx={`${n.x}%`} cy={`${n.y}%`} r={n.size} fill={`${colorMap[n.color as keyof typeof colorMap]}0.7)`}>
            <animate attributeName="r" values={`${n.size};${n.size * 1.5};${n.size}`} dur={speed ? `${(2 + i * 0.2) / speed}s` : 'indefinite'} repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;1;0.5" dur={speed ? `${(2 + i * 0.2) / speed}s` : 'indefinite'} repeatCount="indefinite" />
          </circle>
        ))}
        {/* Signal pulses traveling along edges */}
        {[0, 3, 7, 10].map(lineIdx => {
          const [a, b] = lines[lineIdx]
          return (
            <circle key={`pulse-${lineIdx}`} r="2" fill="rgba(119,167,255,0.9)">
              <animateMotion
                dur={speed ? `${(3 + lineIdx * 0.5) / speed}s` : 'indefinite'}
                repeatCount="indefinite"
                path={`M${nodes[a].x * 10},${nodes[a].y * 5} L${nodes[b].x * 10},${nodes[b].y * 5}`}
              />
              <animate attributeName="opacity" values="0.3;1;0.3" dur={speed ? `${(3 + lineIdx * 0.5) / speed}s` : 'indefinite'} repeatCount="indefinite" />
            </circle>
          )
        })}
      </svg>
      {/* Glow regions */}
      <div className="absolute left-[20%] top-[30%] h-48 w-48 rounded-full bg-[#4F8CFF]/10 blur-3xl motion-safe:animate-pulse" />
      <div className="absolute bottom-[25%] right-[15%] h-40 w-40 rounded-full bg-[#8B5CF6]/10 blur-3xl motion-safe:animate-pulse [animation-delay:1.5s]" />
    </div>
  )
}

export function ParticleCircuitBackground() {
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

    let THREE: typeof import('three')
    let renderer: import('three').WebGLRenderer
    let disposed = false

    async function init() {
      THREE = await import('three')
      if (disposed) return

      const width = container!.clientWidth
      const height = container!.clientHeight

      const scene = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(70, width / height, 0.1, 500)
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
      } catch {
        setWebglSupported(false)
        return
      }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setSize(width, height)
      // BRD-LIGHT-001: the canvas clears transparent. The navy it used to clear to is
      // painted by the container in dark mode only (`dark:bg-[#070b14]`), so light
      // mode shows the light page canvas instead of a dark band. Its lines fade
      // toward black, which suits navy but is heavy on white, so light mode also
      // shows the mesh at 40% (`opacity-40`).
      renderer.setClearColor(0x000000, 0)
      container!.appendChild(renderer.domElement)
      camera.position.set(0, 0, 80)

      const lCyan = new THREE.PointLight(0x4f8cff, 2, 100)
      lCyan.position.set(-30, 20, 20)
      scene.add(lCyan)
      const lPink = new THREE.PointLight(0x8b5cf6, 1.5, 100)
      lPink.position.set(30, -20, 20)
      scene.add(lPink)

      const BG = 160, BD = 40
      const bgV: number[] = []
      const bgStep = BG / BD
      for (let i = 0; i <= BD; i++) {
        const p = -BG / 2 + i * bgStep
        bgV.push(p, -BG / 2, -30, p, BG / 2, -30)
        bgV.push(-BG / 2, p, -30, BG / 2, p, -30)
      }
      const bgGeo = new THREE.BufferGeometry()
      bgGeo.setAttribute('position', new THREE.Float32BufferAttribute(bgV, 3))
      scene.add(new THREE.LineSegments(bgGeo, new THREE.LineBasicMaterial({ color: 0x111a33, transparent: true, opacity: 0.5 })))

      const COUNT = 300, BOUND = 60, THRESH = 22, MAX_CONN = 1200
      const px = new Float32Array(COUNT), py = new Float32Array(COUNT), pz = new Float32Array(COUNT)
      const vx = new Float32Array(COUNT), vy = new Float32Array(COUNT), vz = new Float32Array(COUNT)
      const pType = new Uint8Array(COUNT)
      const pPos = new Float32Array(COUNT * 3), pCol = new Float32Array(COUNT * 3)

      for (let i = 0; i < COUNT; i++) {
        px[i] = (Math.random() - 0.5) * BOUND * 2
        py[i] = (Math.random() - 0.5) * BOUND * 2
        pz[i] = (Math.random() - 0.5) * 40
        const speed = 0.04 + Math.random() * 0.06
        const theta = Math.random() * Math.PI * 2
        const phi = Math.acos(2 * Math.random() - 1)
        vx[i] = speed * Math.sin(phi) * Math.cos(theta)
        vy[i] = speed * Math.sin(phi) * Math.sin(theta)
        vz[i] = speed * Math.cos(phi) * 0.3
        const r = Math.random()
        pType[i] = r < 0.55 ? 0 : r < 0.82 ? 1 : 2
        pPos[i * 3] = px[i]; pPos[i * 3 + 1] = py[i]; pPos[i * 3 + 2] = pz[i]
      }
      for (let i = 0; i < COUNT; i++) {
        if (pType[i] === 0) { pCol[i * 3] = 0.31; pCol[i * 3 + 1] = 0.55; pCol[i * 3 + 2] = 1 }
        else if (pType[i] === 1) { pCol[i * 3] = 0.55; pCol[i * 3 + 1] = 0.36; pCol[i * 3 + 2] = 0.96 }
        else { pCol[i * 3] = 0.23; pCol[i * 3 + 1] = 0.49; pCol[i * 3 + 2] = 0.91 }
      }

      const partGeo = new THREE.BufferGeometry()
      partGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3))
      partGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3))
      scene.add(new THREE.Points(partGeo, new THREE.PointsMaterial({ size: 0.8, vertexColors: true, transparent: true, opacity: 1.0, sizeAttenuation: true })))

      const lPos = new Float32Array(MAX_CONN * 6)
      const lColArr = new Float32Array(MAX_CONN * 6)
      const lGeo = new THREE.BufferGeometry()
      lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3))
      lGeo.setAttribute('color', new THREE.BufferAttribute(lColArr, 3))
      lGeo.setDrawRange(0, 0)
      scene.add(new THREE.LineSegments(lGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55 })))

      const PULSE_COUNT = 14
      const pulseData = Array.from({ length: PULSE_COUNT }, () => ({
        a: Math.floor(Math.random() * COUNT),
        b: Math.floor(Math.random() * COUNT),
        t: Math.random(),
        speed: 0.008 + Math.random() * 0.012,
        cyan: Math.random() > 0.5,
      }))
      const pulseMeshes = pulseData.map((p) => {
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(0.4, 6, 6),
          new THREE.MeshBasicMaterial({ color: p.cyan ? 0x4f8cff : 0x8b5cf6, transparent: true, opacity: 0.9 })
        )
        scene.add(m)
        return m
      })

      function hudRect(x: number, y: number, w: number, h: number, color: number) {
        const v = [x, y, 0, x + w, y, 0, x + w, y, 0, x + w, y - h, 0, x + w, y - h, 0, x, y - h, 0, x, y - h, 0, x, y, 0]
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
        scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.3 })))
      }
      hudRect(-55, 45, 28, 18, 0x4f8cff)
      hudRect(27, -27, 28, 18, 0x8b5cf6)
      hudRect(-55, -12, 18, 10, 0x397ce8)

      const traceV: number[] = []
      function trace(x1: number, y1: number, x2: number, y2: number) { traceV.push(x1, y1, -1, x2, y2, -1) }
      trace(-50, 30, -30, 30); trace(-30, 30, -30, 15); trace(-30, 15, -10, 15)
      trace(50, -30, 30, -30); trace(30, -30, 30, -15); trace(30, -15, 10, -15)
      trace(-40, -20, -40, 5); trace(-40, 5, -25, 5)
      trace(40, 20, 40, -5); trace(40, -5, 25, -5)
      const trGeo = new THREE.BufferGeometry()
      trGeo.setAttribute('position', new THREE.Float32BufferAttribute(traceV, 3))
      scene.add(new THREE.LineSegments(trGeo, new THREE.LineBasicMaterial({ color: 0x27436e, transparent: true, opacity: 0.6 })))

      let t = 0
      function animate(step: number) {
        t += 0.010 * step

        for (let i = 0; i < COUNT; i++) {
          px[i] += vx[i] * step; py[i] += vy[i] * step; pz[i] += vz[i] * step
          if (px[i] > BOUND || px[i] < -BOUND) vx[i] *= -1
          if (py[i] > BOUND || py[i] < -BOUND) vy[i] *= -1
          if (pz[i] > 20 || pz[i] < -20) vz[i] *= -1
          pPos[i * 3] = px[i]; pPos[i * 3 + 1] = py[i]; pPos[i * 3 + 2] = pz[i]
        }
        partGeo.attributes.position.needsUpdate = true

        let li = 0
        for (let i = 0; i < COUNT && li < MAX_CONN; i++) {
          for (let j = i + 1; j < COUNT && li < MAX_CONN; j++) {
            const dx = px[i] - px[j], dy = py[i] - py[j], dz = pz[i] - pz[j]
            const d2 = dx * dx + dy * dy + dz * dz
            if (d2 < THRESH * THRESH) {
              const fade = 1 - Math.sqrt(d2) / THRESH
              lPos[li * 6] = px[i]; lPos[li * 6 + 1] = py[i]; lPos[li * 6 + 2] = pz[i]
              lPos[li * 6 + 3] = px[j]; lPos[li * 6 + 4] = py[j]; lPos[li * 6 + 5] = pz[j]
              const ci = pType[i] === 0 ? [0.31, 0.55, 1] : pType[i] === 1 ? [0.55, 0.36, 0.96] : [0.23, 0.49, 0.91]
              const cj = pType[j] === 0 ? [0.31, 0.55, 1] : pType[j] === 1 ? [0.55, 0.36, 0.96] : [0.23, 0.49, 0.91]
              lColArr[li * 6] = ci[0] * fade; lColArr[li * 6 + 1] = ci[1] * fade; lColArr[li * 6 + 2] = ci[2] * fade
              lColArr[li * 6 + 3] = cj[0] * fade; lColArr[li * 6 + 4] = cj[1] * fade; lColArr[li * 6 + 5] = cj[2] * fade
              li++
            }
          }
        }
        lGeo.setDrawRange(0, li * 2)
        lGeo.attributes.position.needsUpdate = true
        lGeo.attributes.color.needsUpdate = true

        pulseData.forEach((pd, idx) => {
          pd.t += pd.speed * step
          if (pd.t >= 1) { pd.t = 0; pd.a = Math.floor(Math.random() * COUNT); pd.b = Math.floor(Math.random() * COUNT) }
          const lp = pulseMeshes[idx]
          lp.position.x = px[pd.a] + (px[pd.b] - px[pd.a]) * pd.t
          lp.position.y = py[pd.a] + (py[pd.b] - py[pd.a]) * pd.t
          lp.position.z = pz[pd.a] + (pz[pd.b] - pz[pd.a]) * pd.t
          lp.material.opacity = 0.5 + Math.sin(t * 6 + idx) * 0.4
        })

        camera.position.x = Math.sin(t * 0.12) * 8
        camera.position.y = Math.sin(t * 0.09) * 5
        camera.lookAt(0, 0, 0)
        lCyan.intensity = 2 + Math.sin(t * 1.6) * 0.8
        lPink.intensity = 1.5 + Math.sin(t * 2.1 + 1.3) * 0.5

        renderer.render(scene, camera)
      }

      const stop = runScene(clock, animate)

      function onResize() {
        if (!container) return
        const w = container.clientWidth
        const h = container.clientHeight
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h)
        renderer.render(scene, camera)
      }
      window.addEventListener('resize', onResize)

      return () => {
        window.removeEventListener('resize', onResize)
        stop()
      }
    }

    const cleanupPromise = init()

    return () => {
      disposed = true
      cleanupPromise.then((cleanup) => cleanup?.())
      if (renderer) {
        renderer.dispose()
        if (container.contains(renderer.domElement)) {
          container.removeChild(renderer.domElement)
        }
      }
    }
  }, [webglSupported, clock])

  if (webglSupported === false) return <CssFallback />

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 -z-10 opacity-40 dark:bg-[#070b14] dark:opacity-100"
      aria-hidden="true"
    />
  )
}
