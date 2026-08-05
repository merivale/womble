# Testing Womble

Day-to-day practice. The rework that established it is written up in
`plans/test-suite-rework/`, which is finished and kept only as history — it
describes an API two generations old, so read it for the reasoning and this file
for the rules.

```
deno task test
deno task test:coverage && deno coverage coverage --include="src"
```

```
deno task test:demo      # demo/, an independent consumer of the public API
deno task test:all       # both
deno task bench          # the four costs a change to rendering can move
```

The suite imports the library under the bare specifier `womble`, which
`deno.json` maps to `./mod.ts` — not by a relative path. That is what let one
suite run against two implementations while the rewrite was in progress, and it
is worth keeping: nothing here names a file, so nothing here has an opinion
about how the library is arranged.

`demo/` earns its place in that list: it is the only caller that exercises the
public API without knowing how the library is built, and it has caught behaviour
this suite holds at 100% coverage and still missed.

## The chapters

A test file answers one question about what Womble promises. It is **not** one
file per `src/` module: a single promise (what a `Boolean` field does, say) is
kept by four modules at once, and a reader looking for it shouldn't have to know
which.

| File                  | Answers                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `templates.test.ts`   | what `html` does with a value, and with whitespace                                                |
| `wire-format.test.ts` | how a value travels from a call site to a component                                               |
| `attributes.test.ts`  | the schema: values as defaults, `Live`, and what a schema may not declare                         |
| `names.test.ts`       | what a name may be, and what happens when it is already taken                                     |
| `element.test.ts`     | the element surface: properties, methods, attributes in and out                                   |
| `events.test.ts`      | how an event reaches an action, and what a committed action announces                             |
| `actions.test.ts`     | what an action receives, what it may declare, and what its result does                            |
| `async.test.ts`       | an action that returns a promise — on a component and on a store alike                            |
| `effects.test.ts`     | setup, cleanup, the attributes an effect follows, `rerun`, remounting                             |
| `children.test.ts`    | `args.children`, server and client                                                                |
| `ancestors.test.ts`   | resolving, commanding and subscribing to an ancestor                                              |
| `sources.test.ts`     | subscribing to an external store, whosever it is                                                  |
| `stores.test.ts`      | Womble's own store: its value, its actions, its notification schedule, and seeding one per render |
| `rendering.test.ts`   | what survives a re-render, and what it costs                                                      |
| `lists.test.ts`       | how an array of results reconciles without keys                                                   |
| `lifecycle.test.ts`   | the order things happen in: registration, upgrade, hydration                                      |
| `hydration.test.ts`   | what the first render does with the markup it finds: adopt it, or rebuild and report              |
| `parity.test.ts`      | a whole page: server markup, hydrated, and re-rendered                                            |
| `failures.test.ts`    | the report catalogue, and that a failure degrades rather than throws                              |
| `types.test.ts`       | the compile-time contract (`@ts-expect-error`)                                                    |

Files under `lib/` are shared infrastructure, not suites: `harness.ts`,
`asserts.ts`, `parity.ts`, `async.ts`, `components.ts`, `stores.ts`.

`types.test.ts` is the odd one out twice over. Its assertions are
`@ts-expect-error` comments, which fail the run by _not_ erroring, and
`deno test`'s own type-check pass is what executes them — the runtime bodies
exist to give the checker something to look at. And it is the one chapter with
no harness, because nothing in it reaches the DOM.

## Rules

**1. Import only from `womble` and `womble/testing`.** The suite is coupled to
what the library promises, not to how it's built — and to nothing that names a
path, which is what lets the same files run against either implementation. Two
deliberate exceptions: `attributes.test.ts` reaches into `womble/internal` (the
library's `src/types.ts`) for the few schema rules that can't be pinned through
`define`/`html` alone, and `failures.test.ts` replaces `console.error` to check
the default sink's own formatting. Both are marked where they happen.

**2. Talk to the harness, not to the DOM.** `harness()` per `describe`; then
`ctx.component()` to declare one, `ctx.mount()` to get it hydrated, `ctx.click`
/`ctx.fire` to drive it, `ctx.node`/`ctx.nodes`/`ctx.markup`/`ctx.text` to read
it back. No `setupDom`, no `flush`, no `document.body.innerHTML`, no
`querySelector`, and no hand-written tag names or store ids — both are
generated, and the `it` name is the documentation.

The exceptions are marked where they happen, and each is about the thing it
skips: `failures.test.ts`'s "the sink" block is about the log sink the harness
installs; `lifecycle.test.ts` opens with the entry point written longhand, kept
identical to `README.md`'s worked example so the documented usage is executed
rather than merely described; `names.test.ts` calls `define()` with a name of
its own, because the tag the harness generates is exactly the valid one that
case can't have; and `stores.test.ts` calls `store()` with a literal id once, to
pin that the id you declare is the id your seed travels under.

**3. A test that says nothing about reports is asserting there were none.** The
harness captures every report and asserts the list at teardown. A test that
expects one declares it up front with `ctx.expectReport({ kind })`. This matters
more here than in most libraries: Womble degrades rather than throwing, so a
component that never hydrated fails silently and a test without this passes.

**4. Assert behaviour, not execution.** No test exists to make a line count as
covered. If a branch can't be reached by a legitimate use of the public API,
establish that it can't and then remove it — a guard nothing can trip is a claim
about the code that isn't true. `src/` currently holds 100% branch, function and
line coverage with no standing exceptions; if one becomes necessary, write the
reason next to the code.

**5. State a rule once, and assert it on every substrate it holds for.** Three
runners exist for this, and reaching for one is the default:

- **`parity()`** (`lib/parity.ts`) runs a case three ways — the server, a
  hand-authored page hydrating, and a client-side parent writing the tag — and
  asserts they agree. For a rule about an attribute somebody _wrote_.
- **`wire()`** (`lib/parity.ts`) runs a call site two ways — the server
  expanding it, and a client-side parent rendering it — and asserts the same
  attributes arrive and the same markup comes out. For a rule about a value
  Womble _serialized_, which only a template can write.
- **`asyncRule()`** (`lib/async.ts`) runs a rule against a component action and
  a store action in turn. The two keep one promise while in flight, so a rule
  that held on one side only is two different promises wearing one name.

Narrowing a case with `substrates`, or splitting one with `pick`, has to be
deliberate and visible. The substrate is the runner's business and does not
belong in the `it` name.

**6. Pin known-wrong behaviour deliberately.** When you find a bug you're not
fixing now, write the test that asserts today's behaviour, mark it
`[known limitation]` in the test name, and say in the comment above it what the
right answer would be. Fixing it then trips the test instead of passing
silently.

**7. Comments are a last resort.** At most one short comment per `describe`,
plus the unavoidable ones. If a test needs explaining, the test name or the code
is wrong. Design rationale belongs in `src/README.md` — "Things that will
surprise you" for a decision, "Known gaps" for something deliberately unfixed —
where it is written once instead of once per test that brushes against it.

**8. A whitespace-sensitive test pins its source with `// deno-fmt-ignore`**, or
`deno fmt` silently rewrites the exact whitespace the test exists to check. The
only legitimate use of the directive here.

**9. The report catalogue is exhaustive by construction.** `failures.test.ts`'s
`CATALOGUE` is keyed by `LogEntry["kind"]` and checked with `satisfies`, so a
kind added to the library fails the type-check until something there says what
makes Womble emit it. Message _wording_ is asserted in that catalogue and
nowhere else, so rephrasing one touches one test; elsewhere a test names the
`kind`, and quotes a fragment only when the fragment identifies which thing
failed.

## The harness

```ts
describe("counting", () => {
  const ctx = harness();

  it("increments on click", async () => {
    const counter = ctx.component({
      attributes: { count: 0 },
      render: ({ count }) =>
        html`
          <p>${count}</p><button on-click="inc">+</button>
        `,
      actions: { inc: ({ count }) => ({ count: count + 1 }) },
    });
    const el = await ctx.mount(counter, { count: 1 });

    ctx.click(el, "button");

    assertEquals(ctx.text(el, "p"), "2");
  });
});
```

- **`ctx.component(definition)`**, or `ctx.component("child", definition)` when
  the tag has to appear literally in another component's markup (`w-child`).
  Nothing is registered until something needs it. The handle carries `tag`,
  `renders` and `attributesSeen`, so a test never hand-rolls a render counter.
- **`ctx.mount(handle, props?, children?)`** is the real lifecycle: it renders
  the markup on the server, ships it to a fresh page, and only then runs the
  definitions the way a client bundle does. So the markup every DOM test
  hydrates is genuine server output, and reports made during that server pass
  are discarded — `ctx.ssr()` and `parity()` are how a test asserts on those.
- **`ctx.mountMarkup(markup)`** for markup a test authors by hand: stale server
  output, an unusable attribute, a non-Womble ancestor.
- **`ctx.ready()` / `ctx.create(handle)` / `ctx.attach(el)`** for the paths that
  are about the element before it connects, and **`ctx.open(markup?)`** for the
  one before it is even defined — it loads a page and registers nothing, so the
  test can arrange something and then call `ctx.ready()`.
- **`ctx.register(handle)` / `ctx.flush()`** run one `define()` and drain the
  microtask it parks its registration in, separately. Only `lifecycle.test.ts`
  needs them, because only it is about the order those two things happen in.
- **`ctx.raw(markup)`** stringifies markup through island expansion, and
  **`ctx.expand(call)`** does the same for a call site with holes in it —
  definitions registered first, then the template evaluated, which is the order
  the server does both in.
- **`ctx.store(definition)`** declares a store under a generated id, reset for
  you at teardown.
- **`ctx.node` / `ctx.nodes` / `ctx.markup` / `ctx.text` / `ctx.attributes`**
  read a mounted component back. `ctx.markup` strips `on-*` attributes: a markup
  comparison is about structure and values, and pinning the delegation
  attributes makes every such test fail when an unrelated action is added.
- **`assertReports` / `assertSameNode`** (`lib/asserts.ts`) are the two
  assertions that need to say more than `assertEquals` can.
- **`shown` / `showing` / `counting`** (`lib/components.ts`) are the component
  shapes more than one chapter reaches for. Anything a chapter is actually about
  is still written inline.

## What jsdom can't do

`testing.ts`'s own doc comment is the full list; the two that come up here:

- **No layout or measurement**, no canvas, no real CSS, no focus beyond the
  basics. A behaviour that needs those isn't testable in this suite.
- **A DOM move doesn't reproduce a real browser's disconnect/reconnect timing**,
  so a test about reparenting calls `disconnectedCallback()`/
  `connectedCallback()` directly. That's a workaround for the shim, not a
  statement about the library.

A divergence outside that list is more likely jsdom's than a real bug — a
real-browser check settles it either way.

## Why `demo/` is in the gate

Three of the defects found during the rewrite were invisible to this suite while
it held 100% coverage of `src/`, and all three were caught by `demo/test/`:

- a prop serialized by the wrong type when the call site was built before the
  island was defined — the suite's own harness passes a _thunk_ to `ctx.expand`
  precisely so registration happens first, which is the ordering that hid it;
- `.selected` lost at hydration, because list items are inserted back to front
  and a `<select>` claims whichever option lands in it first;
- `flush()` built on `setTimeout` rather than `queueMicrotask`, which deadlocks
  any test that installs fake timers.

None of them is reachable by adding coverage. They are ordering and timing
contracts, and what found them was a caller that uses the public API without
knowing how the library is built. Keep `demo/` in the gate.
