import { useEffect, useRef, useState } from 'react'
import { useEditor } from '../EditorProvider'
import {
  centerClipboard,
  convertFigmaNodes,
  isFigmaClipboard,
  isLocalClipboard,
  localClipboardMarker,
  parseFigmaClipboard,
  pasteAnchor,
} from '../figmaPaste'
import type { Tool } from '../types'
import { CanvasViewport } from './CanvasViewport'
import { Inspector } from './Inspector'
import { LayersPanel } from './LayersPanel'
import { Toolbar } from './Toolbar'

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  f: 'frame',
  r: 'rectangle',
  o: 'ellipse',
  t: 'text',
}

export function EditorShell() {
  const { state, dispatch } = useEditor()
  const pasteSinkRef = useRef<HTMLDivElement>(null)
  const pasteSeenRef = useRef(false)
  const [pasteError, setPasteError] = useState<string | null>(null)

  useEffect(() => {
    const keepPasteFocus = () => {
      const active = document.activeElement
      if (active instanceof HTMLElement && active.closest('input, textarea, select')) return
      if (active === pasteSinkRef.current) return
      pasteSinkRef.current?.focus({ preventScroll: true })
    }
    keepPasteFocus()
    const onPointerUp = () => {
      window.setTimeout(keepPasteFocus, 0)
    }
    window.addEventListener('focus', keepPasteFocus)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('focus', keepPasteFocus)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'y') {
        event.preventDefault()
        dispatch({ type: 'redo' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'd') {
        event.preventDefault()
        dispatch({ type: 'duplicate' })
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'c') {
        if (state.selectedIds.length === 0) return
        event.preventDefault()
        dispatch({ type: 'copy' })
        void navigator.clipboard.writeText(localClipboardMarker()).catch(() => undefined)
        return
      }
      if ((event.metaKey || event.ctrlKey) && (event.code === 'KeyV' || key === 'v')) {
        pasteSeenRef.current = false
        pasteSinkRef.current?.focus({ preventScroll: true })
        return
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && state.selectedIds.length > 0) {
        event.preventDefault()
        dispatch({ type: 'delete-selected' })
        return
      }
      if (event.key === 'Escape') {
        if (state.selectedIds.length > 0) dispatch({ type: 'select', ids: [] })
        else if (state.scopeId) {
          dispatch({ type: 'scope', id: state.document.nodes[state.scopeId]?.parentId ?? null })
        }
        return
      }
      if (event.key.startsWith('Arrow') && state.selectedIds.length > 0) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
        if (dx !== 0 || dy !== 0) dispatch({ type: 'nudge', dx, dy })
        return
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey && TOOL_KEYS[key]) {
        event.preventDefault()
        dispatch({ type: 'tool', tool: TOOL_KEYS[key] })
      }
    }
    const clearSink = () => {
      const sink = pasteSinkRef.current
      if (sink) sink.textContent = ''
    }
    const applyClipboard = (html: string, text: string) => {
      if (isFigmaClipboard(html)) {
        const parsed = parseFigmaClipboard(html)
        const clipboard = parsed
          ? convertFigmaNodes(
              parsed.message.nodeChanges ?? [],
              () => crypto.randomUUID(),
              parsed.message.blobs,
            )
          : null
        if (!clipboard) {
          setPasteError("Couldn't read that Figma clipboard.")
          return
        }
        setPasteError(null)
        const canvas = document.querySelector('[aria-label="Canvas"]')
        const viewport = canvas instanceof HTMLElement ? canvas : null
        const anchor = pasteAnchor(state.camera, state.document, state.scopeId, {
          width: viewport?.clientWidth ?? 800,
          height: viewport?.clientHeight ?? 600,
        })
        dispatch({ type: 'paste-external', clipboard: centerClipboard(clipboard, anchor) })
        return
      }
      if (isLocalClipboard(text) || (html === '' && text === '')) dispatch({ type: 'paste' })
    }
    const readSystemClipboard = async (fallbackHtml = '', fallbackText = '') => {
      const finish = (html: string, text: string) => {
        if (pasteSeenRef.current) return
        if (!(isFigmaClipboard(html) || isLocalClipboard(text) || (html === '' && text === ''))) return
        pasteSeenRef.current = true
        applyClipboard(html, text)
        clearSink()
      }
      if (!navigator.clipboard?.read) {
        finish(fallbackHtml, fallbackText)
        return
      }
      const read = navigator.clipboard.read.bind(navigator.clipboard) as (options?: {
        unsanitized?: string[]
      }) => Promise<ClipboardItems>
      let items: ClipboardItems | null = null
      try {
        items = await read({ unsanitized: ['text/html'] })
      } catch {
        try {
          items = await read()
        } catch (error) {
          if (!pasteSeenRef.current && error instanceof DOMException && error.name === 'NotAllowedError') {
            setPasteError('Allow clipboard access, then paste again.')
          }
          return
        }
      }
      if (!items || pasteSeenRef.current) return
      let html = ''
      let text = ''
      for (const item of items) {
        if (!html && item.types.includes('text/html')) html = await (await item.getType('text/html')).text()
        if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text()
      }
      finish(html || fallbackHtml, text || fallbackText)
    }
    const onPaste = (event: ClipboardEvent) => {
      const node = event.target
      const element = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
      if (element?.closest('input, textarea, select')) return
      const html = event.clipboardData?.getData('text/html') ?? ''
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (isFigmaClipboard(html) || isLocalClipboard(text)) {
        event.preventDefault()
        pasteSeenRef.current = true
        applyClipboard(html, text)
        clearSink()
        return
      }
      void readSystemClipboard(html, text)
      window.setTimeout(() => {
        if (pasteSeenRef.current) return
        const inserted = pasteSinkRef.current?.innerHTML ?? ''
        if (!isFigmaClipboard(inserted)) return
        pasteSeenRef.current = true
        applyClipboard(inserted, text)
        clearSink()
      }, 0)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('paste', onPaste)
    }
  }, [dispatch, state.camera, state.document, state.scopeId, state.selectedIds])

  return (
    <main className="flex h-full min-h-0 flex-col bg-[#1e1e1e] text-zinc-100">
      <div
        ref={pasteSinkRef}
        contentEditable
        tabIndex={-1}
        aria-label="Paste"
        className="pointer-events-none fixed top-0 left-0 h-4 w-4 opacity-0"
      />
      <Toolbar />
      {pasteError ? (
        <p className="border-b border-white/10 bg-[#3a2a1a] px-3 py-1 text-xs text-amber-100">{pasteError}</p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <LayersPanel />
        <CanvasViewport />
        <Inspector />
      </div>
    </main>
  )
}
