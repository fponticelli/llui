// Toolbar surface. `connectToolbar` returns a parts bag (the @llui/components
// idiom) driven reactively by the format signal; `toolbar` is a ready-made
// grouped toolbar Mountable for consumers who don't want to hand-render buttons.

import {
  button,
  div,
  component,
  island,
  span,
  text,
  tagSend,
  unsafeHtml,
  type Mountable,
  type Send,
  type ReadSignal,
} from '@llui/dom'
import { select, type SelectMsg } from '@llui/components/select'
import type { CommandItem } from '../plugins/types.js'
import type { CollabStatus, EditorMsg, FormatState } from '../state.js'

export interface ToolbarItemParts {
  type: 'button'
  'data-scope': 'md-toolbar'
  'data-part': 'item'
  'data-id': string
  'aria-label': string
  title: string
  'aria-pressed': ReadSignal<'true' | 'false'>
  'aria-disabled': ReadSignal<'true' | undefined>
  disabled: ReadSignal<boolean>
  'data-active': ReadSignal<'' | undefined>
  onClick: (e: MouseEvent) => void
}

export interface ToolbarParts {
  root: {
    role: 'toolbar'
    'aria-label': string
    'data-scope': 'md-toolbar'
    'data-part': 'root'
  }
  item: (id: string) => ToolbarItemParts
}

/** Build reactive toolbar parts from the format signal. Spread `item(id)` onto a
 * `<button>`; `aria-pressed` / `data-active` / `disabled` track the format. */
export function connectToolbar(
  format: ReadSignal<FormatState>,
  send: Send<EditorMsg>,
  items: readonly CommandItem[],
): ToolbarParts {
  const byId = new Map(items.map((i) => [i.id, i]))
  return {
    root: {
      role: 'toolbar',
      'aria-label': 'Formatting',
      'data-scope': 'md-toolbar',
      'data-part': 'root',
    },
    item: (id) => {
      const item = byId.get(id)
      const label = item?.label ?? id
      return {
        type: 'button',
        'data-scope': 'md-toolbar',
        'data-part': 'item',
        'data-id': id,
        'aria-label': label,
        title: label,
        'aria-pressed': format.map((f) => (item?.isActive?.(f) ? 'true' : 'false')),
        'aria-disabled': format.map((f) => (item?.isDisabled?.(f) ? 'true' : undefined)),
        disabled: format.map((f) => item?.isDisabled?.(f) ?? false),
        'data-active': format.map((f) => (item?.isActive?.(f) ? '' : undefined)),
        onClick: tagSend(send, ['runCommand'], () => send({ type: 'runCommand', id })),
      }
    },
  }
}

/** Inline SVG icon (monochrome, inherits `currentColor`) used where a glyph
 * reads poorly. A glyph string starting with `<svg` is rendered as markup. */
const LINK_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 1 0-5-5l-1 1"/><path d="M14.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 1 0 5 5l1-1"/></svg>'

const IMAGE_ICON =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/></svg>'

// Bundle toolbar paths so the controls also work in offline editors.
const strokeIcon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`

/** Compact glyphs so the default toolbar reads as a real toolbar without icon
 * assets. SVG strings render as icons; everything else as text. Override via
 * `ToolbarOptions.glyphs`. */
export const DEFAULT_GLYPHS: Readonly<Record<string, string>> = {
  bold: strokeIcon('M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z'),
  italic: strokeIcon('M11 4h8M5 20h8M15 4 9 20'),
  strikethrough: strokeIcon(
    'M18 7c-1-5-12-5-12 0 0 2 2 3 4 4M3 12h18M15 13c6 2 3 8-3 7-3 0-5-1-6-3',
  ),
  code: strokeIcon('m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16'),
  link: LINK_ICON,
  image: IMAGE_ICON,
  hr: '—',
  table: '▦',
  paragraph: '¶',
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
  quote: '❝',
  codeBlock: '{ }',
  bulletList: strokeIcon('M4 6h.5M4 12h.5M4 18h.5M9 6h12M9 12h12M9 18h12'),
  numberList: strokeIcon('M3 5l2-1v5M3 15c1-2 4-1 3 1l-3 4h4M10 7h11M10 17h11'),
  checkList: strokeIcon('m2 6 2 2 4-4m-6 12 2 2 4-4M11 7h10M11 17h10'),
  undo: strokeIcon('M4 5v6h6M4 11l5-4a7 7 0 1 1 4 13h-3'),
  redo: strokeIcon('M20 5v6h-6m6 0-5-4a7 7 0 1 0-4 13h3'),
}

const GROUP_ORDER = ['inline', 'block', 'list', 'insert', 'history']

function groupItems(items: readonly CommandItem[]): string[][] {
  const groups = new Map<string, string[]>()
  for (const item of items) {
    const key = item.group ?? 'other'
    const list = groups.get(key) ?? []
    list.push(item.id)
    groups.set(key, list)
  }
  const ordered: string[][] = []
  for (const key of GROUP_ORDER) {
    const list = groups.get(key)
    if (list) ordered.push(list)
  }
  for (const [key, list] of groups) {
    if (!GROUP_ORDER.includes(key)) ordered.push(list)
  }
  return ordered
}

export interface ToolbarOptions {
  format: ReadSignal<FormatState>
  send: Send<EditorMsg>
  items: readonly CommandItem[]
  /** Explicit grouped layout of ids; defaults to grouping by `item.group`. */
  groups?: readonly (readonly string[])[]
  /** Glyph overrides (id → text/emoji). Merged over {@link DEFAULT_GLYPHS}. */
  glyphs?: Readonly<Record<string, string>>
  /** Render the `block` group as an LLui dropdown instead of buttons
   * (default true). */
  blockSelect?: boolean
  /** Collaborative-session status. When supplied AND `enabled`, the toolbar
   * appends a presence indicator (connection dot + live peer count). */
  collab?: ReadSignal<CollabStatus>
  'aria-label'?: string
}

/** Connection/presence indicator for a collaborative session. */
function presenceIndicator(collab: ReadSignal<CollabStatus>): Mountable {
  const statusOf = (c: CollabStatus): string =>
    c.connected ? (c.synced ? 'synced' : 'connecting') : 'offline'
  return div({ 'data-scope': 'md-toolbar', 'data-part': 'presence' }, [
    span({
      'data-part': 'presence-status',
      'data-status': collab.map(statusOf),
      'aria-hidden': 'true',
      title: collab.map(statusOf),
    }),
    span(
      {
        'data-part': 'presence-peers',
        role: 'status',
        'aria-live': 'polite',
      },
      [text(collab.map((c) => (c.peers === 0 ? 'Only you' : `${c.peers + 1} editing`)))],
    ),
  ])
}

let blockPickerId = 0
function blockTypeSelect(
  format: ReadSignal<FormatState>,
  run: Send<EditorMsg>,
  items: readonly CommandItem[],
): Mountable {
  const active = format.map((f) => items.find((i) => i.isActive?.(f)) ?? items[0]!)
  return island({
    props: active.map((item) => item.id),
    onProps: (id: string): SelectMsg => ({ type: 'setValue', value: [id] }),
    def: component<ReturnType<typeof select.init>, SelectMsg, { type: 'choose'; id: string }>({
      name: 'MarkdownBlockPicker',
      init: () => select.init({ items: items.map((i) => i.id), value: [active.peek().id] }),
      update: (state, msg) => {
        const next = select.update(state, msg)[0]
        const id = next.value[0]
        return id && (msg.type === 'selectOption' || msg.type === 'selectHighlighted')
          ? [next, [{ type: 'choose', id }]]
          : next
      },
      onEffect: ({ id }) => run({ type: 'runCommand', id }),
      view: ({ state, send }) => {
        const parts = select.connect(state, send, { id: 'md-block-' + ++blockPickerId })
        return [
          button({ ...parts.trigger, type: 'button', 'aria-label': 'Block type' }, [
            text(
              state.map((s) => items.find((i) => i.id === s.value[0])?.label ?? items[0]!.label),
            ),
            span({ 'aria-hidden': 'true' }, [unsafeHtml(strokeIcon('m6 9 6 6 6-6'))]),
          ]),
          select.overlay({
            state,
            send,
            parts,
            content: () => [
              div(
                parts.content,
                items.map((i) => div(parts.item(i.id).item, [text(i.label)])),
              ),
            ],
          }),
        ]
      },
    }),
  })
}

/** A ready-made grouped toolbar. Items not surfaced to `'toolbar'` are dropped. */
export function toolbar(opts: ToolbarOptions): Mountable {
  const surfaceItems = opts.items.filter((i) => i.surfaces?.includes('toolbar') ?? true)
  const byId = new Map(surfaceItems.map((i) => [i.id, i]))
  const parts = connectToolbar(opts.format, opts.send, surfaceItems)
  const glyphs = { ...DEFAULT_GLYPHS, ...(opts.glyphs ?? {}) }

  const useBlockSelect = opts.blockSelect !== false && !opts.groups
  const blockItems = useBlockSelect ? surfaceItems.filter((i) => i.group === 'block') : []
  const buttonItems = useBlockSelect
    ? surfaceItems.filter((i) => i.group !== 'block')
    : surfaceItems
  const groups = opts.groups ?? groupItems(buttonItems)

  const children: Mountable[] = []
  if (blockItems.length > 0) {
    children.push(
      div({ 'data-scope': 'md-toolbar', 'data-part': 'group' }, [
        blockTypeSelect(opts.format, opts.send, blockItems),
      ]),
    )
  }
  for (const ids of groups) {
    const present = ids.filter((id) => byId.has(id))
    if (present.length === 0) continue
    children.push(
      div(
        { 'data-scope': 'md-toolbar', 'data-part': 'group' },
        present.map((id) => {
          const item = byId.get(id)!
          const glyph = glyphs[id] ?? item.label
          const glyphNode = glyph.trimStart().startsWith('<svg') ? unsafeHtml(glyph) : text(glyph)
          return button(
            {
              ...parts.item(id),
              class: 'btn btn-ghost btn-sm',
              onMouseDown: (e) => e.preventDefault(),
            },
            [span({ 'data-part': 'glyph', 'aria-hidden': 'true' }, [glyphNode])],
          )
        }),
      ),
    )
  }

  // Presence indicator (constant `enabled` after init, so a one-shot peek is safe).
  if (opts.collab && opts.collab.peek().enabled) {
    children.push(presenceIndicator(opts.collab))
  }

  return div(
    { ...parts.root, ...(opts['aria-label'] ? { 'aria-label': opts['aria-label'] } : {}) },
    children,
  )
}
