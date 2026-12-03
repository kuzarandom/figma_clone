import { originInWorld, worldPointToParentLocal } from './geometry'
import type { EditorDocument, NodePatch, NodeType, SceneNode } from './types'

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
    text: fields.text ?? (type === 'text' ? 'Text' : ''),
    fontSize: fields.fontSize ?? (type === 'text' ? 16 : 16),
    fontWeight: fields.fontWeight ?? 400,
    textAlign: fields.textAlign ?? 'left',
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

function isInside(doc: EditorDocument, nodeId: string, ancestorId: string): boolean {
  let current = doc.nodes[nodeId]?.parentId ?? null
  while (current) {
    if (current === ancestorId) return true
    current = doc.nodes[current]?.parentId ?? null
  }
  return false
}
