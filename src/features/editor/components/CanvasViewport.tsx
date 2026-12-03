import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { defaultSize, insertNode, makeNode, patchNode } from '../document'
import { useEditor } from '../EditorProvider'
import {
  cameraToFit,
  deepestFrameAt,
  documentBounds,
  nextZoom,
  parentLocalDelta,
  resizeNode,
  screenToWorld,
  toNodeLocalDelta,
  wheelIntent,
  worldToLocal,
  zoomAt,
} from '../geometry'
import type { EditorDocument, Handle, Point, SceneNode } from '../types'
import { ZoomControls } from './ZoomControls'

const HANDLES: { id: Handle; left: string; top: string; cursor: string }[] = [
  { id: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize' },
  { id: 'n', left: '50%', top: '0%', cursor: 'ns-resize' },
  { id: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize' },
  { id: 'e', left: '100%', top: '50%', cursor: 'ew-resize' },
  { id: 'se', left: '100%', top: '100%', cursor: 'nwse-resize' },
  { id: 's', left: '50%', top: '100%', cursor: 'ns-resize' },
  { id: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize' },
  { id: 'w', left: '0%', top: '50%', cursor: 'ew-resize' },
]

type Gesture =
  | { kind: 'pan'; x: number; y: number }
  | {
      kind: 'move'
      id: string
      before: EditorDocument
      startWorld: Point
      originX: number
      originY: number
    }
  | {
      kind: 'resize'
      id: string
      handle: Handle
      before: EditorDocument
      startWorld: Point
      startNode: SceneNode
    }
  | {
      kind: 'create'
      parentId: string | null
      startWorld: Point
      draftId: string | null
      before: EditorDocument
      doc: EditorDocument
    }

export function CanvasViewport() {
  const { state, dispatch } = useEditor()
  const viewportRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef(state)
  const cameraRef = useRef(state.camera)
  const gestureRef = useRef<Gesture | null>(null)
  const spaceRef = useRef(false)
  const editBefore = useRef<EditorDocument | null>(null)
  const [space, setSpace] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  stateRef.current = state
  cameraRef.current = state.camera

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) return
      event.preventDefault()
      spaceRef.current = true
      setSpace(true)
    }
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return
      spaceRef.current = false
      setSpace(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const camera = cameraRef.current
      const next =
        wheelIntent(event) === 'pan'
          ? { ...camera, x: camera.x - event.deltaX, y: camera.y - event.deltaY }
          : zoomAt(camera, x, y, nextZoom(camera.zoom, event.deltaY))
      cameraRef.current = next
      dispatch({ type: 'camera', camera: next })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [dispatch])

  const pointerWorld = (event: { clientX: number; clientY: number }): Point => {
    const rect = viewportRef.current?.getBoundingClientRect()
    return screenToWorld(cameraRef.current, event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0))
  }

  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button === 1 || (spaceRef.current && event.button === 0)) {
      event.preventDefault()
      event.stopPropagation()
      gestureRef.current = { kind: 'pan', x: event.clientX, y: event.clientY }
      viewportRef.current?.setPointerCapture(event.pointerId)
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (gestureRef.current?.kind === 'pan') return
    if (event.button !== 0) return
    const tool = stateRef.current.tool
    if (tool === 'select') {
      dispatch({ type: 'select', id: null })
      setEditingId(null)
      return
    }
    gestureRef.current = {
      kind: 'create',
      parentId: deepestFrameAt(stateRef.current.document, pointerWorld(event)),
      startWorld: pointerWorld(event),
      draftId: null,
      before: stateRef.current.document,
      doc: stateRef.current.document,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture) return
    if (gesture.kind === 'pan') {
      const camera = cameraRef.current
      const next = {
        ...camera,
        x: camera.x + event.clientX - gesture.x,
        y: camera.y + event.clientY - gesture.y,
      }
      gesture.x = event.clientX
      gesture.y = event.clientY
      cameraRef.current = next
      dispatch({ type: 'camera', camera: next })
      return
    }

    const world = pointerWorld(event)
    if (gesture.kind === 'move') {
      const node = gesture.before.nodes[gesture.id]
      const delta = parentLocalDelta(node.parentId, gesture.startWorld, world, gesture.before.nodes)
      dispatch({
        type: 'apply-doc',
        document: patchNode(gesture.before, gesture.id, {
          x: gesture.originX + delta.x,
          y: gesture.originY + delta.y,
        }),
      })
      return
    }
    if (gesture.kind === 'resize') {
      const delta = parentLocalDelta(
        gesture.startNode.parentId,
        gesture.startWorld,
        world,
        gesture.before.nodes,
      )
      const local = toNodeLocalDelta(gesture.startNode.rotation, delta.x, delta.y)
      dispatch({
        type: 'apply-doc',
        document: patchNode(gesture.before, gesture.id, resizeNode(gesture.startNode, gesture.handle, local.x, local.y)),
      })
      return
    }

    const type = stateRef.current.tool
    if (type === 'select') return
    const start = gesture.parentId
      ? worldToLocal(gesture.parentId, gesture.startWorld, gesture.before.nodes)
      : gesture.startWorld
    const current = gesture.parentId ? worldToLocal(gesture.parentId, world, gesture.before.nodes) : world
    const x = Math.min(start.x, current.x)
    const y = Math.min(start.y, current.y)
    const width = Math.max(1, Math.abs(current.x - start.x))
    const height = Math.max(1, Math.abs(current.y - start.y))
    if (!gesture.draftId) {
      if (width < 3 && height < 3) return
      const draftId = crypto.randomUUID()
      const doc = insertNode(
        gesture.before,
        makeNode(gesture.before, type, { id: draftId, parentId: gesture.parentId, x, y, width, height }),
      )
      gesture.draftId = draftId
      gesture.doc = doc
      dispatch({ type: 'apply-doc', document: doc })
      return
    }
    const doc = patchNode(gesture.doc, gesture.draftId, { x, y, width, height })
    gesture.doc = doc
    dispatch({ type: 'apply-doc', document: doc })
  }

  const onPointerUp = () => {
    const gesture = gestureRef.current
    gestureRef.current = null
    if (!gesture || gesture.kind === 'pan') return
    if (gesture.kind === 'move' || gesture.kind === 'resize') {
      dispatch({ type: 'commit', before: gesture.before })
      return
    }
    const type = stateRef.current.tool
    if (type === 'select') return
    let doc = gesture.doc
    let id = gesture.draftId
    const clicked = !id
    if (!id) {
      const local = gesture.parentId
        ? worldToLocal(gesture.parentId, gesture.startWorld, gesture.before.nodes)
        : gesture.startWorld
      const size = defaultSize(type)
      id = crypto.randomUUID()
      doc = insertNode(
        gesture.before,
        makeNode(gesture.before, type, {
          id,
          parentId: gesture.parentId,
          x: local.x - size.width / 2,
          y: local.y - size.height / 2,
          width: size.width,
          height: size.height,
        }),
      )
    } else {
      const node = doc.nodes[id]
      if (node && node.width < 4 && node.height < 4) {
        const size = defaultSize(type)
        doc = patchNode(doc, id, {
          width: size.width,
          height: size.height,
          x: node.x - (size.width - node.width) / 2,
          y: node.y - (size.height - node.height) / 2,
        })
      }
    }
    dispatch({ type: 'apply-doc', document: doc })
    dispatch({ type: 'select', id })
    dispatch({ type: 'commit', before: gesture.before })
    if (type === 'text' && clicked) {
      editBefore.current = doc
      setEditingId(id)
    }
  }

  const beginEdit = (id: string) => {
    editBefore.current = stateRef.current.document
    setEditingId(id)
  }

  const zoomBy = (factor: number) => {
    const viewport = viewportRef.current
    if (!viewport) return
    const camera = cameraRef.current
    const next = zoomAt(camera, viewport.clientWidth / 2, viewport.clientHeight / 2, clampZoom(camera.zoom * factor))
    cameraRef.current = next
    dispatch({ type: 'camera', camera: next })
  }

  const fit = () => {
    const viewport = viewportRef.current
    const bounds = documentBounds(state.document)
    if (!viewport || !bounds) return
    const camera = cameraToFit(bounds, viewport.clientWidth, viewport.clientHeight)
    cameraRef.current = camera
    dispatch({ type: 'camera', camera })
  }

  const cursor = space ? 'grab' : state.tool === 'select' ? 'default' : 'crosshair'

  return (
    <section
      ref={viewportRef}
      aria-label="Canvas"
      className="relative min-w-0 flex-1 overflow-hidden"
      style={{ cursor, touchAction: 'none' }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={(event) => event.preventDefault()}
      onAuxClick={(event) => event.preventDefault()}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.18) 1px, transparent 1px)',
          backgroundSize: `${24 * state.camera.zoom}px ${24 * state.camera.zoom}px`,
          backgroundPosition: `${state.camera.x}px ${state.camera.y}px`,
        }}
      />
      <div
        className="absolute top-0 left-0"
        style={{
          transform: `translate(${state.camera.x}px, ${state.camera.y}px) scale(${state.camera.zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {state.document.rootIds.map((id) => {
          const node = state.document.nodes[id]
          if (!node?.visible) return null
          return (
            <SceneNodeView
              key={id}
              node={node}
              zoom={state.camera.zoom}
              editingId={editingId}
              onNodePointerDown={(target, event) => {
                if (event.button !== 0) return
                dispatch({ type: 'select', id: target.id })
                if (editingId && editingId !== target.id) setEditingId(null)
                gestureRef.current = {
                  kind: 'move',
                  id: target.id,
                  before: stateRef.current.document,
                  startWorld: pointerWorld(event),
                  originX: target.x,
                  originY: target.y,
                }
                viewportRef.current?.setPointerCapture(event.pointerId)
              }}
              onResizeStart={(target, handle, event) => {
                gestureRef.current = {
                  kind: 'resize',
                  id: target.id,
                  handle,
                  before: stateRef.current.document,
                  startWorld: pointerWorld(event),
                  startNode: target,
                }
                viewportRef.current?.setPointerCapture(event.pointerId)
              }}
              onEditText={beginEdit}
              onTextChange={(id, text) => dispatch({ type: 'patch', id, patch: { text } })}
              onTextBlur={() => {
                if (editBefore.current) dispatch({ type: 'commit', before: editBefore.current })
                editBefore.current = null
                setEditingId(null)
              }}
            />
          )
        })}
      </div>
      <ZoomControls zoom={state.camera.zoom} onZoomIn={() => zoomBy(1.1)} onZoomOut={() => zoomBy(1 / 1.1)} onFit={fit} />
    </section>
  )
}

function clampZoom(zoom: number): number {
  return Math.min(8, Math.max(0.1, zoom))
}

function SceneNodeView({
  node,
  zoom,
  editingId,
  onNodePointerDown,
  onResizeStart,
  onEditText,
  onTextChange,
  onTextBlur,
}: {
  node: SceneNode
  zoom: number
  editingId: string | null
  onNodePointerDown: (node: SceneNode, event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeStart: (node: SceneNode, handle: Handle, event: ReactPointerEvent<HTMLButtonElement>) => void
  onEditText: (id: string) => void
  onTextChange: (id: string, text: string) => void
  onTextBlur: () => void
}) {
  const { state } = useEditor()
  const selected = state.selectedId === node.id
  const interactive = state.tool === 'select'

  return (
    <div
      style={{
        position: 'absolute',
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        transform: `rotate(${node.rotation}deg)`,
        transformOrigin: 'center center',
        opacity: node.opacity,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
    >
      {node.type === 'frame' && (
        <div
          style={{
            position: 'absolute',
            top: -18 / zoom,
            left: 0,
            fontSize: 11 / zoom,
            lineHeight: 1,
            color: selected ? '#0d99ff' : '#a1a1aa',
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
          }}
        >
          {node.name}
        </div>
      )}
      <div
        onPointerDown={(event) => {
          event.stopPropagation()
          onNodePointerDown(node, event)
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          if (node.type === 'text') onEditText(node.id)
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: node.type === 'frame' ? 'hidden' : 'visible',
          background: node.type === 'text' ? 'transparent' : node.fill,
          borderRadius: node.type === 'ellipse' ? '50%' : node.cornerRadius,
          boxShadow:
            node.strokeWidth > 0 && node.stroke !== 'transparent'
              ? `inset 0 0 0 ${node.strokeWidth}px ${node.stroke}`
              : undefined,
          cursor: interactive ? 'move' : 'crosshair',
        }}
      >
        {node.type === 'text' && editingId !== node.id && (
          <div
            style={{
              width: '100%',
              height: '100%',
              padding: 4,
              overflow: 'hidden',
              color: node.fill,
              fontSize: node.fontSize,
              fontWeight: node.fontWeight,
              textAlign: node.textAlign,
              lineHeight: 1.3,
              whiteSpace: 'pre-wrap',
            }}
          >
            {node.text}
          </div>
        )}
        {editingId === node.id && (
          <textarea
            autoFocus
            aria-label="Text content"
            value={node.text}
            onChange={(event) => onTextChange(node.id, event.target.value)}
            onBlur={onTextBlur}
            onPointerDown={(event) => event.stopPropagation()}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              resize: 'none',
              border: 'none',
              margin: 0,
              padding: 4,
              background: 'transparent',
              color: node.fill,
              fontSize: node.fontSize,
              fontWeight: node.fontWeight,
              textAlign: node.textAlign,
              lineHeight: 1.3,
              outline: 'none',
            }}
          />
        )}
        {node.childIds.map((childId) => {
          const child = state.document.nodes[childId]
          if (!child?.visible) return null
          return (
            <SceneNodeView
              key={childId}
              node={child}
              zoom={zoom}
              editingId={editingId}
              onNodePointerDown={onNodePointerDown}
              onResizeStart={onResizeStart}
              onEditText={onEditText}
              onTextChange={onTextChange}
              onTextBlur={onTextBlur}
            />
          )
        })}
      </div>
      {selected && interactive && (
        <>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              border: `${1.5 / zoom}px solid #0d99ff`,
              borderRadius: node.type === 'ellipse' ? '50%' : node.cornerRadius,
              pointerEvents: 'none',
            }}
          />
          {HANDLES.map((handle) => (
            <button
              key={handle.id}
              type="button"
              aria-label={`Resize ${handle.id}`}
              onPointerDown={(event) => {
                event.stopPropagation()
                event.preventDefault()
                onResizeStart(node, handle.id, event)
              }}
              style={{
                position: 'absolute',
                left: handle.left,
                top: handle.top,
                width: 8 / zoom,
                height: 8 / zoom,
                transform: 'translate(-50%, -50%)',
                background: '#ffffff',
                border: `${1 / zoom}px solid #0d99ff`,
                padding: 0,
                cursor: handle.cursor,
              }}
            />
          ))}
        </>
      )}
    </div>
  )
}
