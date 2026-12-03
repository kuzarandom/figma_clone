import { createContext, useContext, useEffect, useMemo, useReducer, type Dispatch, type ReactNode } from 'react'
import { saveEditor } from './storage'
import { createInitialState, editorReducer, type EditorAction, type EditorState } from './store'

interface EditorContextValue {
  state: EditorState
  dispatch: Dispatch<EditorAction>
}

const EditorContext = createContext<EditorContextValue | null>(null)

export function EditorProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(editorReducer, undefined, createInitialState)

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      saveEditor({ document: state.document, camera: state.camera })
    }, 200)
    return () => window.clearTimeout(timeout)
  }, [state.document, state.camera])

  const value = useMemo(() => ({ state, dispatch }), [state])

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>
}

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext)
  if (!value) throw new Error('useEditor must be used within EditorProvider')
  return value
}
