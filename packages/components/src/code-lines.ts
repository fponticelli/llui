import { button, div, each, show, span, text, type Mountable, type ReadSignal } from '@llui/dom'

/** Map old lines to one-based positions after a contiguous edit. Zero means removed. */
export function lineMap(before: string, after: string): number[] {
  const a = before.split('\n'),
    b = after.split('\n')
  let start = 0,
    end = a.length,
    next = b.length
  while (start < end && start < next && a[start] === b[start]) start++
  while (end > start && next > start && a[end - 1] === b[next - 1]) {
    end--
    next--
  }
  return a.map((_, i) => (i < start ? i + 1 : i >= end ? i + 1 + next - end : i < next ? i + 1 : 0))
}
export function toggleLines(lines: readonly number[], line: number, anchor?: number): number[] {
  const values = new Set(lines)
  if (anchor === undefined && values.has(line)) values.delete(line)
  else
    for (let i = Math.min(line, anchor ?? line); i <= Math.max(line, anchor ?? line); i++)
      values.add(i)
  return [...values].sort((a, b) => a - b)
}
export function lineRanges(lines: readonly number[]): string {
  return highlightGroups(lines)
    .map((group) => group.label)
    .join(', ')
}
export function highlightGroups(
  lines: readonly number[],
): { start: number; end: number; label: string }[] {
  const ranges = []
  const ordered = [...new Set(lines)].sort((a, b) => a - b)
  for (let i = 0; i < ordered.length; i++) {
    const start = ordered[i]!
    while (i + 1 < ordered.length && ordered[i + 1] === ordered[i]! + 1) i++
    const end = ordered[i]!
    ranges.push({ start, end, label: start === end ? String(start) : start + '–' + end })
  }
  return ranges
}

export interface CodeGutter {
  id: string
  language: string
  caption: string
  top: number
  left: number
  width: number
  height: number
  numbered: boolean
  lines: {
    number: number
    top: number
    height: number
    highlight: boolean
    note: string
    collapsed: boolean
  }[]
}
export type CodeAction = 'language' | 'copy' | 'highlight' | 'note' | 'collapse'

/** Mount alongside the editable surface. All coordinates are relative to the same containing block. */
export function codeGutter(
  blocks: ReadSignal<readonly CodeGutter[]>,
  act: (id: string, action: CodeAction, line: number, extend: boolean) => void,
  icons: Record<'copy' | 'note', () => Mountable>,
): Mountable {
  return each(blocks, {
    key: (b) => b.id,
    render: (b) => {
      const action = (kind: CodeAction, number?: ReadSignal<number>) => (e: MouseEvent) =>
        act(b.at('id').peek(), kind, number?.peek() ?? 0, e.shiftKey)
      const btn = {
        type: 'button',
        class: 'btn btn-sm btn-ghost',
        onMouseDown: (e: MouseEvent) => e.preventDefault(),
      }
      return [
        div(
          {
            'data-scope': 'code-gutter',
            'data-block': b.at('id'),
            'data-numbered': b.map((v) => String(v.numbered)),
            style: b.map(
              (v) =>
                'top:' +
                v.top +
                'px;left:' +
                v.left +
                'px;width:' +
                v.width +
                'px;height:' +
                v.height +
                'px',
            ),
          },
          [
            div({ 'data-part': 'header' }, [
              button(
                { ...btn, 'aria-label': 'Change code language', onClick: action('language') },
                [text(b.at('language'))],
              ),
              button(
                { ...btn, title: 'Copy code', 'aria-label': 'Copy code', onClick: action('copy') },
                [icons.copy()],
              ),
            ]),
            each(b.at('lines'), {
              key: (row) => row.number,
              render: (row) => {
                const n = row.at('number')
                return [
                  div(
                    {
                      'data-part': 'line',
                      'data-line': n,
                      'data-highlighted': row.map((r) => String(r.highlight)),
                      style: row.map((r) => 'top:' + r.top + 'px;height:' + r.height + 'px'),
                    },
                    [
                      button(
                        {
                          ...btn,
                          'data-part': 'number',
                          title: n.map((i) => 'Highlight line ' + i),
                          'aria-label': n.map((i) => 'Highlight line ' + i),
                          'aria-pressed': row.map((r) => String(r.highlight)),
                          onClick: action('highlight', n),
                        },
                        [text(n.map(String))],
                      ),
                      button(
                        {
                          ...btn,
                          'data-part': 'annotate',
                          'data-active': row.map((r) => String(!!r.note)),
                          title: n.map((i) => 'Note on line ' + i),
                          'aria-label': n.map((i) => 'Note on line ' + i),
                          onClick: action('note', n),
                        },
                        [icons.note()],
                      ),
                      show(
                        row.map((r) => !!r.note),
                        () => [
                          button(
                            {
                              type: 'button',
                              'data-part': 'annotation',
                              'aria-label': row.map(
                                (r) =>
                                  (r.collapsed ? 'Expand' : 'Collapse') +
                                  ' note on line ' +
                                  r.number,
                              ),
                              'aria-expanded': row.map((r) => String(!r.collapsed)),
                              onClick: action('collapse', n),
                            },
                            [text(row.map((r) => (r.collapsed ? '▸ Note' : '▾ ' + r.note)))],
                          ),
                        ],
                      ),
                    ],
                  ),
                ]
              },
            }),
            span({ 'data-part': 'caption' }, [text(b.at('caption'))]),
          ],
        ),
      ]
    },
  })
}
