import {
  alignNodes,
  copySelection,
  deleteNode,
  duplicateNodes,
  nudgeNodes,
  pasteClipboard,
  patchNode,
  reparentNode,
  topLevelIds,
} from './document'
import { createStarterDocument } from './starter'
import { loadEditor } from './storage'
import type { AlignMode, Camera, EditorDocument, NodeClipboard, NodePatch, Tool } from './types'

export const DEFAULT_CAMERA: Camera = { x: 72, y: 56, zoom: 0.72 }

export interface EditorState {
  document: EditorDocument
  camera: Camera
  tool: Tool
  selectedIds: string[]
  scopeId: string | null
  clipboard: NodeClipboard | null
  pasteCount: number
  past: EditorDocument[]
  future: EditorDocument[]
}

export type EditorAction =
  | { type: 'tool'; tool: Tool }
  | { type: 'select'; ids: string[] }
  | { type: 'scope'; id: string | null }
  | { type: 'camera'; camera: Camera }
  | { type: 'patch'; id: string; patch: NodePatch; record?: boolean }
  | { type: 'apply-doc'; document: EditorDocument }
  | { type: 'commit'; before: EditorDocument }
  | { type: 'delete-selected' }
  | { type: 'reorder'; id: string; parentId: string | null; index: number }
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'duplicate' }
  | { type: 'copy' }
  | { type: 'paste' }
  | { type: 'paste-external'; clipboard: NodeClipboard }
  | { type: 'align'; mode: AlignMode }
  | { type: 'load'; document: EditorDocument }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }

const HISTORY_LIMIT = 100

function keptSelection(document: EditorDocument, ids: string[]): string[] {
  return ids.filter((id) => document.nodes[id])
}

function withHistory(state: EditorState, document: EditorDocument): EditorState {
  if (sameDoc(state.document, document)) return state
  return {
    ...state,
    document,
    past: [...state.past, state.document].slice(-HISTORY_LIMIT),
    future: [],
    selectedIds: keptSelection(document, state.selectedIds),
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
    selectedIds: [],
    scopeId: null,
    clipboard: null,
    pasteCount: 0,
    past: [],
    future: [],
  }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'tool':
      return { ...state, tool: action.tool }
    case 'select':
      return { ...state, selectedIds: keptSelection(state.document, action.ids) }
    case 'scope':
      return {
        ...state,
        scopeId: action.id && state.document.nodes[action.id] ? action.id : null,
      }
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
    case 'delete-selected': {
      let document = state.document
      for (const id of topLevelIds(state.document, state.selectedIds)) document = deleteNode(document, id)
      return { ...withHistory(state, document), selectedIds: [] }
    }
    case 'reorder':
      return withHistory(state, reparentNode(state.document, action.id, action.parentId, action.index))
    case 'nudge':
      return withHistory(state, nudgeNodes(state.document, state.selectedIds, action.dx, action.dy))
    case 'duplicate': {
      const result = duplicateNodes(state.document, state.selectedIds, () => crypto.randomUUID())
      return { ...withHistory(state, result.document), selectedIds: result.ids }
    }
    case 'copy': {
      const clipboard = copySelection(state.document, state.selectedIds)
      return clipboard ? { ...state, clipboard, pasteCount: 0 } : state
    }
    case 'paste': {
      if (!state.clipboard) return state
      const result = pasteClipboard(
        state.document,
        state.clipboard,
        () => crypto.randomUUID(),
        state.scopeId,
        (state.pasteCount + 1) * 16,
      )
      return {
        ...withHistory(state, result.document),
        selectedIds: result.ids,
        pasteCount: state.pasteCount + 1,
      }
    }
    case 'paste-external': {
      const result = pasteClipboard(
        state.document,
        action.clipboard,
        () => crypto.randomUUID(),
        state.scopeId,
        0,
        false,
      )
      if (result.ids.length === 0) return state
      return {
        ...withHistory(state, result.document),
        selectedIds: result.ids,
        pasteCount: 0,
        tool: 'select',
      }
    }
    case 'align':
      return withHistory(state, alignNodes(state.document, state.selectedIds, action.mode))
    case 'load':
      return {
        ...state,
        document: action.document,
        tool: 'select',
        selectedIds: [],
        scopeId: null,
        pasteCount: 0,
        past: [],
        future: [],
      }
    case 'undo': {
      const previous = state.past[state.past.length - 1]
      if (!previous) return state
      return {
        ...state,
        document: previous,
        past: state.past.slice(0, -1),
        future: [state.document, ...state.future],
        selectedIds: keptSelection(previous, state.selectedIds),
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
        selectedIds: keptSelection(next, state.selectedIds),
      }
    }
    case 'reset':
      return {
        document: createStarterDocument(),
        camera: DEFAULT_CAMERA,
        tool: 'select',
        selectedIds: [],
        scopeId: null,
        clipboard: null,
        pasteCount: 0,
        past: [],
        future: [],
      }
    default:
      return state
  }
}
