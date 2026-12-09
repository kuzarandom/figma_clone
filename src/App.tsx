import { EditorShell } from './features/editor/components/EditorShell'
import { EditorProvider } from './features/editor/EditorProvider'

export default function App() {
  return (
    <EditorProvider>
      <EditorShell />
    </EditorProvider>
  )
}
