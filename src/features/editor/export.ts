import { documentBounds } from './geometry'
import type { EditorDocument, SceneNode } from './types'

export function downloadJson(doc: EditorDocument): void {
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'wireframe.json'
  link.click()
  URL.revokeObjectURL(url)
}

function traceShape(ctx: CanvasRenderingContext2D, node: SceneNode) {
  ctx.beginPath()
  if (node.type === 'ellipse') {
    ctx.ellipse(node.width / 2, node.height / 2, node.width / 2, node.height / 2, 0, 0, Math.PI * 2)
    return
  }
  const radius = Math.max(0, node.cornerRadius)
  ctx.roundRect(0, 0, node.width, node.height, radius)
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ')
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = next
      }
    }
    lines.push(line)
  }
  return lines
}

function drawNode(ctx: CanvasRenderingContext2D, node: SceneNode, nodes: Record<string, SceneNode>) {
  if (!node.visible) return
  ctx.save()
  ctx.translate(node.x + node.width / 2, node.y + node.height / 2)
  ctx.rotate((node.rotation * Math.PI) / 180)
  ctx.translate(-node.width / 2, -node.height / 2)
  ctx.globalAlpha *= node.opacity

  if (node.type !== 'text') {
    traceShape(ctx, node)
    ctx.fillStyle = node.fill
    ctx.fill()
    if (node.strokeWidth > 0 && node.stroke !== 'transparent') {
      ctx.save()
      traceShape(ctx, node)
      ctx.clip()
      ctx.lineWidth = node.strokeWidth * 2
      ctx.strokeStyle = node.stroke
      ctx.stroke()
      ctx.restore()
    }
  }

  if (node.type === 'frame') {
    traceShape(ctx, node)
    ctx.clip()
  }

  if (node.type === 'text' && node.text) {
    ctx.fillStyle = node.fill
    ctx.font = `${node.fontWeight} ${node.fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`
    ctx.textBaseline = 'top'
    ctx.textAlign = node.textAlign
    const padding = 4
    const lines = wrapLines(ctx, node.text, Math.max(8, node.width - padding * 2))
    const anchor =
      node.textAlign === 'center' ? node.width / 2 : node.textAlign === 'right' ? node.width - padding : padding
    lines.forEach((line, index) => {
      ctx.fillText(line, anchor, padding + index * node.fontSize * 1.3)
    })
  }

  for (const childId of node.childIds) {
    const child = nodes[childId]
    if (child) drawNode(ctx, child, nodes)
  }
  ctx.restore()
}

export function exportPng(doc: EditorDocument, selectedId: string | null): void {
  const selected = selectedId ? doc.nodes[selectedId] : null
  const frame = selected?.type === 'frame' ? selected : null
  const bounds = frame
    ? { x: 0, y: 0, width: frame.width, height: frame.height }
    : documentBounds(doc)
  if (!bounds) return

  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(bounds.width * scale))
  canvas.height = Math.max(1, Math.ceil(bounds.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(scale, scale)

  if (frame) {
    drawNode(ctx, { ...frame, x: 0, y: 0, rotation: 0 }, doc.nodes)
  } else {
    ctx.translate(-bounds.x, -bounds.y)
    for (const rootId of doc.rootIds) {
      const root = doc.nodes[rootId]
      if (root) drawNode(ctx, root, doc.nodes)
    }
  }

  const link = document.createElement('a')
  link.href = canvas.toDataURL('image/png')
  link.download = frame ? `${frame.name.replace(/\s+/g, '-').toLowerCase()}.png` : 'canvas.png'
  link.click()
}
