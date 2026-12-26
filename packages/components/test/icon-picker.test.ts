import { afterEach, expect, it, vi } from 'vitest'
import { searchIcons } from '../src/icon-picker'
afterEach(() => vi.unstubAllGlobals())
it('searches all sets or scopes an icon identifier and filters invalid results', async () => {
  const request = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ icons: ['mdi:coffee', 'broken', 'mdi:coffee', 'lucide:coffee'] }),
  })
  vi.stubGlobal('fetch', request)
  expect(await searchIcons('coffee')).toEqual(['mdi:coffee', 'lucide:coffee'])
  expect(request.mock.calls[0]?.[0]).toContain('query=coffee')
  expect(request.mock.calls[0]?.[0]).not.toContain('prefix=')
  await searchIcons('mdi:coffee')
  expect(request.mock.calls[1]?.[0]).toContain('prefix=mdi')
})
it('leaves empty queries local and propagates failures', async () => {
  const request = vi.fn().mockResolvedValue({ ok: false })
  vi.stubGlobal('fetch', request)
  expect(await searchIcons('   ')).toEqual([])
  expect(request).not.toHaveBeenCalled()
  await expect(searchIcons('hat')).rejects.toThrow()
})
