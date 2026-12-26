import {
  button,
  component,
  div,
  each,
  input,
  island,
  label,
  onMount,
  span,
  text,
  type Mountable,
} from '@llui/dom'
import { icon, iconConfig } from './icon.js'

export interface IconPickerOptions {
  name: string
  value: string
  label?: string
  suggestions?: readonly string[]
  onChange?: (value: string) => void
}

/** Search any Iconify collection, optionally using a prefix such as mdi:coffee. */
export async function searchIcons(raw: string, signal?: AbortSignal): Promise<string[]> {
  const term = raw.trim()
  const scoped = /^([a-z0-9-]+):(.+)$/i.exec(term)
  const query = (scoped?.[2] ?? term).trim()
  if (!query) return []
  const params = new URLSearchParams({ query, limit: '64' })
  if (scoped?.[1]) params.set('prefix', scoped[1].toLowerCase())
  const res = await fetch(iconConfig.api + '/search?' + params, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (!res.ok) throw new Error('Icon search unavailable')
  const { icons } = (await res.json()) as { icons: unknown }
  if (!Array.isArray(icons)) throw new Error('Invalid icon results')
  const valid = icons.filter(
    (name): name is string => typeof name === 'string' && /^[a-z0-9-]+:[a-z0-9-]+$/.test(name),
  )
  return [...new Set(valid)].slice(0, 64)
}

type State = { value: string; query: string; results: string[]; message: string }
/** Searchable Iconify form control. Only search terms and glyph identifiers are sent to the configured API. */
export function iconPicker(opts: IconPickerOptions): Mountable {
  const initial = [...new Set([opts.value, ...(opts.suggestions ?? [])].filter(Boolean))]
  const caption = opts.label ?? 'Icon'
  return island({
    def: component<State, { type: 'patch'; patch: Partial<State> }>({
      name: 'IconPicker',
      init: () => ({ value: opts.value, query: '', results: initial, message: '' }),
      update: (s, m) => ({ ...s, ...m.patch }),
      view: ({ state, send }) => {
        const patch = (patch: Partial<State>) => send({ type: 'patch', patch })
        let timer: ReturnType<typeof setTimeout> | undefined
        let request: AbortController | undefined
        function cancel() {
          clearTimeout(timer)
          request?.abort()
        }
        function search(query: string) {
          cancel()
          if (!query.trim()) {
            patch({ query, results: initial, message: '' })
            return
          }
          patch({ query, results: [], message: 'Searching…' })
          const { signal } = (request = new AbortController())
          timer = setTimeout(() => {
            void searchIcons(query, signal)
              .then((results) => {
                if (!signal.aborted)
                  patch({ results, message: results.length ? '' : 'No icons found' })
              })
              .catch(() => {
                if (!signal.aborted)
                  patch({ message: 'Could not search icons. Check your connection.' })
              })
          }, 250)
        }
        return [
          onMount(() => cancel),
          div({ 'data-scope': 'icon-picker', 'data-part': 'root' }, [
            input({ type: 'hidden', name: opts.name, value: state.at('value') }),
            div({ 'data-part': 'selection' }, [
              span([text(caption)]),
              icon(state.at('value'), { width: 20, height: 20, 'aria-hidden': 'true' }),
              span([text(state.at('value'))]),
            ]),
            label([
              input({
                'data-scope': 'field',
                'data-part': 'control',
                type: 'search',
                placeholder: 'Search Iconify or enter a set:name',
                'aria-label': 'Search icons',
                value: state.at('query'),
                onInput: (e) => search((e.target as HTMLInputElement).value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') e.preventDefault()
                },
              }),
            ]),
            span({ role: 'status' }, [text(state.at('message'))]),
            div({ 'data-part': 'results', role: 'group', 'aria-label': caption }, [
              each(state.at('results'), {
                key: (v) => v,
                render: (item) => {
                  const name = item.peek()
                  return [
                    button(
                      {
                        type: 'button',
                        class: 'btn btn-ghost btn-icon btn-sm',
                        title: name,
                        'aria-label': name,
                        'aria-pressed': state.at('value').map((v) => String(v === name)),
                        onClick: () => {
                          patch({ value: name })
                          opts.onChange?.(name)
                        },
                      },
                      [icon(name, { width: 20, height: 20, 'aria-hidden': 'true' })],
                    ),
                  ]
                },
              }),
            ]),
          ]),
        ]
      },
    }),
  })
}
