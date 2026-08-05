# Architecture

How `src/` is built, and what a developer working on it needs to know. For the
public contract these modules expose, see [README.md](../README.md).

## The shape of the thing

A UI library for the browser built around server-rendered,
independently-hydrated components ("islands"). No virtual DOM, no required build
step, no shadow DOM. Components are native custom elements, registered with
`define(name, definition)`; a page embeds them as tags in otherwise-static
server-rendered HTML.

Four commitments explain most of the code:

- **An island behaves like a native element, and borrows HTML's own model for
  how.** State is exposed as real properties, actions as real methods, config
  fields reflect to their attributes and respond to attribute changes
  (`<details open>`), live fields keep the attribute as a default under a dirty
  flag (`<input value>`), and a committed action announces itself as a bubbling
  event carrying no payload. The semantics are already specified and already
  familiar, and a custom element is measured against them either way.
- **Everything crossing a component boundary goes through HTML.** Attributes are
  the wire format, so every declared attribute must serialize. A function can't
  cross that boundary, which is why an event listener is the _name_ of an action
  rather than a callback.
- **`render` always runs on both sides.** The same function produces the
  server's markup and the browser's hydration and rerenders, which is what makes
  divergence structurally impossible rather than merely unlikely.
- **A failure degrades and reports; it doesn't throw.** One invalid island tag
  must not take down hydration for every other island on the page, or abort an
  entire server render. Everything funnels through `log.ts`'s `report()`, which
  is what makes a failure observable to a test (`setLogger`, `captureLogs`)
  rather than merely visible on a console.

## Module map

```
mod.ts        public entry point - re-exports the API surface below
testing.ts    the test-only entry point - a DOM shim, timing helpers and log
              capture; never reached from mod.ts
src/
  html.ts     the template language: html(), where each hole sits, what a
              value in one becomes, and the whitespace rules
  server.ts   island expansion - a registered tag in finished markup rendered
              in place, with every declared prop resolved onto it, and the
              SSR-side ancestor resolution that goes with it
  patch.ts    the browser half: template instantiation, hole collection and
              diffing, list reconciliation, and the adoption walk that claims
              served markup instead of rebuilding it - patch() consumes
              exactly what html() produces
  define.ts   the one call a consumer makes: definition checking, the registry
              write, and the deferred customElements.define
  element.ts  the element itself - state as properties, actions as methods,
              attributes in and reflected back out, effects and sources
  contract.ts the types an author writes down, and the args each callback is
              handed. Types only
  context.ts  the little a render knows about where it is: its owner, its
              children holes, and the islands it is inside on the server
  registry.ts the shared component registry map, and the component-callback
              types stated in terms of a component's parsed state
  store.ts    the store primitive - a component's state model minus the
              element - its per-render server scope, and the seed script that
              carries seeded fields into the browser
  types.ts    the schema: parse/serialize, validation, and schema checking
  lib.ts      the shape a template reduces to, the escaping, and the small
              helpers both substrates need
  log.ts      the single sink every failure report goes through
```

**`server.ts` never imports `html.ts`**, though `html.ts` imports `expand` from
it. Without a module below both they would have to import each other, so
`lib.ts` holds the `Html` they each have to name along with the escaping, and
imports nothing itself - which is also why `Html` is handed `expand` as a
constructor argument rather than reaching for it. Anything in `src/` that isn't
re-exported from `mod.ts` is an implementation detail, including `patch`,
`expand`, the `entries` map itself, and everything in `types.ts` beyond `Live`.

**Nothing in the engine imports `store.ts`.** It reaches for `log.ts`, the two
receipt helpers in `lib.ts`, and `unsafeHtml` for its seed script, and nothing
reaches back: a store reaches a component through `sources`, which takes any
`{ subscribe }`, so the store primitive is one more caller of an interface that
already existed rather than a new coupling.

## Two paths through one template

`html` returns an `Html` carrying both halves of itself - the statics and holes
the browser patches with, and a `build` for the finished markup the server sends

- and evaluates nothing eagerly. Which half is read depends on who consumes it.

**Server.** `toString()` asks for `raw`, which runs `build` once and memoises
it: `write` walks the statics and values into escaped HTML, splicing a nested
result's own `raw` in as markup. It then makes one left-to-right pass (`expand`)
over that finished string, expanding registered custom-element tags.
`nextIsland` finds each one and pairs its open tag with its own close, counting
that tag's nesting so a call-site child island of the same name ends up inside
its namesake; a tag the markup never closes is reported and left exactly as
written, since correcting it would be a second guess at where the browser's own
parser will end it. For each island found, `render` reads the call site's
attributes through the component's schema, runs the component's own `render`,
and rewrites the tag as `<name ...props>...</name>`.

Island expansion happens **once, at the outermost `toString`** - a nested result
is spliced by its `raw`, which does not expand. That's a correctness
requirement, not an optimisation: expansion is when ancestors resolve, so an
island expanded eagerly by its own region template would resolve against
whatever enclosed it _there_, not against the provider the page wraps it in a
moment later.

**Browser.** `patch(container, result)` builds a `<template>` from
`buildMarkup(result)`, which joins the statics with `MARKER`, clones it, and
collects "holes" - attribute values containing a marker, and child positions
marked by a comment. On a later render with the same `key` (the call site's
`strings` reference, a JS engine guarantee), it skips straight to the known
holes and writes only those whose value changed. Island expansion never runs on
this path.

**Browser, first render on a served page.** `adopt(container, result)` walks
that same template beside the nodes the server sent, binding each part to the
node it finds rather than to one it made, and hands back `null` where the two
disagree - which is what puts the render back on `patch` above. The two are one
mechanism seen twice: adoption produces exactly the parts `collect` would have,
so everything after the first render is the same code either way.

## Things that will surprise you

These are the non-obvious invariants. Most have a test pinning them; all of them
will look like arbitrary complication until you know why.

### Registration is deferred, and every definition in a tick registers together

`customElements.define` synchronously upgrades every already-parsed matching
element, and an upgrade runs `render`. Calling it inline would run `render`
before `define()` returned, while every binding declared below it in the module
was still in its temporal dead zone - so a component's `render` could not use a
constant declared under its own `define()` call.

Deferring each call separately would leave a second problem: the upgrades would
still run in the order the definitions were written, so a component whose tag
was defined first would hydrate while the tag it names as an _ancestor_ was
still a plain element, and would render once without it. So the whole tick's
`define()` calls are collected and registered in one microtask, with first
hydration held back until every registration in the batch has been made - and
then run in document order, so what encloses a component hydrates before it
does. Definition order is irrelevant to hydration in the same way the
synchronous `registry` write already makes it irrelevant to rendering.

That registry write is what a call site depends on: `resolve` reads `entryFor`
to answer "what does this hole mean?" - which prop of the receiving island it
is, and how that prop's declared type is written - rather than guessing from the
attribute's name.

The "already registered" guard has to live _inside_ the deferred callback: two
`define("x", ...)` calls in one tick would both pass a synchronous check, and
the second would throw.

### One class per definition, built when the definition is made

`elementFor(entry)` (element.ts) returns a fresh class closing over that entry,
and `define()` hands it to `customElements.define`. Everything derived from the
definition is read off the closed-over `entry` rather than looked up per
instance, and a re-`define()` of the same tag builds a new class against a new
entry - which is what keeps it from retroactively changing elements already
registered under the old one.

The class is built inside the function rather than at module scope because this
module is imported on the server too, where a module-scope `extends HTMLElement`
would throw on import.

Internal members are `_`-prefixed rather than ES privates. A `#` name is scoped
to the class body declaring it, and each definition now gets a body of its own -
so ancestor resolution, which reads _another component's_ `_state` and
`_listeners`, would not compile. The prefix is the convention that replaces the
enforcement, and `reservedReason` (define.ts) rejects a declared name starting
with `_` for exactly that reason.

### `attributeChangedCallback`'s last guard prevents infinite recursion

Reflection writes an attribute on every commit, and `setAttribute` fires the
callback whether or not the value differs. Without the closing `sameValue`
comparison, reflect → observe → commit → reflect is unbounded synchronous
recursion. Of the other three (not yet hydrated; `_reflecting`, so the write is
the component's own; a dirty live field), the first two are load-bearing for the
same reason and the third is the rule that a live attribute is a seed.

### Hydration is guarded; effects, sources and ancestors are not

`_hydrated` guards one-time setup only. Moving an already-connected element to a
new parent is a real remove-then-insert at the platform level, which fires
`disconnectedCallback` then `connectedCallback` - so if effect mount/cleanup
shared the hydration guard, the disconnect half of a move would tear an effect
down and the guarded reconnect would never mount it again. Effects, source
subscriptions and ancestor subscriptions are all keyed to connect/disconnect
directly, so a moved element's are torn down and re-established symmetrically.
Ancestor resolution additionally re-runs on a reconnect, but only for a
component that declared `ancestors`, since a move can land it under a different
one.

### An effect's dependencies are a window, not an analysis

An effect follows the attributes its setup read, and `_tracking` (element.ts) is
the whole mechanism: a slot holding a `Set`, set for the duration of the setup's
**synchronous** run and restored to whatever it was afterwards, so an effect
that runs inside another one's setup hands the outer window back intact.

That one choice is what tells a dependency from a plain read, and it does it
without inspecting anything. A callback the setup defines but doesn't call - an
event listener, a timer, a promise handler - runs on a later turn, when the slot
is null, so its reads register nothing and see the current value. A callback the
setup calls itself runs inside the window and does register, which is right: the
value shaped this run. There is no third case to get wrong, and no way for the
two to disagree with what the author wrote. The cost is an `await` in a setup,
after which the reads are outside the window and silently not dependencies -
which is why `README.md` says to await inside a callback instead.

**The hook is the accessor, not a proxy of the element.** `_get` is the one
place a component's attribute is read _as a property_, so `this._tracking` is
one line inside it. A `Proxy` handed to the setup was the obvious alternative
and is the worse trade: a proxy of a platform object is not a platform object,
so `observer.observe(element)` and `parent.appendChild(element)` fail their
WebIDL brand checks, identity comparison against a `querySelector` result stops
holding, and every method needs binding to the target - in a library whose first
commitment is that an island behaves like a native element, and in the one place
an author reaches for platform APIs.

The accessor works as a tracking surface only because **nothing internal reads
through it**: `render` and an action's `run` are both handed `_state` directly,
and ancestor resolution reads the ancestor's `_state` rather than its
properties. A read reaching that line is always the author's, so there is no
engine traffic to untrack. The one exception is an effect's own cleanup, which
`_effect` runs with the slot set to null before setting it for the setup - a
rerun cleans up inside whatever asked for it, so an effect that drives its
component would otherwise inherit whatever a _different_ effect's cleanup read
on the way past.

Two rules keep a rerun from asking for itself. The slot belongs to the element,
so a read through `args.ancestors` goes to _another_ element's `_get` and finds
that element's slot empty - a component declaring an attribute of the same name
doesn't acquire a dependency it never asked for. And `_react` skips the setup
named by `_running`, so a change an effect makes to what it just read doesn't
rerun it - it is holding that value already. Without that second rule whether an
effect settled would depend on _which run_ it was, since the first has no
dependencies recorded to match against and every later one does.

What remains is a genuine cycle between two effects, which is bounded rather
than prevented: `_budget` allows `REDO_LIMIT` reruns and is refilled only by an
outermost `_react` - one entered with `_running` null. A cycle is a chain of
nested one-effect reruns, so a budget refilled per call would never see it. Past
the limit the drain stops and `_cycled` reports once, rather than once per
effect on the way down.

### `announce` is a parameter, and fires last

Whether a dispatch announces is decided once in `_invoke` - an action reached
from an event, not silenced - and threaded to `_after`, which is the only place
the event is dispatched from. It's a local rather than an instance flag because
the bit has to survive an `await` in the async path, where two dispatches can be
in flight at once and an instance flag would be read by whichever commit landed
second.

It fires after `_react` has drained, which `_commit` does before `_after` is
reached: a listener runs synchronously and can re-enter `_commit` on the same
instance, so announcing earlier would let a re-entrant commit run against
half-settled state. The reruns an action asked for are a `redo` array belonging
to that invocation for the same reason - one shared set would be drained by
whichever dispatch got there first.

### A command's promise is marked, so it isn't mistaken for a result

An action reached as a method, and a store `dispatch`, hand back a promise of
the dispatch settling. An action's own result may also be a promise, and then it
is an async action. Those two meet in the bridge idiom, which is a concise
arrow - so the command's promise _is_ the enclosing action's return value:

```ts
relay: ({ taskid }, { ancestors }) =>
  ancestors.get("task-board")?.toggleDone({ taskid }),
```

Read naively, that action is async: it would enter `pending`, render an extra
time, and announce a microtask late, having done nothing but pass a command
along. So `receipt()` (lib.ts) marks every promise Womble issues for a dispatch,
holding it in a module-private `WeakSet`, and both dispatch paths - `_invoke` in
element.ts and `dispatch` in store.ts - ask `isReceipt` before treating a
thenable result as the action's own work. A receipt says _when_, never _what_.

An author who does mean to wait writes `async`/`await`, which produces a promise
of their own with no mark on it, and gets an async action as written. The two
readings are then distinguishable in the source rather than only in the author's
head, which is why the mark is on the promise rather than a rule in the docs.

### Reflection round-trips before writing

`_reflect` reads its prospective attribute back through `parseValue` - exactly
what hydration would do with it - and skips the write if it doesn't match.
Writing the attribute fires `attributeChangedCallback`, which reads it back, so
a value that doesn't round-trip would be silently replaced by its own round trip
a moment later. Two values fail it, and both report rather than corrupt:

- `-0`, which serializes to `"0"` and reads back as `0`. `serializeValue` is
  **not injective**, and this is the one place that matters.
- An object field carrying a key its schema doesn't declare. The wire format has
  room for the declared keys and nothing else, so the extra one is dropped by
  the round trip rather than reaching the far side.

Hydration also reflects **every** config key once at the end, not just changed
ones, so an island's attribute surface is the same however it was rendered: SSR
writes every declared prop onto the tag, while a client-side parent's render
writes only the ones it interpolated.

### Four rules have exactly one home each

`isLiveField`, `isBooleanField` and `attributeFor` (all `types.ts`), and what a
value renders as when it is nothing, are asked from several places that must
never disagree:

- **`isLiveField`** - reflection, attribute observation, the dirty flag and the
  property setter, all in element.ts. A disagreement between them is a
  state-corruption bug, not a cosmetic one.
- **`isBooleanField`** - `resolve` (html.ts), which decides what a hole in an
  attribute position means; `writeAttributes` (server.ts), which writes an
  island's props onto its tag; and reflection and the pre-hydration property
  setter. A disagreement means the same markup means two different things in two
  places. The browser asks nothing: `resolve` records the answer on the hole as
  `kind: "boolean"`, and `patch` reads that, so there is no second opinion for
  it to hold.
- **`attributeFor`** - which attribute name an attribute travels as, asked by
  `observedAttributes`, reflection, hydration, the server's `writeAttributes`,
  and both sides' prop lookup. A disagreement means an island stops responding
  to its own attribute.
- **Nothing renders as nothing** - `null` and `undefined` are one case, and both
  text builders open with it: `attributeText` (lib.ts), which every attribute
  position and the browser's text position go through, and `childText`
  (html.ts), which is the server's text position. The first is what a
  conditional branch evaluates to, the second what an optional read
  (`ancestors.get(tag)?.owner`) hands back, and neither is a value an attribute
  can hold. A disagreement means the same template renders two things - which it
  did, before the two agreed: a `null` segment of a partial attribute value
  emptied server-side and rendered "null" in the browser.

The first two answer from the field's declared _value_, never its name: a
boolean called `isopen` is a boolean attribute, and a string called `disabled`
is not.

Because an object field reflects like any other, config fields are no longer all
primitives, and `Object.is` is no longer a complete equality check. `sameValue`
(`types.ts`) is the one deep comparison in the codebase, and the three callers
that need it - the no-change guard in `attributeChangedCallback`, `_commit`'s
changed-key set, and `_reflect`'s round trip - are exactly the three that would
otherwise loop or report forever, since parsing an attribute yields a fresh
object every time. It uses `Object.is` at the leaves, which is what keeps `-0`
distinguishable.

### An attribute's name is its schema key, lowercased

HTML has one spelling for an attribute name. The parser lowercases what it
reads, `setAttribute` lowercases what it writes, and `attributeChangedCallback`
is called with the lowercased name whatever `observedAttributes` holds - so a
schema whose keys travelled as declared would have `observedAttributes` watching
for a name the DOM never delivers, and a `maxCount` field would hydrate and
reflect while quietly ignoring `el.setAttribute("maxCount", "9")`.

So a key is lowercased on its way to the DOM and resolved back on the way in:
**`attributeFor`** is that lowercasing and **`keyFor`** its inverse, memoized
per schema. Between them every side of the wire agrees, and the key itself is
untouched everywhere an author sees it: the schema, `render`'s argument, an
action's result and `element.maxCount`. Reads are case-insensitive on both
substrates, so a call site may write the attribute either way; only emitted
markup picks a side.

There was, until 0.1.0, a second enforcement: `WireNames<S>` rejected any key
that wasn't already lowercase, on the grounds that a `maxCount` field would be
"read back under a name the schema doesn't know". That is not true of this
implementation and never was - `keyFor` is exactly the lookup that makes it
work, and `element.test.ts` and `wire-format.test.ts` pin a camelCase field
through hydration, reflection, attribute observation, SSR and a property
binding. A rule the runtime deliberately supports and the checker forbids is one
rule too many, so the checker's half is gone and `SchemaField` now polices the
array case alone - a schema value is a string, a number, a boolean or a nested
record of those, and an array matches none of them.

Dash-case (`max-count`) was the alternative, and is what most custom-element
libraries do. It was rejected because it makes the attribute name no longer the
attribute: every read, write and observation would need a translation in both
directions, and the mapping would have to be learned. Lowercasing is what the
platform already does to every native element's attributes, and costs a
component author nothing.

### A nested island is a boundary in the event walk

`_handle` (element.ts) walks up to the nearest registered tag first and starts
its search for an `on-<event>` from there, discarding any match below it.
Without it, a child's own `on-change="update"` would shadow the
`on-change="save"` its parent put on the island tag, and `"update"` would be
looked up in the _parent's_ actions, where it silently isn't found. The island
element itself is still a candidate, checked after the reset, since that's
exactly where the parent's attribute lives. An _unregistered_ custom element
isn't a boundary, consistent with island expansion leaving unknown tags alone.

### Event names are read from template source text

`eventNames` (patch.ts) regexes the template's static text, not the parsed
attributes. The HTML parser ASCII-lowercases attribute names and event names are
case-sensitive, so a listener bound from a parsed `on-pickitem` would never hear
the `pickItem` a `pickItem` action announces. Attribute names are always literal
text in a tagged template, so a template's set is complete the moment it's
prepared, and it survives minification.

Binding therefore _follows_ rendering: what to bind is read out of the markup
that just rendered. A render is synchronous and nothing can fire an event
mid-render, so "after" is as good as "before".

### The hole walk happens once, on the detached clone

`collect` walks the fresh fragment a single time, turning every marker the
parser preserved into a part: a comment marker becomes a child part, and an
attribute value containing one becomes a value part - which may carry several
holes, when the value was written with static text between them. `create` then
commits every part and only afterwards inserts the nodes, so a nested custom
element is upgraded already holding real attributes rather than marker text.

The walk is done on the clone rather than remembered from the template because
parts hold node references, and those are per-instance even though the shape
they were derived from is not. `templateFor` caches the parse; `collect` cannot
be cached with it.

Two orderings inside that one walk are load-bearing. A child part's
`staticNext` - the node it sits in front of - is computed **before** the markers
are removed, since removing them is what would otherwise leave a hole unable to
say where it belongs. And the markers are removed at all because a surviving one
would be found again by the next walk over those nodes, putting every hole after
it against the wrong `values` index.

### Hydration adopts the server's nodes, and rebuilds only when it can't

The first render of a served island claims the markup it finds. `adopt` walks
the parsed template beside the served subtree: a tag for a tag, a comment for a
comment, static text character for character, and a hole's own text checked too,
since that is what says where the served text node ends and the next static
begins. Text nodes are split at those boundaries, so what a hole ends up owning
is the same node a fresh render would have built. What it produces is an
ordinary `Instance` - the same parts, the same `staticNext`, the same grouping -
so every render after the first is the patch path unchanged.

Two things it deliberately does **not** compare:

- **Holes are written, not compared.** The render's value is the answer, and the
  commit has to write it anyway; comparing first would pay for the same string
  twice. So a served attribute that is merely _stale_ is corrected in place.
- **An island's static props are written, not compared.** A tag is rewritten on
  the way out with the _resolved_ value of every declared prop, so the text a
  call site wrote (`size="notanumber"`) is not the text that comes back
  (`size="20"`). Asserting the call site's own text back onto the tag is what
  keeps the browser resolving and reporting a prop for itself, exactly as it
  would on a tag it had just built. Everywhere else a static attribute is part
  of the shape, and a disagreement is a mismatch.

A mismatch is not an error to throw: the walk abandons, `hydration-mismatch` is
reported, and the subtree is rebuilt exactly as every first render did before -
so the worst case is one wasted walk over markup that was going to be replaced.
Nothing is claimed that matters before the abandonment, because the rebuild
clears the subtree wholesale.

The gain is two-fold and only one half is speed. Hydrating 200 islands in
Chrome: ~2.0ms of script and ~1.8ms of forced layout before, ~1.75ms and ~0.1ms
after - the layout, not the script, being the bulk of it, since a rebuild
invalidates every node it replaces. The other half is that the nodes survive:
focus, selection, scroll position, an open `<details>`, a half-run transition
and a typed-in value are all things the markup does not describe and a rebuilt
node cannot carry.

### A child hole's anchor is resolved per write

The next thing along may be another hole rather than a static node. Two adjacent
holes (`` html`<p>${a}${b}</p>` ``) have no static sibling between them, so
resolving once to "the next static sibling, or null" gives both of them "append
to the parent" - right until the first rerender, and wrong after it, since
rewriting a hole removes its old nodes and inserts new ones. So `anchorFor`
looks along the holes sharing its parent at write time, taking the first node of
the next one that currently has any, and falls back to the `staticNext` recorded
at collection only when none of them do.

### Property bindings are re-asserted after a list reconciles

`update`'s comparison is against what _this parent_ last passed. Once a child
has moved a value itself the two drift, and a parent rerendering with the value
it always had would skip the hole and be unable to take it back - a stuck
component, not merely a stale one.

A `.prop` binding is where that bites, because it writes a live DOM property
that nothing reflects back. So after `list` has matched its items and put them
in order, `reassertProperties` walks each matched instance and commits its
property parts again, against the values it already holds. Every other hole is
left alone: they wrote markup, and markup that hasn't changed doesn't need
rewriting.

The list path is where this is needed rather than a general rule, because a
content match is precisely the "parent's values unchanged" case - the one time
an instance is reused without a single hole being written - and it is where a
child is most likely to have drifted.

### List reconciliation matches on content

No key prop, and not positional. Each prior item is pooled under its **group**
(the `key` of the call site that produced it, by reference; plain text shares
one symbol) and a **fingerprint** (`JSON.stringify` of its values, or the text).
Each pool entry is a FIFO queue, so N duplicates match N new items in stable
order. Anything unmatched falls back to positional patching. Fingerprinting is
deliberately fallible: a values array `JSON.stringify` can't handle yields
`undefined`, opting that item out rather than throwing.

A write is therefore decided in full before anything is touched - matched, then
paired positionally, then anchored - and only then carried out. The anchoring
pass walks backwards over those decisions to give each content the first live
node after it, so **a genuinely new item is mounted where it belongs**. Mounting
it at the hole's own anchor instead (the far end of the list) and leaving
placement to sort it out is what a single prepend used to cost: every following
item was shuffled into position, and a shuffle is a disconnect and a reconnect
to any island inside it. Prepending one item to a list of N islands cost N
teardowns; it now costs none.

Materialization itself runs **forwards**, which matters beyond tidiness: writing
a hole can have effects outside its own element - `.selected` on one `<option>`
deselects its siblings, as does `.checked` on a radio - and the list's own order
is the one an author expects those to resolve in, last write winning, exactly as
duplicate `selected` attributes resolve in static markup.

Placement is separate from all of it, and runs **backwards from the anchor**: a
node already immediately before the node that should follow it is left alone.
Re-inserting a node already in position is still a remove and an insert, which a
nested island can't tell from a real move - it would clean up and re-run its
effects, resubscribe its sources and re-resolve its ancestors on every one of
its parent's renders. Walking backwards is what makes "already in position"
answerable at all, since a node's position here _is_ what follows it. A
genuinely reordered list still moves the minimum: reversing two items moves one
of them.

A move that does happen goes through `insert`, which prefers **`moveBefore`** -
the platform's own "move without disconnecting", which keeps a custom element
connected across the move and so costs a reordered island nothing at all. It is
feature-detected, guarded to a node already in this parent, and wrapped in a
`try` because it throws rather than degrading for the cases it can't do;
`insertBefore` is the fallback and the answer for every fresh node. jsdom has no
`moveBefore`, so the suite exercises the fallback throughout and pins the
hand-off itself with a stub.

### `patch`'s event collection box is saved and restored, not reset

Attaching a fragment upgrades the islands in it synchronously, so a child
hydrates and patches itself _inside_ its parent's patch. Each call keeps its own
names, which is what stops a parent binding an event only its child's markup
contains.

### Whitespace collapsing exists because of the formatter

`deno fmt` reformats every `html` tagged template onto multiple indented lines
regardless of how the call site was typed, so without `collapse` the project's
own `fmt` task would inject layout whitespace into every multi-line template's
output. The rule approximates what an HTML parser does; `<pre>` and `<textarea>`
are exempt.

Only a run containing a newline is layout at all -
`<div>  <span>x</span>  </div>` keeps its spaces, because a space someone typed
on one line is a space they meant. What happens to a newline run depends on what
it sits between, and there are two answers rather than one:

- **A run that is the whole of its segment disappears.** `tokenize` never leaves
  two text tokens adjacent, so such a run has a tag on either side of it and no
  word for it to be the space between. Whether those tags are inline is not
  consulted, and deliberately: the case this covers is one `<a>` a formatter
  left on a line and another it wrapped because an interpolated attribute made
  the line long. The two are the same markup, so they have to render the same,
  and a rule reading the tags' CSS defaults would have said otherwise.
- **A run with running text on one side collapses to a single space**, unless
  the other side is a block tag, where a browser would show nothing either.
  `<i>compiler</i>\nwhich translates` keeps its space by this clause; an unknown
  tag counts as block, so an island's own tag gets no stray spaces.

A hole is content, not a boundary: `HOLE` is an ordinary character in the joined
template, so a segment holding one is never whole-whitespace and the space
beside an interpolation survives, the same as the space beside a word.

The tag scanning here (and `scan`, which decides where each hole sits) is a
textual approximation, not a parser: a `>` inside a quoted attribute value is
misread as closing the tag. Island expansion is the exception - server.ts's
`TAG` alternates over quoted values before plain characters, because the tag it
is reading is the one whose attributes carry a component's props.

Where that approximation runs out, it degrades rather than throwing. A hole
inside a tag but outside any attribute's value (`<input ${x}>`, or
`<input a="1" ${x}>`) is not a supported pattern - `scan` finds no open
attribute to write into, records the hole as `kind: "none"`, and `write` gives
it the same plain-text treatment a child hole gets, which is at least visible in
the output. `templates.test.ts` pins both of those.

### `unsafeHtml` is expanded like any other markup

`unsafeHtml` builds an `Html` whose statics are the string and whose holes are
empty, which is all it takes: a nested result is spliced by `childText` into the
parent's `raw`, and the browser parses it as that instance's template. It is the
private helper `storeSeeds` was already using, exported.

The decision it carries is what island expansion does with it. `expand` runs
once over the finished markup at the top, by which point a raw string is
indistinguishable from the markup around it - so a registered tag inside it is
rendered as that component, with the attributes the string carries. `storeSeeds`
escapes every `<` in its JSON to stay out of exactly that.

Exempting raw segments from expansion was the obvious alternative and is not
possible: the browser side reaches this markup through `template.innerHTML`, so
the parser builds the element and it upgrades, and nothing in a string can stop
it. The server would then emit an unexpanded tag where the browser emits an
expanded one, which is the one disagreement this library exists to prevent.
Escaping `<`, the other way out, leaves something that isn't markup.

So expansion applies, and the precondition is stated in terms of it: this takes
markup you trust, not merely markup you did not write. Sanitising is the
application's job - a sanitiser is a security promise a template library cannot
keep on someone else's behalf, and shipping one would imply it had.

The identity is deliberately per-call. `templateFor` caches on `result.key` and
`commitChild` compares it, so a fresh key means the nodes are rebuilt rather
than patched every time - the cost of `innerHTML`, which is what the content
usually needs anyway. Keying on the markup string instead would make the cache
unbounded in precisely the case that rebuilds most, where the markup is
different on every render.

### Two rewrites of the template markup before parsing

Both live in `buildMarkup` (patch.ts), operate on the joined template string,
and touch only tags the registry knows - an unknown hyphenated tag is left
exactly as SSR leaves it, so that path stays identical on both sides.

- **The `SELF_CLOSING` rewrite.** `<my-island />` is self-closing in an `html`
  template and in SSR output, but not to the HTML parser: a trailing slash is
  ignored on anything that isn't a void or foreign element, so every following
  sibling would parse as that component's child and then be wiped by its own
  first render.
- **`markChildren`** (server.ts, shared with the server for exactly this
  reason). Content between a registered tag's own tags is that component's
  `args.children`, and `_capture` knows one way to find it: the
  `<!--children:tag-->` marker pair, stamped with the tag whose render wrote it
  so an island whose own pair is not the first in its subtree — a nested island
  rendered before the children hole, or its own children projected into a nested
  island — still finds its own. SSR writes that pair, so without the same
  rewrite here a client-side parent's call-site children would be captured as
  nothing and wiped by the child's first render - the same template projecting
  children on one substrate and discarding them on the other, silently. It has
  to happen in the markup rather than in the live DOM, because a tag upgrades
  the instant it is inserted. Empty content gets no markers at all, and SSR
  builds no projection for it either, so a component asking whether it was given
  children reads `args.children === null` on both substrates.

Event names are read off the markup _before_ these rewrites, from the source
text (see above).

### `on-<action>` survives on both substrates

The obvious reading is that a parent's `on-<action>` on a child island's tag is
the parent's business and has no place on the child - which is why island
expansion used to drop it server-side. But the delegated listener resolves
_which_ action fired by walking the DOM from `event.target` for that attribute,
so it is load-bearing in the browser and can't be dropped there.
`writeAttributes` (server.ts) therefore writes back every authored attribute
that isn't a declared prop - `on-<action>` along with `class`, `id` and
`data-*` - and the two sides write the same markup. It is inert in server output
until the parent hydrates, whose own render asserts it again.

### `actions` has to be written above `effects`

An effect's `element` is the component's own, typed with a property per declared
attribute and a method per declared action - which means its type is read off
the `actions` map written beside it. TypeScript infers a call's type arguments
from an object literal by walking its properties in the order they were written,
and defers the context-sensitive ones (every function in the literal) to a
second pass within that same order. So an `effects` block written _above_
`actions` is typed before the actions map has contributed anything, and
`element` comes out with no methods on it.

There is no formulation that removes the dependency: the element type has to
come from somewhere, and the only place it can come from is the same literal.
The ordering is the natural reading order anyway - what a component does, then
the imperative setup around it - and every example in `README.md` is written
that way.

### The reserved names are written out, because there isn't always a prototype to ask

`key in HTMLElement.prototype` can't be the collision test, for two reasons. The
server has no `HTMLElement` at all, and a colliding name is a mistake in the
definition rather than a fact about the page - so `define()` runs its name
checks before the no-DOM return, and a build-time render reports them. And jsdom
has no `contentEditable`/`inert`/`popover`, and no
`showPopover`/`animate`/`scrollIntoView`, so even in a DOM a prototype check
would let a component declare a name that only collides once the same code ran
in a real browser.

`reservedReason` (define.ts) gives the same answer everywhere by asking three
written-out questions instead: a leading `_`, which the element's own internals
use; `LIBRARY_MEMBERS`, the six members the element class puts on its prototype;
and `DOM_MEMBERS`, the platform's. No prototype is consulted at any point.
`LIBRARY_MEMBERS` is declared `satisfies LibraryMember[]`, so a member added to
the class without being added to the union in contract.ts is a type error rather
than a name the runtime quietly skips.

Names belonging to a _specific_ element class (`<form>`'s `submit`, `<dialog>`'s
`close`, `<input>`'s `select`) are deliberately absent - an island extends
`HTMLElement`, so nothing of theirs is in the way, and all three are natural
action names.

### Server-side ancestor resolution is a stack, not a tree walk

`render` calls nest exactly as deeply as the islands they render, so the call
stack already _is_ the ancestor chain; the `stack` behind `inRender`
(context.ts) just makes it queryable by tag name. It's a module-level singleton
reused across every unrelated `html()` call in the process, hence the
`try`/`finally` that pops it. `ancestorFrame` skips the last frame - that is the
component asking - so a component nested inside another instance of its own tag
never resolves itself, the same self-exclusion the browser gets by starting its
walk at `parentElement`.

Call-site children are left unexpanded while the component renders, so the pass
over its own rendered markup expands them exactly once. Expanding them eagerly
renders an island in the children twice.

They are also **a distinct type** (`Children`, lib.ts), which is the one thing
that separates them from any other nested `html()` result - a distinction the
server would otherwise have no reason to draw, since the two splice in through
the same branch. It exists so the server can follow a constraint the browser has
and it doesn't: live nodes can only be in one place. `childText` writes
`CHILDREN_TOKEN` wherever the children were interpolated, and `fill` puts the
content at the **last** token and empties the rest - and `reportChildren` says
so, as the browser does, since a hole silently rendering nothing is the failure
mode hardest to diagnose from the outside. Writing the markup into every hole
would render a different tree from the same template.

### An action may return a function, for the read that has to happen at the commit

An action is handed its attributes at dispatch. For a synchronous one that is
also the commit, so nothing can have moved in between; for an async one, a
result computed from what it read is a value with no record of what it was
computed from, and Womble cannot tell a deliberate overwrite from a lost update.
So the choice is the author's, and the shape is `ActionResult` (contract.ts): an
action - or the promise it returns - may resolve to a function of the
attributes, which `_commit` calls against the values as they stand there.

The same form is on a store, resolved against the store's value in `commit`
(store.ts), so the two surfaces keep the one contract they otherwise share field
for field. Pinned on both at once in `async.test.ts`, which is the point of that
chapter's runner.

### A store is a component's state model with the element removed

The similarity is deliberate and load-bearing: state in, a `Partial` out, merged
one level; actions optionally async, with `pending` and `errors` keyed by action
name and carrying the same clearing rules, and a dispatch handing back the same
receipt an element's action method does. Someone who knows how a component's
actions behave knows how a store's do, and the two are held to it - a commit
always notifies, for the same reason `#commit` always rerenders, and a
synchronous throw propagates rather than landing in `errors`, for the same
reason `#settle` only catches a rejection.

What is absent is absent because there is no element, not because it was
skipped: no render, no attributes, no announcing, no per-instance identity, no
`ActionArgs` (one call path, and it isn't a DOM event). Its arguments need no
declaration and are not limited to what an attribute can carry, for the same
reason: nothing here goes via the DOM.

**State sits behind `get` and actions behind `dispatch`**, rather than being
properties and methods the way a component's are. A component is a DOM object
and its public interface has to look like one; a store is a plain module object,
so keeping both behind accessors leaves its own names free - a store can hold
state called `get` or declare an action called `subscribe` and shadow nothing.
It also makes an unknown action name a report rather than a `TypeError`.

**What a store has that a component doesn't is a schedule.** `coalesce: true`
splits the commit from the telling of it: the state is assigned inline, so a
read is current the moment an action returns, and `notify` is deferred to one
animation frame however many commits land in it. The asymmetry follows from who
writes. A component's action is reached from a DOM event, so it cannot outrun
the screen and needs no scheduler; a store's writer can be a machine's
instruction loop, and `sources` rerenders inline, so one notification is one
full render pass per subscribing element. `scheduled` is cleared before the
flush, so a listener that writes back books the next frame rather than being
swallowed by this one, and a host with no animation frame falls back to a
microtask. Nothing is ever scheduled inside `withStores`: a scoped commit
returns before the scheduler is reached, which makes that a structural guarantee
rather than a guard anyone has to remember.

**Clearing an error is itself a change, and both sides thread it.** A dispatch
drops the action's `errors` entry before running it, and whether that _removed_
anything is carried as `cleared` - to `_after` on an element, and to the
`commit(...) || cleared` that decides whether a store notifies. Without it an
action that commits nothing leaves the far side showing an error that is already
gone. It has to mean _removed_ rather than _asked to remove_, or every dispatch
would render. Only the synchronous path needs it: the async one renders
unconditionally the moment it adds to `pending`. Pinned on both surfaces at once
in `async.test.ts`.

**A store has no schema, and shouldn't.** A `Schema` is a wire-format contract -
`resolveAttributes` (server.ts) resolves-rather-than-rejects precisely because a
page author can type `count="notanumber"`. A store has no such edge: its value
is written by its own actions and read by JS, and its one string round trip is a
seed the server wrote from a value already in the store's own type. Adding one
would have meant extending the schema with an opaque member whose whole meaning
is "exempt from the thing schemas are for", which is the shape of a contract
that isn't one. Partial seeds get what that was reaching for - per-field
transport - with no declaration at all.

### A store's state comes from a scope, a seed, or the module - in that order

`store.ts` is small, but it answers reads from three places, and which one wins
is the whole design.

**A `withStores` scope wins**, and is a module-level stack popped in a
`finally`, for exactly the reason context.ts's ancestor `stack` is one: SSR is
synchronous by construction, so the call stack already _is_ the scope chain, and
nothing here could survive an `await` between the push and the pop. That's why
`withStores` takes a synchronous callback rather than being a thing you await. A
scope nests inside another because the render it wraps does, so it _narrows_
what is around it: a read resolves against every scope on the stack, outermost
first, and `storeSeeds()` emits the whole chain - a store the outer render
seeded and the inner one didn't keeps the outer value, and crosses to the
browser with it. A commit inside a scope writes to the innermost scope rather
than the module, so a store written during a server render still can't leak into
the next request - the failure this whole mechanism exists to prevent, and the
one that would be invisible under test because a single-request test can't see
it.

`pending` and `errors` are deliberately _not_ scoped: they only move on the
async path, and nothing dispatches asynchronously during a server render. Both
are handed out as fresh copies on every read, which is what a component's
`args.pending` and `args.errors` already were - so a reader gets the state at
the moment it asked, and cannot write into the store's own bookkeeping. Putting
one back is `resetStore` (testing.ts), which reaches the closure through a
module-level `WeakMap` rather than through a method, so a capability only a test
should have isn't one more name on `Store`.

**Otherwise a seed left in the page wins, once**, merged rather than assigned -
so a field nobody seeded, the one holding what couldn't be serialized in the
first place, keeps what the module gave it. The browser half has no bootstrap
step to hang adoption off - a store module is imported by the component that
reads it, not by the page - so adoption happens lazily on the first read, and
`get()` is therefore the only way to read a store's value, including from inside
its own actions. An action that read the module value directly would compute
from the value the seed was about to replace. Adoption is keyed on the document
rather than a boolean so a second page in the same process (a test) adopts
again, and the parse is memoized per document so one malformed script is one
report rather than one per store that goes looking for it.

The consequence to respect: **a store can only adopt what the parser has already
reached.** Under the normal arrangement - a deferred module bundle, so every
`define()` runs after parsing - that's the whole document. It stops being true
for a blocking inline script part-way down the body, which is why the seed
script's documented home is the head.

**Otherwise the module's own value**, which is what SSR reads outside a scope
and what a client with no seed script starts from.

`storeSeeds()` escapes every `<` in its JSON, which two unrelated rules each
require on their own: HTML ends a script element at `</script` whatever it is
nested in, and island expansion is a regex over the finished markup, so a seeded
string containing a registered tag name would otherwise be expanded into real
markup inside the script. `<` is an ordinary JSON string escape, so the value
that comes back out is unchanged.

## Testing

```
deno task test
deno task test:coverage && deno coverage coverage --include="src"
```

`test/README.md` is the working practice - the chapter list, the harness API and
the eight rules the suite is held to. What follows is the reasoning behind the
shape, which belongs here rather than there.

- **One file per promise, not per module.** The file list mirrors `README.md`'s
  API section: a single behaviour (what a `Boolean` field does, say) is kept by
  four modules at once, and a reader looking for it shouldn't have to know
  which. `define.ts`, `html.ts` and `patch.ts` have no file of their own, any
  more than `registry.ts` and `lib.ts` do.
- **A rule is stated once and asserted on every substrate.**
  `test/lib/parity.ts` runs a case three ways - the server, a hand-authored page
  hydrating, and a client-side parent writing the tag - because "the server
  resolves this value" and "the browser resolves this value" are two halves of
  one claim. A rule that held on one side only would be the mismatch the whole
  library exists to prevent.
- **A harness owns the scaffolding.** `test/lib/harness.ts` generates tag names,
  renders on the server, loads the page, runs the definitions, drives events and
  captures logs, so the `it` name is the documentation rather than the tag name.
  `ctx.mount` deliberately takes the _realistic_ ordering - server markup
  parsed, definitions after - which is the one a `createElement` test skips.
- **A test that says nothing about reports asserts there were none.** The
  harness asserts the captured list at teardown. This matters more here than in
  most libraries: Womble degrades rather than throwing, so a component that
  never hydrated fails silently and a test without this passes.
- **100% branch, function and line coverage on `src/`** is the bar, with no
  standing exceptions. In practice that means constructing legitimate-if-unusual
  component definitions to reach edge cases through the public API - and, where
  a branch genuinely can't be reached that way, establishing that and removing
  it rather than writing a test for its own sake. `testing.ts` and `mod.ts` are
  excluded by path.
- **Tests import only from `mod.ts` and `testing.ts`.** Implementation details
  are exercised indirectly, through the public functions that use them, which
  keeps the suite coupled to what the library promises rather than to how it's
  built today. Two deliberate exceptions: `attributes.test.ts` tests
  `parseValue`/`defaultValueFor`/`validateAttributes` directly, for the few
  schema rules no attribute can reach; and `failures.test.ts` temporarily
  replaces `console.error` to check the default logger's own formatting.
- **`types.test.ts` is checked rather than run.** Its assertions are
  `@ts-expect-error` comments, which fail the run by _not_ erroring, and
  `deno test`'s own type-check pass executes them. That is why the compile-time
  contract lives in a test file rather than in a scratch file.
- **The `registry` is a module-level singleton** shared across the whole run, so
  tag names have to be unique across it; the harness generates them. `deno test`
  runs every file in one process, so every `setupDom()` needs a `teardownDom()`
  - the harness does that in an `afterEach`.
- **A whitespace-sensitive test pins its source with `// deno-fmt-ignore`**, or
  `deno fmt` will silently rewrite the exact whitespace the test exists to
  check. A legitimate use of the directive, and the only one here.
- We use **jsdom** for the browser-only paths, via `testing.ts`'s
  `setupDom`/`teardownDom`. It's a dev-only dependency that never ships to a
  browser; `deno info mod.ts` has no jsdom in its graph, `deno info testing.ts`
  does. Of the DOM shims measured, it was the one whose fidelity matched a real
  browser closely enough to trust - notably for custom-element upgrade,
  `args.children` projection, and HTML's dirty value flag.
- `deno.json` sets `"nodeModulesDir": "auto"`. Without it, a dependency graph
  with more than one coexisting version of a package (jsdom's own
  `whatwg-mimetype`) takes ~30s to resolve on every invocation. If npm-backed
  tests ever feel slow to start, check this first.
- `deno task test` passes `--allow-env` because jsdom's `debug` dependency reads
  `process.env` at import time. Nothing in `src/` or `test/` reads the
  environment.

## Known gaps

Flagged for a later decision rather than guessed at.

- **CSS authoring and scoping.** No convention yet for how component CSS is
  authored, scoped or shipped, given there's no shadow DOM to scope it.
- **No form participation.** A component cannot take part in a `<form>`: there
  is no `formAssociated`, no `attachInternals()`, and so no submitted value, no
  validity state and nothing for a reset to restore. This is the largest hole in
  "an island behaves like a native element", since a form control is the native
  element most worth imitating - `<input>` is where the config/live split, the
  dirty value flag and the `.value` binding all come from, and Womble borrows
  every one of them without being able to join the form they exist for.
  `attachInternals` is in `DOM_MEMBERS` already, so the name is kept clear. What
  it would need: a `formAssociated` opt-in in the definition, a nominated field
  whose value is submitted, and the four form lifecycle callbacks - none of
  which the current definition shape has anywhere to put.
- **An effect follows its own element's attributes and nothing else.** An
  attribute read through `args.ancestors` is another element's `_get`, and is
  deliberately not a dependency: the tracking slot belongs to the element, and
  the ancestor's is empty while the reader's setup runs. The extension is small
  and the plumbing for it already exists - a dependency would become an
  `(element, key)` pair, and the ancestor's `_listeners` set is already the
  channel a commit tells its dependents through - but nothing implements it, so
  a component whose imperative setup is built around an ancestor's state still
  has to reach for `rerun`. Same for a store read inside a setup: `sources`
  re-renders the component and doesn't rerun anything. Pinned in
  `effects.test.ts`.
- **A parameter's type inside `run`.** Declared `params` type every _call site_
  of an action, through `CustomElement<D>`, and are validated against the
  declaration at runtime. What they do not type is `args.params` inside the
  action's own `run`: TypeScript cannot infer one property of an object literal
  from a sibling of the same literal while that literal is what everything else
  is being inferred from. Tying the two together costs every bare action in the
  map the contextual typing of its attributes, which is the worse trade - see
  `ParameterisedAction` in `define.ts`. A real answer would need per-entry
  inference the checker does not offer.
- **Commanding a component that hasn't registered yet.** An action's method
  arrives with the tag's `customElements.define`, one microtask after
  `define()`, so a call before that is a `TypeError` - where the same call one
  microtask later is a silent no-op until the element hydrates. The two windows
  are adjacent and behave differently, and a caller that might be in either has
  to write `?.()`. Neither `customElements.whenDefined` (asynchronous, so the
  command leaves the caller's turn) nor queueing until hydration (an action
  running against state it wasn't written for) is obviously right.
- **No selector on a `source`.** A component rerenders on every notification a
  declared store makes, including for parts of it that component never reads.
  Affordable because a rerender is a hole-diff against unchanged values and
  patches nothing, so the cost is running `render`, not touching the DOM. This
  used to be blocked outright: the `Source` interface transports no value, so
  there was nothing to select _from_. A Womble store now exposes `get()`, so
  `{ from: store, when: (v) => v.filename }` is expressible - for a store, at
  least, which leaves what a bare `{ subscribe }` source does with the option.
- **A source is per definition, not per instance.** Every element of a tag
  subscribes to the same store objects; there's no way to say "this instance
  follows the store named by its own `id` prop". Making `sources` a function of
  state would answer it, and is now unblocked for the same reason the selector
  is, but nothing implements it - and it wouldn't reach call-site children,
  which is the case `ancestors` exists for.
- **A store is process-global unless a render scopes it.** `withStores` is
  opt-in, so a route that forgets it renders against whatever the module
  initialised the store to. That's the honest default - there is no request
  object to hang an implicit scope off - but it means the leak the scope
  prevents is prevented only where the scope is used.
- **`storeSeeds()` is opt-in too**, and omitting it degrades silently: the
  server renders one value and the browser starts from another, which is exactly
  the divergence the rest of the library is built to make structurally
  impossible. Nothing detects it, because the seed script's absence is
  indistinguishable from a page with no seeded stores.
- **Async action staleness.** An action's `attributes` argument is a snapshot
  from dispatch time; two overlapping in-flight dispatches resolve independently
  and the later commit wins on whatever fields it touches, even from an older
  snapshot. Merging rather than replacing narrows this to the overlapping
  fields, but doesn't eliminate it. No generation guard yet. A store's async
  actions inherit this unchanged, which is the intended trade: one caveat to
  learn rather than two.
- **Call-site children are one-way.** A parent can't reach into
  call-site-supplied children and push its own state into them, since that
  content is authored outside the parent's `render` entirely - the same
  limitation React's `children` has. `ancestors` is the escape hatch, opted into
  by the descendant.
- **Mixing `args.children` into a list hole** (`${[...items, view.children]}`)
  works on the server and not in the browser. `childText` recurses into an
  array, so a `Children` in one becomes its token and `fill` places the content;
  `list` (patch.ts) has no such branch, and anything that isn't an `Html` goes
  through `attributeText`, which stringifies the wrapper. An asymmetry between
  the two substrates rather than a shared limitation, and the one place the
  library has one.
- **Hydration eagerness.** All islands hydrate immediately; nothing defers on
  visibility or idle.
- **The children capture takes the first marker pair in the subtree**, which is
  its own for every island the browser builds - their content is nothing but
  that pair - and for a served island whose render reaches its `args.children`
  hole before any nested island. Where a nested island's own pair comes first,
  the capture takes that one instead and the projected content is lost. Adoption
  does not fix it, but it does stop it being silent: the hole then claims nodes
  the capture never took, so the walk abandons and reports rather than rendering
  the wrong children. Fixing it needs each island to know which pair its own
  render wrote - a marker carrying the tag, most likely, which is a wire-format
  change. Pinned as a `[known limitation]` in `hydration.test.ts`.
- **Build tooling and distribution.** Package format, minimum browser support
  target, dev server story.
- **JSX** is a possible future second producer of the same engine input. A
  custom transform would compile JSX directly into an equivalent tagged-template
  call at build time, so the engine would need no changes. Nothing implements
  this.
