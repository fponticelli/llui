import {
  isSignalHandle,
  currentDoc,
  div,
  mountable,
  onMount,
  registerBinding,
  text,
  type ReadSignal,
  type Mountable,
} from '@llui/dom'
import type { CompletionResult } from '@codemirror/autocomplete'
import type { Diagnostic } from '@codemirror/lint'

export interface CodeEditorOptions {
  label: string
  value: ReadSignal<string>
  onChange: (value: string) => void
  token?: (rest: string) => { length: number; style: string } | undefined
  completions?: (value: string, position: number, explicit: boolean) => CompletionResult | null
  problems?: (value: string) => Diagnostic[]
}
export function editRange(before: string, after: string) {
  if (before === after) return null
  let from = 0,
    to = before.length,
    end = after.length
  while (from < to && from < end && before[from] === after[from]) from++
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to--
    end--
  }
  return { from, to, insert: after.slice(from, end) }
}
export function codeEditor(options: CodeEditorOptions): Mountable {
  let anchor: Comment
  let editor: ReturnType<typeof import('./code-editor-runtime.js').attachEditor> | undefined
  let value = options.value.peek()
  return div({ 'data-scope': 'code-editor' }, [
    div({ 'data-part': 'label' }, [text(options.label)]),
    div({ 'data-part': 'container' }, [
      mountable(() => {
        if (!isSignalHandle(options.value)) throw Error('Expected a source signal')
        registerBinding(options.value.deps, options.value.produce, (next) => {
          value = String(next)
          editor?.replace(value)
        })
        anchor = currentDoc().createComment('editor')
        return anchor
      }),
      onMount(() => {
        let live = true
        const host = anchor.parentElement!
        void import('./code-editor-runtime.js')
          .then(({ attachEditor }) => {
            if (live) editor = attachEditor(host, options, value)
          })
          .catch(() => {
            if (!live) return
            const input = host.ownerDocument.createElement('textarea')
            input.setAttribute('aria-label', options.label)
            input.value = value
            input.oninput = () => options.onChange(input.value)
            host.append(input)
            editor = {
              replace(next) {
                if (input.value !== next) input.value = next
              },
              destroy() {
                input.remove()
              },
            }
          })
        return () => {
          live = false
          editor?.destroy()
          editor = undefined
        }
      }),
    ]),
  ])
}
