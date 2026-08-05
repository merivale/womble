// `define()` — the one call a consumer makes, and the only place a definition
// is checked. It writes the registry synchronously, which is all the server
// needs, and defers `customElements.define` by exactly one microtask, so every
// definition made in one tick registers together and nothing hydrates until the
// whole batch has.

import { collectDeferred } from "./context.ts";
import { elementFor } from "./element.ts";
import { report, reportWith } from "./log.ts";
import { type Entry, type PreparedAction, setEntry } from "./registry.ts";
import { checkSchema } from "./types.ts";
import type {
  ActionsOn,
  Definition,
  LibraryMember,
  Schema,
} from "./contract.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

/**
 * Declares a component apart from its `define()` call, keeping its own type.
 *
 * Identity at runtime — it returns what it is given. It exists so the checker
 * can infer a definition's schema and actions at the point they are written,
 * which a bare object literal assigned to a variable would widen away.
 */
export const definition = <
  S extends Schema,
  T extends string,
  A extends ActionsOn<S, T>,
>(
  value: Definition<S, A, T>,
): Definition<S, A, T> => value;

// The one name Womble does not choose. A tag the platform will not take is
// never an island on either substrate — but only the browser, where the
// registration is actually refused, can say why.
const VALID_TAG = /^[a-z][.0-9_a-z]*-[-.0-9_a-z]*$/;

export const define = <
  S extends Schema,
  T extends string,
  A extends ActionsOn<S, T>,
>(
  tag: string,
  source: Definition<S, A, T>,
): Promise<void> => {
  const entry = prepare(tag.toLowerCase(), source as Any);
  if (VALID_TAG.test(entry.tag)) setEntry(entry);
  if (typeof customElements === "undefined") return Promise.resolve();
  return schedule(entry);
};

// ------------------------------------------------------------------ names
//
// A declared name becomes a property or a method on the element, and the
// element is an `HTMLElement` — so a field called `title` or an action called
// `remove` would shadow something the platform already put there. Rather than
// refuse the definition, the colliding name simply gets no accessor and is
// reported: the attribute still travels, `render` still receives the field, and
// only `element.<name>` is unavailable. Degrading beats refusing, because the
// name is often in markup the author does not control.
//
// The lists are explicit and checked unconditionally so that a server and a
// browser give the same answer for every name they cover. A browser can also be
// asked directly, which only ever adds to that — catching a name this
// particular engine has and the lists do not.

// The platform's own members come first: a component that shadowed one would be
// a custom element that no longer behaves like an element. Written out rather
// than read off a prototype, so the server gives the same answer as the browser.
const DOM_MEMBERS = new Set(
  (
    "addEventListener after animate append appendChild attachInternals " +
    "attachShadow attributes autocapitalize autofocus baseURI before blur " +
    "childElementCount childNodes children classList className click " +
    "clientHeight clientLeft clientTop clientWidth cloneNode closest " +
    "compareDocumentPosition contains contentEditable dataset dir " +
    "dispatchEvent draggable enterKeyHint firstChild firstElementChild " +
    "focus getAnimations getAttribute getAttributeNames getAttributeNode " +
    "getBoundingClientRect getClientRects getElementsByClassName " +
    "getElementsByTagName getRootNode hasAttribute hasAttributeNode " +
    "hasAttributes hasChildNodes hasPointerCapture hidden hidePopover id " +
    "inert innerHTML innerText inputMode insertAdjacentElement " +
    "insertAdjacentHTML insertAdjacentText insertBefore isConnected " +
    "isContentEditable isDefaultNamespace isEqualNode isSameNode lang " +
    "lastChild lastElementChild localName lookupNamespaceURI lookupPrefix " +
    "matches moveBefore namespaceURI nextElementSibling nextSibling " +
    "nodeName nodeType nodeValue nonce normalize offsetHeight offsetLeft " +
    "offsetParent offsetTop offsetWidth outerHTML outerText ownerDocument " +
    "parentElement parentNode part popover prefix prepend " +
    "previousElementSibling previousSibling querySelector " +
    "querySelectorAll releasePointerCapture remove removeAttribute " +
    "removeAttributeNode removeChild removeEventListener replaceChild " +
    "replaceChildren replaceWith requestFullscreen role scroll scrollBy " +
    "scrollHeight scrollIntoView scrollLeft scrollTop scrollTo " +
    "scrollWidth setAttribute setAttributeNode setPointerCapture " +
    "shadowRoot showPopover slot spellcheck style tabIndex tagName " +
    "textContent title toggleAttribute togglePopover translate"
  ).split(" "),
);

// Checked against the union `contract.ts` leaves off the element type it
// computes, so a name added here without being added there is an error rather
// than a type quietly claiming a member the runtime skips.
const LIBRARY_MEMBERS = new Set<string>([
  "adoptedCallback",
  "attributeChangedCallback",
  "bindEvents",
  "connectedCallback",
  "disconnectedCallback",
  "observedAttributes",
] satisfies LibraryMember[]);

// An action named after one of these runs, and stays silent: an announcement
// would be indistinguishable from the platform's own event.
const NATIVE_EVENTS = new Set(
  (
    "abort afterprint animationend animationiteration animationstart " +
    "auxclick beforeinput beforeprint beforetoggle beforeunload blur " +
    "cancel canplay canplaythrough change click close contextmenu copy " +
    "cuechange cut dblclick drag dragend dragenter dragleave dragover " +
    "dragstart drop durationchange emptied ended error focus focusin " +
    "focusout formdata hashchange input invalid keydown keypress keyup " +
    "load loadeddata loadedmetadata loadstart message mousedown " +
    "mouseenter mouseleave mousemove mouseout mouseover mouseup offline " +
    "online pagehide pageshow paste pause play playing popstate progress " +
    "ratechange reset resize scroll scrollend search " +
    "securitypolicyviolation seeked seeking select selectionchange " +
    "selectstart slotchange stalled storage submit suspend timeupdate " +
    "toggle transitionend unload volumechange waiting wheel"
  ).split(" "),
);

const reservedReason = (name: string): string | null =>
  name.startsWith("_")
    ? `names starting with "_" are reserved for the library's own internals`
    : LIBRARY_MEMBERS.has(name)
      ? "it collides with one of the library's own element members"
      : DOM_MEMBERS.has(name)
        ? "it collides with a built-in DOM property or method"
        : null;

// ------------------------------------------------------------------ preparing

/** The object form of an action, as it arrives before anything has checked it. */
type ObjectAction = {
  params?: Record<string, unknown>;
  run: PreparedAction["run"];
};

// Everything the runtime will need, worked out once at definition time: the
// attribute each key travels as and the way back, which names the platform
// already owns, and each action in its prepared form. A definition is read here
// and nowhere else — every later reader takes the `Entry`, so a change to what
// an author may write has one place to land.
const prepare = (tag: string, source: Any): Entry => {
  const schema: Record<string, unknown> = source.attributes ?? {};
  const keys = Object.keys(schema);
  const actions = new Map<string, PreparedAction>();
  for (const [name, declared] of Object.entries(source.actions ?? {})) {
    actions.set(
      name,
      typeof declared === "function"
        ? { params: {}, run: declared as PreparedAction["run"] }
        : {
            params: (declared as ObjectAction).params ?? {},
            run: (declared as ObjectAction).run,
          },
    );
  }

  checkSchema(schema, tag, "attribute");
  for (const [name, action] of actions) {
    checkSchema(action.params, tag, `action "${name}" parameter`);
  }

  const silent = new Set<string>();
  for (const name of actions.keys()) {
    if (!NATIVE_EVENTS.has(name)) continue;
    silent.add(name);
    report(
      "native-event-action",
      tag,
      `<${tag}>: action "${name}" will not announce itself — the name is a native DOM event, and an announcement would be indistinguishable from the platform's own`,
    );
  }

  const skipAccessor = new Set<string>();
  for (const key of keys) {
    const reason = reservedReason(key);
    if (reason === null) continue;
    skipAccessor.add(key);
    report(
      "reserved-name",
      tag,
      `<${tag}>: no property accessor defined for "${key}" — ${reason}. The attribute still works, and render() still receives the field.`,
    );
  }

  const skipMethod = new Set<string>();
  for (const name of actions.keys()) {
    const reason = keys.includes(name)
      ? `it collides with the component's own attribute "${name}"`
      : reservedReason(name);
    if (reason === null) continue;
    skipMethod.add(name);
    report(
      "reserved-name",
      tag,
      `<${tag}>: no method defined for action "${name}" — ${reason}. The action still runs from a DOM event, and from on-<event> in the markup.`,
    );
  }

  return {
    tag,
    schema,
    keys,
    attributeFor: new Map(keys.map((key) => [key, key.toLowerCase()])),
    keyFor: new Map(keys.map((key) => [key.toLowerCase(), key])),
    actions,
    effects: new Map(Object.entries(source.effects ?? {})) as Entry["effects"],
    sources: source.sources ?? [],
    ancestors: source.ancestors ?? [],
    render: source.render,
    skipAccessor,
    skipMethod,
    silent,
  };
};

// ------------------------------------------------------------------ batching

let batch: { entries: Entry[]; promise: Promise<void> } | null = null;

// Registration is deferred by exactly one microtask, and this is the whole
// reason:
//
//  - **A definition can name a component defined after it.** Every `define()`
//    call made in one synchronous job lands in the registry first, so a render
//    that expands a nested island finds it however the two were ordered.
//  - **Nothing hydrates mid-batch.** An element that upgrades while the batch
//    is still running waits, and the whole batch hydrates in document order
//    afterwards — so a parent never renders against a child that is registered
//    but not yet upgraded.
//
// A microtask rather than a task, so the batch closes before the page can paint
// or dispatch an event against a half-registered tree.
const schedule = (entry: Entry): Promise<void> => {
  if (!batch) {
    const entries: Entry[] = [];
    batch = {
      entries,
      promise: Promise.resolve().then(() => {
        batch = null;
        run(entries);
      }),
    };
  }
  batch.entries.push(entry);
  return batch.promise;
};

const run = (entries: Entry[]): void => {
  const waiting = collectDeferred(() => {
    for (const entry of entries) {
      if (customElements.get(entry.tag)) continue;
      try {
        customElements.define(entry.tag, elementFor(entry));
      } catch (error) {
        reportWith(
          "registration-failed",
          entry.tag,
          `<${entry.tag}>: registration failed`,
          error,
        );
      }
    }
  });
  // Document order, not definition order: what encloses a component hydrates
  // before it does, which is what lets it resolve an ancestor.
  waiting.sort((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  for (const element of waiting) {
    const upgraded = element as unknown as {
      _mounted: boolean;
      connectedCallback(): void;
    };
    // An element the batch has already reached — projected back into the tree
    // by whatever encloses it — has hydrated on its own account.
    if (element.isConnected && !upgraded._mounted) upgraded.connectedCallback();
  }
};
