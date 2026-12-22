import { LoroDoc, LoroText } from 'loro-crdt'
import { expect, it, afterEach } from 'vitest'
import { captureTextRange, resolveTextRange, initDoc, LORO_TEXT_FORMATS } from '../src/index.js'
import { appendElement, appendText, moveChild, removeChildAt } from './children.js'

const docs: LoroDoc[] = []
function fresh() {
  const doc = new LoroDoc()
  docs.push(doc)
  return doc
}
afterEach(() => {
  for (const doc of docs.splice(0)) doc.free()
})
function example() {
  const doc = fresh()
  const root = initDoc(doc, LORO_TEXT_FORMATS)
  const text = appendText(appendElement(root, 'paragraph'))
  text.insert(0, 'a😀bc😀')
  doc.commit()
  return { doc, root, text }
}
it('excludes simultaneous boundary inserts and survives replay, formatting and a sibling move', () => {
  const { doc, root, text } = example()
  const range = captureTextRange(text, 1, 5)!
  const peer = fresh()
  peer.import(doc.export({ mode: 'snapshot' }))
  const copy = peer.getContainerById(text.id)
  if (!(copy instanceof LoroText)) throw Error('missing replica text')
  copy.insert(5, 'after')
  text.mark({ start: 1, end: 5 }, LORO_TEXT_FORMATS[0]!, true)
  text.insert(1, '😀')
  appendText(appendElement(root, 'paragraph')).insert(0, 'a😀bc😀')
  moveChild(root, 0, 1)
  const update = peer.export({ mode: 'update' })
  doc.import(update)
  doc.import(update)
  expect(resolveTextRange(doc, range)).toEqual({ from: 3, to: 7 })
  const restored = fresh()
  restored.import(doc.export({ mode: 'snapshot' }))
  expect(resolveTextRange(restored, JSON.parse(JSON.stringify(range)) as typeof range)).toEqual({
    from: 3,
    to: 7,
  })
  removeChildAt(root, 1)
  doc.commit()
  expect(resolveTextRange(doc, range)).toBeNull()
})
it('keeps interior edits visible to the host and rejects replaced endpoints', () => {
  const { doc, text } = example()
  const range = captureTextRange(text, 0, 7)!
  text.insert(3, '!')
  doc.commit()
  expect(resolveTextRange(doc, range)).toEqual({ from: 0, to: 8 })
  text.delete(6, 2)
  text.insert(6, '😀')
  doc.commit()
  expect(resolveTextRange(doc, range)).toBeNull()
})
it('keeps the surviving half of a split but never guesses a recreated selection after join', () => {
  const { doc, root, text } = example()
  const left = captureTextRange(text, 1, 3)!
  const right = captureTextRange(text, 5, 7)!
  const tail = appendText(appendElement(root, 'paragraph'))
  tail.insert(0, text.slice(3, 7))
  text.delete(3, 4)
  doc.commit()
  expect(resolveTextRange(doc, left)).toEqual({ from: 1, to: 3 })
  expect(resolveTextRange(doc, right)).toBeNull()
  text.insert(3, tail.toString())
  removeChildAt(root, 1)
  doc.commit()
  expect(resolveTextRange(doc, right)).toBeNull()
})
it('resolves surviving IDs after compaction and detaches pruned endpoints', () => {
  const { doc, text } = example()
  const keep = captureTextRange(text, 5, 7)!
  const gone = captureTextRange(text, 1, 3)!
  text.delete(1, 2)
  doc.commit()
  const shallow = fresh()
  shallow.import(doc.export({ mode: 'shallow-snapshot', frontiers: doc.frontiers() }))
  expect(shallow.isShallow()).toBe(true)
  expect(resolveTextRange(shallow, keep)).toEqual({ from: 3, to: 5 })
  expect(resolveTextRange(shallow, gone)).toBeNull()
})
it('rejects invalid offsets, detached text and bad or unrelated cursor pairs', () => {
  const { doc, text } = example()
  for (const [a, b] of [
    [0, 2],
    [2, 3],
    [-1, 3],
    [0, 8],
    [1.5, 3],
    [0, NaN],
    [3, 3],
    [4, 3],
  ] as const)
    expect(captureTextRange(text, a, b)).toBeNull()
  expect(captureTextRange(new LoroText(), 0, 1)).toBeNull()
  const r = captureTextRange(text, 0, 7)!
  expect(resolveTextRange(fresh(), r)).toBeNull()
  expect(resolveTextRange(doc, { ...r, start: r.end, end: r.start })).toBeNull()
  expect(resolveTextRange(doc, { ...r, start: [0] })).toBeNull()
  const other = doc.getText('other')
  other.insert(0, 'a😀bc😀')
  doc.commit()
  expect(resolveTextRange(doc, { ...r, end: captureTextRange(other, 0, 7)!.end })).toBeNull()
})
