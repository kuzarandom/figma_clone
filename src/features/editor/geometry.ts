import type { Camera, EditorDocument, Handle, Point, SceneNode } from './types'

const MIN_SIZE = 8

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function screenToWorld(camera: Camera, x: number, y: number): Point {
  return {
    x: (x - camera.x) / camera.zoom,
    y: (y - camera.y) / camera.zoom,
  }
}

export function zoomAt(camera: Camera, cursorX: number, cursorY: number, zoom: number): Camera {
  const worldX = (cursorX - camera.x) / camera.zoom
  const worldY = (cursorY - camera.y) / camera.zoom
  return {
    zoom,
    x: cursorX - worldX * zoom,
    y: cursorY - worldY * zoom,
  }
}

export function nextZoom(zoom: number, deltaY: number): number {
  return clamp(zoom * Math.exp(-deltaY * 0.0015), 0.1, 8)
}

export function wheelIntent(event: {
  deltaX: number
  deltaY: number
  deltaMode: number
  ctrlKey: boolean
  metaKey: boolean
}): 'zoom' | 'pan' {
  if (event.ctrlKey || event.metaKey) return 'zoom'
  const fine =
    event.deltaMode === 0 && Math.abs(event.deltaX) < 50 && Math.abs(event.deltaY) < 50
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  if (fine || horizontal) return 'pan'
  return 'zoom'
}

function chain(nodeId: string, nodes: Record<string, SceneNode>): SceneNode[] {
  const items: SceneNode[] = []
  let current: string | null = nodeId
  while (current) {
    const node: SceneNode | undefined = nodes[current]
    if (!node) break
    items.push(node)
    current = node.parentId
  }
  return items
}

export function localToWorld(
  nodeId: string,
  local: Point,
  nodes: Record<string, SceneNode>,
): Point {
  let x = local.x
  let y = local.y
  for (const node of chain(nodeId, nodes)) {
    const rad = (node.rotation * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const dx = x - node.width / 2
    const dy = y - node.height / 2
    const rx = dx * cos - dy * sin
    const ry = dx * sin + dy * cos
    x = rx + node.width / 2 + node.x
    y = ry + node.height / 2 + node.y
  }
  return { x, y }
}

export function worldToLocal(
  nodeId: string,
  world: Point,
  nodes: Record<string, SceneNode>,
): Point {
  const items = chain(nodeId, nodes).reverse()
  let x = world.x
  let y = world.y
  for (const node of items) {
    x -= node.x
    y -= node.y
    const rad = (-node.rotation * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const dx = x - node.width / 2
    const dy = y - node.height / 2
    const rx = dx * cos - dy * sin
    const ry = dx * sin + dy * cos
    x = rx + node.width / 2
    y = ry + node.height / 2
  }
  return { x, y }
}

export function originInWorld(node: SceneNode, nodes: Record<string, SceneNode>): Point {
  if (!node.parentId) return { x: node.x, y: node.y }
  return localToWorld(node.parentId, { x: node.x, y: node.y }, nodes)
}

export function worldPointToParentLocal(
  parentId: string | null,
  world: Point,
  nodes: Record<string, SceneNode>,
): Point {
  if (!parentId) return world
  return worldToLocal(parentId, world, nodes)
}

export function parentLocalDelta(
  parentId: string | null,
  from: Point,
  to: Point,
  nodes: Record<string, SceneNode>,
): Point {
  const a = worldPointToParentLocal(parentId, from, nodes)
  const b = worldPointToParentLocal(parentId, to, nodes)
  return { x: b.x - a.x, y: b.y - a.y }
}

export function toNodeLocalDelta(rotation: number, parentDx: number, parentDy: number): Point {
  const rad = (-rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    x: parentDx * cos - parentDy * sin,
    y: parentDx * sin + parentDy * cos,
  }
}

export function resizeNode(
  start: Pick<SceneNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  handle: Handle,
  localDx: number,
  localDy: number,
): Pick<SceneNode, 'x' | 'y' | 'width' | 'height'> {
  let { x, y } = start
  let width = start.width
  let height = start.height
  const rad = (start.rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const shift = (alongX: number, alongY: number) => {
    x += alongX * cos - alongY * sin
    y += alongX * sin + alongY * cos
  }

  if (handle === 'e' || handle === 'ne' || handle === 'se') {
    width = Math.max(MIN_SIZE, start.width + localDx)
  }
  if (handle === 's' || handle === 'se' || handle === 'sw') {
    height = Math.max(MIN_SIZE, start.height + localDy)
  }
  if (handle === 'w' || handle === 'nw' || handle === 'sw') {
    const next = Math.max(MIN_SIZE, start.width - localDx)
    shift(start.width - next, 0)
    width = next
  }
  if (handle === 'n' || handle === 'nw' || handle === 'ne') {
    const next = Math.max(MIN_SIZE, start.height - localDy)
    shift(0, start.height - next)
    height = next
  }

  return { x, y, width, height }
}

export function isNodeVisible(node: SceneNode, nodes: Record<string, SceneNode>): boolean {
  let current: SceneNode | undefined = node
  while (current) {
    if (!current.visible) return false
    current = current.parentId ? nodes[current.parentId] : undefined
  }
  return true
}

export function paintOrder(doc: EditorDocument): SceneNode[] {
  const out: SceneNode[] = []
  const walk = (id: string) => {
    const node = doc.nodes[id]
    if (!node) return
    out.push(node)
    for (const childId of node.childIds) walk(childId)
  }
  for (const id of doc.rootIds) walk(id)
  return out
}

export function containsWorldPoint(
  node: SceneNode,
  world: Point,
  nodes: Record<string, SceneNode>,
): boolean {
  const local = worldToLocal(node.id, world, nodes)
  return local.x >= 0 && local.y >= 0 && local.x <= node.width && local.y <= node.height
}

export function hitTest(doc: EditorDocument, world: Point): string | null {
  const order = paintOrder(doc)
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const node = order[index]
    if (!isNodeVisible(node, doc.nodes)) continue
    if (containsWorldPoint(node, world, doc.nodes)) return node.id
  }
  return null
}

export function deepestFrameAt(doc: EditorDocument, world: Point): string | null {
  const order = paintOrder(doc)
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const node = order[index]
    if (node.type !== 'frame' || !isNodeVisible(node, doc.nodes)) continue
    if (containsWorldPoint(node, world, doc.nodes)) return node.id
  }
  return null
}

export function isDescendant(doc: EditorDocument, nodeId: string, ancestorId: string): boolean {
  let current = doc.nodes[nodeId]?.parentId ?? null
  while (current) {
    if (current === ancestorId) return true
    current = doc.nodes[current]?.parentId ?? null
  }
  return false
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export function documentBounds(doc: EditorDocument): Bounds | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of paintOrder(doc)) {
    if (!isNodeVisible(node, doc.nodes)) continue
    const corners = [
      { x: 0, y: 0 },
      { x: node.width, y: 0 },
      { x: node.width, y: node.height },
      { x: 0, y: node.height },
    ]
    for (const corner of corners) {
      const world = localToWorld(node.id, corner, doc.nodes)
      minX = Math.min(minX, world.x)
      minY = Math.min(minY, world.y)
      maxX = Math.max(maxX, world.x)
      maxY = Math.max(maxY, world.y)
    }
  }
  if (!Number.isFinite(minX)) return null
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}

export function cameraToFit(bounds: Bounds, viewWidth: number, viewHeight: number): Camera {
  const padding = 80
  const zoom = clamp(
    Math.min((viewWidth - padding) / bounds.width, (viewHeight - padding) / bounds.height),
    0.1,
    2,
  )
  return {
    zoom,
    x: (viewWidth - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (viewHeight - bounds.height * zoom) / 2 - bounds.y * zoom,
  }
}
