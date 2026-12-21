'use client'

import { useEffect, useRef, useState } from 'react'
import { useSceneClock, runScene } from './HomeAppearance'

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

function CssFallback() {
  return (
    <div className="absolute inset-0 -z-10 overflow-hidden" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(45%_40%_at_50%_60%,rgba(79,140,255,0.14),transparent)]" />
      {/* Subtle orb glow */}
      <div className="absolute left-1/2 top-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#4F8CFF]/10 blur-3xl motion-safe:animate-pulse" />
      <div className="absolute left-[45%] top-[55%] h-32 w-32 rounded-full bg-[#8B5CF6]/10 blur-3xl motion-safe:animate-pulse [animation-delay:1s]" />
      {/* Ring hint */}
      <div className="absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#4F8CFF]/10" />
    </div>
  )
}

export function AiOrbBackground() {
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
      const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 300)
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
      } catch {
        setWebglSupported(false)
        return
      }
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
      renderer.setSize(width, height)
      // Keep transparency so desktop overlays don't wash out the orb. BRD-LIGHT-001: the
      // 20% navy veil it used to clear to is a dark-mode-only CSS layer now
      // (`dark:bg-[#000010]/20`), so light mode is not greyed.
      renderer.setClearColor(0x000000, 0)
      container!.appendChild(renderer.domElement)
      camera.position.set(0, 0, 7)

      scene.add(new THREE.AmbientLight(0x111a33, 2))

      const coreLight = new THREE.PointLight(0x4f8cff, 8, 12)
      scene.add(coreLight)
      const purpleFlare = new THREE.PointLight(0x8b5cf6, 3, 8)
      scene.add(purpleFlare)

      const coreGeo = new THREE.IcosahedronGeometry(1.4, 3)
      const coreMat = new THREE.MeshPhongMaterial({
        color: 0x183b70,
        emissive: 0x356fd1,
        emissiveIntensity: 0.8,
        shininess: 120,
        transparent: true,
        opacity: 0.88,
      })
      const core = new THREE.Mesh(coreGeo, coreMat)
      scene.add(core)

      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x77a7ff, wireframe: true, transparent: true, opacity: 0.22,
      })
      const wireShell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.52, 3), wireMat)
      scene.add(wireShell)

      const glowMat = new THREE.MeshBasicMaterial({
        color: 0x4f8cff, transparent: true, opacity: 0.07, side: THREE.BackSide,
      })
      scene.add(new THREE.Mesh(new THREE.SphereGeometry(2.1, 32, 32), glowMat))

      function makeRing(radius: number, tube: number, color: number, rx: number, ry: number, rz: number) {
        const geo = new THREE.TorusGeometry(radius, tube, 6, 80)
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75 })
        const mesh = new THREE.Mesh(geo, mat)
        mesh.rotation.set(rx, ry, rz)
        scene.add(mesh)
        return mesh
      }
      const ring1 = makeRing(2.3, 0.018, 0x4f8cff, 0, 0, 0)
      const ring2 = makeRing(2.3, 0.014, 0x77a7ff, Math.PI / 3, 0, 0)
      const ring3 = makeRing(2.0, 0.012, 0x8b5cf6, -Math.PI / 3, 0, 0.3)
      const ring4 = makeRing(2.6, 0.007, 0x7051db, Math.PI / 6, 0.2, 0)

      const hexCount = 60
      const hexPos = new Float32Array(hexCount * 3)
      for (let i = 0; i < hexCount; i++) {
        const phi = Math.acos(1 - 2 * (i + 0.5) / hexCount)
        const theta = Math.PI * (1 + Math.sqrt(5)) * i
        hexPos[i * 3] = 1.43 * Math.sin(phi) * Math.cos(theta)
        hexPos[i * 3 + 1] = 1.43 * Math.cos(phi)
        hexPos[i * 3 + 2] = 1.43 * Math.sin(phi) * Math.sin(theta)
      }
      const hexGeo = new THREE.BufferGeometry()
      hexGeo.setAttribute('position', new THREE.BufferAttribute(hexPos, 3))
      scene.add(new THREE.Points(hexGeo, new THREE.PointsMaterial({ color: 0x77a7ff, size: 0.04, transparent: true, opacity: 0.8 })))

      const PART = 300
      const pData: { r: number; phi: number; theta: number; phiV: number; thetaV: number }[] = []
      const pPos = new Float32Array(PART * 3)
      const pCol = new Float32Array(PART * 3)
      for (let i = 0; i < PART; i++) {
        const r = 3.2 + Math.random() * 2.0
        const phi = Math.acos(2 * Math.random() - 1)
        const theta = Math.random() * Math.PI * 2
        pData.push({ r, phi, theta, phiV: (Math.random() - 0.5) * 0.003, thetaV: (Math.random() - 0.5) * 0.005 })
        pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
        pPos[i * 3 + 1] = r * Math.cos(phi)
        pPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
        const blue = Math.random() > 0.35
        pCol[i * 3] = blue ? 0.31 : 0.55
        pCol[i * 3 + 1] = blue ? 0.55 : 0.36
        pCol[i * 3 + 2] = blue ? 1 : 0.96
      }
      const pGeo = new THREE.BufferGeometry()
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3))
      pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3))
      scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.055, vertexColors: true, transparent: true, opacity: 0.7 })))

      const MAX_LINES = 40
      const lPos = new Float32Array(MAX_LINES * 6)
      const lGeo = new THREE.BufferGeometry()
      lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3))
      lGeo.setDrawRange(0, 0)
      scene.add(new THREE.LineSegments(lGeo, new THREE.LineBasicMaterial({ color: 0x4f8cff, transparent: true, opacity: 0.25 })))

      const gridSize = 40, gridDiv = 30
      const gridVerts: number[] = []
      const step = gridSize / gridDiv
      for (let i = 0; i <= gridDiv; i++) {
        const p = -gridSize / 2 + i * step
        gridVerts.push(p, -gridSize / 2, -8, p, gridSize / 2, -8)
        gridVerts.push(-gridSize / 2, p, -8, gridSize / 2, p, -8)
      }
      const gGeo = new THREE.BufferGeometry()
      gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridVerts, 3))
      scene.add(new THREE.LineSegments(gGeo, new THREE.LineBasicMaterial({ color: 0x111a33, transparent: true, opacity: 0.5 })))

      scene.add(new THREE.Mesh(
        new THREE.RingGeometry(3.5, 3.52, 64),
        new THREE.MeshBasicMaterial({ color: 0x4f8cff, side: THREE.DoubleSide, transparent: true, opacity: 0.15 })
      ))

      const tickVerts: number[] = []
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2
        const r1 = 3.55, r2 = i % 9 === 0 ? 3.85 : i % 3 === 0 ? 3.7 : 3.62
        tickVerts.push(Math.cos(a) * r1, Math.sin(a) * r1, 0, Math.cos(a) * r2, Math.sin(a) * r2, 0)
      }
      const tickGeo = new THREE.BufferGeometry()
      tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickVerts, 3))
      scene.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: 0x77a7ff, transparent: true, opacity: 0.4 })))

      let t = 0
      function animate(step: number) {
        t += 0.010 * step

        const pulse = 1 + Math.sin(t * 2.4) * 0.04
        core.scale.setScalar(pulse)
        wireShell.scale.setScalar(pulse * 1.01)
        core.rotation.y += 0.004 * step
        core.rotation.x += 0.0015 * step
        wireShell.rotation.y = core.rotation.y * 1.3
        wireShell.rotation.z = core.rotation.x * 0.8

        ring1.rotation.z += 0.008 * step; ring1.rotation.x += 0.003 * step
        ring2.rotation.x += 0.006 * step; ring2.rotation.z += 0.002 * step
        ring3.rotation.z -= 0.005 * step; ring3.rotation.y += 0.004 * step
        ring4.rotation.x -= 0.003 * step; ring4.rotation.y += 0.007 * step

        coreLight.intensity = 8 + Math.sin(t * 2.4) * 2.5
        purpleFlare.position.set(Math.sin(t * 1.3) * 1.5, Math.cos(t * 0.9) * 1.5, Math.sin(t * 1.7) * 1.5)
        purpleFlare.intensity = 3 + Math.sin(t * 3) * 1.2

        for (let i = 0; i < PART; i++) {
          pData[i].phi += pData[i].phiV * step
          pData[i].theta += pData[i].thetaV * step
          pData[i].r = 3.2 + Math.sin(t * 0.7 + i) * 0.4
          const { r, phi, theta } = pData[i]
          pPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
          pPos[i * 3 + 1] = r * Math.cos(phi)
          pPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
        }
        pGeo.attributes.position.needsUpdate = true

        let li = 0
        for (let i = 0; i < PART && li < MAX_LINES; i++) {
          const dx = pPos[i * 3], dy = pPos[i * 3 + 1], dz = pPos[i * 3 + 2]
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
          if (dist < 4.0) {
            lPos[li * 6] = 0; lPos[li * 6 + 1] = 0; lPos[li * 6 + 2] = 0
            lPos[li * 6 + 3] = pPos[i * 3]; lPos[li * 6 + 4] = pPos[i * 3 + 1]; lPos[li * 6 + 5] = pPos[i * 3 + 2]
            li++
          }
        }
        lGeo.setDrawRange(0, li * 2)
        lGeo.attributes.position.needsUpdate = true

        camera.position.x = Math.sin(t * 0.18) * 1.5
        camera.position.y = Math.sin(t * 0.12) * 0.8
        camera.lookAt(0, 0, 0)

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
        stop()
        window.removeEventListener('resize', onResize)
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
    <div className="absolute inset-0 z-0 pointer-events-none" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(42%_36%_at_50%_58%,hsl(var(--primary)/0.16),transparent)]" />
      <div
        ref={containerRef}
        className="absolute inset-0 opacity-95 md:opacity-100 dark:bg-[#000010]/20"
      />
    </div>
  )
}
