import { pushDismissable } from '@llui/interactions'
import { completionStatus } from '@codemirror/autocomplete'
import { searchPanelOpen } from '@codemirror/search'
import { basicSetup } from 'codemirror'
import { EditorView } from '@codemirror/view'
import { Annotation } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'
import { autocompletion, startCompletion, closeCompletion } from '@codemirror/autocomplete'
import { openSearchPanel, closeSearchPanel } from '@codemirror/search'
import { linter } from '@codemirror/lint'
import { editRange, type CodeEditorOptions } from './code-editor.js'

export function attachEditor(parent: HTMLElement, options: CodeEditorOptions, doc: string) {
  let release: (() => void) | undefined
  const external = Annotation.define<boolean>()
  const { token, completions, problems } = options
  const view = new EditorView({
    parent,
    doc,
    extensions: [
      basicSetup,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': options.label,
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
      }),
      EditorView.theme({
        '&': {
          fontSize: '0.875rem',
          border: '1px solid var(--border, #ddd)',
          borderRadius: '0.5rem',
          background: 'var(--background, white)',
          color: 'var(--foreground, #191919)',
        },
        '&.cm-focused': { outline: '2px solid var(--ring, #999)', outlineOffset: '2px' },
        '.cm-scroller': {
          fontFamily: 'ui-monospace, monospace',
          minHeight: '10rem',
          maxHeight: 'var(--code-editor-height, 22rem)',
          overflow: 'auto',
        },
        '.cm-content': { padding: '0.65rem 0' },
        '.cm-line': { paddingInline: '0.65rem' },
        '.cm-gutters': {
          background: 'var(--muted, #f5f5f5)',
          color: 'var(--muted-foreground, #666)',
          border: 'none',
        },
        '.cm-activeLine, .cm-activeLineGutter': {
          background: 'color-mix(in srgb, currentColor 5%, transparent)',
        },
      }),
      token
        ? StreamLanguage.define({
            token(stream) {
              const match = token(stream.string.slice(stream.pos))
              stream.pos += match?.length || 1
              return match?.style ?? null
            },
          })
        : [],
      completions
        ? autocompletion({
            override: [(ctx) => completions(ctx.state.doc.toString(), ctx.pos, ctx.explicit)],
          })
        : [],
      problems ? linter((v) => problems(v.state.doc.toString()), { delay: 250 }) : [],
      EditorView.domEventHandlers({
        keydown(e) {
          if (e.key !== 'Escape') e.stopPropagation()
          return false
        },
      }),
      EditorView.updateListener.of((update) => {
        const transient = completionStatus(update.state) || searchPanelOpen(update.state)
        if (transient && !release)
          release = pushDismissable({
            element: parent,
            disableOutside: true,
            onDismiss: () => {},
            onEscape: (event) =>
              parent.contains(event.target as Node) &&
              (closeCompletion(update.view) || closeSearchPanel(update.view)),
          })
        if (!transient && release) {
          release()
          release = undefined
        }
        if (update.docChanged && !update.transactions.some((t) => t.annotation(external)))
          options.onChange(update.state.doc.toString())
      }),
    ],
  })
  const tools = parent.ownerDocument.createElement('div')
  tools.dataset.part = 'actions'
  tools.style.cssText = 'display:flex;gap:0.5rem;flex-wrap:wrap;margin-block-start:0.5rem'
  const action = (name: string, title: string, run: (v: EditorView) => boolean) => {
    const button = tools.ownerDocument.createElement('button')
    button.className = 'btn btn-secondary btn-sm'
    button.type = 'button'
    button.textContent = name
    button.title = title
    button.onclick = () => {
      view.focus()
      run(view)
    }
    tools.append(button)
  }
  if (completions) action('Suggestions', 'Ctrl + Space', startCompletion)
  action('Find', 'Ctrl / ⌘ + F', openSearchPanel)
  parent.append(tools)
  return {
    replace(next: string) {
      const changes = editRange(view.state.doc.toString(), next)
      if (changes) view.dispatch({ changes, annotations: external.of(true) })
    },
    destroy() {
      release?.()
      view.destroy()
      tools.remove()
    },
  }
}
