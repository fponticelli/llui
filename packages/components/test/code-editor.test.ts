import { test, expect } from 'vitest'
import { editRange } from '../src/code-editor.js'
test('source changes preserve the unchanged prefix and suffix, and ignore editor echoes', () => {
  expect(editRange('graph LR\nA', 'graph TD\nA')).toEqual({ from: 6, to: 8, insert: 'TD' })
  expect(editRange('same', 'same')).toBeNull()
  expect(editRange('a', 'abc')).toEqual({ from: 1, to: 1, insert: 'bc' })
})
