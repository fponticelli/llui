import { Cursor, type LoroDoc, LoroText } from 'loro-crdt'

/** JSON-safe cursor bytes bound to the first and last selected characters. */
export interface SerializedTextRange {
  readonly version: 1
  readonly start: readonly number[]
  readonly end: readonly number[]
}

// In 1.13 a supplementary character at a run boundary may expose a cursor
// only at its second UTF-16 unit. Never probe outside the same scalar.
function cursorAt(text: LoroText, offset: number) {
  return (
    text.getCursor(offset, 0) ??
    (text.charAt(offset).length === 2 ? text.getCursor(offset + 1, 0) : undefined)
  )
}

function encodeAt(text: LoroText, offset: number) {
  const cursor = cursorAt(text, offset)
  if (!cursor) return null
  try {
    return cursor.pos() ? Array.from(cursor.encode()) : null
  } finally {
    cursor.free()
  }
}

/**
 * Capture a nonempty UTF-16 interval [from, to) in one attached LoroText.
 * Pin both ends inside the selection so insertions at either edge stay outside.
 * Returns null for invalid offsets, including boundaries inside surrogate pairs.
 */
export function captureTextRange(
  text: LoroText,
  from: number,
  to: number,
): SerializedTextRange | null {
  if (
    !text.isAttached() ||
    text.isDeleted() ||
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= to ||
    to > text.length
  )
    return null
  const value = text.toString()
  const low = (i: number) => value.charCodeAt(i) >= 0xdc00 && value.charCodeAt(i) <= 0xdfff
  if (low(from) || low(to)) return null
  const start = encodeAt(text, from)
  const end = encodeAt(text, to - (low(to - 1) ? 2 : 1))
  return start && end ? { version: 1, start, end } : null
}

function decode(bytes: readonly number[]) {
  if (
    !Array.isArray(bytes) ||
    !bytes.length ||
    !bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  )
    return null
  try {
    return Cursor.decode(Uint8Array.from(bytes))
  } catch {
    return null
  }
}

function locate(doc: LoroDoc, text: LoroText, cursor: Cursor): number | null {
  const id = cursor.pos()
  if (!id || cursor.side() !== 0) return null
  const matches = (index: number) => {
    const current = cursorAt(text, index)
    try {
      const pos = current?.pos()
      return pos?.peer === id.peer && pos.counter === id.counter
    } finally {
      current?.free()
    }
  }
  // Loro 1.13 can trap on getCursorPos after a deletion is pruned.
  // Compare visible identities directly without consulting truncated history.
  if (doc.isShallow()) {
    let offset = 0
    for (const char of text.toString()) {
      if (matches(offset)) return offset
      offset += char.length
    }
    return null
  }
  const version = doc.version()
  try {
    if (id.counter < 0 || id.counter >= (version.get(id.peer) ?? 0)) return null
  } finally {
    version.free()
  }
  const result = doc.getCursorPos(cursor)
  if (!result) return null
  if (result.update) {
    result.update.free()
    return null
  }
  return result.offset < text.length && matches(result.offset) ? result.offset : null
}

/**
 * Resolve a captured interval in a synchronized document. Missing, deleted or
 * reversed endpoints return null. Interior changes remain inside the range.
 * Hosts should verify the current contents before applying any replacement.
 */
export function resolveTextRange(
  doc: LoroDoc,
  range: SerializedTextRange,
  expectedContainer?: LoroText['id'],
): { from: number; to: number } | null {
  if (range?.version !== 1) return null
  const start = decode(range.start)
  if (!start) return null
  const end = decode(range.end)
  try {
    if (!end || start.containerId() !== end.containerId()) return null
    if (expectedContainer !== undefined && start.containerId() !== expectedContainer) return null
    const text = doc.getContainerById(start.containerId())
    if (!(text instanceof LoroText) || text.isDeleted()) return null
    const from = locate(doc, text, start)
    const last = locate(doc, text, end)
    if (from === null || last === null || last < from) return null
    return { from, to: last + text.charAt(last).length }
  } finally {
    start.free()
    end?.free()
  }
}
