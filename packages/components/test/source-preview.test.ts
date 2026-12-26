import { expect, it } from 'vitest'
import { previewState } from '../src/source-preview'
it('invalidates the previous preview immediately and ignores late results', () => {
  const first = previewState.init('A')
  const next = previewState.update(first, { type: 'edit', source: 'B' })
  expect(previewState.update(next, { type: 'result', revision: 0, url: 'old' })).toBe(next)
  const valid = previewState.update(next, { type: 'result', revision: 1, url: 'ok' })
  expect(valid.url).toBe('ok')
  expect(previewState.update(valid, { type: 'edit', source: 'A' }).url).toBe('')
})
it('clears a validation failure on the next edit', () => {
  const invalid = previewState.update(previewState.init('a'), {
    type: 'result',
    revision: 0,
    error: 'invalid',
    url: '',
  })
  expect(previewState.update(invalid, { type: 'edit', source: 'b' }).error).toBe('')
})
