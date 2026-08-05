// State no single component owns: a value the editor, the title bar, four tab
// panes and three menus all read, in different branches of the tree. Often it
// could not be component state anyway — a parse tree, a document's full text,
// none of which survive a trip through an attribute — but that is a common
// property of ownerless state, not what makes it a store.
//
// The model is a component's, minus the element. State in, a partial out,
// merged; actions may be async, and while one is in flight its name is in
// `pending`, with a rejection landing in `errors` — the same names, types and
// clearing rules `args.pending`/`args.errors` have. What a component has that a
// store doesn't all follows from having no element: no render, no attributes,
// no schema (there is no untrusted string edge to validate), no per-instance
// identity, and no `ActionArgs` — a store action has one call path, and it
// isn't a DOM event.
//
// Three things beyond that model. Two are about the server:
//
//  - **A per-render scope**, so a store can be seeded per request. A
//    module-level store is process-global on a server, so without one, one
//    request's value is every request's value.
//  - **A seed channel through the markup**, so the browser starts from the
//    value the server rendered against. Component state crosses that gap as
//    attributes; a store has no element to write them on, so it travels as one
//    inert `<script type="application/json">`. A seed is a *partial*, which is
//    what lets a store hold an unserializable field and still seed the fields
//    beside it.
//
// The third is about who writes: an optional notification schedule
// (`coalesce`), because a store's writer can be anything — a socket, a timer, a
// loop — where a component's is a DOM event and already one per turn.

import { unsafeHtml } from "./html.ts";
import { isReceipt, receipt } from "./lib.ts";
import { report, reportWith } from "./log.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export type Seed = { id: string; seed: Record<string, unknown> };

/**
 * Named actions live behind `dispatch` rather than becoming methods, which is
 * what leaves the store's own names free: nothing an action is called can
 * shadow anything the store already has.
 */
export type Dispatch = (name: string, payload?: unknown) => Promise<void>;

export type Store<
  V extends Record<string, unknown> = Record<string, unknown>,
  _A = unknown,
> = {
  readonly id: string;
  get<K extends keyof V>(key: K): V[K];
  dispatch: Dispatch;
  subscribe(listener: () => void): () => void;
  readonly pending: ReadonlySet<string>;
  readonly errors: ReadonlyMap<string, unknown>;
  seed(values: Partial<V>): Seed;
};

type Made = {
  id: string;
  declared: Record<string, unknown>;
  values: Record<string, unknown>;
  actions: Record<
    string,
    (state: Record<string, unknown>, payload: unknown) => unknown
  >;
  coalesce: boolean;
  listeners: Set<() => void>;
  pending: Set<string>;
  errors: Map<string, unknown>;
  /** The document this store last adopted a seed from, so a second page adopts again. */
  adoptedFrom: Document | null;
  scheduled: boolean;
};

const made = new WeakMap<object, Made>();

// A render scope layers over the one around it rather than replacing it, so a
// store the outer render seeded and the inner one didn't keeps the outer value.
type Frame = Map<string, Record<string, unknown>>;

const frames: Frame[] = [];

const scope = (): Frame | undefined => frames[frames.length - 1];

/**
 * A store's actions are the only way its value changes, and each is a function
 * of it.
 *
 * `payload` is the one place `Any` earns its keep. An author writes
 * `(state, { id }: { id: number })`, and a function that declares its payload
 * is not assignable to one taking `unknown` — parameters are contravariant, so
 * `unknown` here would reject every action that names its own arguments.
 */
export type StoreActions<V> = Record<string, (state: V, payload: Any) => Any>;

export type StoreDefinition<V, A> = {
  state: V;
  actions?: A & StoreActions<V>;
  /** Whether a burst of commits is told to subscribers once, on the next frame. */
  coalesce?: boolean;
};

export const store = <
  V extends Record<string, unknown>,
  A = Record<never, never>,
>(
  id: string,
  definition: StoreDefinition<V, A>,
): Store<V, A> => {
  const inner: Made = {
    id,
    declared: { ...definition.state },
    values: { ...definition.state },
    actions: (definition.actions ?? {}) as Made["actions"],
    coalesce: definition.coalesce === true,
    listeners: new Set(),
    pending: new Set(),
    errors: new Map(),
    adoptedFrom: null,
    scheduled: false,
  };
  const face: Store<V, A> = {
    id,
    get: ((key: string) => read(inner, key)) as Store<V, A>["get"],
    dispatch: (name: string, payload?: unknown) =>
      dispatch(inner, name, payload),
    subscribe(listener: () => void): () => void {
      inner.listeners.add(listener);
      return () => {
        inner.listeners.delete(listener);
      };
    },
    get pending(): ReadonlySet<string> {
      return new Set(inner.pending);
    },
    get errors(): ReadonlyMap<string, unknown> {
      return new Map(inner.errors);
    },
    seed: (values: Partial<V>): Seed => ({
      id,
      seed: values as Record<string, unknown>,
    }),
  };
  made.set(face, inner);
  return face;
};

/** Puts a store back where it started. Test-only: a store outlives the test that dispatched against it. */
export const resetStore = (face: object): void => {
  const inner = made.get(face);
  if (!inner) throw new TypeError("not a store made by store()");
  inner.values = { ...inner.declared };
  inner.pending.clear();
  inner.errors.clear();
  inner.adoptedFrom = null;
  inner.listeners.clear();
};

const read = (inner: Made, key: string): unknown => {
  const frame = scope();
  const seeded = frame?.get(inner.id);
  if (seeded && key in seeded) return seeded[key];
  if (!frame) adopt(inner);
  return inner.values[key];
};

const current = (inner: Made): Record<string, unknown> => {
  const seeded = scope()?.get(inner.id);
  return seeded ? { ...inner.values, ...seeded } : inner.values;
};

const write = (inner: Made, fields: Record<string, unknown>): void => {
  const frame = scope();
  if (frame) {
    frame.set(inner.id, { ...(frame.get(inner.id) ?? {}), ...fields });
    return;
  }
  inner.values = { ...inner.values, ...fields };
};

const dispatch = (
  inner: Made,
  name: string,
  payload: unknown,
): Promise<void> => {
  const action = inner.actions[name];
  if (!action) {
    report(
      "store-error",
      null,
      `store "${inner.id}": no action "${name}" is declared, so the dispatch changed nothing`,
    );
    return receipt(Promise.resolve());
  }
  const cleared = inner.errors.delete(name);
  const result = action(current(inner), payload);
  if (result instanceof Promise && !isReceipt(result)) {
    inner.pending.add(name);
    notify(inner);
    return receipt(
      result.then(
        (value: unknown) => {
          inner.pending.delete(name);
          commit(inner, value);
          notify(inner);
        },
        (error: unknown) => {
          inner.pending.delete(name);
          inner.errors.set(name, error);
          notify(inner);
        },
      ),
    );
  }
  if (commit(inner, result) || cleared) notify(inner);
  return receipt(Promise.resolve());
};

const commit = (inner: Made, result: unknown): boolean => {
  const fields =
    typeof result === "function"
      ? (result as (state: Record<string, unknown>) => unknown)(current(inner))
      : result;
  if (fields === undefined || fields === null) return false;
  write(inner, fields as Record<string, unknown>);
  return true;
};

const notify = (inner: Made): void => {
  // A seeded server render returns before the scheduler is ever reached, which
  // is what keeps one request's commits out of another's.
  if (scope()) return;
  if (!inner.coalesce) {
    tell(inner);
    return;
  }
  if (inner.scheduled) return;
  inner.scheduled = true;
  const frame = (
    globalThis as {
      requestAnimationFrame?: (callback: () => void) => number;
    }
  ).requestAnimationFrame;
  // Cleared *before* the flush rather than after, so a listener that writes
  // back books the next frame instead of being swallowed by this one.
  const later = () => {
    inner.scheduled = false;
    tell(inner);
  };
  // `queueMicrotask` is the fallback for a host with no animation frame — a
  // server, a test runner — where "once per batch of synchronous writes" is the
  // closest equivalent available.
  if (typeof frame === "function") frame(later);
  else queueMicrotask(later);
};

const tell = (inner: Made): void => {
  // Copied first, exactly as a real store must: a listener that unsubscribes
  // mid-notification would otherwise mutate the set being iterated.
  for (const listener of [...inner.listeners]) {
    try {
      listener();
    } catch (error) {
      reportWith(
        "store-error",
        null,
        `store "${inner.id}": a listener threw`,
        error,
      );
    }
  }
};

// ------------------------------------------------------------------ seeding

export const withStores = <T>(seeds: readonly Seed[], body: () => T): T => {
  const parent = scope();
  const frame: Frame = new Map();
  if (parent) {
    for (const [id, values] of parent) {
      frame.set(id, { ...values });
    }
  }
  for (const { id, seed } of seeds) {
    frame.set(id, { ...(frame.get(id) ?? {}), ...seed });
  }
  frames.push(frame);
  try {
    return body();
  } finally {
    frames.pop();
  }
};

/**
 * The current scope's seeds, as one inert `<script type="application/json">` to
 * interpolate into the page — the channel a store's value crosses into the
 * browser on, since a store has no element to write attributes onto.
 *
 * What was seeded is what crosses: a field no seed mentioned is never
 * serialized and starts the browser at the store's own module value, which is
 * how a store holding something unserializable seeds the fields beside it.
 *
 * Renders nothing outside a `withStores` render. Place it ahead of whatever
 * reads it: a store adopts on its first read, and can only adopt what the
 * parser has already reached.
 */
export const storeSeeds = (): { toString(): string } => {
  const frame = scope();
  if (!frame) return unsafeHtml("");
  const seeds: Record<string, unknown> = {};
  for (const [id, values] of frame) {
    try {
      JSON.stringify(values);
      seeds[id] = values;
    } catch (error) {
      reportWith(
        "store-error",
        null,
        `store "${id}": its seed could not be serialized, and was left out`,
        error,
      );
    }
  }
  // Probed per seed above rather than all at once, so a store whose value has
  // no JSON representation is named in the report instead of taking the whole
  // page's seeds down with it.
  //
  // Every `<` escaped, which two separate things depend on: the browser's own
  // rule that `</script` ends a script element whatever it is nested in, and
  // island expansion, which is a regex over the finished markup and would
  // otherwise expand a tag name that happened to appear in a seeded string. `<`
  // is an ordinary JSON string escape, so the JSON itself is unchanged.
  const json = JSON.stringify(seeds).replace(/</g, "\\u003c");
  return unsafeHtml(
    `<script type="application/json" data-womble-stores>${json}</script>`,
  );
};

// The seed is adopted lazily, on first read, rather than at import: there is no
// bootstrap step to hang it off, and a store module is imported by the component
// that reads it rather than by the page. Merged rather than assigned, so a field
// nobody seeded — the one holding what could not be serialized in the first
// place — keeps what the module gave it.
//
// Keyed on the document rather than on a flag, so a second page in the same
// process — which only ever happens in a test — adopts its own seed instead of
// inheriting the first page's answer. A boolean would be set by the *first*
// read, including one on a page carrying no seed script at all, and every later
// page would then silently skip adoption.
const adopt = (inner: Made): void => {
  if (typeof document === "undefined" || inner.adoptedFrom === document) {
    return;
  }
  inner.adoptedFrom = document;
  const script = document.querySelector("script[data-womble-stores]");
  if (!script) return;
  let seeds: unknown;
  try {
    seeds = JSON.parse(script.textContent ?? "");
    if (typeof seeds !== "object" || seeds === null || Array.isArray(seeds)) {
      throw new TypeError("the seed script is not a JSON object");
    }
  } catch (error) {
    reportWith(
      "store-error",
      null,
      "store seeds: the seed script could not be read, and every store was left at its module value",
      error,
    );
    return;
  }
  const seeded = (seeds as Record<string, unknown>)[inner.id];
  if (seeded) inner.values = { ...inner.values, ...seeded };
};
