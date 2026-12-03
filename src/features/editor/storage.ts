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

export function loadEditor(): PersistedEditor | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PersistedEditor
    if (!isDocument(parsed.document)) return null
    const camera = parsed.camera
    if (!camera || typeof camera.zoom !== 'number') return null
    return parsed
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
