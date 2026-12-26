import {
  button,
  component,
  div,
  img,
  island,
  label,
  onMount,
  show,
  text,
  textarea,
  type Mountable,
  type ReadSignal,
} from '@llui/dom'
type State = { source: string; revision: number; url: string; error: string }
type Msg =
  | { type: 'edit'; source: string }
  | { type: 'result'; revision: number; url: string; error?: string }
export const previewState = {
  init: (source: string): State => ({ source, revision: 0, url: '', error: '' }),
  update(s: State, m: Msg): State {
    if (m.type === 'edit') return { ...previewState.init(m.source), revision: s.revision + 1 }
    return m.revision === s.revision ? { ...s, url: m.url, error: m.error ?? '' } : s
  },
}
export interface SourcePreviewOptions {
  label: string
  source: string
  editor?: (source: ReadSignal<string>, edit: (source: string) => void) => Mountable
  templates?: readonly { name: string; source: string }[]
  render: (source: string, signal: AbortSignal) => Promise<string>
  onChange: (source: string, url: string) => void
}
/** Edit source with cancellable image previews. An empty URL invalidates the previous result. */
export function sourcePreview(opts: SourcePreviewOptions): Mountable {
  return island({
    def: component<State, Msg>({
      name: 'SourcePreview',
      init: () => previewState.init(opts.source),
      update: previewState.update,
      view: ({ state, send }) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        let controller: AbortController | undefined
        function cancel() {
          clearTimeout(timer)
          controller?.abort()
        }
        function schedule(source: string, revision: number) {
          cancel()
          opts.onChange(source, '')
          const { signal } = (controller = new AbortController())
          timer = setTimeout(() => {
            void opts.render(source, signal).then(
              (url) => {
                if (signal.aborted) return
                send({ type: 'result', revision, url })
                opts.onChange(source, url)
              },
              (e: unknown) => {
                if (!signal.aborted)
                  send({
                    type: 'result',
                    revision,
                    url: '',
                    error: e instanceof Error ? e.message : 'Preview unavailable',
                  })
              },
            )
          }, 180)
        }
        function edit(source: string) {
          const revision = state.peek().revision + 1
          send({ type: 'edit', source })
          schedule(source, revision)
        }
        return [
          onMount(() => {
            schedule(opts.source, 0)
            return cancel
          }),
          div({ 'data-scope': 'source-preview' }, [
            ...(opts.templates?.length
              ? [
                  div(
                    { 'data-part': 'templates' },
                    opts.templates.map((t) =>
                      button(
                        {
                          type: 'button',
                          class: 'btn btn-outline btn-sm',
                          'aria-pressed': state.at('source').map((source) => source === t.source),
                          onClick: () => edit(t.source),
                        },
                        [text(t.name)],
                      ),
                    ),
                  ),
                ]
              : []),
            opts.editor?.(state.at('source'), edit) ??
              label([
                text(opts.label),
                textarea({
                  'data-scope': 'field',
                  'data-part': 'control',
                  value: state.at('source'),
                  onInput: (e) => edit((e.currentTarget as HTMLTextAreaElement).value),
                }),
              ]),
            div({ 'data-part': 'preview', 'aria-live': 'polite' }, [
              show(state.at('url').map(Boolean), () => [
                img({ src: state.at('url'), alt: opts.label + ' preview' }),
              ]),
              show(state.at('error').map(Boolean), () => [
                div({ role: 'alert' }, [text(state.at('error'))]),
              ]),
              show(
                state.map((s) => !s.url && !s.error),
                () => [text('Rendering…')],
              ),
            ]),
          ]),
        ]
      },
    }),
  })
}
