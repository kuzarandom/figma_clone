import { useEffect, useRef, useState } from 'react'
import { CreationToolbar } from './components/CreationToolbar'
import { LayersPanel } from './components/LayersPanel'
import { Toolbar } from './components/Toolbar'
import { useCameraInput } from './hooks/useCameraInput'
import { useEngine } from './hooks/useEngine'
import { useFigmaClipboard } from './hooks/useFigmaClipboard'
import type { ToolId } from './tools/catalog'

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [tool, setTool] = useState<ToolId>('move')
  const [notice, setNotice] = useState<string | null>(null)
  const { status, error, engine, layers, zoom, syncScene, syncView, selectLayer, spawn } = useEngine(canvasRef)
  useCameraInput({ canvasRef, engine, tool, onScene: syncScene, onView: syncView })
  useFigmaClipboard({ engine, canvasRef, onScene: syncScene, onNotice: setNotice })

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    engine?.setTool(tool)
  }, [engine, tool])

  return (
    <main className="app">
      <canvas id="skia-canvas" ref={canvasRef} tabIndex={0} aria-label="ผืนผ้าใบ" />
      <CreationToolbar
        tool={tool}
        ready={status === 'ready'}
        onTool={setTool}
        onAction={(action) => {
          if (action === 'generate' || action === 'image') spawn(action)
        }}
      />
      <Toolbar zoom={zoom} ready={status === 'ready'} />
      {notice && <p className="paste-notice">{notice}</p>}
      <LayersPanel status={status} error={error} layers={layers} onSelect={selectLayer} />
    </main>
  )
}
