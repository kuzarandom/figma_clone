import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { EngineHandle } from '../engine/types'
import type { ToolId } from '../tools/catalog'

interface CameraInput {
  canvasRef: RefObject<HTMLCanvasElement | null>
  engine: EngineHandle | null
  tool: ToolId
  onScene: () => void
  onView: () => void
}

function pointInCanvas(canvas: HTMLCanvasElement, event: { clientX: number; clientY: number }) {
  const rect = canvas.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function wheelPixels(event: WheelEvent, canvas: HTMLCanvasElement) {
  let dx = event.deltaX
  let dy = event.deltaY
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    dx *= 16
    dy *= 16
  } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    dx *= canvas.clientWidth
    dy *= canvas.clientHeight
  }
  return { dx, dy }
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

export function useCameraInput({ canvasRef, engine, tool, onScene, onView }: CameraInput) {
  const spaceRef = useRef(false)
  const panRef = useRef(false)
  const toolRef = useRef(tool)
  const engineRef = useRef(engine)
  const onSceneRef = useRef(onScene)
  const onViewRef = useRef(onView)
  toolRef.current = tool
  engineRef.current = engine
  onSceneRef.current = onScene
  onViewRef.current = onView

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.style.cursor = cursorFor(tool, spaceRef.current, panRef.current)
  }, [canvasRef, tool])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !engine) return

    const paint = () => engineRef.current?.render()

    const setCursor = (cursor: string) => {
      canvas.style.cursor = cursor
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return
      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        const current = engineRef.current
        if (!current?.removeSelected()) return
        paint()
        onSceneRef.current()
        return
      }
      if (event.code !== 'Space' || event.repeat) return
      event.preventDefault()
      spaceRef.current = true
      if (!panRef.current) setCursor('grab')
    }

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      spaceRef.current = false
      if (!panRef.current) setCursor(cursorFor(toolRef.current, false, false))
    }

    const onPointerDown = (event: PointerEvent) => {
      const current = engineRef.current
      if (!current) return
      const panMode = spaceRef.current || event.button === 1 || toolRef.current === 'hand'
      if (event.button === 2) return
      if (event.button !== 0 && !panMode) return
      if (event.button === 1) event.preventDefault()
      canvas.setPointerCapture(event.pointerId)
      const point = pointInCanvas(canvas, event)
      current.pointerDown(point.x, point.y, panMode)
      panRef.current = panMode
      setCursor(panMode ? 'grabbing' : cursorFor(toolRef.current, spaceRef.current, false))
      paint()
      onSceneRef.current()
    }

    const onPointerMove = (event: PointerEvent) => {
      const current = engineRef.current
      if (!current || (event.buttons === 0 && !panRef.current)) return
      const point = pointInCanvas(canvas, event)
      current.pointerMove(point.x, point.y)
      paint()
    }

    const onPointerUp = (event: PointerEvent) => {
      engineRef.current?.pointerUp()
      panRef.current = false
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      setCursor(cursorFor(toolRef.current, spaceRef.current, false))
      paint()
      onSceneRef.current()
    }

    const onWheel = (event: WheelEvent) => {
      const current = engineRef.current
      if (!current) return
      event.preventDefault()
      const point = pointInCanvas(canvas, event)
      const { dx, dy } = wheelPixels(event, canvas)
      if (event.ctrlKey || event.metaKey) {
        current.zoomAt(point.x, point.y, Math.exp(-dy * 0.0015))
      } else {
        current.panBy(-dx, -dy)
      }
      paint()
      onViewRef.current()
    }

    const onAuxClick = (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault()
    }

    const onBlur = () => {
      spaceRef.current = false
      panRef.current = false
      engineRef.current?.pointerUp()
      setCursor(cursorFor(toolRef.current, false, false))
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('auxclick', onAuxClick)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('auxclick', onAuxClick)
    }
  }, [canvasRef, engine])
}

function cursorFor(tool: ToolId, space: boolean, panning: boolean) {
  if (panning) return 'grabbing'
  if (space || tool === 'hand') return 'grab'
  if (tool === 'scale') return 'nwse-resize'
  if (tool === 'move') return 'default'
  return 'crosshair'
}
