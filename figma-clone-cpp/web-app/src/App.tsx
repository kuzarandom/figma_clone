import { useEffect, useRef, useState } from 'react'
import { CreationToolbar } from './components/CreationToolbar'
import { LayersPanel } from './components/LayersPanel'
import { Toolbar } from './components/Toolbar'
import { useCameraInput } from './hooks/useCameraInput'
import { useEngine } from './hooks/useEngine'
import type { ToolId } from './tools/catalog'

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [tool, setTool] = useState<ToolId>('move')
  const { status, error, engine, layers, zoom, syncScene, syncView, selectLayer, spawn } = useEngine(canvasRef)
  useCameraInput({ canvasRef, engine, tool, onScene: syncScene, onView: syncView })

  useEffect(() => {
    engine?.setTool(tool)
  }, [engine, tool])

  return (
    <main className="app">
      <canvas id="skia-canvas" ref={canvasRef} aria-label="ผืนผ้าใบ" />
      <CreationToolbar
        tool={tool}
        ready={status === 'ready'}
        onTool={setTool}
        onAction={(action) => {
          if (action === 'generate' || action === 'image') spawn(action)
        }}
      />
      <Toolbar zoom={zoom} ready={status === 'ready'} />
      <LayersPanel status={status} error={error} layers={layers} onSelect={selectLayer} />
    </main>
  )
}
