# The Womble demo

A small three-page app that exercises every feature of Womble's public API, and
a test suite that covers it the way a consumer would.

```
deno task dev        # build the client bundle, watch it, and serve on :8000
deno task build      # bundle once
deno task test:demo  # the demo's own suite
deno task test:all   # the library's suite and the demo's
```

Nothing here imports from `src/`. The components import `mod.ts` and the tests
import `mod.ts` and `testing.ts`, so everything below is something you can do
from outside the library.

## The pages

| Route    | What it is about                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------- |
| `/`      | State, actions, announcements, effects, children, and commanding a component from outside the tree |
| `/board` | A store, `sources`, ancestors, and async actions on both a component and a store                   |
| `/lab`   | The wire itself: defaults, unusable attributes, booleans, form controls, and failure reports       |

Every section on a page says in one line what it demonstrates, so the running
app is readable next to the source.

Visiting `/lab` prints two reports to the **server** console, and both are
deliberate — the page stages a badge with unusable attributes and a
`<task-item>` with no `<task-board>` above it, so that falling back and
reporting is something you can see rather than take on trust:

```
[merivale/womble] <profile-badge>: invalid attributes (the attributes listed fell back to their defaults)
- person: expected object, received "not actually json" (could not be parsed)
- level: expected number, received "lots"
[merivale/womble] <task-item>: no ancestor <task-board> found in the tree — ancestors.get("task-board") is undefined
```

They land in the terminal because `main.ts` leaves the default logger in place,
which writes to the console; `client.ts` installs a sink instead, so the same
reports in the browser go to the page's `<report-console>` rather than the
browser console. The badge reports on the server only — having fallen back, it
reflected the defaults into its attributes, leaving the browser a tag with
nothing wrong in it. The orphan row reports on both.

## Where each part of the API lives

| Feature                                                | File                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------- |
| `html` — text, attribute, list and conditional holes   | every component                                            |
| Live vs config attributes                              | `components/stat-counter.ts`                               |
| A boolean field, and a falsy hole dropping it          | `components/star-rating.ts`                                |
| An object field on the wire                            | `components/profile-badge.ts`, `components/task-board.ts`  |
| Missing and unusable attributes                        | `components/profile-badge.ts`, `pages/lab.ts`              |
| A list as a delimited string                           | `components/filter-panel.ts`                               |
| Actions, and actions as methods on the element         | `components/stat-counter.ts`, `components/drawer-panel.ts` |
| Announcing, and a parent listening for it              | `components/shift-summary.ts`                              |
| Driving a child island, and staying in step with it    | `components/feedback-form.ts`                              |
| Async actions: `args.pending`, `args.errors`           | `components/feedback-form.ts`, `components/task-board.ts`  |
| Effects, cleanup, and driving a component from one     | `components/live-clock.ts`, `components/drawer-panel.ts`   |
| `rerun`                                                | `components/live-clock.ts`                                 |
| Call-site children                                     | `components/info-card.ts`                                  |
| Ancestors — reading and commanding one                 | `components/task-item.ts`                                  |
| A store, sync and async                                | `components/board-store.ts`                                |
| `sources`                                              | `components/task-board.ts`, `components/report-console.ts` |
| `withStores` and `storeSeeds`                          | `pages/board.ts`, `pages/layout.ts`                        |
| Controlled and uncontrolled form controls              | `components/filter-panel.ts`                               |
| `setLogger`                                            | `client.ts`, `components/report-console.ts`                |
| `CustomElement<...>` — typing an element you reach for | `page-wiring.ts`                                           |

## The shape of a component module

Each module exports its definition rather than calling `define()` at import
time, and `components/mod.ts` calls them all:

```ts
const statCounter = definition({ attributes, render, actions });

export const defineStatCounter = (): Promise<void> =>
  define("stat-counter", statCounter);

declare global {
  interface HTMLElementTagNameMap {
    "stat-counter": CustomElement<typeof statCounter>;
  }
}
```

Two reasons, both worth copying:

- **A self-registering module registers whenever it happens to be imported.**
  That is fine in a bundle and awkward everywhere else: a test wants a fresh
  registration per page, and a server wants the registry filled before it
  renders anything.
- **Every `define()` is called first, and the batch awaited afterwards.**
  Awaiting one at a time yields to the microtask queue in between, and that
  queue is where `define()` parks the registration that hydrates matching
  elements.

`defineComponents()` also registers ancestors before descendants. Definition
order is otherwise irrelevant — the registry write is synchronous — but a
descendant that upgrades before its ancestor renders once for nothing.

## Testing

`demo/test/_page.ts` is the whole harness, and `load()` is the part worth
copying:

```ts
describe("<stat-counter>", () => {
  const page = testPage();

  it("counts up from what the server rendered", async () => {
    const document = await page.load(html`
      <stat-counter label="Coffees" count="3" />
    `);

    q('[aria-label="Increase Coffees"]', document).click();

    assertEquals(text(document, ".counter-count"), "4");
  });
});
```

`load()` runs the real lifecycle rather than a shortcut. It defines the
components with no DOM in scope (exactly what a server does — the definition
goes into the registry and no custom element is registered), stringifies the
call site, loads that markup into a fresh page, and only then defines again,
which registers the custom elements that upgrade and hydrate what is already
there. So the markup every DOM test hydrates is genuine server output, and each
one is also a small server/client parity check.

The rest of the harness:

- **`page.serve(markup)`** stops after the server pass and hands back the
  string, for a test about what the server sends.
- **`page.loadMarkup(markup)`** takes markup a test authored by hand — an
  attribute nothing would legitimately write, stale server output, an island
  with no ancestor above it.
- **`page.loadSeeded(seeds, markup)`** wraps the server pass in `withStores`,
  which is what a route does for a store belonging to one request — and what
  gives a test a store it has not inherited from the last one.
- **`page.expectReport(kind)`** declares a report the test expects.
- **`fakeTime()`** is `FakeTime` plus a microtask drain, for the components that
  wait. Install it _before_ loading the page when the timer under test is
  created by an effect at hydration.

Two rules the suite follows:

1. **A test that says nothing about reports is asserting there were none.**
   Womble degrades rather than throwing, so a component that never hydrated
   fails silently and a test without this passes. Every test's teardown asserts
   the report list, and a test expecting one says so up front.
2. **Assert behaviour, not execution.** Each `it` name is a sentence about what
   the component promises; the body is the shortest way to find out whether it
   is true.

| Test file                | Answers                                                              |
| ------------------------ | -------------------------------------------------------------------- |
| `stat-counter.test.ts`   | the element surface: hydrated attributes, properties, methods        |
| `shift-summary.test.ts`  | what a commit announces, and what stays silent                       |
| `star-rating.test.ts`    | a live attribute, a boolean one, an action that declines to commit   |
| `feedback-form.test.ts`  | `args.pending` / `args.errors`, and a controlled input               |
| `live-clock.test.ts`     | effects, cleanup and `rerun`                                         |
| `info-card.test.ts`      | call-site children, server and client                                |
| `drawer-panel.test.ts`   | commanding an element from outside, and an effect's listener         |
| `board-store.test.ts`    | a store with no DOM at all, including its scope                      |
| `task-board.test.ts`     | `sources`, an object field, and two kinds of async                   |
| `task-item.test.ts`      | ancestors: resolving, commanding, and missing                        |
| `filter-panel.test.ts`   | form controls and a delimited-string list                            |
| `profile-badge.test.ts`  | the wire format at its edges                                         |
| `report-console.test.ts` | `setLogger`, wired up the way `client.ts` wires it                   |
| `page-wiring.test.ts`    | the bundle's own buttons, reaching into an island from outside       |
| `pages.test.ts`          | whole routes: what is sent, and what happens when a browser loads it |

## What jsdom can't do

The suite runs on jsdom, which has no layout, no real CSS and no canvas, so a
behaviour that needs any of those isn't testable here — `testing.ts`'s own doc
comment has the full list. One thing this demo ran into and worked around:
`FormData` in the test process is the runtime's, not jsdom's, so
`components/task-board.ts` reads its form through `form.elements` instead. Both
work in a browser; only one works in both.
