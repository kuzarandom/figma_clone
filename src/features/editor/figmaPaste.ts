import { FigmaArchiveParser } from 'fig-kiwi'
import { decompress as decompressZstd } from 'fzstd'
import { compileSchema, decodeBinarySchema } from 'kiwi-schema'
import {
  geometryBlobToSVGPath,
  getBlobBytes,
  parseVectorNetworkBlob,
  resolveVectorNodePaths,
} from 'openfig-core'
import type { FigDocument, FigNode as OpenFigNode, VectorNetwork } from 'openfig-core'
import { inflateRaw } from 'pako'
import { makeNode } from './document'
import { screenToWorld, worldPointToParentLocal } from './geometry'
import type { Camera, EditorDocument, FontWeight, NodeClipboard, NodeType, Point, SceneNode, TextAlign } from './types'

const LOCAL_CLIPBOARD = 'wireframe-local'

const FRAME_TYPES = new Set([
  'FRAME',
  'GROUP',
  'SECTION',
  'SECTION_OVERLAY',
  'SYMBOL',
  'INSTANCE',
  'COMPONENT',
  'COMPONENT_SET',
  'BOOLEAN_OPERATION',
  'WIDGET',
])

const VECTOR_TYPES = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON', 'LINE'])

interface FigGuid {
  sessionID: number
  localID: number
}

interface FigPaint {
  type?: string
  color?: { r: number; g: number; b: number; a: number }
  opacity?: number
  visible?: boolean
  stops?: { color?: { r: number; g: number; b: number; a: number } }[]
}

interface FigNode {
  guid?: FigGuid
  phase?: string
  parentIndex?: { guid?: FigGuid; position?: string }
  type?: string
  name?: string
  visible?: boolean
  locked?: boolean
  opacity?: number
  size?: { x: number; y: number }
  transform?: {
    m00: number
    m01: number
    m02: number
    m10: number
    m11: number
    m12: number
  }
  cornerRadius?: number
  rectangleTopLeftCornerRadius?: number
  rectangleTopRightCornerRadius?: number
  rectangleBottomLeftCornerRadius?: number
  rectangleBottomRightCornerRadius?: number
  rectangleCornerRadii?: number[]
  strokeWeight?: number
  fillPaints?: FigPaint[]
  strokePaints?: FigPaint[]
  backgroundPaints?: FigPaint[]
  backgroundColor?: { r: number; g: number; b: number; a: number }
  fontSize?: number
  fontWeight?: number
  fontName?: { family?: string; style?: string }
  frameMaskDisabled?: boolean
  textAlignHorizontal?: string
  textData?: { characters?: string; fontMetaData?: { fontWeight?: number }[] }
  textAutoResize?: string
  lineHeight?: number | { value?: number; units?: string }
  vectorData?: {
    vectorNetworkBlob?: unknown
    normalizedSize?: { x: number; y: number }
    styleOverrideTable?: { styleID?: number; fillPaints?: FigPaint[] }[]
  }
  strokeCap?: string
  fillGeometry?: FigGeometry[]
  strokeGeometry?: FigGeometry[]
}

interface FigGeometry {
  commandsBlob?: unknown
  commands?: unknown
  windingRule?: string | number
  styleID?: number
}

export interface FigmaClipboardData {
  meta: { fileKey?: string; pasteID?: number; dataType?: string } | null
  message: { nodeChanges?: FigNode[]; blobs?: unknown[] }
}

export function isFigmaClipboard(html: string): boolean {
  return extractFigmaParts(unescapeHtml(html)).buffer !== null
}

export function parseFigmaClipboard(htmlString: string): FigmaClipboardData | null {
  const parts = extractFigmaParts(unescapeHtml(htmlString))
  if (!parts.buffer) return null
  try {
    const archive = decodeBase64(parts.buffer)
    if (!hasFigKiwiMagic(archive)) return null
    const { files } = FigmaArchiveParser.parseArchive(archive)
    const schemaBytes = files[0]
    const messageBytes = files[1]
    if (!schemaBytes || !messageBytes) return null
    const schema = decodeBinarySchema(ownedBytes(decompressChunk(schemaBytes)))
    const compiled = compileSchema(schema) as {
      decodeMessage: (data: Uint8Array) => { nodeChanges?: FigNode[]; blobs?: unknown[] }
    }
    return {
      meta: decodeMeta(parts.meta),
      message: compiled.decodeMessage(ownedBytes(decompressChunk(messageBytes))),
    }
  } catch {
    return null
  }
}

export function isLocalClipboard(text: string): boolean {
  return text === LOCAL_CLIPBOARD
}

export function localClipboardMarker(): string {
  return LOCAL_CLIPBOARD
}

export function importFigmaHtml(html: string, createId: () => string): NodeClipboard | null {
  const parsed = parseFigmaClipboard(html)
  if (!parsed) return null
  return convertFigmaNodes(parsed.message.nodeChanges ?? [], createId)
}

export function convertFigmaNodes(
  changes: FigNode[],
  createId: () => string,
  blobs?: unknown[],
): NodeClipboard | null {
  return figmaNodesToClipboard(changes, createId, blobs)
}

function extractFigmaParts(html: string): { meta: string | null; buffer: string | null } {
  const meta = markerOrAttribute(html, '<!--(figmeta)', '(/figmeta)-->', 'data-metadata')
  const buffer = markerOrAttribute(html, '<!--(figma)', '(/figma)-->', 'data-buffer')
  if (buffer && !buffer.startsWith('ZmlnLWtpd2k') && !html.includes('<!--(figma)')) return { meta, buffer: null }
  return { meta, buffer }
}

function markerOrAttribute(html: string, start: string, end: string, attribute: string): string | null {
  const direct = sliceMarker(html, start, end)
  if (direct) return direct.replace(/\s/g, '')
  const match = html.match(new RegExp(`${attribute}\\s*=\\s*["']([^"']+)["']`, 'i'))
  if (!match) return null
  const inner = sliceMarker(match[1], start, end)
  return (inner ?? match[1]).replace(/\s/g, '')
}

function decodeMeta(encoded: string | null): FigmaClipboardData['meta'] {
  if (!encoded) return null
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64(encoded))) as FigmaClipboardData['meta']
  } catch {
    return null
  }
}

function hasFigKiwiMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && new TextDecoder().decode(bytes.subarray(0, 8)) === 'fig-kiwi'
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
}

function sliceMarker(html: string, start: string, end: string): string | null {
  const from = html.indexOf(start)
  const to = html.indexOf(end, from + start.length)
  if (from < 0 || to < 0) return null
  return html.slice(from + start.length, to)
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function ownedBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
}

function decompressChunk(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd) {
    return decompressZstd(bytes)
  }
  return inflateRaw(bytes)
}

export function figmaNodesToClipboard(
  changes: FigNode[],
  createId: () => string,
  blobs?: unknown[],
): NodeClipboard | null {
  const geometry = normalizeBlobs(blobs)
  const alive = mergeChanges(changes)
  const byGuid = new Map<string, FigNode>()
  for (const node of alive) byGuid.set(guidKey(node.guid), node)

  const children = new Map<string, FigNode[]>()
  const roots: FigNode[] = []
  for (const node of alive) {
    const parentKey = node.parentIndex?.guid ? guidKey(node.parentIndex.guid) : ''
    if (parentKey && byGuid.has(parentKey)) {
      const list = children.get(parentKey) ?? []
      list.push(node)
      children.set(parentKey, list)
    } else {
      roots.push(node)
    }
  }
  const byPosition = (a: FigNode, b: FigNode) =>
    (a.parentIndex?.position ?? '').localeCompare(b.parentIndex?.position ?? '')
  roots.sort(byPosition)
  for (const list of children.values()) list.sort(byPosition)

  const nodes: NodeClipboard['nodes'] = {}
  const rootIds: string[] = []
  const ids = new Map<string, string>()
  const empty = { nodes: {}, rootIds: [] }

  const visit = (fig: FigNode, parentId: string | null) => {
    const key = guidKey(fig.guid)
    const id = createId()
    ids.set(key, id)
    const vectorPath = vectorPathOf(fig, geometry)
    const keepChildren = fig.type !== 'BOOLEAN_OPERATION' || (vectorPath?.fills.length ?? 0) === 0 || !fig.fillGeometry?.length
    const kids = keepChildren ? (children.get(key) ?? []) : []
    nodes[id] = toScene(empty, fig, id, parentId, kids.length > 0, vectorPath)
    for (const kid of kids) visit(kid, id)
    nodes[id] = {
      ...nodes[id],
      childIds: kids.map((kid) => ids.get(guidKey(kid.guid)) ?? ''),
    }
    if (parentId === null) rootIds.push(id)
  }
  for (const root of roots) visit(root, null)
  return rootIds.length > 0 ? { nodes, rootIds } : null
}

export function centerClipboard(clipboard: NodeClipboard, anchor: Point): NodeClipboard {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const id of clipboard.rootIds) {
    const node = clipboard.nodes[id]
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + node.width)
    maxY = Math.max(maxY, node.y + node.height)
  }
  const dx = anchor.x - (minX + maxX) / 2
  const dy = anchor.y - (minY + maxY) / 2
  const nodes = { ...clipboard.nodes }
  for (const id of clipboard.rootIds) {
    const node = nodes[id]
    nodes[id] = { ...node, x: node.x + dx, y: node.y + dy }
  }
  return { nodes, rootIds: clipboard.rootIds }
}

export function pasteAnchor(
  camera: Camera,
  doc: EditorDocument,
  scopeId: string | null,
  viewport: { width: number; height: number },
): Point {
  const world = screenToWorld(camera, viewport.width / 2, viewport.height / 2)
  return worldPointToParentLocal(scopeId, world, doc.nodes)
}

function toScene(
  doc: EditorDocument,
  fig: FigNode,
  id: string,
  parentId: string | null,
  hasChildren: boolean,
  vectorPath: SceneNode['vectorPath'],
): NodeClipboard['nodes'][string] {
  const kind = nodeKind(fig, hasChildren, Boolean(vectorPath))
  const placed = vectorPath ? localVectorLayout(fig) : { ...layoutOf(fig), transform: undefined }
  const shapeOnly = !vectorPath && VECTOR_TYPES.has(fig.type ?? '')
  const fill = shapeOnly ? 'transparent' : fillOf(fig, kind)
  const stroke = shapeOnly ? 'transparent' : (firstColor(fig.strokePaints) ?? 'transparent')
  return makeNode(doc, kind, {
    id,
    parentId,
    name: fig.name?.trim() || undefined,
    x: placed.x,
    y: placed.y,
    width: placed.width,
    height: placed.height,
    rotation: placed.rotation,
    cornerRadius: vectorPath ? 0 : radiusOf(fig),
    fill,
    stroke,
    strokeWidth: stroke === 'transparent' ? 0 : (fig.strokeWeight ?? 1),
    opacity: clamp01(fig.opacity ?? 1),
    visible: fig.visible !== false,
    locked: fig.locked === true,
    text: kind === 'text' ? (fig.textData?.characters ?? fig.name ?? 'Text') : '',
    fontSize: kind === 'text' ? Math.max(fig.fontSize ?? 16, 1) : 16,
    fontWeight: fontWeightOf(fig),
    textAlign: textAlignOf(fig.textAlignHorizontal),
    textAutoResize: fig.textAutoResize,
    lineHeight: lineHeightOf(fig, kind === 'text' ? Math.max(fig.fontSize ?? 16, 1) : 16),
    fontFamily: fig.fontName?.family,
    clip: clips(fig, kind),
    vectorPath: vectorPath ? { ...vectorPath, transform: placed.transform } : undefined,
  })
}

function clips(fig: FigNode, kind: NodeType): boolean | undefined {
  if (kind !== 'frame') return undefined
  if (fig.type === 'GROUP' || fig.type === 'BOOLEAN_OPERATION') return false
  return fig.frameMaskDisabled !== true
}

function nodeKind(fig: FigNode, hasChildren: boolean, hasVector: boolean): NodeType {
  if (fig.type === 'TEXT') return 'text'
  if (hasVector) return 'rectangle'
  if (fig.type === 'ELLIPSE') return 'ellipse'
  if (FRAME_TYPES.has(fig.type ?? '') || hasChildren) return 'frame'
  return 'rectangle'
}

function localVectorLayout(fig: FigNode): {
  x: number
  y: number
  width: number
  height: number
  rotation: number
  transform?: string
} {
  const width = Math.max(Math.abs(fig.size?.x ?? 100), 1)
  const height =
    fig.type === 'LINE'
      ? Math.max(fig.strokeWeight ?? 1, 1)
      : Math.max(Math.abs(fig.size?.y || 100), 1)
  const matrix = fig.transform
  if (!matrix) return { x: 0, y: 0, width, height, rotation: 0 }
  const plain = matrix.m00 === 1 && matrix.m01 === 0 && matrix.m10 === 0 && matrix.m11 === 1
  return {
    x: matrix.m02,
    y: matrix.m12,
    width,
    height,
    rotation: 0,
    transform: plain
      ? undefined
      : `matrix(${formatCoord(matrix.m00)} ${formatCoord(matrix.m10)} ${formatCoord(matrix.m01)} ${formatCoord(matrix.m11)} 0 0)`,
  }
}

function layoutOf(fig: FigNode): { x: number; y: number; width: number; height: number; rotation: number } {
  const sizeX = fig.size?.x ?? 100
  const sizeY = fig.size?.y ?? (fig.type === 'LINE' ? (fig.strokeWeight ?? 1) : 100)
  const matrix = fig.transform
  if (!matrix) {
    return {
      x: 0,
      y: 0,
      width: Math.max(Math.abs(sizeX), 1),
      height: Math.max(Math.abs(sizeY), 1),
      rotation: 0,
    }
  }
  const scaleX = Math.hypot(matrix.m00, matrix.m10) || 1
  const scaleY = Math.hypot(matrix.m01, matrix.m11) || 1
  let width = Math.max(Math.abs(sizeX * scaleX), 1)
  let height = Math.max(Math.abs(sizeY * scaleY), 1)
  if (fig.type === 'LINE') height = Math.max(fig.strokeWeight ?? 1, 1)
  const rotation = (Math.atan2(matrix.m10, matrix.m00) * 180) / Math.PI
  const cx = matrix.m00 * (sizeX / 2) + matrix.m01 * (sizeY / 2) + matrix.m02
  const cy = matrix.m10 * (sizeX / 2) + matrix.m11 * (sizeY / 2) + matrix.m12
  return { x: cx - width / 2, y: cy - height / 2, width, height, rotation }
}

function radiusOf(fig: FigNode): number {
  const corners = [
    fig.cornerRadius,
    fig.rectangleTopLeftCornerRadius,
    fig.rectangleTopRightCornerRadius,
    fig.rectangleBottomLeftCornerRadius,
    fig.rectangleBottomRightCornerRadius,
    ...(fig.rectangleCornerRadii ?? []),
  ].filter((value): value is number => typeof value === 'number')
  return corners.length > 0 ? Math.max(...corners) : 0
}

function fillOf(fig: FigNode, kind: NodeType): string {
  const paint = firstColor(fig.fillPaints) ?? firstColor(fig.backgroundPaints)
  if (paint) return paint
  if (fig.backgroundColor && kind === 'frame') return channelColor(fig.backgroundColor, 1)
  if (kind === 'text') return '#18181b'
  if (kind === 'frame' && fig.type === 'GROUP') return 'transparent'
  if (kind === 'frame') return 'transparent'
  return 'transparent'
}

function firstColor(paints: FigPaint[] | undefined): string | null {
  if (!paints) return null
  for (let index = paints.length - 1; index >= 0; index -= 1) {
    const paint = paints[index]
    if (paint.visible === false || paint.type === 'IMAGE' || paint.type === 'EMOJI') continue
    const color = paint.color ?? paint.stops?.[0]?.color
    if (!color) continue
    return channelColor(color, paint.opacity ?? 1)
  }
  return null
}

function channelColor(color: { r: number; g: number; b: number; a: number }, opacity: number): string {
  const red = Math.round(clamp01(color.r) * 255)
  const green = Math.round(clamp01(color.g) * 255)
  const blue = Math.round(clamp01(color.b) * 255)
  const alpha = clamp01((color.a ?? 1) * opacity)
  if (alpha >= 0.999) return `#${byte(red)}${byte(green)}${byte(blue)}`
  return `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(3))})`
}

function fontWeightOf(fig: FigNode): FontWeight {
  const numeric = fig.fontWeight ?? fig.textData?.fontMetaData?.[0]?.fontWeight
  if (numeric !== undefined) {
    if (numeric >= 650) return 700
    if (numeric >= 550) return 600
    if (numeric >= 450) return 500
    return 400
  }
  const style = fig.fontName?.style?.toLowerCase() ?? ''
  if (style.includes('semi') || style.includes('demi')) return 600
  if (style.includes('medium')) return 500
  if (style.includes('bold') || style.includes('black') || style.includes('heavy')) return 700
  return 400
}

function textAlignOf(value: string | undefined): TextAlign {
  if (value === 'CENTER') return 'center'
  if (value === 'RIGHT' || value === 'JUSTIFIED') return 'right'
  return 'left'
}

function guidKey(guid: FigGuid | undefined): string {
  return `${guid?.sessionID ?? 0}:${guid?.localID ?? 0}`
}

function mergeChanges(changes: FigNode[]): FigNode[] {
  const order: string[] = []
  const byId = new Map<string, FigNode>()
  for (const change of changes) {
    if (!change.guid) continue
    const key = guidKey(change.guid)
    const previous = byId.get(key)
    if (!previous) order.push(key)
    byId.set(key, previous ? { ...previous, ...change, guid: change.guid } : change)
  }
  return order
    .map((key) => byId.get(key)!)
    .filter((node) => {
      if (node.phase === 'REMOVED' || !node.type) return false
      return node.type !== 'DOCUMENT' && node.type !== 'CANVAS' && node.type !== 'NONE'
    })
}

function bareStrokePath(fig: FigNode): SceneNode['vectorPath'] {
  if (fig.type !== 'LINE' && fig.type !== 'VECTOR') return undefined
  if ((fig.fillGeometry?.length ?? 0) > 0 || (fig.strokeGeometry?.length ?? 0) > 0) return undefined
  if (!firstColor(fig.strokePaints)) return undefined
  const width = Math.max(Math.abs(fig.size?.x ?? 1), 1)
  const weight = Math.max(fig.strokeWeight ?? 1, 1)
  return {
    fills: [],
    strokes: [{ d: `M 0 0 L ${formatCoord(width)} 0 L ${formatCoord(width)} ${formatCoord(weight)} L 0 ${formatCoord(weight)} Z`, fillRule: 'nonzero' }],
  }
}

function lineHeightOf(fig: FigNode, fontSize: number): number | 'normal' {
  const source = fig.lineHeight
  if (source === undefined) return 'normal'
  const computed = typeof source === 'number' ? source : lineHeightPixels(source, fontSize)
  if (computed === null || computed < fontSize) return 'normal'
  return computed
}

function lineHeightPixels(source: { value?: number; units?: string }, fontSize: number): number | null {
  const value = source.value ?? 0
  if (source.units === 'PIXELS') return value
  if (source.units === 'PERCENT') return (value / 100) * fontSize
  if (source.units === 'RAW') return value
  return null
}

function byte(value: number): string {
  return value.toString(16).padStart(2, '0')
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function vectorPathOf(fig: FigNode, blobs: Uint8Array[]): SceneNode['vectorPath'] {
  const resolved = resolveVectorNodePaths(blobDocument(blobs), openFigNode(fig, blobs))
  const fills = resolved.fill.map((path) => geometryPath(path, true))
  const strokes = resolved.stroke.map((path) => geometryPath(path, false))
  if (fills.length > 0 || strokes.length > 0) return { fills, strokes }
  const networkPath = networkPathOf(fig, blobs)
  if (networkPath) {
    return firstColor(fig.fillPaints)
      ? { fills: [networkPath], strokes: [] }
      : { fills: [], strokes: [networkPath] }
  }
  return bareStrokePath(fig)
}

export function parseFigmaVectorBlob(bytes: Uint8Array): string {
  return bytes?.byteLength ? geometryBlobToSVGPath(bytes) : ''
}

function geometryPath(
  path: { svgPath: string; windingRule?: string; styleID: number; paints?: FigPaint[] },
  useStyleFill: boolean,
): { d: string; fillRule: 'nonzero' | 'evenodd'; fill?: string } {
  const fill = useStyleFill && path.styleID ? (firstColor(path.paints) ?? 'transparent') : undefined
  return { d: path.svgPath, fillRule: windingRuleOf(path.windingRule), ...(fill ? { fill } : {}) }
}

function openFigNode(fig: FigNode, blobs: Uint8Array[]): OpenFigNode {
  const indexed = (geometry: FigGeometry[] | undefined) =>
    geometry?.map((entry) => {
      const raw = entry.commandsBlob ?? entry.commands
      if (raw instanceof Uint8Array) {
        const index = blobs.length
        blobs.push(raw)
        return { ...entry, commandsBlob: index }
      }
      const index = blobIndex(raw)
      return index === null ? entry : { ...entry, commandsBlob: index }
    })
  return { ...fig, fillGeometry: indexed(fig.fillGeometry), strokeGeometry: indexed(fig.strokeGeometry) } as OpenFigNode
}

function blobDocument(blobs: Uint8Array[]): FigDocument {
  return { message: { blobs } } as FigDocument
}

function blobIndex(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  if (value && typeof value === 'object' && 'index' in value && typeof value.index === 'number') return value.index
  return null
}

function windingRuleOf(value: string | number | undefined): 'nonzero' | 'evenodd' {
  if (value === 1 || value === 'ODD' || value === 'EVENODD' || value === 'evenodd' || value === 'odd') return 'evenodd'
  return 'nonzero'
}

function networkPathOf(
  fig: FigNode,
  blobs: Uint8Array[],
): { d: string; fillRule: 'nonzero' | 'evenodd' } | undefined {
  const index = blobIndex(fig.vectorData?.vectorNetworkBlob)
  if (index === null || (FRAME_TYPES.has(fig.type ?? '') && fig.type !== 'BOOLEAN_OPERATION')) return undefined
  const bytes = blobs[index]
  if (!bytes?.byteLength) return undefined
  let network: VectorNetwork
  try {
    network = parseVectorNetworkBlob(bytes)
  } catch {
    return undefined
  }
  scaleNetwork(network, fig)
  const loops = pathsFromRegions(network)
  const d = (loops.length > 0 ? loops : tracePaths(network)).join(' ')
  if (!d) return undefined
  const winding = network.regions.find((region) => region.loops.length > 0)?.windingRule
  return { d, fillRule: winding === 'ODD' ? 'evenodd' : 'nonzero' }
}

function normalizeBlobs(blobs: unknown[] | undefined): Uint8Array[] {
  if (!blobs) return []
  return blobs.map((blob) => {
    const bytes = getBlobBytes(blobDocument([blob as Uint8Array]), 0)
    if (bytes) return bytes
    return Array.isArray(blob) ? Uint8Array.from(blob) : new Uint8Array()
  })
}

function scaleNetwork(network: VectorNetwork, fig: FigNode) {
  const normalized = fig.vectorData?.normalizedSize
  const width = fig.size?.x ?? 0
  const height = fig.size?.y ?? 0
  if (!normalized || !normalized.x || !normalized.y) return
  const scaleX = width / normalized.x
  const scaleY = height / normalized.y
  if (scaleX === 1 && scaleY === 1) return
  for (const vertex of network.vertices) {
    vertex.x *= scaleX
    vertex.y *= scaleY
  }
  for (const segment of network.segments) {
    segment.start.dx *= scaleX
    segment.start.dy *= scaleY
    segment.end.dx *= scaleX
    segment.end.dy *= scaleY
  }
}

function pathsFromRegions(network: VectorNetwork): string[] {
  const paths: string[] = []
  for (const region of network.regions) {
    for (const loop of region.loops) {
      const path = orderedPath(network, loop)
      if (path) paths.push(path)
    }
  }
  return paths
}

function orderedPath(network: VectorNetwork, segmentIndices: number[]): string | null {
  if (segmentIndices.length === 0) return null
  for (const reverseFirst of [false, true]) {
    const first = network.segments[segmentIndices[0]]
    if (!first) return null
    let endIndex = reverseFirst ? first.start.vertex : first.end.vertex
    const startIndex = reverseFirst ? first.end.vertex : first.start.vertex
    const start = network.vertices[startIndex]
    const commands = [`M ${point(start)}`, segmentCommand(network, first, reverseFirst)]
    let valid = true
    for (let index = 1; index < segmentIndices.length; index += 1) {
      const segment = network.segments[segmentIndices[index]]
      if (!segment) return null
      const reversed = segment.end.vertex === endIndex
      if (segment.start.vertex !== endIndex && !reversed) {
        valid = false
        break
      }
      commands.push(segmentCommand(network, segment, reversed))
      endIndex = reversed ? segment.start.vertex : segment.end.vertex
    }
    if (valid && endIndex === startIndex) return `${commands.join(' ')} Z`
  }
  return null
}

function tracePaths(network: VectorNetwork): string[] {
  const unvisited = new Set(network.segments.map((_, index) => index))
  const paths: string[] = []
  while (unvisited.size > 0) {
    const firstIndex = unvisited.values().next().value
    if (firstIndex === undefined) break
    const first = network.segments[firstIndex]
    let endIndex = first.end.vertex
    const start = network.vertices[first.start.vertex]
    const commands = [`M ${point(start)}`, segmentCommand(network, first, false)]
    unvisited.delete(firstIndex)
    while (unvisited.size > 0) {
      let nextIndex: number | null = null
      for (const candidate of unvisited) {
        const segment = network.segments[candidate]
        if (segment.start.vertex === endIndex || segment.end.vertex === endIndex) {
          nextIndex = candidate
          break
        }
      }
      if (nextIndex === null) break
      const segment = network.segments[nextIndex]
      const reversed = segment.end.vertex === endIndex
      commands.push(segmentCommand(network, segment, reversed))
      endIndex = reversed ? segment.start.vertex : segment.end.vertex
      unvisited.delete(nextIndex)
    }
    if (endIndex === first.start.vertex) commands.push('Z')
    paths.push(commands.join(' '))
  }
  return paths
}

function segmentCommand(network: VectorNetwork, segment: VectorNetwork['segments'][number], reversed: boolean): string {
  const origin = network.vertices[reversed ? segment.end.vertex : segment.start.vertex]
  const destination = network.vertices[reversed ? segment.start.vertex : segment.end.vertex]
  const startTangent = reversed ? segment.end : segment.start
  const endTangent = reversed ? segment.start : segment.end
  const curved = startTangent.dx !== 0 || startTangent.dy !== 0 || endTangent.dx !== 0 || endTangent.dy !== 0
  if (!curved) return `L ${point(destination)}`
  const control1 = { x: origin.x + startTangent.dx, y: origin.y + startTangent.dy }
  const control2 = { x: destination.x + endTangent.dx, y: destination.y + endTangent.dy }
  return `C ${point(control1)} ${point(control2)} ${point(destination)}`
}

function point(value: { x: number; y: number }): string {
  return `${formatCoord(value.x)} ${formatCoord(value.y)}`
}

function formatCoord(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}
