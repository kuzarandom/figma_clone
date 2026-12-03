import { describe, expect, it } from 'vitest'
import { alignNodes, deleteNode, duplicateNodes, makeNode, reparentNode } from './document'
import {
  containsWorldPoint,
  hitTest,
  hitTestInScope,
  localToWorld,
  resizeNode,
  snapBounds,
  wheelIntent,
  worldToLocal,
} from './geometry'
import { readDocument } from './storage'
import { createStarterDocument } from './starter'
import type { EditorDocument, SceneNode } from './types'

function docOf(nodes: SceneNode[], rootIds: string[]): EditorDocument {
  return {
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
    rootIds,
  }
}

describe('geometry', () => {
  it('round-trips a point through a rotated nested node', () => {
    const empty: EditorDocument = { nodes: {}, rootIds: [] }
    const parent = makeNode(empty, 'frame', {
      id: 'parent',
      parentId: null,
      x: 40,
      y: 20,
      width: 200,
      height: 160,
      rotation: 30,
    })
    const child = makeNode(empty, 'rectangle', {
      id: 'child',
      parentId: 'parent',
      x: 24,
      y: 18,
      width: 80,
      height: 40,
      rotation: 15,
    })
    const nodes = { parent, child }
    const local = { x: 12, y: 9 }
    const world = localToWorld('child', local, nodes)
    expect(worldToLocal('child', world, nodes).x).toBeCloseTo(local.x)
    expect(worldToLocal('child', world, nodes).y).toBeCloseTo(local.y)
    expect(containsWorldPoint(child, world, nodes)).toBe(true)
  })

  it('hits the top-most node', () => {
    const empty: EditorDocument = { nodes: {}, rootIds: [] }
    const back = makeNode(empty, 'rectangle', {
      id: 'back',
      parentId: null,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    })
    const front = makeNode(empty, 'rectangle', {
      id: 'front',
      parentId: null,
      x: 20,
      y: 20,
      width: 40,
      height: 40,
    })
    const doc = docOf([back, front], ['back', 'front'])
    expect(hitTest(doc, { x: 30, y: 30 })).toBe('front')
    expect(hitTest(doc, { x: 5, y: 5 })).toBe('back')
  })

  it('grows the east edge and moves the west edge', () => {
    const east = resizeNode({ x: 10, y: 10, width: 100, height: 50, rotation: 0 }, 'e', 20, 0)
    expect(east).toMatchObject({ x: 10, width: 120 })
    const west = resizeNode({ x: 10, y: 10, width: 100, height: 50, rotation: 0 }, 'w', 15, 0)
    expect(west.x).toBeCloseTo(25)
    expect(west.width).toBeCloseTo(85)
  })

  it('treats a mouse wheel as zoom and a trackpad scroll as pan', () => {
    expect(wheelIntent({ deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: false, metaKey: false })).toBe('zoom')
    expect(wheelIntent({ deltaX: 2, deltaY: 8, deltaMode: 0, ctrlKey: false, metaKey: false })).toBe('pan')
    expect(wheelIntent({ deltaX: 0, deltaY: 6, deltaMode: 0, ctrlKey: true, metaKey: false })).toBe('zoom')
  })
})

describe('document edits', () => {
  it('deletes a frame together with its children', () => {
    const doc = deleteNode(createStarterDocument(), 'frame-desktop')
    expect(doc.nodes['frame-desktop']).toBeUndefined()
    expect(doc.nodes.nav).toBeUndefined()
    expect(doc.nodes['frame-mobile']).toBeDefined()
  })

  it('aligns layers to the left edge of the selection', () => {
    const empty: EditorDocument = { nodes: {}, rootIds: [] }
    const left = makeNode(empty, 'rectangle', {
      id: 'left',
      parentId: null,
      x: 0,
      y: 0,
      width: 40,
      height: 20,
    })
    const right = makeNode(empty, 'rectangle', {
      id: 'right',
      parentId: null,
      x: 80,
      y: 30,
      width: 20,
      height: 20,
    })
    const aligned = alignNodes(docOf([left, right], ['left', 'right']), ['left', 'right'], 'left')
    expect(aligned.nodes.right?.x).toBeCloseTo(0)
    expect(aligned.nodes.left?.x).toBeCloseTo(0)
  })

  it('duplicates a layer with a new id and an offset', () => {
    let next = 0
    const empty: EditorDocument = { nodes: {}, rootIds: [] }
    const box = makeNode(empty, 'rectangle', {
      id: 'box',
      parentId: null,
      x: 10,
      y: 12,
      width: 40,
      height: 20,
    })
    const copy = duplicateNodes(docOf([box], ['box']), ['box'], () => `copy-${next++}`)
    expect(copy.ids).toEqual(['copy-0'])
    expect(copy.document.nodes['copy-0']?.x).toBe(26)
    expect(copy.document.nodes.box).toBeDefined()
  })

  it('locks the aspect ratio while resizing from the east edge', () => {
    const resized = resizeNode({ x: 10, y: 20, width: 100, height: 50, rotation: 0 }, 'e', 50, 0, true)
    expect(resized.width).toBeCloseTo(150)
    expect(resized.height).toBeCloseTo(75)
    expect(resized.y).toBeCloseTo(7.5)
  })

  it('selects the frame in the current scope instead of a nested layer', () => {
    const doc = createStarterDocument()
    expect(hitTestInScope(doc, { x: 60, y: 150 }, null)).toBe('frame-desktop')
    expect(hitTestInScope(doc, { x: 60, y: 150 }, 'frame-desktop')).toBe('hero-title')
  })

  it('snaps a box to a nearby edge', () => {
    const snap = snapBounds({ x: 48, y: 0, width: 20, height: 20 }, [{ x: 50, y: 0, width: 20, height: 20 }], 5)
    expect(snap.dx).toBeCloseTo(2)
    expect(snap.guides[0]).toMatchObject({ axis: 'x', position: 50 })
  })

  it('reads an exported project that has no lock flag', () => {
    const doc = createStarterDocument()
    const raw = JSON.parse(JSON.stringify(doc)) as EditorDocument
    for (const node of Object.values(raw.nodes)) delete (node as Partial<typeof node>).locked
    const loaded = readDocument(JSON.stringify(raw))
    expect(loaded?.nodes['frame-desktop']?.locked).toBe(false)
    expect(loaded?.rootIds).toContain('frame-mobile')
  })

  it('keeps a layer in place when it moves to the root', () => {
    const starter = createStarterDocument()
    const before = starter.nodes.nav
    const next = reparentNode(starter, 'nav', null, 0)
    expect(next.rootIds[0]).toBe('nav')
    expect(next.nodes.nav?.x).toBeCloseTo(before.x)
    expect(next.nodes.nav?.y).toBeCloseTo(before.y)
    expect(next.nodes['frame-desktop']?.childIds).not.toContain('nav')
  })
})
