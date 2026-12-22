import { it, expect } from 'vitest'
import { LoroDoc } from 'loro-crdt'
import {
  type ElementNode,
  createEditor,
  $createTextNode,
  $createParagraphNode,
  $getRoot,
  $isTextNode,
} from 'lexical'
import { loroCollab, $captureCaret, $resolveCaret } from '../src/index.js'

it('carries a caret across formatted text, a restart and a moved paragraph without sharing Lexical keys', () => {
  const doc = new LoroDoc()
  const editor = createEditor()
  const binding = loroCollab({
    doc,
    seed: () => {
      const first = $createParagraphNode().append(
        $createTextNode('A😀'),
        $createTextNode('beta').toggleFormat('bold'),
      )
      $getRoot().append(first, $createParagraphNode().append($createTextNode('Last')))
    },
  })
  const stop = binding.register(editor)
  editor.update(
    () => {
      const node = $getRoot().getFirstDescendant()
      if ($isTextNode(node)) node.select(3, 3)
    },
    { discrete: true },
  )
  const caret = editor.getEditorState().read(() => $captureCaret(binding))
  expect(caret).toBeTruthy()
  const replica = doc.fork()
  const peer = createEditor()
  const remote = loroCollab({ doc: replica, shouldBootstrap: false })
  const release = remote.register(peer)
  peer.update(
    () => {
      const first = $getRoot().getFirstChildOrThrow()
      const text = $getRoot().getFirstDescendant()
      if ($isTextNode(text)) text.spliceText(0, 0, 'New ')
      $getRoot().append(first)
    },
    { discrete: true },
  )
  peer.getEditorState().read(() => {
    const result = $resolveCaret(remote, caret!)
    expect(result).toEqual({
      key: $getRoot().getLastChildOrThrow<ElementNode>().getFirstChildOrThrow().getKey(),
      offset: 7,
    })
  })
  peer.update(
    () => {
      $getRoot().getLastChildOrThrow().remove()
    },
    { discrete: true },
  )
  expect(peer.getEditorState().read(() => $resolveCaret(remote, caret!))).toBeNull()
  release()
  stop()
  replica.free()
  doc.free()
})

it('hides a caret when the claimed text differs from its encoded anchor', () => {
  const doc = new LoroDoc()
  const editor = createEditor()
  const binding = loroCollab({
    doc,
    seed: () => {
      $getRoot().append(
        ...['first', 'second'].map((s) => $createParagraphNode().append($createTextNode(s))),
      )
    },
  })
  const stop = binding.register(editor)
  function start(last: boolean) {
    editor.update(
      () => {
        const node = last ? $getRoot().getLastDescendant() : $getRoot().getFirstDescendant()
        if ($isTextNode(node)) node.select(0, 0)
      },
      { discrete: true },
    )
    return editor.getEditorState().read(() => $captureCaret(binding))!
  }
  const first = start(false),
    second = start(true)
  editor.getEditorState().read(() => {
    expect($resolveCaret(binding, first)?.offset).toBe(0)
    expect($resolveCaret(binding, { ...first, range: second.range })).toBeNull()
  })
  stop()
  doc.free()
})
