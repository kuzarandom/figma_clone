import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { defaultSize, insertNode, makeNode, patchNode, topLevelIds } from '../document'
import { useEditor } from '../EditorProvider'
import {
  cameraToFit,
  containsWorldPoint,
  deepestFrameAt,
  documentBounds,
  hitTestInScope,
  isDescendant,
  nextZoom,
  nodesIntersectingScope,
  nodeWorldBounds,
  parentLocalDelta,
  resizeNode,
  screenToWorld,
  snapBounds,
  toNodeLocalDelta,
  unionBounds,
  wheelIntent,
  worldToLocal,
  zoomAt,
  type Bounds,
  type Guide,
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
      ids: string[]
      origins: Record<string, { x: number; y: number; parentId: string | null }>
      before: EditorDocument
      startWorld: Point
    }
  | {
      kind: 'marquee'
      startWorld: Point
      additive: boolean
      baseIds: string[]
      exitScope: boolean
      rect: Bounds | null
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
  const [guides, setGuides] = useState<Guide[]>([])
  const [marquee, setMarquee] = useState<Bounds | null>(null)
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
      const world = pointerWorld(event)
      const scopeId = stateRef.current.scopeId
      const scopeNode = scopeId ? stateRef.current.document.nodes[scopeId] : null
      const inside = scopeNode ? containsWorldPoint(scopeNode, world, stateRef.current.document.nodes) : true
      gestureRef.current = {
        kind: 'marquee',
        startWorld: world,
        additive: event.shiftKey,
        baseIds: event.shiftKey ? stateRef.current.selectedIds : [],
        exitScope: Boolean(scopeId && !inside),
        rect: null,
      }
      setEditingId(null)
      event.currentTarget.setPointerCapture(event.pointerId)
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
    if (gesture.kind === 'marquee') {
      const rect = {
        x: Math.min(gesture.startWorld.x, world.x),
        y: Math.min(gesture.startWorld.y, world.y),
        width: Math.abs(world.x - gesture.startWorld.x),
        height: Math.abs(world.y - gesture.startWorld.y),
      }
      if (rect.width < 3 && rect.height < 3) return
      gesture.rect = rect
      setMarquee(rect)
      return
    }
    if (gesture.kind === 'move') {
      const moved = moveSelection(gesture, world, cameraRef.current.zoom)
      setGuides(moved.guides)
      dispatch({ type: 'apply-doc', document: moved.document })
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
        document: patchNode(
          gesture.before,
          gesture.id,
          resizeNode(gesture.startNode, gesture.handle, local.x, local.y, event.shiftKey),
        ),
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
    setGuides([])
    setMarquee(null)
    if (!gesture || gesture.kind === 'pan') return
    if (gesture.kind === 'marquee') {
      if (!gesture.rect) {
        if (!gesture.additive) dispatch({ type: 'select', ids: [] })
        if (gesture.exitScope) dispatch({ type: 'scope', id: null })
        return
      }
      const hits = nodesIntersectingScope(stateRef.current.document, stateRef.current.scopeId, gesture.rect)
      const ids = gesture.additive ? [...new Set([...gesture.baseIds, ...hits])] : hits
      dispatch({ type: 'select', ids })
      return
    }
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
    dispatch({ type: 'select', ids: [id] })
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
                if (event.button !== 0 || target.locked) return
                const current = stateRef.current.selectedIds
                const next = event.shiftKey
                  ? current.includes(target.id)
                    ? current.filter((id) => id !== target.id)
                    : [...current, target.id]
                  : current.includes(target.id)
                    ? current
                    : [target.id]
                dispatch({ type: 'select', ids: next })
                if (editingId && editingId !== target.id) setEditingId(null)
                if (!next.includes(target.id)) return
                const ids = topLevelIds(stateRef.current.document, next)
                gestureRef.current = {
                  kind: 'move',
                  ids,
                  origins: Object.fromEntries(
                    ids.map((id) => {
                      const node = stateRef.current.document.nodes[id]
                      return [id, { x: node.x, y: node.y, parentId: node.parentId }]
                    }),
                  ),
                  before: stateRef.current.document,
                  startWorld: pointerWorld(event),
                }
                viewportRef.current?.setPointerCapture(event.pointerId)
              }}
              onDrill={(target, event) => {
                const child = hitTestInScope(stateRef.current.document, pointerWorld(event), target.id)
                dispatch({ type: 'scope', id: target.id })
                dispatch({ type: 'select', ids: child ? [child] : [] })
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
        {guides.map((guide) => (
            <div
              key={`${guide.axis}-${guide.position}`}
              style={{
                position: 'absolute',
                left: guide.axis === 'x' ? guide.position : -20000,
                top: guide.axis === 'y' ? guide.position : -20000,
                width: guide.axis === 'x' ? 1 / state.camera.zoom : 40000,
                height: guide.axis === 'y' ? 1 / state.camera.zoom : 40000,
                background: '#f24822',
                pointerEvents: 'none',
              }}
            />
          ))}
          {marquee && (
            <div
              style={{
                position: 'absolute',
                left: marquee.x,
                top: marquee.y,
                width: marquee.width,
                height: marquee.height,
                border: `${1 / state.camera.zoom}px solid #0d99ff`,
                background: 'rgba(13, 153, 255, 0.15)',
                pointerEvents: 'none',
              }}
            />
          )}
      </div>
      <ScopeBreadcrumb />
      <ZoomControls zoom={state.camera.zoom} onZoomIn={() => zoomBy(1.1)} onZoomOut={() => zoomBy(1 / 1.1)} onFit={fit} />
    </section>
  )
}

function moveSelection(
  gesture: Extract<Gesture, { kind: 'move' }>,
  world: Point,
  zoom: number,
): { document: EditorDocument; guides: Guide[] } {
  let dx = world.x - gesture.startWorld.x
  let dy = world.y - gesture.startWorld.y
  const boxes = gesture.ids.map((id) => {
    const bounds = nodeWorldBounds(gesture.before.nodes[id], gesture.before.nodes)
    return { ...bounds, x: bounds.x + dx, y: bounds.y + dy }
  })
  const proposed = unionBounds(boxes)
  const moved = new Set(gesture.ids)
  const others = Object.values(gesture.before.nodes)
    .filter((node) => {
      if (!node.visible || node.locked || moved.has(node.id)) return false
      return !gesture.ids.some((id) => isDescendant(gesture.before, node.id, id))
    })
    .map((node) => nodeWorldBounds(node, gesture.before.nodes))
  const snap = proposed ? snapBounds(proposed, others, 5 / zoom) : { dx: 0, dy: 0, guides: [] }
  dx += snap.dx
  dy += snap.dy
  const target = { x: gesture.startWorld.x + dx, y: gesture.startWorld.y + dy }
  let document = gesture.before
  for (const id of gesture.ids) {
    const origin = gesture.origins[id]
    const local = parentLocalDelta(origin.parentId, gesture.startWorld, target, gesture.before.nodes)
    document = patchNode(document, id, { x: origin.x + local.x, y: origin.y + local.y })
  }
  return { document, guides: snap.guides }
}

function ScopeBreadcrumb() {
  const { state, dispatch } = useEditor()
  if (!state.scopeId) return null
  const crumbs: { id: string | null; name: string }[] = [{ id: null, name: 'Page' }]
  const chain: { id: string; name: string }[] = []
  let current: string | null = state.scopeId
  while (current) {
    const node: SceneNode | undefined = state.document.nodes[current]
    if (!node) break
    chain.unshift({ id: node.id, name: node.name })
    current = node.parentId
  }
  crumbs.push(...chain)

  return (
    <div
      className="absolute top-2 left-2 z-10 flex items-center gap-1 rounded-md bg-[#2c2c2c]/95 px-2 py-1 text-xs text-zinc-300"
      onPointerDown={(event) => event.stopPropagation()}
    >
      {crumbs.map((crumb, index) => (
        <span key={crumb.id ?? 'page'} className="flex items-center gap-1">
          {index > 0 && <span className="text-zinc-600">/</span>}
          <button
            type="button"
            className={crumb.id === state.scopeId ? 'text-white' : 'hover:text-white'}
            onClick={() => {
              dispatch({ type: 'scope', id: crumb.id })
              dispatch({ type: 'select', ids: [] })
            }}
          >
            {crumb.name}
          </button>
        </span>
      ))}
    </div>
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
  onDrill,
  onEditText,
  onTextChange,
  onTextBlur,
}: {
  node: SceneNode
  zoom: number
  editingId: string | null
  onNodePointerDown: (node: SceneNode, event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeStart: (node: SceneNode, handle: Handle, event: ReactPointerEvent<HTMLButtonElement>) => void
  onDrill: (node: SceneNode, event: { clientX: number; clientY: number }) => void
  onEditText: (id: string) => void
  onTextChange: (id: string, text: string) => void
  onTextBlur: () => void
}) {
  const { state } = useEditor()
  const selected = state.selectedIds.includes(node.id)
  const inScope = node.parentId === state.scopeId
  const interactive = state.tool === 'select' && inScope && !node.locked

  return (
    <div
      style={{
        position: 'absolute',
        left: node.x,
        top: node.y,
        width: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'max-content' : node.width,
        height: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'max-content' : node.height,
        transform: `rotate(${node.rotation}deg)`,
        transformOrigin: 'center center',
        opacity: node.opacity,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
    >
      {node.type === 'frame' && selected && (
        <div
          style={{
            position: 'absolute',
            top: -18 / zoom,
            left: 0,
            fontSize: 11 / zoom,
            lineHeight: 1,
            color: '#0d99ff',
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
          if (node.type === 'text' && state.selectedIds.length === 1 && state.selectedIds[0] === node.id) {
            onEditText(node.id)
            return
          }
          if (node.childIds.length > 0) onDrill(node, event)
          else if (node.type === 'text') onEditText(node.id)
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: node.type === 'frame' && node.clip !== false ? 'hidden' : 'visible',
          background: node.vectorPath || node.type === 'text' ? 'transparent' : node.fill,
          borderRadius: node.type === 'ellipse' ? '50%' : node.cornerRadius,
          boxShadow:
            !node.vectorPath && node.strokeWidth > 0 && node.stroke !== 'transparent'
              ? `inset 0 0 0 ${node.strokeWidth}px ${node.stroke}`
              : undefined,
          cursor: interactive ? 'move' : 'crosshair',
        }}
      >
        {node.vectorPath && (
          <svg
            viewBox={`0 0 ${node.width} ${node.height}`}
            width="100%"
            height="100%"
            style={{ display: 'block', overflow: 'visible' }}
          >
            <g transform={node.vectorPath.transform}>
              {node.vectorPath.fills.map((path, index) => (
                <path key={`fill-${index}`} d={path.d} fill={path.fill ?? node.fill} fillRule={path.fillRule} />
              ))}
              {node.vectorPath.strokes.map((path, index) => (
                <path
                  key={`stroke-${index}`}
                  d={path.d}
                  fill={path.fill ?? (node.stroke === 'transparent' ? 'none' : node.stroke)}
                  fillRule={path.fillRule}
                />
              ))}
            </g>
          </svg>
        )}
        {node.type === 'text' && editingId !== node.id && (
          <div
            style={{
              width: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'max-content' : '100%',
              height: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'max-content' : '100%',
              overflow: 'visible',
              color: node.fill,
              fontFamily: node.fontFamily,
              fontSize: node.fontSize,
              fontWeight: node.fontWeight,
              textAlign: node.textAlign,
              lineHeight: node.lineHeight,
              whiteSpace: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'nowrap' : 'pre-wrap',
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
              onDrill={onDrill}
              onEditText={onEditText}
              onTextChange={onTextChange}
              onTextBlur={onTextBlur}
            />
          )
        })}
      </div>
      {selected && state.tool === 'select' && (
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
          {state.selectedIds.length === 1 &&
            !node.locked &&
            interactive &&
            HANDLES.map((handle) => (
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
