import { createHeadlessEditor } from '@lexical/headless'
import { $createQuoteNode, QuoteNode } from '@lexical/rich-text'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getState,
  $isElementNode,
  $isTextNode,
  $setState,
  createState,
  UNDO_COMMAND,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical'
import { LoroDoc } from 'loro-crdt'
import { expect, it } from 'vitest'

import { loroCollab } from '../src/index.js'
import { expectConverged, Network } from './network.js'

const id = createState('id', { parse: (value) => (typeof value === 'string' ? value : '') })

function project(editor: LexicalEditor) {
  return editor.getEditorState().read(() => {
    function visit(node: LexicalNode): unknown {
      if ($isTextNode(node)) return node.getTextContent()
      if (!$isElementNode(node)) throw Error('Unexpected node')
      return [$getState(node, id), node.getType(), ...node.getChildren().map(visit)]
    }
    return $getRoot().getChildren().map(visit)
  })
}

function readCheckpoint(doc: LoroDoc) {
  const editor = createHeadlessEditor({
    nodes: [QuoteNode],
    onError(error) {
      throw error
    },
  })
  const stop = loroCollab({ doc, shouldBootstrap: false }).register(editor)
  try {
    return project(editor)
  } finally {
    stop()
  }
}

for (const action of ['reparent', 'delete', 'undo creation'] as const) {
  it(`can recover the author's version from a full checkpoint after ${action}`, () => {
    const net = new Network({
      names: ['a', 'b', 'c'],
      bind(editor, doc) {
        const collab = loroCollab({ doc, shouldBootstrap: false, undo: { mergeInterval: 0 } })
        const sync = collab.register(editor)
        const undo = collab.externalUndo(editor)
        return {
          dispose() {
            undo()
            sync()
          },
        }
      },
    })
    const { a, b } = net
    const writer = net.peer('c')
    try {
      b.editor.update(
        () => {
          $getRoot().append($setState($createQuoteNode(), id, 'q').append($createTextNode('keep')))
        },
        { discrete: true },
      )
      net.settle()
      a.editor.update(
        () => {
          $getRoot().append(
            $setState($createParagraphNode(), id, 'p').append($createTextNode('original')),
          )
        },
        { discrete: true },
      )
      net.settle()
      net.disconnect('c')
      writer.editor.update(
        () => {
          const text = $getRoot().getLastDescendant()
          if (!$isTextNode(text)) throw Error('Missing text')
          text.spliceText(0, 0, 'late ')
        },
        { discrete: true },
      )
      const version = writer.doc.frontiers()
      const quote = ['q', 'quote', 'keep']
      const edited = [quote, ['p', 'paragraph', 'late original']]
      expect(project(writer.editor)).toEqual(edited)
      if (action === 'undo creation') {
        // The creator has seen the remote edit before undoing the enclosing block.
        net.settle()
        expect(project(a.editor)).toEqual(edited)
        a.editor.dispatchCommand(UNDO_COMMAND, undefined)
      } else {
        a.editor.update(
          () => {
            const block = $getRoot().getLastChild()
            const target = $getRoot().getFirstChild()
            if (!block || !$isElementNode(target)) throw Error('Missing fixture')
            if (action === 'delete') block.remove()
            else target.append(block)
          },
          { discrete: true },
        )
      }
      net.reconnect('c')
      net.settle()
      expectConverged(net)
      const live = action === 'reparent' ? [[...quote, ['p', 'paragraph', 'original']]] : [quote]
      for (const peer of net.peers) expect(project(peer.editor)).toEqual(live)

      const restored = new LoroDoc()
      try {
        restored.import(b.doc.export({ mode: 'snapshot' }))
        expect(readCheckpoint(restored)).toEqual(live)
        // The carrier is gone or was recreated, even though the application
        // ID survived a move. A full snapshot plus the author's saved frontier
        // still identifies the exact old tree. Inspect a fork so that the live
        // document remains editable. This requires retaining the history.
        const fork = restored.forkAt(version)
        try {
          expect(readCheckpoint(fork)).toEqual(edited)
        } finally {
          fork.free()
        }
        expect(readCheckpoint(restored)).toEqual(live)
      } finally {
        restored.free()
      }
    } finally {
      net.dispose()
    }
  })
}
