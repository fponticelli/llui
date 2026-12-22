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

type Identity = { peer: string; counter: number }
interface MoveSpan {
  source: Identity
  target: Identity
  length: number
}
/** Compact operation identities for a host-verified transfer of unchanged text. */
export interface TextMove {
  readonly source: string
  readonly target: string
  readonly spans: readonly MoveSpan[]
}

function identity(text: LoroText, index: number) {
  const cursor = cursorAt(text, index)
  try {
    return cursor?.pos()
  } finally {
    cursor?.free()
  }
}
/** Offsets and length are UTF-16. Use the source before the move and the target after it.
 * Call only for a known move, never to infer one from a matching substring. */
export function captureTextMove(
  source: LoroText,
  from: number,
  target: LoroText,
  to: number,
  length: number,
): TextMove | null {
  if (
    ![from, to, length].every(Number.isSafeInteger) ||
    from < 0 ||
    to < 0 ||
    length < 1 ||
    !source.isAttached() ||
    !target.isAttached() ||
    source.isDeleted() ||
    target.isDeleted() ||
    source.id === target.id ||
    from + length > source.length ||
    to + length > target.length
  )
    return null
  const value = source.toString().slice(from, from + length)
  if (value !== target.toString().slice(to, to + length)) return null
  const spans: MoveSpan[] = []
  let offset = 0
  for (const char of value) {
    if (char.length === 1 && /[\uD800-\uDFFF]/.test(char)) return null
    const a = identity(source, from + offset),
      b = identity(target, to + offset)
    if (!a || !b) return null
    const span = spans.at(-1)
    if (
      span &&
      span.source.peer === a.peer &&
      span.target.peer === b.peer &&
      span.source.counter + span.length === a.counter &&
      span.target.counter + span.length === b.counter
    )
      span.length++
    else spans.push({ source: a, target: b, length: 1 })
    offset += char.length
  }
  return { source: source.id, target: target.id, spans }
}
function translate(id: Identity, move: TextMove): Identity | null {
  for (const span of move.spans) {
    const offset = id.counter - span.source.counter
    if (span.source.peer === id.peer && offset >= 0 && offset < span.length)
      return { peer: span.target.peer, counter: span.target.counter + offset }
  }
  return null
}
/** Follow a unique chain of explicit text moves. The host supplies only current,
 * visible carriers. Missing endpoints, divergent moves and cycles fail closed. */
export function resolveMovedTextRange(
  range: SerializedTextRange,
  moves: readonly TextMove[],
  visible: readonly LoroText[],
) {
  if (range?.version !== 1 || !moves.length) return null
  const start = decode(range.start),
    end = decode(range.end)
  try {
    if (
      !start ||
      !end ||
      start.side() !== 0 ||
      end.side() !== 0 ||
      start.containerId() !== end.containerId()
    )
      return null
    let container: string = start.containerId()
    const head = start.pos(),
      tail = end.pos()
    if (!head || !tail) return null
    let first: Identity = head,
      last: Identity = tail
    const seen = new Set<TextMove>()
    while (true) {
      let match: { move: TextMove; a: Identity; b: Identity } | undefined
      for (const move of moves) {
        if (move.source !== container) continue
        const a = translate(first, move),
          b = translate(last, move)
        if (!a && !b) continue
        if (!a || !b || match || seen.has(move)) return null
        match = { move, a, b }
      }
      if (!match) break
      seen.add(match.move)
      first = match.a
      last = match.b
      container = match.move.target
    }
    if (!seen.size) return null
    const text = visible.find((t) => t.id === container)
    if (!text || text.isDeleted()) return null
    let offset = 0,
      from = -1
    for (const char of text.toString()) {
      const id = identity(text, offset)
      if (id?.peer === first.peer && id.counter === first.counter) from = offset
      offset += char.length
      if (id?.peer === last.peer && id.counter === last.counter)
        return from < 0 ? null : { container: text.id, from, to: offset }
    }
    return null
  } finally {
    start?.free()
    end?.free()
  }
}
