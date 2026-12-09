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
  aspect = false,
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
  const ratio = start.height === 0 ? 1 : start.width / start.height
  const changesX = handle.includes('e') || handle.includes('w')
  const changesY = handle.includes('n') || handle.includes('s')
  if (aspect && changesX && changesY) {
    const widthDelta = handle.includes('w') ? -localDx : localDx
    const heightDelta = handle.includes('n') ? -localDy : localDy
    const nextWidth = Math.max(MIN_SIZE, start.width + widthDelta)
    const nextHeight = Math.max(MIN_SIZE, start.height + heightDelta)
    if (Math.abs(nextWidth - start.width) / start.width >= Math.abs(nextHeight - start.height) / start.height) {
      const lockedHeight = Math.max(MIN_SIZE, nextWidth / ratio)
      localDy = handle.includes('n') ? start.height - lockedHeight : lockedHeight - start.height
    } else {
      const lockedWidth = Math.max(MIN_SIZE, nextHeight * ratio)
      localDx = handle.includes('w') ? start.width - lockedWidth : lockedWidth - start.width
    }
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

  if (aspect && changesX && !changesY) {
    const targetHeight = Math.max(MIN_SIZE, width / ratio)
    shift(0, -(targetHeight - height) / 2)
    height = targetHeight
  }
  if (aspect && changesY && !changesX) {
    const targetWidth = Math.max(MIN_SIZE, height * ratio)
    shift(-(targetWidth - width) / 2, 0)
    width = targetWidth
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
    if (!isNodeVisible(node, doc.nodes) || node.locked) continue
    if (containsWorldPoint(node, world, doc.nodes)) return node.id
  }
  return null
}

export function deepestFrameAt(doc: EditorDocument, world: Point): string | null {
  const order = paintOrder(doc)
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const node = order[index]
    if (node.type !== 'frame' || node.locked || !isNodeVisible(node, doc.nodes)) continue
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

export function nodeWorldBounds(node: SceneNode, nodes: Record<string, SceneNode>): Bounds {
  const corners = [
    { x: 0, y: 0 },
    { x: node.width, y: 0 },
    { x: node.width, y: node.height },
    { x: 0, y: node.height },
  ]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const corner of corners) {
    const world = localToWorld(node.id, corner, nodes)
    minX = Math.min(minX, world.x)
    minY = Math.min(minY, world.y)
    maxX = Math.max(maxX, world.x)
    maxY = Math.max(maxY, world.y)
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}

export function unionBounds(boxes: Bounds[]): Bounds | null {
  if (boxes.length === 0) return null
  const minX = Math.min(...boxes.map((box) => box.x))
  const minY = Math.min(...boxes.map((box) => box.y))
  const maxX = Math.max(...boxes.map((box) => box.x + box.width))
  const maxY = Math.max(...boxes.map((box) => box.y + box.height))
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

export interface Guide {
  axis: 'x' | 'y'
  position: number
}

export function snapBounds(
  proposed: Bounds,
  others: Bounds[],
  threshold: number,
): { dx: number; dy: number; guides: Guide[] } {
  let bestX = Infinity
  let bestY = Infinity
  let dx = 0
  let dy = 0
  let guideX: number | null = null
  let guideY: number | null = null
  const xs = [proposed.x, proposed.x + proposed.width / 2, proposed.x + proposed.width]
  const ys = [proposed.y, proposed.y + proposed.height / 2, proposed.y + proposed.height]

  for (const other of others) {
    const otherXs = [other.x, other.x + other.width / 2, other.x + other.width]
    const otherYs = [other.y, other.y + other.height / 2, other.y + other.height]
    for (const anchor of xs) {
      for (const target of otherXs) {
        const distance = Math.abs(target - anchor)
        if (distance <= threshold && distance < bestX) {
          bestX = distance
          dx = target - anchor
          guideX = target
        }
      }
    }
    for (const anchor of ys) {
      for (const target of otherYs) {
        const distance = Math.abs(target - anchor)
        if (distance <= threshold && distance < bestY) {
          bestY = distance
          dy = target - anchor
          guideY = target
        }
      }
    }
  }

  const guides: Guide[] = []
  if (guideX !== null) guides.push({ axis: 'x', position: guideX })
  if (guideY !== null) guides.push({ axis: 'y', position: guideY })
  return { dx: guideX === null ? 0 : dx, dy: guideY === null ? 0 : dy, guides }
}

function subtreeContains(node: SceneNode, world: Point, nodes: Record<string, SceneNode>): boolean {
  if (containsWorldPoint(node, world, nodes)) return true
  for (const childId of node.childIds) {
    const child = nodes[childId]
    if (child?.visible && subtreeContains(child, world, nodes)) return true
  }
  return false
}

export function hitTestInScope(doc: EditorDocument, world: Point, scopeId: string | null): string | null {
  const ids = scopeId ? (doc.nodes[scopeId]?.childIds ?? []) : doc.rootIds
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    const node = doc.nodes[ids[index]]
    if (!node || node.locked || !isNodeVisible(node, doc.nodes)) continue
    if (subtreeContains(node, world, doc.nodes)) return node.id
  }
  return null
}

export function nodesIntersectingScope(doc: EditorDocument, scopeId: string | null, rect: Bounds): string[] {
  const ids = scopeId ? (doc.nodes[scopeId]?.childIds ?? []) : doc.rootIds
  return ids.filter((id) => {
    const node = doc.nodes[id]
    if (!node || node.locked || !isNodeVisible(node, doc.nodes)) return false
    return intersects(nodeWorldBounds(node, doc.nodes), rect)
  })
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
