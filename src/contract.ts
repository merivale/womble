// The contract an author writes down: the shape of a definition, and the
// arguments each of its callbacks is handed.
//
// Types only, and kept here rather than in `mod.ts` so that the entry point
// depends on the library and never the other way round — `define.ts` needs
// these, and reaching up to the entry point for them would put the two in a
// cycle.

import type { Html } from "./lib.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

/** Anything that can hand back an unsubscribe. */
export type Source = { subscribe(listener: () => void): () => void };

type SchemaField = string | number | boolean | { [key: string]: SchemaField };

/** What a definition's `attributes` is checked against: the values an attribute can carry. */
export type Schema = Record<string, SchemaField>;

/** A declared value is a field's default, not the only thing it can hold. */
export type InferType<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends object
        ? { -readonly [K in keyof T]: InferType<T[K]> }
        : T;

export type InferAttributes<S> = { -readonly [K in keyof S]: InferType<S[K]> };

type Fields<S> = Partial<InferAttributes<S>> | undefined | void;

type Settled<S> = Fields<S> | ((attributes: InferAttributes<S>) => Fields<S>);

type ActionResult<S> = Settled<S> | Promise<Settled<S>>;

type Ancestors<T extends string, Commanding extends boolean> = {
  get<K extends T>(tag: K): Resolved<K, Commanding> | undefined;
};

// A component published the documented way is in the tag-name map, and its
// entry is what makes the difference between reading an ancestor and commanding
// one a compiler error rather than a convention. A tag that isn't there is only
// an element, and only a render can say anything about its attributes.
type Resolved<
  K extends string,
  Commanding extends boolean,
> = K extends keyof HTMLElementTagNameMap
  ? Commanding extends true
    ? HTMLElementTagNameMap[K]
    : Readonly<Bare<HTMLElementTagNameMap[K]>>
  : Commanding extends true
    ? HTMLElement
    : Readonly<Record<string, unknown>>;

type Bare<E> = {
  // `Any` is the idiom for "is this key a method?" — `unknown` would not match
  // a function of declared parameters, and `never[]` matches too much.
  [K in keyof E as E[K] extends (...args: Any[]) => Any ? never : K]: E[K];
};

export type RenderArgs<T extends string = string> = {
  children: unknown;
  ancestors: Ancestors<T, false>;
  pending: ReadonlySet<string>;
  errors: ReadonlyMap<string, unknown>;
};

export type ActionArgs<P = Record<string, never>, T extends string = string> = {
  event: Event | null;
  element: HTMLElement;
  params: InferAttributes<P>;
  ancestors: Ancestors<T, true>;
  rerun: (effect: string) => void;
};

/**
 * An action that declares parameters, which arrive parsed as `args.params`.
 *
 * Split out under the name v1 published it under, so the two halves of the
 * union can be named apart from it.
 */
type ParameterisedAction<S, T extends string = string> = {
  params?: Record<string, unknown>;
  run: (
    attributes: InferAttributes<S>,
    // Contravariance again: an action that declares its params is not
    // assignable to one taking `unknown`. See `StoreActions` in `store.ts`.
    args: ActionArgs<Any, T>,
  ) => ActionResult<S>;
};

/**
 * One entry of the `actions` map, in either form. The union is what lets the
 * two be mixed freely: an arrow function matches only the first member, an
 * object literal only the second, so the checker picks by shape.
 *
 * Module-private: an author writes the map inline, and annotates a standalone
 * action's parameters rather than the function itself.
 */
type Action<S, T extends string = string> =
  | ((
      attributes: InferAttributes<S>,
      args: ActionArgs<Record<never, never>, T>,
    ) => ActionResult<S>)
  | ParameterisedAction<S, T>;

export type ActionsOn<S extends Schema, T extends string = string> = Record<
  string,
  Action<S, T>
>;

export type EffectArgs<
  S extends Schema = Schema,
  A = Record<never, never>,
  T extends string = string,
> = {
  /**
   * The component's own element: an attribute is a property on it and an action
   * is a method, so an effect reads current state rather than the snapshot it
   * closed over, and drives its own component the way anything holding a
   * reference to it would.
   *
   * Reading a declared attribute here is also how an effect declares a
   * dependency — the accessor records the read — so a name that isn't declared
   * is worth an error rather than an `undefined` and an effect that never runs
   * again.
   */
  element: ElementOn<S, A>;
  ancestors: Ancestors<T, true>;
};

export type Definition<
  S extends Schema = Schema,
  A extends ActionsOn<S, T> = ActionsOn<S, string>,
  T extends string = string,
> = {
  attributes?: S;
  ancestors?: readonly T[];
  sources?: readonly Source[];
  actions?: A;
  effects?: Record<string, (args: EffectArgs<S, A, T>) => unknown>;
  render: (attributes: InferAttributes<S>, args: RenderArgs<T>) => Html;
};

type Params<A> = A extends { params: infer P }
  ? [params: Partial<InferAttributes<P>>]
  : [];

/**
 * The element a component presents, computed from the two halves of its
 * definition rather than from the definition itself — which is what lets an
 * effect have it, `Definition` having `S` and `A` in hand but no `D` naming the
 * whole.
 */
type ElementOn<S, A> = HTMLElement & {
  -readonly [K in keyof InferAttributes<S> as Own<K>]: InferAttributes<S>[K];
} & {
  [K in keyof A as Own<K, keyof InferAttributes<S>>]: (
    ...args: Params<A[K]>
  ) => Promise<void>;
};

/**
 * The names a definition really does put on its element, out of the ones it
 * declared. Two go missing, and both of them go missing at runtime too:
 *
 *  - **A name that inferred nothing.** A schema or an actions map the checker
 *    had nothing to infer from is its own constraint, and both constraints are
 *    keyed by `string` — so the element would carry a property and a method of
 *    every name, and accept every misspelling of the ones really declared.
 *  - **A name something else already owns.** The platform's own members, the
 *    library's, anything beginning with `_`, and — for an action — the
 *    component's own attributes: `skipAccessor` and `skipMethod` in `define.ts`
 *    define no accessor and no method for these, and say so at definition time.
 *    Claiming them would be untrue twice over, because a declared type that
 *    disagreed with the platform's (`hidden: 0`) would reduce the whole
 *    intersection to `never` rather than just that one property.
 *
 * `keyof HTMLElement` stands in for `DOM_MEMBERS`, which is the same list
 * written out for the runtime; where the two differ it is in the event handler
 * properties, which the runtime does define an accessor for. A component naming
 * an attribute `onclick` therefore gets the platform's type for it rather than
 * its own — the one place this understates what the element carries, and the
 * cheaper error of the two.
 */
type Own<K, Attributes = never> = string extends K
  ? never
  : K extends keyof HTMLElement | LibraryMember | `_${string}` | Attributes
    ? never
    : K;

/**
 * What the library itself puts on an element, beside the platform's own. The
 * list `define.ts` reports a collision against is checked against this, so a
 * name added there and not here is an error rather than a quiet divergence.
 */
export type LibraryMember =
  | "adoptedCallback"
  | "attributeChangedCallback"
  | "bindEvents"
  | "connectedCallback"
  | "disconnectedCallback"
  | "observedAttributes";

/** The element a consumer reaches for, derived from the definition itself. */
export type CustomElement<D> = ElementOn<SchemaOf<D>, ActionsOf<D>>;

type SchemaOf<D> = D extends { attributes?: infer S }
  ? S
  : Record<never, never>;

type ActionsOf<D> = D extends { actions?: infer A } ? A : Record<never, never>;
