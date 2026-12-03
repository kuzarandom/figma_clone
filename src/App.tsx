import { EditorProvider } from './features/editor/EditorProvider'
import { EditorShell } from './features/editor/components/EditorShell'

export default function App() {
  return (
    <EditorProvider>
      <EditorShell />
    </EditorProvider>
  )
}
