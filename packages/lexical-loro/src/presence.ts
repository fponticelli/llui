import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  type ElementNode,
  type TextNode,
  type LexicalEditor,
} from 'lexical'
import type { ContainerID, LoroDoc } from 'loro-crdt'
import { isElementContainer, isTextContainer, orderedChildren } from './schema.js'
import { captureTextRange, resolveTextRange, type SerializedTextRange } from './range.js'

/** Relative focus, anchored to the previous Unicode scalar (next at start). */
export interface RelativeCaret {
  parent: ContainerID
  text: ContainerID | null
  range: SerializedTextRange | null
  after: boolean
}
interface Binding {
  doc: LoroDoc
  mapping: {
    containerId(key: string): ContainerID | undefined
    nodeKey(id: ContainerID): string | undefined
  }
}

// A LoroText spans adjacent plain text siblings even across format changes.
function runs(parent: ElementNode) {
  const result: TextNode[][] = []
  let run: TextNode[] | undefined
  for (const child of parent.getChildren()) {
    if ($isTextNode(child) && child.getType() === 'text') {
      if (!run) {
        run = []
        result.push(run)
      }
      run.push(child)
    } else {
      result.push([])
      run = undefined
    }
  }
  return result
}

/** Call inside an editor state read after the binding has mirrored the update. */
export function $captureCaret({ doc, mapping }: Binding): RelativeCaret | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return null
  const node = selection.focus.getNode()
  const element = $isElementNode(node) ? node : node.getParent()
  if (!element) return null
  const parent = mapping.containerId(element.getKey())
  if (!parent) return null
  if (element.isEmpty()) return { parent, text: null, range: null, after: false }
  const carrier = doc.getContainerById(parent)
  if (!isElementContainer(carrier)) return null
  const groups = runs(element)
  const index = groups.findIndex((group) => group.some((item) => item.is(node)))
  const text = orderedChildren(carrier)[index]?.container
  const group = groups[index]
  if (!group || !isTextContainer(text)) return null
  let offset = selection.focus.offset
  for (const item of group) {
    if (item.is(node)) break
    offset += item.getTextContentSize()
  }
  const value = text.toString()
  if (!value || value !== group.map((item) => item.getTextContent()).join('')) return null
  const after = offset > 0
  const from = after ? offset - (/[\uDC00-\uDFFF]/u.test(value.charAt(offset - 1)) ? 2 : 1) : 0
  const range = captureTextRange(text, from, after ? offset : value.codePointAt(0)! > 65535 ? 2 : 1)
  return range ? { parent, text: text.id, range, after } : null
}

/** Resolve against the current binding. Missing or deleted anchors stay hidden. */
export function $resolveCaret({ doc, mapping }: Binding, caret: RelativeCaret) {
  const key = mapping.nodeKey(caret.parent)
  const element = key ? $getNodeByKey(key) : null
  if (!key || !$isElementNode(element)) return null
  if (!caret.text || !caret.range) return element.isEmpty() ? { key, offset: 0 } : null
  const carrier = doc.getContainerById(caret.parent)
  if (!isElementContainer(carrier)) return null
  const entries = orderedChildren(carrier)
  const index = entries.findIndex((entry) => entry.container.id === caret.text)
  const text = entries[index]?.container
  if (!isTextContainer(text)) return null
  const pos = resolveTextRange(doc, caret.range, text.id)
  if (!pos) return null
  let offset = caret.after ? pos.to : pos.from
  for (const item of runs(element)[index] ?? []) {
    if (offset <= item.getTextContentSize()) return { key: item.getKey(), offset }
    offset -= item.getTextContentSize()
  }
  return null
}

export interface RemoteCaret {
  id: string
  name: string
  /** Optional hue in degrees to match a host roster. */
  hue?: number
  caret: RelativeCaret | null
}

/**
 * Attach after the binding. Transport owns identity, authorization and expiry.
 * Local changes emit only a relative focus. Peers render in an inert layer
 * outside the editable tree, never in the editor's selection or undo history.
 */
export function registerLoroPresence(
  editor: LexicalEditor,
  binding: Binding,
  publish: (caret: RelativeCaret | null) => void,
) {
  const root = editor.getRootElement()
  if (!root) throw Error('Presence requires a mounted editor')
  const document = root.ownerDocument
  const view = document.defaultView!
  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:10'
  document.body.append(layer)
  let peers: readonly RemoteCaret[] = []
  let frame = 0
  let disposed = false
  let previous = ''
  function paint() {
    frame = 0
    const visible = root!.getBoundingClientRect()
    const marks: HTMLElement[] = []
    editor.getEditorState().read(() => {
      for (const { id, name, caret, hue: customHue } of peers) {
        if (!caret) continue
        const point = $resolveCaret(binding, caret)
        if (!point) continue
        const element = editor.getElementByKey(point.key)
        if (!element) continue
        const range = document.createRange()
        const text = document.createTreeWalker(element, view.NodeFilter.SHOW_TEXT).nextNode()
        if (text && text.nodeType === 3 && point.offset <= (text.textContent?.length ?? 0)) {
          range.setStart(text, point.offset)
          range.collapse(true)
        } else if (!caret.text) range.selectNodeContents(element)
        else continue
        const rect =
          range.getClientRects()[0] ?? (!caret.text ? element.getBoundingClientRect() : undefined)
        if (
          !rect ||
          rect.bottom < visible.top ||
          rect.top > visible.bottom ||
          rect.left < visible.left - 1 ||
          rect.left > visible.right + 1
        )
          continue
        const marker = document.createElement('div')
        const label = document.createElement('span')
        const hue =
          customHue ?? Array.from(id).reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
        marker.dataset.lluiCaret = id
        marker.style.cssText = 'position:absolute;width:2px;background:currentColor'
        marker.style.color = 'oklch(48% 0.15 ' + hue + ')'
        marker.style.left = rect.left + 'px'
        marker.style.top = rect.top + 'px'
        marker.style.height = rect.height + 'px'
        label.style.cssText =
          'position:absolute;bottom:100%;left:0;color:white;font:500 11px/16px system-ui;padding:0 4px;border-radius:3px 3px 3px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:12rem'
        label.style.background = marker.style.color
        label.textContent = name
        marker.append(label)
        marks.push(marker)
      }
    })
    layer.replaceChildren(...marks)
  }
  function schedule() {
    if (!disposed && !frame) frame = view.requestAnimationFrame(paint)
  }
  function update() {
    const caret =
      document.activeElement === root
        ? editor.getEditorState().read(() => $captureCaret(binding))
        : null
    const key = JSON.stringify(caret)
    if (key !== previous) {
      previous = key
      publish(caret)
    }
    schedule()
  }
  const stop = editor.registerUpdateListener(update)
  root.addEventListener('focus', update)
  root.addEventListener('blur', update)
  view.addEventListener('scroll', schedule, true)
  view.addEventListener('resize', schedule)
  const observer = new view.ResizeObserver(schedule)
  observer.observe(root)
  update()
  return {
    setPeers(value: readonly RemoteCaret[]) {
      peers = value
      schedule()
    },
    dispose() {
      if (disposed) return
      disposed = true
      stop()
      observer.disconnect()
      root.removeEventListener('focus', update)
      root.removeEventListener('blur', update)
      view.removeEventListener('scroll', schedule, true)
      view.removeEventListener('resize', schedule)
      view.cancelAnimationFrame(frame)
      layer.remove()
      publish(null)
    },
  }
}
