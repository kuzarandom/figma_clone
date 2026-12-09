import { nodeWorldBounds, originInWorld, parentLocalDelta, unionBounds, worldPointToParentLocal } from './geometry'
import type { AlignMode, EditorDocument, NodeClipboard, NodePatch, NodeType, SceneNode } from './types'

const LABELS: Record<NodeType, string> = {
  frame: 'Frame',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  text: 'Text',
}

export function nextName(doc: EditorDocument, type: NodeType): string {
  const used = new Set(
    Object.values(doc.nodes)
      .filter((node) => node.type === type)
      .map((node) => node.name),
  )
  let index = 1
  while (used.has(`${LABELS[type]} ${index}`)) index += 1
  return `${LABELS[type]} ${index}`
}

export function defaultSize(type: NodeType): { width: number; height: number } {
  if (type === 'frame') return { width: 800, height: 600 }
  if (type === 'ellipse') return { width: 120, height: 120 }
  if (type === 'text') return { width: 180, height: 44 }
  return { width: 160, height: 100 }
}

export function makeNode(
  doc: EditorDocument,
  type: NodeType,
  fields: Partial<SceneNode> & {
    id: string
    parentId: string | null
    x: number
    y: number
    width: number
    height: number
  },
): SceneNode {
  return {
    id: fields.id,
    type,
    name: fields.name ?? nextName(doc, type),
    parentId: fields.parentId,
    childIds: [],
    x: fields.x,
    y: fields.y,
    width: fields.width,
    height: fields.height,
    rotation: fields.rotation ?? 0,
    cornerRadius: fields.cornerRadius ?? (type === 'rectangle' ? 8 : 0),
    fill:
      fields.fill ??
      (type === 'frame' ? '#ffffff' : type === 'text' ? '#18181b' : type === 'ellipse' ? '#e4e4e7' : '#f4f4f5'),
    stroke: fields.stroke ?? (type === 'frame' ? '#e4e4e7' : 'transparent'),
    strokeWidth: fields.strokeWidth ?? (type === 'frame' ? 1 : 0),
    opacity: fields.opacity ?? 1,
    visible: fields.visible ?? true,
    locked: fields.locked ?? false,
    text: fields.text ?? (type === 'text' ? 'Text' : ''),
    fontSize: fields.fontSize ?? (type === 'text' ? 16 : 16),
    fontWeight: fields.fontWeight ?? 400,
    textAlign: fields.textAlign ?? 'left',
    textAutoResize: fields.textAutoResize,
    lineHeight: fields.lineHeight ?? 'normal',
    fontFamily: fields.fontFamily,
    clip: fields.clip,
    vectorPath: fields.vectorPath,
  }
}

export function insertNode(doc: EditorDocument, node: SceneNode): EditorDocument {
  const nodes = { ...doc.nodes, [node.id]: node }
  if (node.parentId && nodes[node.parentId]) {
    const parent = nodes[node.parentId]
    nodes[node.parentId] = { ...parent, childIds: [...parent.childIds, node.id] }
    return { nodes, rootIds: doc.rootIds }
  }
  return { nodes, rootIds: [...doc.rootIds, node.id] }
}

export function patchNode(doc: EditorDocument, id: string, patch: NodePatch): EditorDocument {
  const node = doc.nodes[id]
  if (!node) return doc
  return {
    ...doc,
    nodes: {
      ...doc.nodes,
      [id]: { ...node, ...patch },
    },
  }
}

export function deleteNode(doc: EditorDocument, id: string): EditorDocument {
  if (!doc.nodes[id]) return doc
  const remove = new Set<string>()
  const walk = (nodeId: string) => {
    remove.add(nodeId)
    for (const childId of doc.nodes[nodeId]?.childIds ?? []) walk(childId)
  }
  walk(id)

  const nodes: Record<string, SceneNode> = {}
  for (const [nodeId, node] of Object.entries(doc.nodes)) {
    if (remove.has(nodeId)) continue
    const childIds = node.childIds.filter((childId) => !remove.has(childId))
    nodes[nodeId] = childIds.length === node.childIds.length ? node : { ...node, childIds }
  }

  return {
    nodes,
    rootIds: doc.rootIds.filter((rootId) => !remove.has(rootId)),
  }
}

export function reparentNode(
  doc: EditorDocument,
  id: string,
  newParentId: string | null,
  index: number,
): EditorDocument {
  const node = doc.nodes[id]
  if (!node) return doc
  if (newParentId === id) return doc
  if (newParentId && !doc.nodes[newParentId]) return doc
  if (newParentId && (newParentId === id || isInside(doc, newParentId, id))) return doc

  const origin = originInWorld(node, doc.nodes)
  const local = worldPointToParentLocal(newParentId, origin, doc.nodes)
  const nodes: Record<string, SceneNode> = { ...doc.nodes }

  if (node.parentId && nodes[node.parentId]) {
    const parent = nodes[node.parentId]
    nodes[node.parentId] = {
      ...parent,
      childIds: parent.childIds.filter((childId) => childId !== id),
    }
  }

  const moved: SceneNode = { ...node, parentId: newParentId, x: local.x, y: local.y }
  nodes[id] = moved
  let rootIds = doc.rootIds.filter((rootId) => rootId !== id)

  if (newParentId) {
    const parent = nodes[newParentId]
    const childIds = parent.childIds.filter((childId) => childId !== id)
    const at = Math.max(0, Math.min(index, childIds.length))
    childIds.splice(at, 0, id)
    nodes[newParentId] = { ...parent, childIds }
  } else {
    const at = Math.max(0, Math.min(index, rootIds.length))
    rootIds = [...rootIds]
    rootIds.splice(at, 0, id)
  }

  return { nodes, rootIds }
}

export function topLevelIds(doc: EditorDocument, ids: string[]): string[] {
  return ids.filter((id) => {
    const node = doc.nodes[id]
    if (!node || node.locked) return false
    let parent = node.parentId
    while (parent) {
      if (ids.includes(parent)) return false
      parent = doc.nodes[parent]?.parentId ?? null
    }
    return true
  })
}

export function alignNodes(doc: EditorDocument, ids: string[], mode: AlignMode): EditorDocument {
  const roots = topLevelIds(doc, ids)
  const minimum = mode === 'distribute-h' || mode === 'distribute-v' ? 3 : 2
  if (roots.length < minimum) return doc
  const boxes = roots.map((id) => ({ id, bounds: nodeWorldBounds(doc.nodes[id], doc.nodes) }))
  const union = unionBounds(boxes.map((box) => box.bounds))
  if (!union) return doc
  const deltas = new Map<string, { x: number; y: number }>()

  if (mode === 'distribute-h' || mode === 'distribute-v') {
    const horizontal = mode === 'distribute-h'
    const sorted = [...boxes].sort((a, b) =>
      horizontal ? a.bounds.x - b.bounds.x : a.bounds.y - b.bounds.y,
    )
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const span = horizontal
      ? last.bounds.x + last.bounds.width - first.bounds.x
      : last.bounds.y + last.bounds.height - first.bounds.y
    const total = sorted.reduce((sum, box) => sum + (horizontal ? box.bounds.width : box.bounds.height), 0)
    const gap = (span - total) / (sorted.length - 1)
    let cursor = horizontal ? first.bounds.x : first.bounds.y
    for (const box of sorted) {
      const delta = cursor - (horizontal ? box.bounds.x : box.bounds.y)
      deltas.set(box.id, horizontal ? { x: delta, y: 0 } : { x: 0, y: delta })
      cursor += (horizontal ? box.bounds.width : box.bounds.height) + gap
    }
  } else {
    for (const box of boxes) {
      const dx =
        mode === 'left' ? union.x - box.bounds.x : mode === 'center' ? union.x + union.width / 2 - (box.bounds.x + box.bounds.width / 2) : mode === 'right' ? union.x + union.width - (box.bounds.x + box.bounds.width) : 0
      const dy =
        mode === 'top' ? union.y - box.bounds.y : mode === 'middle' ? union.y + union.height / 2 - (box.bounds.y + box.bounds.height / 2) : mode === 'bottom' ? union.y + union.height - (box.bounds.y + box.bounds.height) : 0
      deltas.set(box.id, { x: dx, y: dy })
    }
  }

  let next = doc
  for (const [id, delta] of deltas) {
    next = translateByWorld(next, id, delta.x, delta.y)
  }
  return next
}

export function nudgeNodes(doc: EditorDocument, ids: string[], worldDx: number, worldDy: number): EditorDocument {
  let next = doc
  for (const id of topLevelIds(doc, ids)) next = translateByWorld(next, id, worldDx, worldDy)
  return next
}

function translateByWorld(doc: EditorDocument, id: string, worldDx: number, worldDy: number): EditorDocument {
  const node = doc.nodes[id]
  if (!node || (worldDx === 0 && worldDy === 0)) return doc
  const local = parentLocalDelta(node.parentId, { x: 0, y: 0 }, { x: worldDx, y: worldDy }, doc.nodes)
  return patchNode(doc, id, { x: node.x + local.x, y: node.y + local.y })
}

export function duplicateNodes(
  doc: EditorDocument,
  ids: string[],
  createId: () => string,
  offset = 16,
): { document: EditorDocument; ids: string[] } {
  const roots = topLevelIds(doc, ids)
  let next = doc
  const created: string[] = []
  for (const id of roots) {
    const parentId = next.nodes[id]?.parentId ?? null
    const cloned = cloneTree(next.nodes, id, createId, parentId)
    const root = cloned.nodes[cloned.rootId]
    cloned.nodes[cloned.rootId] = {
      ...root,
      x: root.x + offset,
      y: root.y + offset,
      name: nextName(next, root.type),
    }
    const siblings = parentId ? next.nodes[parentId].childIds : next.rootIds
    const index = siblings.indexOf(id) + 1
    next = insertTree(next, cloned, parentId, index)
    created.push(cloned.rootId)
  }
  return { document: next, ids: created }
}

export function copySelection(doc: EditorDocument, ids: string[]): NodeClipboard | null {
  const roots = topLevelIds(doc, ids)
  if (roots.length === 0) return null
  const nodes: Record<string, SceneNode> = {}
  const collect = (id: string) => {
    nodes[id] = doc.nodes[id]
    for (const childId of doc.nodes[id].childIds) collect(childId)
  }
  roots.forEach(collect)
  return { nodes, rootIds: roots }
}

export function pasteClipboard(
  doc: EditorDocument,
  clipboard: NodeClipboard,
  createId: () => string,
  fallbackParent: string | null,
  offset: number,
  rename = true,
): { document: EditorDocument; ids: string[] } {
  let next = doc
  const created: string[] = []
  for (const rootId of clipboard.rootIds) {
    const original = clipboard.nodes[rootId]
    if (!original) continue
    const parentId = original.parentId && next.nodes[original.parentId] ? original.parentId : fallbackParent
    const cloned = cloneTree(clipboard.nodes, rootId, createId, parentId)
    const root = cloned.nodes[cloned.rootId]
    cloned.nodes[cloned.rootId] = {
      ...root,
      x: original.x + offset,
      y: original.y + offset,
      name: rename ? nextName(next, original.type) : root.name,
    }
    next = insertTree(next, cloned, parentId, null)
    created.push(cloned.rootId)
  }
  return { document: next, ids: created }
}

function cloneTree(
  source: Record<string, SceneNode>,
  id: string,
  createId: () => string,
  parentId: string | null,
): { nodes: Record<string, SceneNode>; rootId: string } {
  const map = new Map<string, string>()
  const visit = (nodeId: string) => {
    map.set(nodeId, createId())
    for (const childId of source[nodeId]?.childIds ?? []) visit(childId)
  }
  visit(id)
  const nodes: Record<string, SceneNode> = {}
  for (const [oldId, newId] of map) {
    const node = source[oldId]
    nodes[newId] = {
      ...node,
      id: newId,
      parentId: oldId === id ? parentId : (map.get(node.parentId ?? '') ?? null),
      childIds: node.childIds.map((childId) => map.get(childId) ?? childId),
    }
  }
  return { nodes, rootId: map.get(id) ?? id }
}

function insertTree(
  doc: EditorDocument,
  tree: { nodes: Record<string, SceneNode>; rootId: string },
  parentId: string | null,
  index: number | null,
): EditorDocument {
  const nodes = { ...doc.nodes, ...tree.nodes }
  if (parentId && nodes[parentId]) {
    const parent = nodes[parentId]
    const childIds = [...parent.childIds]
    const at = index === null ? childIds.length : Math.max(0, Math.min(index, childIds.length))
    childIds.splice(at, 0, tree.rootId)
    nodes[parentId] = { ...parent, childIds }
    return { nodes, rootIds: doc.rootIds }
  }
  const rootIds = [...doc.rootIds]
  const at = index === null ? rootIds.length : Math.max(0, Math.min(index, rootIds.length))
  rootIds.splice(at, 0, tree.rootId)
  return { nodes, rootIds }
}

function isInside(doc: EditorDocument, nodeId: string, ancestorId: string): boolean {
  let current = doc.nodes[nodeId]?.parentId ?? null
  while (current) {
    if (current === ancestorId) return true
    current = doc.nodes[current]?.parentId ?? null
  }
  return false
}
