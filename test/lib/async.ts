// A rule stated once and asserted on both surfaces that keep async bookkeeping.
//
// A component action and a store action are written the same way, settle the
// same way, and are read the same way — `pending` while in flight, `errors`
// afterwards, both keyed by the action's own name. Two implementations, one
// promise, so "a component action does this" and "a store action does this" are
// two halves of one claim rather than two rules.
//
// A surface hands the test a value it can move (`n`), two actions it can settle
// or fail one at a time, and one string summarising what the far side can see.
// The far side is a render on both surfaces — the component's own, or a
// subscriber's — because that is where a consumer meets this bookkeeping, and
// because it makes "and it re-rendered" observable without reaching inside.

import { it } from "@std/testing/bdd";
import { html } from "womble";
import { tick } from "womble/testing";
import type { Context } from "./harness.ts";

export type Surface = "a component action" | "a store action";

const BOTH: readonly Surface[] = ["a component action", "a store action"];

/** The two actions every surface declares. They step by different amounts so a commit says which one made it. */
export type Action = "first" | "second";

const STEP: Record<Action, number> = { first: 1, second: 10 };

export type AsyncSurface = {
  readonly surface: Surface;
  /** Runs the action, without waiting: what a test asserts next is what the far side sees while it is in flight. */
  dispatch(action: Action): void;
  /**
   * Settles that dispatch with what its own action computed from the value it
   * was handed, and waits past the promise's own handlers. `"nothing"` settles
   * it with no fields to commit, and `"deferred"` with a function of the value
   * as it stands when the commit lands rather than a value read already.
   */
  resolve(action: Action, result?: "nothing" | "deferred"): Promise<void>;
  /** Fails that dispatch, and waits past its handlers. */
  reject(action: Action, message: string): Promise<void>;
  /**
   * Runs the action **synchronously**, returning nothing to commit - so the
   * only thing that can have changed is that its own error is gone. Nothing to
   * settle afterwards, and nothing to wait for.
   */
  quiet(action: Action): void;
  /** What the far side can see: the value, what is in flight, and what has failed. */
  probe(): string;
  /** Renders of the component watching this surface — its own, or the store subscriber's. */
  renders(): number;
  /** The `pending` and `errors` the far side was last handed, for the rules that are about those objects rather than their contents. */
  handed(): Bookkeeping;
  /** The answer for this surface, where the two genuinely differ. An entry per surface, so a divergence is one visible row rather than a missing test. */
  pick<T>(answers: Record<Surface, T>): T;
};

/** What a settling action hands back: the fields themselves, a function of the value at commit time, or nothing. */
type Settled =
  { n: number } | ((value: { n: number }) => { n: number }) | undefined;

type Bookkeeping = {
  pending: ReadonlySet<string>;
  errors: ReadonlyMap<string, unknown>;
};

/**
 * One rule about an action that returns a promise, run against a component
 * action and a store action in turn.
 *
 * There is no way to narrow this to one surface: a rule that held on one side
 * only is two different promises wearing one name, which is the thing this
 * runner exists to catch. Where the two genuinely differ, `pick` states both
 * answers side by side.
 */
export const asyncRule = (
  ctx: Context,
  name: string,
  body: (surface: AsyncSurface) => Promise<void>,
): void => {
  it(name, async () => {
    for (const surface of BOTH) await body(await open(ctx, surface));
  });
};

const summarise = (n: number, { pending, errors }: Bookkeeping): string =>
  `n=${n} flight=${[...pending].sort().join(",")} failed=${[...errors]
    .map(([action, error]) => `${action}:${(error as Error).message}`)
    .sort()
    .join(",")}`;

const open = async (ctx: Context, surface: Surface): Promise<AsyncSurface> => {
  const waiting = new Map<Action, Waiting>();
  const quiet = new Set<Action>();
  const acting =
    (action: Action) =>
    ({ n }: { n: number }): Settled | Promise<Settled> =>
      quiet.delete(action)
        ? undefined
        : new Promise<Settled>((resolve, reject) => {
            waiting.set(action, { resolve, reject, handed: n });
          });
  const actions = { first: acting("first"), second: acting("second") };

  let handed: Bookkeeping = { pending: new Set(), errors: new Map() };
  let dispatch: (action: Action) => void;
  let element: Element;
  let watcher: { renders: number };

  if (surface === "a component action") {
    const component = ctx.component({
      attributes: { n: 0 },
      render: ({ n }, args) => {
        handed = args;
        return html`
          <p>${summarise(n, args)}</p>
        `;
      },
      actions,
    });
    const mounted = await ctx.mount(component);
    element = mounted;
    watcher = component;
    dispatch = (action) => {
      mounted[action]();
    };
  } else {
    const doc = ctx.store({ state: { n: 0 }, actions });
    const subscriber = ctx.component({
      sources: [doc],
      render: () => {
        // The copies this read hands out, kept as they were handed over —
        // holding the store itself would be re-reading it later, which is the
        // thing one of these rules is about.
        handed = { pending: doc.pending, errors: doc.errors };
        return html`
          <p>${summarise(doc.get("n"), doc)}</p>
        `;
      },
    });
    element = await ctx.mount(subscriber);
    watcher = subscriber;
    dispatch = (action) => {
      doc.dispatch(action);
    };
  }

  return {
    surface,
    dispatch,
    resolve: async (action, result) => {
      const settling = take(waiting, action);
      settling.resolve(
        result === "nothing"
          ? undefined
          : result === "deferred"
            ? ({ n }: { n: number }) => ({ n: n + STEP[action] })
            : { n: settling.handed + STEP[action] },
      );
      await tick();
    },
    reject: async (action, message) => {
      take(waiting, action).reject(new Error(message));
      await tick();
    },
    quiet: (action) => {
      quiet.add(action);
      dispatch(action);
    },
    probe: () => ctx.text(element, "p") ?? "",
    renders: () => watcher.renders,
    handed: () => handed,
    pick: (answers) => answers[surface],
  };
};

type Waiting = {
  resolve: (value: Settled) => void;
  reject: (error: unknown) => void;
  /** The value this dispatch was handed, which is what its action computes from. */
  handed: number;
};

const take = (waiting: Map<Action, Waiting>, action: Action): Waiting => {
  const settling = waiting.get(action);
  if (!settling) throw new Error(`"${action}" is not in flight`);
  waiting.delete(action);
  return settling;
};
