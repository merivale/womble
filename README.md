# Womble

Womble is a declarative library for building custom elements. You specify the
attributes an element holds, the actions by which its attributes can be updated,
and how it renders as a function of those attributes. The same definition can be
used to produce HTML on the server and a live element in the browser.

Womble's custom elements are functionally similar to island components from
other frontend libraries or frameworks, but they mimic the interface of native
browser elements rather than inventing a new one.

```js
// simple-counter.js
import { define, html } from "@merivale/womble";

define("simple-counter", {
  attributes: { value: 0 },
  actions: {
    increment: ({ value }) => ({ value: value + 1 }),
    decrement: ({ value }) => ({ value: value - 1 }),
  },
  render: ({ value }) =>
    html`
      <div>
        <button on-click="decrement">-</button>
        <span>${value}</span>
        <button on-click="increment">+</button>
      </div>
    `,
});
```

```js
// app.js
import { html } from "@merivale/womble";
import "./simple-counter.js";

app.get("/", (req, res) => {
  res.send(String(html`
    <html>
      <head>
        <script defer type="module" src="/simple-counter.js"></script>
      </head>
      <body>
        <simple-counter value="3" />
      </body>
    </html>
  `));
});
```

## The Core API

Almost all of Womble's API is just two functions: `define()` to declare an
element, and `html` to produce markup.

`define` takes two arguments: the tag name and a definition object. The tag name
must be a valid custom element name (i.e. it must start with a lowercase letter,
contain a hyphen, and not be one of the reserved names). The full details of the
definition object are described below, but the three core properties are
`attributes`, `actions`, and `render`:

```ts
import { define, html } from "@merivale/womble";

define("simple-counter", {
  attributes: { value: 0 },
  actions: {
    increment: ({ value }) => ({ value: value + 1 }),
    decrement: ({ value }) => ({ value: value - 1 }),
  },
  render: ({ value }) =>
    html`
      <div>
        <button on-click="decrement">-</button>
        <span>${value}</span>
        <button on-click="increment">+</button>
      </div>
    `,
});
```

Only the `render` function is required. `attributes` and `actions` both default
to `{}` if not specified (i.e. if your element has no attributes or actions).

`html` is a tagged template literal that you should use around the markup
returned by an element's `render` function, or for pre-rendered markup on the
server. It's Womble's answer to JSX, and supports efficient re-rendering and
patching in the browser without the need for a virtual DOM.

(This is the same idea as [lit-html](https://www.npmjs.com/package/lit-html).
Install
[the lit-html extension](https://marketplace.visualstudio.com/items?itemName=bierner.lit-html)
in your editor for HTML syntax highlighting and IntelliSense for HTML tagged
template literals.)

### An Element's Definition is its API

Every declared attribute is a property on the element, and every action is a
method, so you can read and control your elements programmatically the same way
you would a native element:

```ts
const counter = document.querySelector("simple-counter");
counter.value; // read state
counter.value = 5; // write state - commits and rerenders
counter.increment(); // run an action
await counter.increment(); // ...and wait for it to settle
```

An action's method returns a `Promise<void>` that resolves once the action has
settled - which for an [async action](#async-actions) means after its own
promise has, and the element has rerendered. A failed action doesn't reject it:
the rejection is recorded in `errors` for `render` to show. Ignore it for a
synchronous action; it's there so that a caller needn't know which kind it is
calling, the way `video.play()` returns a promise whether or not it had anything
to wait for.

That promise is a _receipt_, not a result, which matters when an action's whole
body is a command to something else - a very common shape, and one usually
written as a concise arrow, so the command's promise is what the action returns:

```ts
relay: ({ taskid }, { ancestors }) =>
  ancestors.get("task-board")?.toggleDone({ taskid }), // stays synchronous
```

Womble marks the promises it hands back for a command, so an action like that is
read as what it is - "I passed a command along" - rather than as an async action
with something to wait for. If you _do_ mean to wait, say so, and you get an
ordinary promise with no mark on it:

```ts
relay: async ({ taskid }, { ancestors }) => {
  await ancestors.get("task-board")?.toggleDone({ taskid });
  return { sent: true }; // async: `relay` is in `pending` until this settles
},
```

In addition, every action is also a bubbling event, so a parent can listen for
it with `on-<action>`.

```ts
define("logging-counter", {
  attributes: {},
  actions: {
    log: () => {
      console.log("The counter changed.");
    },
  },
  render: () =>
    html`
      <simple-counter on-increment="log" on-decrement="log" />
    `,
});
```

Note that actions only announce themselves like this when they are triggered by
a DOM event. Method calls are programmatic and stay silent. An action named
after a native DOM event still runs, but never announces, since it would be
indistinguishable from the real thing. You should therefore avoid naming your
actions after native DOM events.

### Attributes

An element's `attributes` is its state schema:

```ts
define("doc-viewer", {
  attributes: {
    language: "en", // a string, "en" by default
    pagesize: 20, // a number, 20 by default
    zoom: 0, // a number, 0 by default
    fullscreen: false, // a Boolean
    owner: { name: "nobody", avatar: "" }, // an object, key by key
  },
  // ...
});
```

These (mostly) follow HTML's rules for attributes:

- **Booleans must default to `false`.** Absence is all a boolean attribute has
  to say false with. Name the flag so absence is its default, as HTML does with
  e.g. `novalidate`. (This holds for a `Live` Boolean too - see below - since a
  live field's attribute is still an attribute.)
- **Absent or unusable values fall back.** A missing attribute takes the default
  silently; a present but unparsable one takes the default, and an error is
  logged in the console.
- **No arrays or functions.** Attributes can be strings, numbers, Booleans, or
  objects containing these. They cannot be arrays, class instances, or
  functions. Callbacks are attached through named actions; arrays or class
  instances should be provided through a store. (Native elements don't support
  object attributes; Womble's elements do.)

You can spell an attribute however you like. HTML has only one spelling for an
attribute name - the lowercased one - so a `maxCount` attribute travels as
`maxcount`, and a call site may write it either way; the declared spelling is
what `render` receives and what `element.maxCount` keeps.

Each attribute becomes a property on the element, and every change is reflected
back to the attribute in the DOM (except live properties - see below). So you
don't need any special Womble developer tools to inspect or modify an element's
state: the browser's own console and developer tools suffice.

> An attribute name must not clash with something the browser already puts on an
> `HTMLElement` - `title`, `id`, `hidden`, `style` and so on. Womble leaves the
> browser's property alone and reports the clash: the attribute itself still
> works and `render` still receives the value, but `element.title` stays the
> browser's. Action names have the same constraint, and additionally must not
> clash with your own attribute names. See [Reserved Names](#reserved-names).

### Actions

An element's `actions` define how it changes state. Each action is a function
that takes the current attributes and returns a partial of the attributes that
changed.

```ts
define("simple-counter", {
  attributes: { value: 0 },
  actions: {
    increment: ({ value }) => ({ value: value + 1 }),
    decrement: ({ value }) => ({ value: value - 1 }),
  },
  render: () => {
    // ...
  },
});
```

The return value is merged into the current attributes (so you don't need to
return any unchanged ones), and then the element rerenders.

Actions that return nothing (i.e. `undefined`) update nothing and don't trigger
a rerender. Use them for side-effects, or simply to tell an ancestor that
something happened: an action that changes nothing still announces itself as an
event, so a child with no state of its own can ask its parent to act just by
triggering an action. That's HTML's own behaviour: like a `<button>` firing a
`click` without changing its internal state.

> Actions take a second `args` argument, which is an object containing various
> additional things an action might want to do its job. These are discussed in
> the detailed sections below.

### Render

An element's `render` function specifies what should be displayed in the DOM, as
a function of the current attributes. It must have no side-effects, and return
an `html` template literal.

```js
define("simple-counter", {
  attributes: { value: 0 },
  actions: {
    increment: ({ value }) => ({ value: value + 1 }),
    decrement: ({ value }) => ({ value: value - 1 }),
  },
  render: ({ value }) =>
    html`
      <div>
        <button on-click="decrement">-</button>
        <span>${value}</span>
        <button on-click="increment">+</button>
      </div>
    `,
});
```

Attributes cannot be functions, so to attach event handlers to native or custom
elements, use the special `on-<event>` attribute. The value is the name of an
action to run when that event fires.

> `render` takes a second `args` argument, which is an object containing various
> additional things an element might care about for rendering. These are
> discussed in the detailed sections below.

### Bootstrapping

Womble has no build step or extra dependencies. Call your element definitions in
a script loaded into the page, and then you can include them in your HTML like
any other element:

```html
<head>
  <script type="module" src="/simple-counter.js"></script>
</head>
<body>
  <simple-counter value="3"></simple-counter>
</body>
```

Import the definition on the server and use `html` to pre-render it:

```js
import { html } from "@merivale/womble";
import "./simple-counter.js";

app.get("/", (req, res) => {
  res.send(String(html`
    <html>
      <head>
        <script type="module" src="/simple-counter.js"></script>
      </head>
      <body>
        <simple-counter value="3" />
      </body>
    </html>
  `));
});
```

In this simple case, you could get away without using `html`, but in general you
should always use it to ensure the server and the client agree exactly on the
markup.

The browser's first render **adopts** that markup: it walks the nodes the server
sent and binds its own template to them, rather than replacing them. So the
nodes a page was painted with are the nodes it goes on using - keeping focus,
selection, scroll position, an open `<details>` and anything else the markup
doesn't describe - and hydration costs a walk rather than a rebuild. Markup that
isn't what the component renders can't be adopted: the subtree is rebuilt
instead, exactly as it always was, and a `hydration-mismatch` report says so.

## The Extras

The core API is enough to build a functioning element, but Womble has various
extra features for more complex use cases.

Most of them arrive through the second argument to one of your three kinds of
function. Here is the whole of it in one place; each entry is explained in the
sections that follow.

`render(attributes, args)` gets:

- **`args.children`:** the call-site content, or `null`.
- **`args.ancestors`:** a map of the declared ancestors, read-only.
- **`args.pending`:** a read-only `Set` of the names of asynchronous actions
  currently in flight.
- **`args.errors`:** a read-only `Map` of asynchronous action names to whatever
  that action rejected with.

`action(attributes, args)` gets:

- **`args.params`:** the action's declared parameters, parsed.
- **`arg.event:`** the DOM event that triggered it, or `null`.
- **`args.element`:** the element carrying the matching `on-<event>` attribute,
  which is not necessarily `event.target` (that may be a descendant of it - e.g.
  an icon inside a button). For a programmatic call it's the element itself.
- **`args.ancestors`:** a map of the declared ancestors, live.
- **`args.rerun`:** asks for a named effect to be run again.

`effect(args)` gets:

- **`args.element`:** the element itself (after it's rendered).
- **`args.ancestors`:** a map of the declared ancestors, live.

### Action Parameters

An action can take additional parameters after the attributes bag. These must be
declared with defaults similar to the way attributes are, and will then be made
available to the action via its second `args` argument.

```ts
define("simple-counter", {
  attributes: { value: 0 },
  actions: {
    increment: {
      params: { amount: 0 },
      run: ({ value }, { params }) => ({ value: value + params.amount }),
    },
  },
  render: ({ value }) =>
    html`
      <div>
        <span>${value}</span>
        <button on-click="increment" data-amount="3">+3</button>
        <button on-click="increment" data-amount="5">+5</button>
      </div>
    `,
});
```

When calling an action from markup, pass the parameters as data attributes on
the calling element (as shown above). When calling an action programmatically,
pass them directly to the function call:

```ts
counter.increment({ amount: 5 });
```

Action parameters follow the same rules as attributes, and for the same reasons
(Booleans must default to `false`; absent or unusable values fall back; arrays,
class instances, and functions are not allowed). Whichever route triggered the
action, an absent parameter takes its declared default silently and a present
but unusable one takes it and is reported.

> Inside `run`, `params` is deliberately loose: TypeScript cannot infer one
> property of an object literal from a sibling property of the same literal
> while that literal is itself what everything else is being inferred from, and
> tying `params` to its own declaration would cost every plain action in the map
> the typing of its attributes — a much worse trade. Every _call site_ is
> checked against the declaration (`counter.increment({ amount: "5" })` is a
> compile error), and the values are validated against it at runtime.

### The Event that Triggered an Action

The second argument passed to an action also includes the `event` that triggered
that action (if any; this is set to `null` for programmatic calls). This is
useful for preventing default behavior or reading values from the event target.

```ts
define("logging-counter", {
  attributes: {},
  actions: {
    log: (_, { event }) => {
      console.log(`The counter changed to: ${event.target.value}`);
    },
  },
  render: () =>
    html`
      <div on-increment="log" on-decrement="log">
        <simple-counter value="3" />
      </div>
    `,
});
```

> Note that you can in principle use `event.target.dataset` to read the data
> values of the element that triggered the action, but in general you should use
> the `params` for this instead (as shown above). The action parameters are
> already parsed as the correct type for you, and will be available whether the
> action was triggered by a DOM event or programmatically.

### Controlled Inputs

Some browser elements have properties that cannot be controlled by setting their
attributes, e.g. `value` on an `<input>` or `checked` on an
`<input type="checkbox">`. The value passed to these attributes serves as the
_initial_ value, but after that the element itself is in control, and does not
reflect its internal value back to the attribute.

Womble respects this standard browser behaviour by default. If you want to
control properties like these, you can do so with the special `.value` or
`.checked` attributes. When doing so, however, be sure to listen for changes in
the parent as well, to avoid going out of sync.

```ts
define("controlled-input", {
  attributes: {
    label: "",
    value: "",
  },
  actions: {
    setValue: (_, { event }) => ({ value: event.target.value }),
  },
  render: ({ label, value }) =>
    html`
      <label>
        ${label}
        <input type="text" .value="${value}" on-input="setValue" />
      </label>
    `,
});
```

### Live Properties

Your custom elements can declare their own properties like `value` or `checked`
with the `Live` helper.

```ts
define("star-rating", {
  attributes: {
    value: Live(0),
    max: 5,
  },
  // ...
});
```

Live properties behave the same way `value` and `checked` do on native elements.
Passing values to them through attributes seeds them with an initial value, but
after that the element itself is in control, and the value is not reflected
back - unless you explicitly take control again using the same pattern as above
(the `.prop` attribute syntax works for live properties on your own elements the
same way as for native elements).

A live Boolean property must still default to `false`, exactly like a regular
Boolean attribute. `Live` changes what the attribute _means_ - a seed rather
than a value - but not what it can say, and an attribute that can only be
present or absent has nothing to seed `false` with when `true` is the default.

### Children

Custom elements can include children just like native elements. These are made
available through the `children` property of the `render` function's second
`args` argument. Interpolate `${children}` to include them in the render output.

```ts
define("styled-wrapper", {
  render: (_, { children }) =>
    html`
      <div class="lots of stylish classes">${children}</div>
    `,
});
```

Three things to know about them:

- **`children` is `null` when the call site supplied none.** Interpolating
  `null` renders nothing, so the example above needs no special case for it.
- **`children` is opaque.** Interpolating it is the only thing to do with it. It
  genuinely is two different things - live DOM nodes in the browser, a
  description of the markup on the server - and there's nothing useful you could
  read off it that would work in both places.
- **Children are captured once**, when the element hydrates, and projected into
  the render output wherever you put them. They are never rerendered on the
  parent's account, and the parent has no way to reach in and rewrite them. If a
  descendant needs to read something from an ancestor, that's what `ancestors`
  is for.

### Ancestors

Ancestors can pass attributes down to their descendants, but sometimes this is
tedious (e.g. for lots of attributes, or through a deep tree structure). And
ancestors have no way of passing callbacks down to their descendents.

The solution to both of these problems is the `ancestors` property: any element
can declare an array of ancestors it's interested in. It will then receive a map
of the closest such ancestors (in the second argument passed to both `render`
and any of its actions), and - crucially - will be rerendered when that
ancestor's state changes.

```ts
define("task-item", {
  attributes: { taskid: 0, label: "", done: false },
  ancestors: ["task-board"],
  actions: {
    flip: ({ taskid }, { ancestors }) => {
      ancestors.get("task-board")?.toggleDone({ taskid });
    },
  },
  render: ({ label, done }, { ancestors }) => {
    const board = ancestors.get("task-board");
    return html`
      <span>${label}</span>
      <span>${board?.owner}</span>
      <button on-click="flip">${done ? "✓" : ""}</button>
    `;
  },
});
```

An element only ever resolves ancestors it declared, and only ever upwards: the
nearest matching element above it in the tree, or `undefined` if there isn't
one. Anything that isn't below an element in the tree reaches it the other way,
through the element itself (`document.querySelector(...)`).

The map an _action_ receives holds the live elements, so an action can read
their attributes and call their methods, as above. The map `render` receives is
read-only: it has a property per attribute and no methods at all. Two reasons,
which are really the same reason:

- `render` runs on the server too, where there is no live element to call a
  method on - only a lightweight stand-in carrying the ancestor's attributes.
- `render` must be a pure function of its arguments in any case. It is called
  again on every change, and anything it did besides returning markup would
  happen again with it.

In TypeScript this is enforced rather than merely advised: a `render` that tries
to call an ancestor's method doesn't compile. See [TypeScript](#typescript).

### Async Actions

Actions can be asynchronous, returning a promise of the partial attributes to be
updated (or `undefined` for purely side-effecting actions).

The second argument to `render` also includes `pending` and `errors`, which
record the state of any async actions that are currently running or have failed.
The former is a `Set` of action names, and the latter is a `Map` of action names
to whatever that action's promise rejected with.

```ts
define("save-button", {
  attributes: { saved: false },
  actions: {
    save: async ({ saved }) => {
      await api.put();
      return { saved: true };
    },
  },
  render: (_, { pending, errors }) =>
    html`
      <button on-click="save" disabled="${pending.has("save")}">
        ${pending.has("save") ? "Saving..." : "Save"}
      </button>
      ${errors.has("save")
        ? html`
          <p class="error">Could not save.</p>
        `
        : null}
    `,
});
```

Both are keyed by action name, and for the same reason: actions are tracked
independently, so any number of them can be in flight or have failed at once. An
element rerenders as soon as an action's promise is handed over, so `render` can
show in-progress UI without any wiring, and again when it settles. An error
stays in the map until that same action runs again. A rejection is never thrown
or left unhandled - showing it is up to `render`. Both are always empty on the
server, where nothing can be in flight.

Calling an async action as a method hands you a promise of its settlement, so a
caller outside the element can wait for one: `await saveButton.save()`. A
store's `dispatch` hands back the same thing. Either resolves whether the action
succeeded or failed - a rejection lands in `errors`, not in this promise.

#### Computing from attributes that may have moved

An action is handed its attributes when it is _dispatched_. For a synchronous
action that is also when it commits, so the two are the same thing. An async one
can take long enough for something else to commit first, and then a result
computed from what it read is out of date - it would write back a value that
undoes whatever landed while it was waiting:

```ts
// If anything else commits `count` while `api.put()` is in flight, that write
// is lost: this commits the count as it stood when `save` was dispatched.
save: async ({ count }) => {
  await api.put();
  return { count: count + 1 };
},
```

For that case an action may return a **function of the attributes** instead of
the fields themselves. Womble calls it with the attributes as they stand at the
commit, which is the only moment the answer can be right:

```ts
save: async () => {
  await api.put();
  return ({ count }) => ({ count: count + 1 });
},
```

The function is checked exactly as a returned object is - the fields it returns
must be the component's own - and returning `undefined` from it means the same
"no update" a bare `undefined` does. A store action may return one too, and it
is called with the store's value. This only matters for an action that both
reads and takes time; one that returns the fields it is changing outright is
unaffected.

Note that an action's `attributes` argument is a snapshot from the moment it was
triggered. If two calls to the same action overlap and settle out of order, the
later commit still wins on whatever attributes it touches. Since a return value
is merged rather than assigned, that only affects attributes both calls set.

### Effects

An effect is a callback where you can run imperative setup. It receives the
element as a property of its object argument, and returns an optional cleanup
function:

```ts
define("automatic-counter", {
  attributes: { speed: 1000, value: 0 },
  actions: {
    tick: ({ value }) => ({ value: value + 1 }),
  },
  effects: {
    setup: ({ element }) => {
      const interval = setInterval(() => {
        element.tick();
      }, element.speed);
      return () => clearInterval(interval);
    },
  },
});
```

Effects run once after the first render (so the element is available), and are
cleaned up on disconnect.

> Write `actions` above `effects` in the definition. `element` is typed from the
> actions declared beside it, and TypeScript resolves an object literal's
> properties in the order they are written — so an `effects` block written first
> sees the element without its methods. Every example here is in that order
> anyway; it is the reading order too.

An effect follows the attributes it reads. The setup above reads
`element.speed`, so `speed` is one of its dependencies: change that attribute -
from an action, a parent's re-render, a script, devtools - and the effect is
cleaned up and set up again, with the interval rebuilt around the new value.
Nothing is declared, and there is no dependency array to keep in step with the
body.

What counts as a read is what the setup reads _while it runs_:

```ts
effects: {
  setup: ({ element }) => {
    const interval = setInterval(() => {
      if (element.paused) return; // read later: not a dependency
      element.tick();
    }, element.speed); // read now: a dependency
    return () => clearInterval(interval);
  },
},
```

`speed` is read as the setup runs, so the effect follows it. `paused` is read
inside a callback the setup only _installs_ - it runs on a later turn, and sees
whatever the value is then - so changing `paused` doesn't tear the interval down
and build it again. That is what you want from a callback and what you want from
a setup, and neither has to say so. A callback the setup calls _itself_ is
inside the setup, and what it reads counts.

Four things follow from that:

- **Dependencies are recomputed on every run.** A read down a branch this run
  didn't take isn't followed until a run that takes it.
- **A change the setup itself makes doesn't rerun it.** An effect that clamps or
  initialises an attribute it read settles in one run rather than bouncing.
- **Only the element's own attributes count.** One read through `args.ancestors`
  belongs to another element and isn't a dependency; see src/README.md.
- **An `await` in the setup ends the tracking.** Everything after it runs on a
  later turn, so its reads are not dependencies. An `async` effect has a second
  problem anyway - what it returns is a promise rather than a cleanup function,
  so its cleanup is dropped. Do the awaiting inside a callback the setup starts.

Two effects that each change an attribute the other read would ask for each
other forever. Womble stops after ten reruns per declared effect and reports it
rather than recursing until the stack gives out.

For an effect with no dependency to follow - one whose setup reads no attribute
at all, or reads it somewhere that deliberately isn't tracked - `rerun` asks for
the same thing explicitly, from an action's second argument:

```ts
define("automatic-counter", {
  attributes: { speed: 1000, value: 0 },
  actions: {
    tick: ({ value }) => ({ value: value + 1 }),
    resync: (_attributes, { rerun }) => {
      rerun("setup");
    },
  },
  effects: {
    setup: ({ element }) => {
      // as above
    },
  },
});
```

Either way the effect is cleaned up and rerun _after_ the commit has landed and
the element has rerendered, so the new setup's read of `element.speed` reflects
the new value rather than the one it started from. For an async action that
means after its promise settles. `rerun` with a name that isn't an effect does
nothing, and an attribute that both changed and was named by `rerun` is one
rerun rather than two.

Two more things worth knowing:

- **An effect that throws doesn't take anything else down.** Failures in setup
  or cleanup are reported and swallowed, so one broken effect can't block
  hydration or stop the other effects running.
- **Moving an element in the DOM tears its effects down and runs them again.**
  That's a real disconnect followed by a reconnect at the platform level, and
  the element's store subscriptions and ancestor lookups are redone around the
  move too. This is what lets an element that has been moved under a different
  ancestor resolve the new one.

### Stores

A Womble element's state is limited to what can be passed via attributes, which
precludes arrays and class instances. And sometimes state doesn't belong to any
one element on the page. Stores are the solution to both of these problems.

```ts
import { store } from "@merivale/womble";

export const board = store("board", {
  state: { tasks: [], saved: true },
  actions: {
    append: ({ tasks }, { title }) => ({
      tasks: [...tasks, { id: nextId(), title }],
      saved: false,
    }),
    save: async ({ tasks }) => {
      await api.put(tasks);
      return { saved: true };
    },
  },
  coalesce: true, // optional flag for frequently updated stores (see below)
});
```

The first argument to `store` is the store's id. This is used for synchronising
between the server and client, if seeding stores on the server (see below).

The first argument to a store action is the current state of the store, and the
action should return any state properties it wants to update - just as with
element actions. Note, however, that action _parameters_ on stores are
different: you do not have to declare them separately with defaults, nor are
they limited to valid attributes. This is because nothing here has to go via the
DOM. These are just regular functions you call programmatically.

Stores expose `.get(property)` and `.dispatch(action, args)` methods for reading
their state and triggering their actions respectively. `dispatch` returns the
same kind of receipt an element's action method does - a `Promise<void>` that
resolves when the action has settled, already resolved for a synchronous one -
so `await board.dispatch("save")` works, and an action whose whole body is a
`dispatch` stays synchronous. An element's attributes are properties and its
actions are methods because an element is a DOM object with a public interface
to match; a store is a plain module object, so it keeps its state behind an
accessor and leaves its own names free.

To wire up an element to a store, add that store to the element's `sources`
array. It will then be rerendered whenever the store's state changes. Read the
state through the store itself, from wherever you need it. There's no snapshot
passed in, because the store is already in scope.

```ts
define("task-board", {
  attributes: { filter: "all" },
  sources: [board],
  render: ({ filter }) =>
    html`
      <ul>${board.get("tasks")
        .filter((task) => filter === "all" || task.status === filter)
        .map((task) =>
          html`
            <li>${task.title}</li>
          `
        )}</ul>
    `,
});
```

There's no selector and nothing to memoise: an element subscribed to a store
rerenders on every notification it makes, including for parts of the state that
element never reads. That's affordable because a rerender with nothing to change
patches nothing. A store written faster than the screen refreshes should set
`coalesce: true` rather than have Womble schedule on its behalf.

Stores also have a `pending` set and an `errors` map, holding exactly what the
`render` argument's do and clearing on the same rules. Both are read-only
copies, taken when you read them. Use these to check the status of any
asynchronous actions on the store. Note that they are shared, because the store
is: a failure raised by one element's button is visible to every element reading
that store. That's usually what you want - the operation failed for everyone -
but it's a wider blast radius than an element's own `errors`, which belong to
that one element.

Stores also have an `id` and a `subscribe()` method, required to make things
work under the bonnet, and a `seed()` method explained below.

> `sources` is not limited to Womble stores. Anything with a
> `subscribe(listener)` method that hands back an unsubscribe function will do -
> which is the shape most state libraries already produce. Womble subscribes
> when the element connects and unsubscribes when it disconnects; everything
> else is up to the store developer, and you just need to make sure you operate
> it in the appropriate way inside your `render` functions.

### Seeding Stores on the Server

When you render an element on the server, you can seed its stores with initial
state using `withStores()` and `storeSeeds()`.

```ts
import { html, storeSeeds, withStores } from "@merivale/womble";
import { doc } from "./store.js";

app.get("/edit/:name", (req, res) => {
  res.send(withStores(
    [doc.seed({ name: req.params.name })],
    () =>
      String(html`
        <html>
          <head>
            ${storeSeeds()}
            <script defer type="module" src="/client.js"></script>
          </head>
          <body><file-title /></body>
        </html>
      `),
  ));
});
```

`withStores()` takes an array of stores that have been seeded with initial state
(via the store's `seed()` method), and a callback that returns the markup to
render. The callback runs with those seeds in scope, so that any elements
rendered inside it read the seeded values rather than the store's own.

This matters because a store declared at module level is process-global on a
server: without a scope, one request's value would be every request's value.
Reads _and_ writes inside the callback see the scope, so nothing leaks into the
next request. The callback must be synchronous - the scope lasts exactly as long
as the call.

`storeSeeds()` produces a `<script>` tag that serialises the seeded state into
the page, so that the client can pick it up and continue from there. Put it
ahead of whatever reads it: a store adopts its seed the first time it's read,
and can only adopt what the parser has already reached. Outside a `withStores()`
callback it renders nothing.

A seed is a _partial_, and what you seeded is what crosses. Any state property
no seed mentions starts the browser at the store's own declared value - which is
how a store holding something unserialisable can still seed the properties
beside it. Class instances can only be initialised on the client.

## TypeScript

Womble is written in TypeScript and infers almost everything from the definition
object. In most elements there is nothing to annotate.

### Attributes infer from their defaults

An attribute's declared default _is_ its type. There's no separate type
vocabulary, and so no way for a declared type and a declared default to
disagree:

```ts
define("doc-viewer", {
  attributes: {
    language: "en", // string
    pagesize: 20, // number
    fullscreen: false, // boolean
    owner: { name: "", avatar: "" }, // { name: string; avatar: string }
  },
  render: ({ language, pagesize }) => ..., // both typed, no annotation needed
});
```

A declared literal widens to its own type: `language: "en"` declares a `string`
attribute, not one that can only ever hold `"en"`.

Everything else follows from that. An action's first argument is the attributes;
its return type is a `Partial` of them, so returning an undeclared key, or the
wrong type for a declared one, is a compile error. An action's `params` are
inferred from its own `params` declaration in exactly the same way.

### The checker enforces the attribute rules

One of the rules in [Attributes](#attributes) is checked at compile time, and
the diagnostic quotes the fix:

```ts
define("doc-viewer", {
  attributes: {
    tags: [],
    // ^ [merivale/womble] attribute "tags" cannot be an array - no attribute in
    //   HTML carries a list. Keep it in a store, take it as children, or
    //   declare a string attribute and split it, the way "class" and "rel"
    //   carry theirs
  },
  // ...
});
```

The rest - a Boolean defaulting to `true`, a name that clashes with an
`HTMLElement` property, an action named after a native DOM event - are reported
at runtime by `define()`, because a schema built dynamically or written in plain
JavaScript never reaches the checker at all.

### Declaring an element's type

`define()` registers an element at runtime. The _type_ of that element comes
from the same definition object. Write the definition through `definition()` and
publish its type by augmenting the DOM's own tag-name map:

```ts
// task-board.ts
import { type CustomElement, define, definition, html } from "@merivale/womble";

const taskBoard = definition({
  attributes: { filter: "all", owner: "" },
  actions: {
    toggleDone: {
      params: { taskid: 0 },
      run: (_, { params }) => tasks.dispatch("toggle", { id: params.taskid }),
    },
  },
  render: ({ filter }) =>
    html`
      ...
    `,
});

define("task-board", taskBoard);

declare global {
  interface HTMLElementTagNameMap {
    "task-board": CustomElement<typeof taskBoard>;
  }
}
```

`CustomElement<D>` is an `HTMLElement` with a writable property per declared
attribute and a method per declared action - the element's public API, exactly
as [described above](#an-elements-definition-is-its-api). That one augmentation
is what makes the element typed everywhere the browser already knows about tag
names:

```ts
const board = document.querySelector("task-board");
if (board) {
  board.owner; // string
  board.filter = "done"; // fine
  board.toggleDone({ taskid: 3 }); // fine, params checked
  board.toggleDone({ taskid: "3" }); // compile error
}
```

`definition()` is an identity function at runtime and does nothing but infer. It
exists because there is no way to write this with a type annotation or a
`satisfies` clause: both need a type to check against, and a type has no schema
to check the attribute rules against, nor any way to give `render` its argument
from the `attributes` written beside it. Passing the definition straight to
`define()` infers just as well - `definition()` is for when you want to name it,
which is what `CustomElement<typeof ...>` needs.

It is called `CustomElement` rather than `Element` because `Element` is the
DOM's own, and importing a second one would shadow it in every module that did.

### `render` gets read-only ancestors

The two sides of `ancestors` are typed differently, for the reasons given under
[Ancestors](#ancestors):

- **In an action or an effect**, `ancestors.get(tag)` returns
  `CustomElement<...> | undefined` - the live element, methods included.
- **In `render`**, it returns `Readable<...> | undefined`: a readonly property
  per declared attribute, and nothing else.

This way, the rule that `render` may read from an ancestor but not command it is
a compiler error rather than a convention to remember.

```ts
define("task-item", {
  attributes: { taskid: 0 },
  ancestors: ["task-board"],
  render: (_, { ancestors }) => {
    const board = ancestors.get("task-board");
    board?.owner; // fine - reading an attribute
    board?.toggleDone({ taskid: 1 }); // compile error: no such method
    return html`
      ...
    `;
  },
  actions: {
    flip: ({ taskid }, { ancestors }) => {
      ancestors.get("task-board")?.toggleDone({ taskid }); // fine
    },
  },
});
```

The read-only view also refuses assignment, so `render` can't write an
ancestor's attribute either.

`ancestors.get()` only accepts a tag name the element actually declared in its
own `ancestors` array, so a typo is a compile error rather than a silent
`undefined`. An ancestor resolves to its published type through
`HTMLElementTagNameMap`; a tag nobody augmented is known only as an
`HTMLElement`, so publishing a component's type is what makes its descendants'
`ancestors.get()` worth anything.

### Stores

A store's state is inferred from its declaration the same way, and both
accessors are keyed against it:

```ts
board.get("tasks"); // Task[]
board.get("tsaks"); // compile error
board.dispatch("append", { title: "Write it down" }); // args checked
board.seed({ saved: true }); // a Partial of the state, checked
```

Unlike an element's attributes, a store's state has no wire format to satisfy,
so there is no no-arrays rule to enforce. Anything you can put in a variable can
go in a store.

### Things that stay loose

Three things are deliberately not narrowed for you:

- **`errors`** is a `ReadonlyMap<string, unknown>`. An action's promise can
  reject with anything at all, so narrow it yourself before reading a property
  off it.
- **`event`** is a plain `Event`, and `event.target` a plain `EventTarget`.
  Narrow it as you would with `addEventListener`:
  `(event.target as HTMLInputElement).value`.
- **`children`** is opaque. Its type is a union of the two shapes it really has
  (live DOM nodes in the browser, a markup description on the server), which is
  what stops code that reads into it from compiling. Interpolate it; don't
  inspect it.

## Technical Details

The following decisions are intended to make Womble "just work" in the most
intuitive way, so with luck you won't need to worry about them. But they may be
useful for debugging surprising behaviour.

### `define`

`define` is asynchronous: it returns a promise, and defers
`customElements.define` by one microtask. This means you can define values
_after_ a call to `define`, and use them in your definition.

The reason is that registering a custom element makes the browser upgrade every
matching element already on the page - that's how server-rendered markup
hydrates - and an upgrade runs `render` immediately. Doing that inline would run
`render` before `define()` had even returned, while everything declared below it
in the module was still uninitialised.

Two consequences:

- **Definition order doesn't matter.** The registry is written synchronously, so
  every element is registered before anything renders. An element defined in one
  file can render one defined in another, whichever imports whichever.
- **Don't `await define(...)` above that module's own constants.** Awaiting
  yields to the microtask queue immediately, so registration - and the render it
  triggers - happens right there, which is the original problem reintroduced by
  hand. In practice you should only need to `await define(...)` in your tests.

The promise never rejects. A registration that fails - an invalid tag name, or a
name some other class has already claimed - is reported rather than thrown.

### `html`

`html` does various useful things beyond ensuring server and client output
agrees:

- **`null` and `undefined` render nothing**, so a nested template composes with
  a plain ternary for conditional rendering, and an optional read
  (`ancestors.get("task-board")?.owner`) needs no `?? ""` around it.
- **A hole can be another `html` result, or an array of them**, which is how
  lists are built. A nested result is spliced in as markup rather than escaped.
- **Everything else is escaped**, in text position and inside an attribute
  alike - unless it came from `unsafeHtml`, which is the one exception and is
  described below.
- **A Boolean attribute drops out entirely when its value is falsy.** So
  `disabled="${pending.has("save")}"` writes `disabled` or nothing, never
  `disabled="false"` - which, being a Boolean attribute, would mean the same as
  `disabled`.
- **Whitespace in the template's own text is collapsed** roughly the way an HTML
  parser would collapse it, so your formatter's indentation never reaches the
  output. Only a run containing a newline counts as layout, and one sitting
  between two tags with nothing else in it disappears rather than becoming a
  space - so wrapping a long tag across lines can't change what it renders. A
  space you need between two inline elements belongs inside the text or in the
  CSS, not in the indentation. `<pre>` and `<textarea>` content is exempt.
- **A hole that is an entire attribute value gets special treatment**: it's
  serialised according to that attribute's declared type, so an object attribute
  needs no `JSON.stringify` at the call site. A hole that is only _part_ of a
  value (`class="card ${modifier}"`) is just its text - splicing JSON into the
  middle of a string wouldn't mean anything - and `.prop` bindings likewise have
  to be the whole value to be recognised.
- **Attributes that aren't declared pass through.** A custom element tag keeps
  its `class`, `id`, `data-*` and `aria-*` exactly as any other element would. A
  tag that isn't a registered element is left alone entirely.

### `unsafeHtml`

`unsafeHtml(markup)` wraps a string you have already built as markup, so a hole
splices it in rather than escaping it. It composes exactly like a nested `html`
result, because that is what it returns:

```ts
import { define, html, unsafeHtml } from "@merivale/womble";

define("release-notes", {
  attributes: { source: "" },
  render: ({ source }) =>
    html`
      <article>${unsafeHtml(renderMarkdown(source))}</article>
    `,
});
```

It is the only way to get unescaped content into a Womble page, and the name is
meant to be read at every call site. Three things to know before using it:

- **The string is not sanitised.** Womble doesn't ship a sanitiser and won't:
  it's a promise a template library can't keep on an application's behalf.
  Sanitise before the string gets here - the platform's own `Element.setHTML` is
  one route - or don't pass it.
- **It is markup on both substrates, islands included.** Island expansion is a
  regex over the finished markup, so a registered tag inside the string is
  rendered as that component, carrying whatever attributes the string gives it;
  in the browser, the parser upgrades the same tag for the same reason. That
  makes this a stronger requirement than "content that won't inject a
  `<script>`": it has to be markup you _trust_, not just markup you didn't
  write. A markdown renderer's output usually qualifies. A CMS fragment
  qualifies only if the CMS is trusted to instantiate your components.
- **It rebuilds rather than patches.** Every call mints its own template
  identity, so there is nothing to cache and no holes to diff, and the nodes are
  built again on every render that reaches the hole. That is what assigning
  `innerHTML` costs, and it's fine for content that changes rarely or has to be
  reparsed anyway - but where a real template would do, write the template.

### `on-<event>`

Womble finds the events to listen for by reading the markup an element actually
renders, and binds one delegated listener per event name on the element root.
Listeners are never rebound on rerender, and never removed.

- **The action name is resolved when the event fires**, not when the listener is
  bound, so the name itself can be interpolated (`on-click="${whichever}"`). An
  `on-<event>` naming an action that doesn't exist is ignored.
- **An `on-<event>` in a branch that has never rendered binds the first time
  that branch renders**, necessarily before anything in it can be clicked.
- **A nested custom element is a boundary.** A child's own `on-<event>`
  attributes are private to it: a child that binds `on-input` internally doesn't
  shadow the `on-input` a parent put on the child's tag, and a parent never
  picks up an attribute belonging to a child's internal markup. Both fire, child
  first, since the child's root is nearer the event target.
- **Only bubbling events reach a parent.** `focus` and `blur` don't bubble; use
  `focusin` and `focusout` instead.
- **The listener has to be an element.** An `on-<event>` on a custom element tag
  sitting in an otherwise static page does nothing: there's no element root to
  delegate on, and no `actions` map to resolve the name against.
- **Event names keep the casing you wrote.** The name is read out of the
  template's text rather than from the parsed attribute, which is why action
  names can be camelCase (`on-toggleDone="..."`) even though attribute names
  can't.

An announcement is a plain bubbling `Event` - not a `CustomEvent`, and it
carries no `detail`. That's what `input`, `change` and `toggle` do too, and the
listener reads the announcing element the same way it reads `e.target.value`.

### Reserved Names

An attribute becomes a property on the element and an action becomes a method,
so there are some reserved names that cannot be used for either:

- anything the browser already puts on an `HTMLElement` - `title`, `id`,
  `hidden`, `style`, `scrollIntoView` and the rest;
- anything beginning with `_`, which Womble reserves for itself;
- for an action, one of that element's own attribute names.

Womble reports the clash and skips defining that one property or method. The
element still works: the attribute is unaffected, `render` still receives it,
and the action still runs from a DOM event. What is lost is the handle code
outside the element had on that one name — `element.title`, `element.remove()`,
and with them the method a descendant would have called through its `ancestors`
map, since what that map holds is the element itself. If you want that handle,
pick another name.

### Actions

The return value of an action is validated against the element's attribute
schema at runtime, and rejected if it's invalid. In such cases the previous
state is kept whole (a rejected update never partially applies) and the event
does not fire, because the action didn't complete.

Assigning a wrong type to a property (`counter.value = "five"`) is rejected the
same way. Both stay strict, in contrast to attributes read out of markup, which
fall back to their defaults instead: an attribute is a page's typo, while these
are real values from real code, where a wrong type is a bug.

A _synchronous_ throw from an action is not caught. It propagates to whatever
called the action, which has a stack to receive it. Only a rejected promise
lands in `errors`.

An action is asynchronous if what it returns is a promise - with one exception:
the receipt Womble hands back from an action method or a store `dispatch` isn't
one, so an action that passes a command along and returns the result stays
synchronous. `await` the command instead if you mean the action to wait for it.

## Error Handling

Womble degrades rather than throws: an invalid attribute, a missing ancestor, an
action named after a native event, an effect that throws, a name that clashes
with a DOM property, and a handful of other failures are all reported and the
library carries on, rather than one bad element tag taking down a page. By
default that report goes to `console.error`.

The cost of this is that a real bug can go unnoticed if nothing is watching,
which is what [`captureLogs()`/`assertNoLogs()`](#testing) exist to fix.

`setLogger` replaces that sink with your own function, and returns a function
that restores whatever was installed before:

```js
import { setLogger } from "@merivale/womble";

const restore = setLogger((entry) => {
  myLoggingService.report(entry);
});
```

An entry is:

```ts
type LogEntry = {
  level: "error";
  component: string | null; // the tag name, where the failure has one
  kind:
    | "invalid-attribute"
    | "invalid-schema"
    | "invalid-template"
    | "missing-ancestor"
    | "reserved-name"
    | "native-event-action"
    | "effect-error"
    | "source-error"
    | "store-error"
    | "registration-failed"
    | "reflection-mismatch"
    | "hydration-mismatch";
  message: string;
  detail?: unknown; // an Error, mostly; absent when there wasn't one
};
```

This is mostly for testing, but it's exported from the main module because a
production app piping these reports into its own monitoring is just as
legitimate a use.

## Testing

`@merivale/womble/testing` is the test-only half of the public contract. Nothing
in it is reachable from the main module, so a browser bundle can never pull in
jsdom.

```ts
import {
  assertNoLogs,
  captureLogs,
  create,
  flush,
  mount,
  q,
  qa,
  resetStore,
  setupDom,
  teardownDom,
  tick,
} from "@merivale/womble/testing";
```

- **`setupDom(bodyHTML?, options?)`** installs a DOM shim (`document`,
  `customElements`, `HTMLElement`, `Event`, `CustomEvent`) on `globalThis`,
  which is what switches on `define()`'s browser path. Each call creates a fresh
  window, with fresh `sessionStorage`/`localStorage`, and returns its
  `document`. It has to run _before_ the `define()` calls under test.
  **`teardownDom()`** undoes it - call it in a `finally` or `afterEach`, or its
  globals leak into whatever runs next in the same process.
  - `options.url` is the address the page is loaded at, `http://localhost/` by
    default. Pass your own for a component that reads `location` - and note that
    jsdom's own default, `about:blank`, is not one: its origin is opaque, so
    `history.pushState` throws there and a relative URL has nothing to resolve
    against.
- **`mount(markup, options?)`** sets up a DOM with `markup` already in the body
  and flushes, returning `{ document, teardown }` - matching how a real page
  loads (server-rendered HTML first, the client bundle's `define()` calls
  after). It takes the same options as `setupDom`.
- **`flush()`** drains the microtask queue, which is where `define()` parks its
  registration - and with it the upgrade, hydration and first render of every
  matching element. Call it after the _last_ of a batch of `define()` calls, not
  after each one: that's how a real bundle behaves, and it's the only ordering
  under which a component defined in one call can render one defined after it.
- **`tick()`** is a full macrotask, for waiting out an async action's own
  handlers before asserting.
- **`q`/`qa`/`create`** are `querySelector`/`querySelectorAll`/`createElement`
  shorthands, typed loosely so a test can reach a component's runtime-defined
  state properties.
- **`resetStore(store)`** puts a store back to how `store()` left it: its
  declared state, no adopted seed, and nothing in `pending` or `errors`. A store
  is declared at module level, so it outlives any one test that dispatches
  against it - an action left in flight, or an error left in the map, is
  inherited by whatever runs next. It lives here rather than on the store
  because a running app has no business rewinding one.
- **`captureLogs()`** installs a logger collecting every reported failure into a
  live `entries` array, returning `{ entries, restore }`.
  **`assertNoLogs(entries)`** throws if that array isn't empty, and is a test's
  default posture: "Womble reported nothing". Since the library degrades rather
  than throws, a silent report is the normal failure mode, not the exotic one.

```ts
import { describe, it } from "@std/testing/bdd";

describe("the documented way to test a component", () => {
  it("hydrates a served tag once the definition arrives", async () => {
    const { document, teardown } = await mount(
      `<my-counter count="1"></my-counter>`,
    );
    const { entries, restore } = captureLogs();
    try {
      await define("my-counter", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      await flush();

      assertEquals(document.querySelector("my-counter p")?.textContent, "1");
      assertNoLogs(entries);
    } finally {
      restore();
      teardown();
    }
  });
});
```

That example is executed as written, in `test/lifecycle.test.ts`. Womble's own
suite goes through a harness that hides this bookkeeping - generated tag names,
the server pass, the page load, event dispatch, and a log assertion at
teardown - because a suite of several hundred cases can't repeat it.
`test/README.md` is that harness and the conventions around it, and is worth
reading if you're writing more than a handful of tests of your own.

For the same thing from a consumer's side, `demo/test/` tests the demo app
through this entry point alone - a component per file, a whole-page test beside
them, and a fifty-line harness (`demo/test/_page.ts`) you can copy into your own
project.
