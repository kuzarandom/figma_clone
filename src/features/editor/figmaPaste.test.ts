import { FigmaArchiveParser, writeHTMLMessage } from 'fig-kiwi'
import { parseSchema } from 'kiwi-schema'
import { inflateRaw } from 'pako'
import { describe, expect, it } from 'vitest'
import { centerClipboard, figmaNodesToClipboard, importFigmaHtml, parseFigmaClipboard, parseFigmaVectorBlob, pasteAnchor } from './figmaPaste'
import type { EditorDocument } from './types'

const SCHEMA = parseSchema(`
struct GUID {
  uint sessionID;
  uint localID;
}
struct Vector {
  float x;
  float y;
}
struct Matrix {
  float m00;
  float m01;
  float m02;
  float m10;
  float m11;
  float m12;
}
struct Color {
  float r;
  float g;
  float b;
  float a;
}
struct Paint {
  string type;
  Color color;
  float opacity;
  bool visible;
}
struct ParentIndex {
  GUID guid;
  string position;
}
struct FontName {
  string style;
}
struct TextData {
  string characters;
}
message NodeChange {
  GUID guid = 1;
  ParentIndex parentIndex = 2;
  string type = 3;
  string name = 4;
  bool visible = 5;
  float opacity = 6;
  Vector size = 7;
  Matrix transform = 8;
  float cornerRadius = 9;
  float strokeWeight = 10;
  Paint[] fillPaints = 11;
  Paint[] strokePaints = 12;
  float fontSize = 13;
  FontName fontName = 14;
  string textAlignHorizontal = 15;
  TextData textData = 16;
}
message Message {
  NodeChange[] nodeChanges = 1;
}
`)

function figmaHtml(nodeChanges: unknown[]): string {
  return writeHTMLMessage({
    meta: { fileKey: 'test', pasteID: 1, dataType: 'scene' },
    schema: SCHEMA,
    message: { nodeChanges: nodeChanges as never[] },
  })
}

const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

describe('figma paste', () => {
  it('maps a frame, its child order, and text styles', () => {
    let next = 0
    const clipboard = figmaNodesToClipboard(
      [
        {
          guid: { sessionID: 1, localID: 2 },
          parentIndex: { guid: { sessionID: 1, localID: 1 }, position: 'b' },
          type: 'RECTANGLE',
          name: 'Card',
          size: { x: 20, y: 16 },
          transform: { ...identity, m02: 8, m12: 12 },
          cornerRadius: 6,
          fillPaints: [{ type: 'SOLID', color: { r: 0.2, g: 0.4, b: 1, a: 1 }, opacity: 1, visible: true }],
          strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
          strokeWeight: 2,
        },
        {
          guid: { sessionID: 0, localID: 1 },
          type: 'CANVAS',
          name: 'Page',
        },
        {
          guid: { sessionID: 1, localID: 1 },
          parentIndex: { guid: { sessionID: 0, localID: 1 }, position: 'a' },
          type: 'FRAME',
          name: 'Hero',
          opacity: 0.5,
          size: { x: 200, y: 80 },
          transform: { ...identity, m02: 100, m12: 50 },
          fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }],
        },
        {
          guid: { sessionID: 1, localID: 3 },
          parentIndex: { guid: { sessionID: 1, localID: 1 }, position: 'a' },
          type: 'TEXT',
          name: 'Title',
          size: { x: 80, y: 28 },
          transform: { ...identity, m02: 16, m12: 20 },
          fontSize: 24,
          fontName: { style: 'Semi Bold' },
          textAlignHorizontal: 'CENTER',
          textData: { characters: 'Hello' },
          fillPaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
        },
      ],
      () => `id-${next++}`,
    )
    expect(clipboard?.rootIds).toEqual(['id-0'])
    const frame = clipboard?.nodes['id-0']
    expect(frame).toMatchObject({
      type: 'frame',
      name: 'Hero',
      x: 100,
      y: 50,
      width: 200,
      height: 80,
      opacity: 0.5,
      fill: '#ffffff',
      childIds: ['id-1', 'id-2'],
    })
    expect(clipboard?.nodes['id-1']).toMatchObject({
      type: 'text',
      parentId: 'id-0',
      text: 'Hello',
      fontSize: 24,
      fontWeight: 600,
      textAlign: 'center',
      x: 16,
      y: 20,
    })
    expect(clipboard?.nodes['id-2']).toMatchObject({
      type: 'rectangle',
      parentId: 'id-0',
      name: 'Card',
      x: 8,
      y: 12,
      cornerRadius: 6,
      fill: '#3366ff',
      stroke: '#000000',
      strokeWidth: 2,
    })
  })

  it('turns a rotated matrix into center-based rotation', () => {
    const clipboard = figmaNodesToClipboard(
      [
        {
          guid: { sessionID: 1, localID: 1 },
          type: 'ELLIPSE',
          name: 'Dot',
          size: { x: 40, y: 10 },
          transform: { m00: 0, m01: -1, m02: 10, m10: 1, m11: 0, m12: 20 },
        },
      ],
      () => 'dot',
    )
    const node = clipboard?.nodes.dot
    expect(node?.rotation).toBeCloseTo(90)
    expect(node?.x).toBeCloseTo(-15)
    expect(node?.y).toBeCloseTo(35)
    expect(node).toMatchObject({ width: 40, height: 10, type: 'ellipse' })
  })

  it('reads a fig-kiwi clipboard and recenters it on the viewport', () => {
    const html = figmaHtml([
      {
        guid: { sessionID: 1, localID: 1 },
        type: 'RECTANGLE',
        name: 'From Figma',
        visible: true,
        opacity: 1,
        size: { x: 40, y: 20 },
        transform: { ...identity, m02: 500, m12: 300 },
        cornerRadius: 0,
        strokeWeight: 0,
        fillPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
        strokePaints: [],
        fontSize: 0,
        fontName: { style: '' },
        textAlignHorizontal: 'LEFT',
        textData: { characters: '' },
      },
    ])
    const parsed = parseFigmaClipboard(html)
    expect(parsed?.meta).toMatchObject({ fileKey: 'test', dataType: 'scene' })
    expect(parsed?.message.nodeChanges?.[0]).toMatchObject({ name: 'From Figma', type: 'RECTANGLE' })
    let next = 0
    const clipboard = importFigmaHtml(html, () => `n${next++}`)
    expect(clipboard?.nodes.n0).toMatchObject({ name: 'From Figma', x: 500, y: 300, fill: '#ff0000' })
    const doc: EditorDocument = { nodes: {}, rootIds: [] }
    const anchor = pasteAnchor({ x: 0, y: 0, zoom: 1 }, doc, null, { width: 200, height: 100 })
    const placed = centerClipboard(clipboard!, anchor)
    expect(anchor).toEqual({ x: 100, y: 50 })
    expect(placed.nodes.n0.x).toBeCloseTo(80)
    expect(placed.nodes.n0.y).toBeCloseTo(40)
  })

  it('reads escaped markers and a bare data-buffer', () => {
    const html = figmaHtml([
      {
        guid: { sessionID: 1, localID: 1 },
        type: 'RECTANGLE',
        name: 'Escaped',
        visible: true,
        opacity: 1,
        size: { x: 10, y: 10 },
        transform: { ...identity },
        cornerRadius: 0,
        strokeWeight: 0,
        fillPaints: [],
        strokePaints: [],
        fontSize: 0,
        fontName: { style: '' },
        textAlignHorizontal: 'LEFT',
        textData: { characters: '' },
      },
    ])
    const encoded = html.slice(html.indexOf('<!--(figma)') + '<!--(figma)'.length, html.indexOf('(/figma)-->'))
    expect(importFigmaHtml(html.replaceAll('<', '&lt;').replaceAll('>', '&gt;'), () => 'a')?.nodes.a.name).toBe(
      'Escaped',
    )
    expect(importFigmaHtml(`<span data-buffer="${encoded}"></span>`, () => 'b')?.nodes.b.name).toBe('Escaped')
  })

  it('draws a vector from its geometry blob instead of a bounding box', () => {
    const clipboard = figmaNodesToClipboard(
      [
        {
          guid: { sessionID: 1, localID: 1 },
          type: 'VECTOR',
          name: 'Mark',
          size: { x: 10, y: 10 },
          transform: { ...identity },
          fillPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
          vectorData: { vectorNetworkBlob: 0 },
        },
      ],
      () => 'mark',
      [squareNetwork()],
    )
    expect(clipboard?.nodes.mark.vectorPath?.fills[0]?.d).toBe('M 0 0 L 10 0 L 10 10 L 0 10 L 0 0 Z')
    expect(clipboard?.nodes.mark.fill).toBe('#ff0000')
  })

  it('reads fill and stroke command blobs', () => {
    const commands = commandBlob()
    expect(parseFigmaVectorBlob(commands)).toBe('M0 0L10 0C10 0 10 10 10 10')
    const clipboard = figmaNodesToClipboard(
      [
        {
          guid: { sessionID: 1, localID: 1 },
          type: 'BOOLEAN_OPERATION',
          name: 'Badge',
          size: { x: 10, y: 10 },
          transform: { ...identity, m00: -1, m02: 10 },
          fillPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
          strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true }],
          fillGeometry: [{ commandsBlob: 0, windingRule: 'EVENODD' }],
          strokeGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
        },
      ],
      () => 'badge',
      [commands],
    )
    const path = clipboard?.nodes.badge.vectorPath
    expect(path?.fills[0]).toMatchObject({ fillRule: 'evenodd' })
    expect(path?.strokes[0]?.fillRule).toBe('nonzero')
    expect(path?.transform).toBe('matrix(-1 0 0 1 0 0)')
    expect(clipboard?.nodes.badge.childIds).toEqual([])
  })

  it('reads a scene block compressed with zstandard', () => {
    const html = figmaHtml([
      {
        guid: { sessionID: 1, localID: 1 },
        type: 'RECTANGLE',
        name: 'Zstd',
        visible: true,
        opacity: 1,
        size: { x: 10, y: 10 },
        transform: { ...identity },
        cornerRadius: 0,
        strokeWeight: 0,
        fillPaints: [],
        strokePaints: [],
        fontSize: 0,
        fontName: { style: '' },
        textAlignHorizontal: 'LEFT',
        textData: { characters: '' },
      },
    ])
    const marker = '<!--(figma)'
    const encoded = html.slice(html.indexOf(marker) + marker.length, html.indexOf('(/figma)-->'))
    const binary = atob(encoded)
    const archive = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const message = inflateRaw(FigmaArchiveParser.parseArchive(archive).files[1])
    const zstd = rawZstd(message)
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
    const schemaSize = view.getUint32(12, true)
    const schema = archive.slice(16, 16 + schemaSize)
    const next = new Uint8Array(12 + 4 + schema.length + 4 + zstd.length)
    next.set(archive.slice(0, 12), 0)
    const writer = new DataView(next.buffer)
    writer.setUint32(12, schema.length, true)
    next.set(schema, 16)
    writer.setUint32(16 + schema.length, zstd.length, true)
    next.set(zstd, 20 + schema.length)
    let text = ''
    for (const byte of next) text += String.fromCharCode(byte)
    const swapped = html.replace(encoded, btoa(text))
    expect(importFigmaHtml(swapped, () => 'z')?.nodes.z.name).toBe('Zstd')
  })
})

function rawZstd(content: Uint8Array): Uint8Array {
  const twoBytes = content.length > 255
  const header = twoBytes
    ? [0x28, 0xb5, 0x2f, 0xfd, 0x60, content.length & 255, (content.length >> 8) & 255]
    : [0x28, 0xb5, 0x2f, 0xfd, 0x20, content.length]
  const block = (content.length << 3) | 1
  const frame = new Uint8Array(header.length + 3 + content.length)
  frame.set(header, 0)
  frame.set([block & 255, (block >> 8) & 255, (block >> 16) & 255], header.length)
  frame.set(content, header.length + 3)
  return frame
}

function commandBlob(): Uint8Array {
  const bytes: number[] = []
  const pushFloat = (value: number) => {
    const buffer = new ArrayBuffer(4)
    new DataView(buffer).setFloat32(0, value, true)
    bytes.push(...new Uint8Array(buffer))
  }
  const push = (command: number, values: number[]) => {
    bytes.push(command)
    for (const value of values) pushFloat(value)
  }
  push(1, [0, 0])
  push(2, [10, 0])
  push(4, [10, 0, 10, 10, 10, 10])
  push(3, [5, 10, 0, 10])
  push(0, [])
  return Uint8Array.from(bytes)
}

function squareNetwork(): Uint8Array {
  const bytes: number[] = []
  const pushUint = (value: number) => {
    bytes.push(value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >> 24) & 255)
  }
  const pushFloat = (value: number) => {
    const buffer = new ArrayBuffer(4)
    new DataView(buffer).setFloat32(0, value, true)
    bytes.push(...new Uint8Array(buffer))
  }
  pushUint(4)
  pushUint(4)
  pushUint(1)
  for (const [x, y] of [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]) {
    pushUint(0)
    pushFloat(x)
    pushFloat(y)
  }
  for (const [start, end] of [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ]) {
    pushUint(0)
    pushUint(start)
    pushFloat(0)
    pushFloat(0)
    pushUint(end)
    pushFloat(0)
    pushFloat(0)
  }
  pushUint(0)
  pushUint(1)
  pushUint(4)
  pushUint(0)
  pushUint(1)
  pushUint(2)
  pushUint(3)
  return Uint8Array.from(bytes)
}
