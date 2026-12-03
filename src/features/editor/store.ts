import { deleteNode, patchNode, reparentNode } from './document'
import { createStarterDocument } from './starter'
import { loadEditor } from './storage'
import type { Camera, EditorDocument, NodePatch, Tool } from './types'

export const DEFAULT_CAMERA: Camera = { x: 72, y: 56, zoom: 0.72 }

export interface EditorState {
  document: EditorDocument
  camera: Camera
  tool: Tool
  selectedId: string | null
  past: EditorDocument[]
  future: EditorDocument[]
}

export type EditorAction =
  | { type: 'tool'; tool: Tool }
  | { type: 'select'; id: string | null }
  | { type: 'camera'; camera: Camera }
  | { type: 'patch'; id: string; patch: NodePatch; record?: boolean }
  | { type: 'apply-doc'; document: EditorDocument }
  | { type: 'commit'; before: EditorDocument }
  | { type: 'delete'; id: string }
  | { type: 'reorder'; id: string; parentId: string | null; index: number }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }

const HISTORY_LIMIT = 100

function withHistory(state: EditorState, document: EditorDocument): EditorState {
  if (sameDoc(state.document, document)) return state
  return {
    ...state,
    document,
    past: [...state.past, state.document].slice(-HISTORY_LIMIT),
    future: [],
    selectedId: state.selectedId && document.nodes[state.selectedId] ? state.selectedId : null,
  }
}

function sameDoc(a: EditorDocument, b: EditorDocument): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export function createInitialState(): EditorState {
  const saved = loadEditor()
  return {
    document: saved?.document ?? createStarterDocument(),
    camera: saved?.camera ?? DEFAULT_CAMERA,
    tool: 'select',
    selectedId: null,
    past: [],
    future: [],
  }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'tool':
      return { ...state, tool: action.tool }
    case 'select':
      return { ...state, selectedId: action.id }
    case 'camera':
      return { ...state, camera: action.camera }
    case 'apply-doc':
      return { ...state, document: action.document }
    case 'commit':
      if (sameDoc(action.before, state.document)) return state
      return {
        ...state,
        past: [...state.past, action.before].slice(-HISTORY_LIMIT),
        future: [],
      }
    case 'patch': {
      const document = patchNode(state.document, action.id, action.patch)
      return action.record ? withHistory(state, document) : { ...state, document }
    }
    case 'delete': {
      const document = deleteNode(state.document, action.id)
      const next = withHistory(state, document)
      return {
        ...next,
        selectedId: next.selectedId && document.nodes[next.selectedId] ? next.selectedId : null,
      }
    }
    case 'reorder':
      return withHistory(state, reparentNode(state.document, action.id, action.parentId, action.index))
    case 'undo': {
      const previous = state.past[state.past.length - 1]
      if (!previous) return state
      return {
        ...state,
        document: previous,
        past: state.past.slice(0, -1),
        future: [state.document, ...state.future],
        selectedId: state.selectedId && previous.nodes[state.selectedId] ? state.selectedId : null,
      }
    }
    case 'redo': {
      const next = state.future[0]
      if (!next) return state
      return {
        ...state,
        document: next,
        past: [...state.past, state.document].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
        selectedId: state.selectedId && next.nodes[state.selectedId] ? state.selectedId : null,
      }
    }
    case 'reset':
      return {
        document: createStarterDocument(),
        camera: DEFAULT_CAMERA,
        tool: 'select',
        selectedId: null,
        past: [],
        future: [],
      }
    default:
      return state
  }
}
