import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { EngineHandle } from '../engine/types'

interface ClipboardArgs {
  engine: EngineHandle | null
  canvasRef: RefObject<HTMLCanvasElement | null>
  onScene: () => void
  onNotice: (message: string | null) => void
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

function attributeValue(html: string, name: string): string | null {
  const match = html.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))
  const raw = match?.[1] ?? match?.[2]
  return raw ? unescapeHtml(raw) : null
}

function betweenMarkers(source: string, name: 'figmeta' | 'figma'): string | null {
  const match = source.match(new RegExp(`\\(${name}\\)([\\s\\S]*?)\\(/${name}\\)`))
  if (!match?.[1]) return null
  return match[1].replace(/\s+/g, '')
}

function looksLikeBase64(value: string): boolean {
  const compact = value.replace(/\s+/g, '')
  return compact.length >= 16 && compact.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)
}

function bytesFromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bufferFromHtml(html: string): Uint8Array | null {
  if (!html) return null
  const decoded = unescapeHtml(html)
  const attribute = attributeValue(decoded, 'data-buffer')
  const wrapped = betweenMarkers(attribute ?? '', 'figma') ?? betweenMarkers(decoded, 'figma')
  const compact = attribute?.replace(/\s+/g, '') ?? ''
  const base64 = wrapped ?? (looksLikeBase64(compact) ? compact : null)
  if (!base64) return null
  return bytesFromBase64(base64)
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

async function readUnsanitizedHtml(): Promise<string> {
  const read = navigator.clipboard?.read as
    | undefined
    | ((options?: { unsanitized?: string[] }) => Promise<ClipboardItems>)
  if (!read) return ''
  const items = await read({ unsanitized: ['text/html'] })
  for (const item of items) {
    if (!item.types.includes('text/html')) continue
    return await (await item.getType('text/html')).text()
  }
  return ''
}

export function useFigmaClipboard({ engine, canvasRef, onScene, onNotice }: ClipboardArgs) {
  const point = useRef({ x: -1, y: -1 })
  const engineRef = useRef(engine)
  engineRef.current = engine

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      point.current = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [canvasRef])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTyping(event.target)) return
      const current = engineRef.current
      if (!current) {
        onNotice('เอนจินยังไม่พร้อม')
        return
      }
      const html = event.clipboardData?.getData('text/html') ?? ''
      const plain = event.clipboardData?.getData('text/plain') ?? ''
      let bytes: Uint8Array | null = null
      try {
        bytes = bufferFromHtml(html) ?? bufferFromHtml(plain)
      } catch {
        onNotice('ข้อมูล Figma ในคลิปบอร์ดถอด Base64 ไม่ได้')
        return
      }
      if (!bytes) {
        const hinted = /figmeta|data-buffer|data-metadata|fig-kiwi/i.test(html + plain)
        void readUnsanitizedHtml()
          .then((raw) => {
            const recovered = bufferFromHtml(raw)
            if (!recovered) {
              if (hinted || /figmeta|data-buffer|data-metadata/i.test(raw)) {
                onNotice('เจอคลิปบอร์ด Figma แต่ถอดก้อนข้อมูลไม่ได้')
              }
              return
            }
            event.preventDefault()
            commit(current, recovered)
          })
          .catch(() => {
            if (hinted) onNotice('เบราว์เซอร์ตัดข้อมูล Figma ออก อนุญาตการอ่านคลิปบอร์ดแล้ววางอีกครั้ง')
          })
        return
      }
      event.preventDefault()
      commit(current, bytes)
    }

    const commit = (current: EngineHandle, bytes: Uint8Array) => {
      try {
        const added = current.importFigmaBuffer(bytes, point.current.x, point.current.y)
        if (added < 0) {
          onNotice(current.importError() || 'วางงานจาก Figma ไม่สำเร็จ')
          return
        }
        current.render()
        onScene()
        onNotice(`วางจาก Figma แล้ว ${added} เลเยอร์`)
      } catch (error) {
        onNotice(error instanceof Error ? error.message : 'วางงานจาก Figma ไม่สำเร็จ')
      }
    }

    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [onNotice, onScene])
}
