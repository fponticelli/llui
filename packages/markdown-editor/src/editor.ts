// `markdownEditor(config)` — the high-level component. Lexical owns the live
// document; this wires the foreign seam to the markdown transformer converters,
// surfaces the format state for the chrome, routes command intents back to the
// live editor through effects, and COMPOSES plugin UI extensions (each plugin's
// state slice + reducer + view + effects) into the single component.

import {
  $getRoot,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  FORMAT_TEXT_COMMAND,
  type EditorThemeClasses,
  type LexicalEditor,
} from 'lexical'
import {
  $convertFromMarkdownString,
  $convertToMarkdownString,
  registerMarkdownShortcuts,
} from '@lexical/markdown'
import {
  component,
  show,
  text,
  input,
  onMount,
  div,
  type Renderable,
  type ReadSignal,
  type Signal,
  type SignalComponentDef,
} from '@llui/dom'
// NB no `PROGRAMMATIC_TAG` here any more: this layer no longer writes markdown
// into the document at all. Every inbound value goes through the seam's
// `ForeignController`, which owns the tag along with the echo decision (#70).
import {
  lexicalForeign,
  registerDecoratorBridges,
  type DecoratorBridge,
  type ForeignRegister,
} from '@llui/lexical'
import { corePlugin } from './plugins/core.js'
import { linkPlugin } from './plugins/link.js'
import { registerMarkdownPaste } from './paste.js'
import { registerLinkSanitizer } from './security.js'
import { toolbar as renderToolbar } from './surfaces/toolbar.js'
import type { CommandItem, MarkdownPlugin } from './plugins/types.js'
import type { PluginUI } from './plugins/ui.js'
import { publishSurfaceOpen } from './plugins/surface-open.js'
import { buildTransformers } from './transformers/registry.js'
import { mergeTheme } from './theme.js'
import { computeFormatState } from './format.js'
import { makeOnEffect, type MountRefs } from './effects.js'
import {
  countWords,
  init,
  update,
  type EditorEffect,
  type EditorMsg,
  type EditorOutMsg,
  type EditorState,
  type FormatState,
} from './state.js'

export interface EditorConfig {
  /** Plugins composing the feature set; order defines transformer precedence.
   * Defaults to `[corePlugin(), linkPlugin()]` so the minimal editor has GFM + links. */
  plugins?: readonly MarkdownPlugin[]
  /** Initial markdown (uncontrolled seed). */
  defaultValue?: string
  /** Controlled: the consumer owns this signal; the editor follows it. */
  value?: ReadSignal<string>
  /** Debounced markdown-emission window (ms). Default 300. */
  changeDebounceMs?: number
  placeholder?: string
  readonly?: boolean
  /** Lexical theme class map. */
  theme?: EditorThemeClasses
  /** Editor namespace (instance isolation). */
  namespace?: string
  /** Outbound markdown (after debounce). */
  onChange?: (markdown: string) => void
  /** Outbound format surface (for chrome built outside this package). */
  onFormatChange?: (format: FormatState) => void
  /** Receives the live Lexical editor at mount (imperative access, collab hooks). */
  onReady?: (editor: LexicalEditor) => void
  /** Render the built-in toolbar above the editor. Default false (minimal). */
  toolbar?: boolean | 'full' | 'compact'
  /** Accessible name of the editable surface. */
  ariaLabel?: string
  /** Include the Markdown value in form submissions and follow form resets. */
  name?: string
  /** Maximum serialized Markdown length for a named form field. */
  maxLength?: number
  /** Convert plain-text Markdown to rich content on paste. Default true.
   * Pastes that carry `text/html` are always left to Lexical's HTML import,
   * regardless of this flag. Set false to paste Markdown as literal text. */
  pasteMarkdown?: boolean
  /** Enable collaborative editing. The editor hands you a markdown `seed` and
   * status sinks; return a binding (build it with `yjsCollab` from
   * `@llui/lexical-collab`, wiring your own provider). Mutually exclusive with
   * `value` — the shared CRDT document, not a markdown signal, owns the content.
   * `defaultValue` becomes the seed the bootstrapping peer writes. */
  collab?: CollabFactory
}

/** The two disposer-returning registration slots a collab binding may fill.
 * Both are wired at mount, in this order, after the editor's own registrations.
 * See {@link CollabBinding}, which requires at least one of them. */
export interface CollabBindingSlots {
  /**
   * Document sync / presence / anything that is NOT the undo stack.
   * `@llui/lexical-loro` splits its binding this way.
   *
   * Typed as `ForeignRegister`, so it rejects a binding branded as an undo owner
   * (`@llui/lexical-collab`'s) — that belongs in `externalUndo` below.
   */
  register?: ForeignRegister
  /**
   * A CRDT-aware undo owner. It is handed to `lexicalForeign({ externalUndo })`,
   * which forces the built-in `@lexical/history` stack off so the two can never
   * both be live — this is what gives collab mode real, peer-scoped undo.
   *
   * `@llui/lexical-collab` exposes its WHOLE binding here (its undo commands live
   * inside it) precisely so no caller can route it through `register` and keep
   * the local stack alive; `@llui/lexical-loro` sets it alongside a separate
   * `register`.
   */
  externalUndo?: (editor: LexicalEditor) => () => void
}

/** Disposer-returning binding the collab layer installs on the live editor.
 * `@llui/lexical-collab`'s `YjsCollab` and `@llui/lexical-loro`'s `LoroCollab`
 * both satisfy this structurally, so `@llui/markdown-editor` needs neither a Yjs
 * nor a Loro dependency of its own.
 *
 * At least one slot must be filled — a binding that fills neither registers
 * nothing at all, which the union below rejects at compile time. Either way the
 * built-in history stack is off in collab mode (the editor hard-codes it), so a
 * binding that owns no undo shows as "no undo" rather than fighting a local
 * stack. */
export type CollabBinding =
  | (CollabBindingSlots & { externalUndo: (editor: LexicalEditor) => () => void })
  | (CollabBindingSlots & { register: ForeignRegister })

/** Hooks the editor injects into the {@link CollabFactory}: a markdown `seed`
 * (run once by the bootstrapping peer to fill an empty shared doc from
 * `defaultValue`) plus status sinks the editor mirrors into `state.collab`.
 * Spread straight into `yjsCollab({ id, provider, user, ...hooks })`. */
export interface CollabHooks {
  seed: (editor: LexicalEditor) => void
  onStatus: (connected: boolean) => void
  onSync: (synced: boolean) => void
  onPeers: (count: number) => void
}

/** Builds the collab binding from the editor-supplied hooks. */
export type CollabFactory = (hooks: CollabHooks) => CollabBinding

/** Hooks the chrome layer (toolbar/menus) uses to compose around the editor. */
export interface EditorParts {
  /** The merged, surface-filtered command items. */
  items: readonly CommandItem[]
  /** Reactive format signal for `connect`-style toolbars. */
  format: ReadSignal<FormatState>
}

/** Default plugin set when the consumer supplies none. */
function defaultPlugins(): MarkdownPlugin[] {
  return [corePlugin(), linkPlugin()]
}

/** Swallow the underline text-format command. `registerRichText` wires Cmd+U to
 * FORMAT_TEXT 'underline', but the GFM markdown dialect this editor serializes
 * has no underline representation, so an applied underline would be silently
 * stripped on save. Intercepting at CRITICAL priority (ahead of rich-text) keeps
 * the WYSIWYG surface and the serialized dialect in lock-step: underline can be
 * neither applied nor lost. Returns a disposer. */
export function blockUnderlineFormat(editor: LexicalEditor): () => void {
  return editor.registerCommand(
    FORMAT_TEXT_COMMAND,
    (payload) => payload === 'underline',
    COMMAND_PRIORITY_CRITICAL,
  )
}

/** The per-mount `send` closure — the WeakMap key that ties a live editor to the
 * one mount it belongs to. */
type EditorSend = (msg: EditorMsg) => void

/**
 * Build the markdown editor component. Embed it with `mountApp(el, markdownEditor(...))`
 * or compose it inside a larger component.
 */
export function markdownEditor(
  config: EditorConfig = {},
): SignalComponentDef<EditorState, EditorMsg, EditorEffect> {
  const plugins = config.plugins && config.plugins.length > 0 ? config.plugins : defaultPlugins()
  const transformers = buildTransformers(plugins)

  const items: CommandItem[] = plugins.flatMap((p) => p.items ?? [])
  const itemsById = new Map(items.map((i) => [i.id, i]))
  // Share the merged item list with plugins that want it (e.g. the slash menu).
  for (const plugin of plugins) plugin.onItems?.(items)
  const decorators: DecoratorBridge[] = plugins.flatMap((p) => p.decorators ?? [])
  const pluginUIs: Array<{ name: string; ui: PluginUI }> = plugins
    .filter((p): p is MarkdownPlugin & { ui: PluginUI } => p.ui !== undefined)
    .map((p) => ({ name: p.name, ui: p.ui }))
  const pluginUIByName = new Map(pluginUIs.map((p) => [p.name, p.ui]))

  // Per-MOUNT live-editor context, keyed by the mount's stable `send` closure —
  // the SAME object the runtime hands to both `view` and `onEffect`. A single
  // definition can be mounted more than once (or re-mounted); each mount gets its
  // own editor reference here, so effects and plugin handlers dispatch to their
  // own editor and unmount clears only that mount's reference (no cross-wiring,
  // no leaked disposed editor). Entries are collected with their `send` key.
  const mountContexts = new WeakMap<EditorSend, MountRefs>()
  const contextFor = (send: EditorSend): MountRefs => {
    let ctx = mountContexts.get(send)
    if (!ctx) {
      ctx = { editor: null, controller: null }
      mountContexts.set(send, ctx)
    }
    return ctx
  }

  const baseOnEffect = makeOnEffect((api) => contextFor(api.send), itemsById, {
    // NB: consumer `onChange` is delivered DIRECTLY from the foreign onChange
    // wrapper (see `view` below), NOT through this effect path — the dispose-time
    // debounce flush runs after the TEA loop is disposed, and a `send` from a
    // disposed loop is dropped, so effect-routed delivery loses the final edit.
    onFormatChange: config.onFormatChange,
  })

  if (config.collab && config.value) {
    throw new Error(
      'markdownEditor: `collab` and `value` are mutually exclusive — in a collaborative ' +
        'session the shared CRDT document owns the content, not a markdown signal. ' +
        'Use `defaultValue` as the bootstrap seed instead.',
    )
  }

  const collabEnabled = !!config.collab
  const seedValue = config.value ? config.value.peek() : (config.defaultValue ?? '')

  // ── Composed TEA: core + plugin UI slices ──────────────────────────────────
  const composedInit = (): [EditorState, EditorEffect[]] => {
    const [core, effects] = init({
      value: seedValue,
      readonly: config.readonly ?? false,
      collab: collabEnabled,
    })
    const slices: Record<string, unknown> = {}
    for (const { name, ui } of pluginUIs) slices[name] = ui.init()
    return [{ ...core, plugins: slices }, effects]
  }

  const composedUpdate = (state: EditorState, msg: EditorMsg): [EditorState, EditorEffect[]] => {
    if (msg.type === 'plugin') {
      const ui = pluginUIByName.get(msg.name)
      if (!ui?.update) return [state, []]
      const result = ui.update(state.plugins[msg.name], msg.msg)
      const [slice, effects] = (Array.isArray(result) ? result : [result, []]) as [
        unknown,
        unknown[],
      ]
      return [
        { ...state, plugins: { ...state.plugins, [msg.name]: slice } },
        effects.map((effect) => ({ type: 'pluginEffect' as const, name: msg.name, effect })),
      ]
    }
    return update(state, msg)
  }

  const composedOnEffect = (
    effect: EditorEffect,
    api: { send: (msg: EditorMsg) => void; state: Signal<EditorState> },
  ): void => {
    if (effect.type === 'pluginEffect') {
      const mount = contextFor(api.send)
      const ui = pluginUIByName.get(effect.name)
      ui?.onEffect?.(effect.effect, {
        editor: () => mount.editor,
        send: (msg) => api.send({ type: 'plugin', name: effect.name, msg }),
        emit: (msg) => api.send(msg as EditorMsg),
      })
      return
    }
    baseOnEffect(effect, api)
  }

  const view = ({
    state,
    send,
  }: {
    state: Signal<EditorState>
    send: (msg: EditorMsg) => void
  }): Renderable => {
    // This mount's live-editor slot (keyed by this mount's `send`). `onReady`
    // fills it; effects/plugins read it through `contextFor(api.send)`.
    const mount = contextFor(send)

    // Each plugin UI's slice handle for THIS mount — the views bind to it below,
    // and every plugin declaring `isOpen` also publishes a live reader over it.
    // The reader is a PULL (`isOpen(slice.peek())`, answered when asked), which is
    // what lets a plugin's `register` half gate its COMMAND_PRIORITY_HIGH key
    // handlers on "my surface is up" instead of a cached proxy for it (#130).
    const uiSlices = pluginUIs.map(({ name, ui }) => ({
      name,
      ui,
      slice: state.at(`plugins.${name}`),
    }))
    const surfaceReaders = new Map<string, () => boolean>()
    for (const { name, ui, slice } of uiSlices) {
      const isOpen = ui.isOpen
      if (isOpen) surfaceReaders.set(name, () => isOpen(slice.peek()))
    }

    // Build the collab binding (once, at mount) from the consumer's factory,
    // injecting the markdown seed + status sinks that mirror into `state.collab`.
    const collabBinding: CollabBinding | null = config.collab
      ? config.collab({
          seed: () => {
            $convertFromMarkdownString(seedValue, transformers)
            $setSelection(null)
          },
          onStatus: (connected) => send({ type: 'collabStatus', connected }),
          onSync: (synced) => send({ type: 'collabSync', synced }),
          onPeers: (peers) => send({ type: 'collabPeers', peers }),
        })
      : null

    let pendingFieldEdit = false
    const host = lexicalForeign<EditorOutMsg>({
      namespace: config.namespace ?? 'llui-markdown',
      theme: mergeTheme(config.theme),
      plugins,
      // No read of its own: the seam runs `serialize` inside a read context at
      // every call site (that is its documented contract). A nested read would
      // re-target it at whatever `getEditorState()` returns instead of the state
      // the seam opened — the same string today, but it would quietly outvote the
      // seam's choice of state, which is the seam's to make.
      serialize: () => $convertToMarkdownString(transformers),
      deserialize: (_editor, value) => {
        $convertFromMarkdownString(value, transformers)
        $setSelection(null)
      },
      // In collab mode the shared CRDT owns the document: the local undo stack
      // and the boot-time seed are disabled — the binding supplies a scoped undo
      // manager and a sync-gated bootstrap instead. `history: false` here is
      // belt-and-braces: a binding filling `externalUndo` (both Yjs and Loro do)
      // already forces the built-in stack off at the seam. A binding that fills
      // only `register` shows as "no undo" rather than fighting a local stack.
      ...(collabBinding
        ? {
            history: false as const,
            seedMode: 'deferred' as const,
            ...(collabBinding.externalUndo ? { externalUndo: collabBinding.externalUndo } : {}),
          }
        : {}),
      defaultValue: collabBinding || config.value ? undefined : (config.defaultValue ?? ''),
      ...(config.value && !collabBinding ? { value: config.value } : {}),
      readonly: state.at('readonly'),
      ...(config.name
        ? { changeDebounceMs: 0 }
        : config.changeDebounceMs !== undefined
          ? { changeDebounceMs: config.changeDebounceMs }
          : {}),
      register: (editor) => {
        const disposers = [
          // Hand this mount's plugins the one gate their key handlers may claim
          // on. Published here rather than from `onReady` so attach and detach
          // are the same closure, and before any plugin's own `register` can
          // matter — no key can be pressed until the editor is on screen.
          publishSurfaceOpen(editor, surfaceReaders),
          // Keep the WYSIWYG surface and the serialized GFM dialect in lock-step:
          // underline (Cmd+U) has no markdown representation, so it is swallowed
          // rather than applied-then-silently-stripped on save.
          blockUnderlineFormat(editor),
          registerMarkdownShortcuts(editor, transformers),
          // Global scheme allowlist for links: the single backstop covering the
          // link dialog, pasted/imported markdown, and the typed `[x](url)`
          // shortcut. Image src is enforced in the image transformer.
          registerLinkSanitizer(editor),
        ]
        if (config.name && !config.value)
          disposers.push(
            editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
              if (dirtyElements.size || dirtyLeaves.size) pendingFieldEdit = true
            }),
          )
        if (config.pasteMarkdown !== false)
          disposers.push(registerMarkdownPaste(editor, transformers))
        if (decorators.length > 0) disposers.push(registerDecoratorBridges(editor, decorators))
        if (collabBinding?.register) disposers.push(collabBinding.register(editor))
        return () => {
          for (const dispose of disposers) dispose()
          // Release this mount's seam references so a disposed editor never leaks
          // and stale effects can't reach a torn-down editor.
          mount.editor = null
          mount.controller = null
        }
      },
      onReady: (editor, controller) => {
        mount.editor = editor
        mount.controller = controller
        const el = editor.getRootElement()
        el?.setAttribute('data-md-input', '')
        el?.setAttribute('role', 'textbox')
        el?.setAttribute('aria-multiline', 'true')
        if (config.ariaLabel) el?.setAttribute('aria-label', config.ariaLabel)
        if (config.placeholder) {
          editor.getRootElement()?.setAttribute('data-placeholder', config.placeholder)
        }
        config.onReady?.(editor)
      },
      onChange: (value) => {
        // Deliver to the consumer DIRECTLY, independent of the TEA loop: the
        // dispose-time debounce flush runs AFTER the component is disposed, and a
        // `send` from a disposed loop is dropped — so routing consumer delivery
        // through `send` would lose the last debounce window of typing on unmount.
        // No dedupe here: the seam only calls this when the serialized document
        // actually moved, so a second opinion could only ever be a wrong one.
        pendingFieldEdit = false
        config.onChange?.(value)
        // Mirror into TEA state (value/dirty) while the loop is alive; dropped
        // silently after dispose, which is fine — the consumer was already told.
        send({ type: 'markdownChanged', value })
      },
      onSelectionChange: (ctx) => {
        const format = computeFormatState(ctx.editor, ctx)
        const text = ctx.editor.getEditorState().read(() => $getRoot().getTextContent())
        // Toggle an empty marker so CSS can show the placeholder.
        ctx.editor.getRootElement()?.setAttribute('data-empty', text === '' ? 'true' : 'false')
        send({ type: 'formatChanged', format, wordCount: countWords(text), charCount: text.length })
      },
      emit: (msg) => send(msg),
    })

    // Plugin view contributions (overlays/panels) — each gets its own slice + send.
    const pluginViews: Renderable = uiSlices.flatMap(({ name, ui, slice }) => {
      if (!ui.view) return []
      const rendered = ui.view({
        state: slice,
        send: (msg) => send({ type: 'plugin', name, msg }),
        editor: () => mount.editor,
      })
      return Array.isArray(rendered) ? rendered : [rendered]
    })

    const fieldValue = config.value ?? state.at('value')
    const overLimit = fieldValue.map(
      (value) => config.maxLength !== undefined && value.length > config.maxLength,
    )
    const formControls = config.name
      ? [
          input({ type: 'hidden', name: config.name, value: fieldValue }),
          show(overLimit, () => [
            div({ role: 'alert' }, [
              text(
                'Use at most ' + config.maxLength + ' characters, including Markdown formatting.',
              ),
            ]),
          ]),
          onMount((root) => {
            const form = root.closest('form')
            const reset = () => {
              const value = config.value?.peek() ?? seedValue
              mount.controller?.applyValue(value)
              pendingFieldEdit = false
              send({ type: 'markdownChanged', value })
            }
            const validate = (event: Event) => {
              // A zero-delay change is still a timer. Drain pending Lexical
              // writes before the form handler reads or validates this field.
              mount.editor?.read(() => {
                if (!pendingFieldEdit) return
                const value = $convertToMarkdownString(transformers)
                pendingFieldEdit = false
                send({ type: 'markdownChanged', value })
              })
              if (!overLimit.peek()) return
              event.preventDefault()
              event.stopImmediatePropagation()
              mount.editor?.focus()
            }
            form?.addEventListener('submit', validate, true)
            form?.addEventListener('reset', reset)
            return () => {
              form?.removeEventListener('submit', validate, true)
              form?.removeEventListener('reset', reset)
            }
          }),
        ]
      : []
    if (!config.toolbar) return [host, ...formControls, ...pluginViews]
    const compact = config.toolbar === 'compact'
    const tools = renderToolbar({
      format: state.at('format'),
      send,
      items,
      collab: state.at('collab'),
      ...(compact
        ? {
            groups: [
              ['bold', 'italic', 'strikethrough', 'code', 'link'],
              ['bulletList', 'numberList'],
            ],
          }
        : {}),
    })
    const surface = div({ 'data-scope': 'md-editor', 'data-part': 'surface' }, [host])
    return [
      div(
        {
          'data-scope': 'md-editor',
          'data-part': 'root',
          'data-mode': compact ? 'compact' : 'full',
        },
        [...(compact ? [surface, tools] : [tools, surface]), ...formControls],
      ),
      ...pluginViews,
    ]
  }

  return component<EditorState, EditorMsg, EditorEffect>({
    name: 'MarkdownEditor',
    init: composedInit,
    update: composedUpdate,
    view,
    onEffect: composedOnEffect,
  })
}
