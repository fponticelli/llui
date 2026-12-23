import { it, expect } from 'vitest'
import { lineMap, toggleLines, lineRanges, highlightGroups } from '../src/code-lines.js'
it('tracks original lines through insertion, deletion and indentation', () => {
  expect(lineMap('a\nb\nc', 'a\nx\nb\nc')).toEqual([1, 3, 4])
  expect(lineMap('a\nb\nc', 'a\nc')).toEqual([1, 0, 2])
  expect(lineMap('a\nb\nc', '  a\n  b\nc')).toEqual([1, 2, 3])
  expect(lineMap('let n = 2', '\nlet n = 2')).toEqual([2])
})
it('selects inclusive ranges in either direction and summarizes runs', () => {
  expect(toggleLines([5], 2, 5)).toEqual([2, 3, 4, 5])
  expect(toggleLines([1, 2, 3], 2)).toEqual([1, 3])
  expect(lineRanges([6, 3, 1, 2, 8, 9])).toBe('1–3, 6, 8–9')
})

import { codeGutter, type CodeGutter } from '../src/code-lines.js'
import { component, mountApp, span } from '@llui/dom'
it('renders the line number and dispatches a shift-click with the block identity', () => {
  const host = document.createElement('div')
  const actions: unknown[] = []
  const example: CodeGutter = {
    id: 'abc',
    language: 'JS',
    caption: '',
    top: 0,
    left: 0,
    height: 90,
    width: 500,
    numbered: true,
    lines: [
      { number: 1, top: 38, height: 24, highlight: false, note: 'Example', collapsed: false },
    ],
  }
  const app = mountApp(
    host,
    component<{ blocks: CodeGutter[] }, never>({
      name: 'Listing',
      init: () => ({ blocks: [example] }),
      update: (s) => s,
      view: ({ state }) => [
        codeGutter(state.at('blocks'), (...args) => actions.push(args), {
          copy: () => span([]),
          note: () => span([]),
        }),
      ],
    }),
  )
  try {
    const number = host.querySelector('[data-part=number]')!
    expect(number.textContent).toBe('1')
    number.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(actions).toEqual([['abc', 'highlight', 1, true]])
    expect(host.querySelector('[data-part=annotation]')?.textContent).toContain('Example')
  } finally {
    app.dispose()
  }
})
it('exposes numeric bounds for jumping to and removing a run', () => {
  expect(highlightGroups([4, 2, 4, 3, 8])).toEqual([
    { start: 2, end: 4, label: '2–4' },
    { start: 8, end: 8, label: '8' },
  ])
})
