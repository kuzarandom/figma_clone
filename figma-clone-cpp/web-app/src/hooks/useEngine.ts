import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { loadEngine, readLayers } from '../engine/loadEngine'
import type { EngineHandle, EngineStatus, LayerInfo } from '../engine/types'

interface EngineApi {
  status: EngineStatus
  error: string | null
  engine: EngineHandle | null
  layers: LayerInfo[]
  zoom: number
  syncScene: () => void
  syncView: () => void
  addRect: () => void
  selectLayer: (id: number) => void
  spawn: (command: string) => void
}

export function useEngine(canvasRef: RefObject<HTMLCanvasElement | null>): EngineApi {
  const engineRef = useRef<EngineHandle | null>(null)
  const [status, setStatus] = useState<EngineStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [layers, setLayers] = useState<LayerInfo[]>([])
  const [zoom, setZoom] = useState(1)

  const syncScene = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    setLayers(readLayers(engine))
    setZoom(engine.zoom())
  }, [])

  const syncView = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    setZoom(engine.zoom())
  }, [])

  const paint = useCallback(() => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas) return
    const rect = canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    const width = Math.max(1, Math.round(rect.width * dpr))
    const height = Math.max(1, Math.round(rect.height * dpr))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    engine.resize(rect.width, rect.height, dpr)
    engine.render()
  }, [canvasRef])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    let frame = 0

    loadEngine()
      .then((engine) => {
        if (cancelled) {
          engine.delete()
          return
        }
        engineRef.current = engine
        ;(window as unknown as { __figmaEngine?: EngineHandle }).__figmaEngine = engine
        setStatus('ready')
        setError(null)
        setLayers(readLayers(engine))
        setZoom(engine.zoom())
        const loop = () => {
          paint()
          frame = requestAnimationFrame(loop)
        }
        frame = requestAnimationFrame(loop)
      })
      .catch((reason: unknown) => {
        if (cancelled) return
        const message = reason instanceof Error ? reason.message : 'โหลดเอนจินไม่สำเร็จ'
        setStatus('error')
        setError(message)
      })

    const onResize = () => paint()
    const observer = new ResizeObserver(onResize)
    observer.observe(canvas)
    window.addEventListener('resize', onResize)

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', onResize)
      engineRef.current?.delete()
      engineRef.current = null
    }
  }, [canvasRef, paint])

  const addRect = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    engine.addRect()
    paint()
    syncScene()
  }, [paint, syncScene])

  const selectLayer = useCallback(
    (id: number) => {
      const engine = engineRef.current
      if (!engine) return
      engine.select(id)
      paint()
      syncScene()
    },
    [paint, syncScene],
  )

  const spawn = useCallback(
    (command: string) => {
      const current = engineRef.current
      if (!current) return
      current.spawn(command)
      paint()
      syncScene()
    },
    [paint, syncScene],
  )

  return {
    status,
    error,
    engine: status === 'ready' ? engineRef.current : null,
    layers,
    zoom,
    syncScene,
    syncView,
    addRect,
    selectLayer,
    spawn,
  }
}
