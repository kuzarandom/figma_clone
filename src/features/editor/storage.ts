import type { Camera, EditorDocument, SceneNode } from './types'

const STORAGE_KEY = 'wireframe.document.v1'

export interface PersistedEditor {
  document: EditorDocument
  camera: Camera
}

function isNode(value: unknown): value is SceneNode {
  if (!value || typeof value !== 'object') return false
  const node = value as SceneNode
  return typeof node.id === 'string' && typeof node.type === 'string' && Array.isArray(node.childIds)
}

export function isDocument(value: unknown): value is EditorDocument {
  if (!value || typeof value !== 'object') return false
  const doc = value as EditorDocument
  if (!doc.nodes || typeof doc.nodes !== 'object' || !Array.isArray(doc.rootIds)) return false
  return Object.values(doc.nodes).every(isNode)
}

export function normalizeDocument(doc: EditorDocument): EditorDocument {
  const nodes: Record<string, SceneNode> = {}
  for (const [id, node] of Object.entries(doc.nodes)) {
    nodes[id] = {
      ...node,
      locked: Boolean(node.locked),
      childIds: node.childIds.filter((childId) => doc.nodes[childId]),
    }
  }
  return {
    nodes,
    rootIds: doc.rootIds.filter((id) => nodes[id]),
  }
}

export function readDocument(text: string): EditorDocument | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isDocument(parsed)) return null
    return normalizeDocument(parsed)
  } catch {
    return null
  }
}

export function loadEditor(): PersistedEditor | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PersistedEditor
    if (!isDocument(parsed.document)) return null
    const camera = parsed.camera
    if (!camera || typeof camera.zoom !== 'number') return null
    return { document: normalizeDocument(parsed.document), camera }
  } catch {
    return null
  }
}

export function saveEditor(state: PersistedEditor): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

export function clearEditor(): void {
  localStorage.removeItem(STORAGE_KEY)
}
