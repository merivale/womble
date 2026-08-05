// The element — a component's whole browser surface. Its state is readable and
// writable as properties, its actions are methods, its attributes drive it from
// outside and are written back to as it changes, and everything that reaches in
// from elsewhere (an event, an effect, an ancestor, a store) arrives through one
// of those four.

import type { Source } from "./contract.ts";
import {
  Children,
  childrenClose,
  childrenOpen,
  type Html,
  isReceipt,
  receipt,
} from "./lib.ts";
import { report, reportWith } from "./log.ts";
import { adopt, type Instance, patch } from "./patch.ts";
import { type Entry, isIsland } from "./registry.ts";
import {
  reportChildren,
  reportFaults,
  reportMissingAncestor,
  resolveAttributes,
  resolveOne,
} from "./server.ts";
import {
  defaultValueFor,
  isBooleanField,
  isLiveField,
  parseValue,
  sameValue,
  serializeValue,
  validateAttributes,
} from "./types.ts";
import { defer, deferring, inRender } from "./context.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

const REDO_LIMIT = 20;

export const elementFor = (entry: Entry): CustomElementConstructor => {
  class WombleElement extends HTMLElement {
    static get observedAttributes(): string[] {
      return entry.keys.map((key) => entry.attributeFor.get(key)!);
    }

    _state: Record<string, unknown> = {};
    _hydrated = false;
    _reflecting = false;
    _dirty = new Set<string>();
    _pending = new Set<string>();
    _errors = new Map<string, unknown>();
    _children: Children | null = null;
    _root: Instance | null = null;
    _bound = new Set<string>();
    _cleanups = new Map<string, (() => void) | null>();
    _deps = new Map<string, Set<string>>();
    _tracking: Set<string> | null = null;
    _running: string | null = null;
    _budget = REDO_LIMIT;
    _cycled = false;
    _unsubscribes: { at: number; off: () => void }[] = [];
    _ancestors = new Map<string, WombleElement>();
    _ancestorOff: (() => void)[] = [];
    _listeners = new Set<() => void>();
    _mounted = false;
    _saidChildren = false;
    _serving = false;

    connectedCallback(): void {
      if (deferring()) {
        defer(this);
        return;
      }
      // `_hydrated` guards only the one-time setup. Moving call-site children
      // can reparent an already-hydrated element, which re-fires this callback,
      // and that second firing must not bind actions on top of the first.
      // Effects and sources are deliberately *outside* the guard: a reparent is
      // a real disconnect and reconnect, and their cleanup and setup should
      // track it.
      const first = !this._hydrated;
      if (first) {
        this._hydrated = true;
        this._adopt();
        this._capture();
        this._state = this._read();
        this._resolveAncestors();
        this._render();
        this._reflect(entry.keys);
      } else {
        this._resolveAncestors();
      }
      this._subscribe();
      if (!first && entry.ancestors.length > 0) this._render();
      for (const name of entry.effects.keys()) this._effect(name);
      this._mounted = true;
    }

    disconnectedCallback(): void {
      this._mounted = false;
      for (const name of [...this._cleanups.keys()]) this._cleanup(name);
      this._deps.clear();
      for (const { at, off } of this._unsubscribes.splice(0)) {
        try {
          off();
        } catch (error) {
          reportWith(
            "source-error",
            entry.tag,
            `<${entry.tag}> source [${at}]: unsubscribe threw`,
            error,
          );
        }
      }
      for (const off of this._ancestorOff.splice(0)) off();
      this._ancestors.clear();
    }

    attributeChangedCallback(
      name: string,
      _old: string | null,
      value: string | null,
    ): void {
      if (!this._hydrated || this._reflecting) return;
      // Only the declared attributes are observed, so the name is always one.
      const key = entry.keyFor.get(name)!;
      // An attribute change from outside — a parent re-rendering, a script,
      // devtools — updates the component, which is what makes an island respond
      // to its own attributes the way `<details open>` does. Four guards stand
      // in front of that, and two of them are load-bearing:
      //
      //  - **Not yet hydrated** (above). This fires during the upgrade, once
      //    per already-present attribute, before `connectedCallback`.
      //  - **Reflecting** (above). The component is writing this attribute
      //    itself right now, so the change is its own and not the outside
      //    world's.
      //  - **A dirty live field.** Its attribute is only the seed from then on,
      //    which is why a parent can seed `<star-rating rating="3">` but not
      //    overrule the user afterwards.
      //  - **No actual change** (below). `setAttribute` fires this callback
      //    whether or not the value differs, so without the comparison,
      //    reflect -> observe -> commit -> reflect would not terminate.
      //
      // Removing the attribute delivers `null`, which commits the field's
      // declared default — the same thing its absence meant at hydration.
      const field = entry.schema[key];
      if (isLiveField(field) && this._dirty.has(key)) return;
      const faults: string[] = [];
      const next = resolveOne(key, field, value ?? undefined, faults);
      reportFaults(
        entry.tag,
        `attribute "${key}" fell back to its declared default`,
        faults,
      );
      if (sameValue(next, this._state[key])) return;
      this._commit({ [key]: next }, { dirty: false });
    }

    // -------------------------------------------------------------- state

    // The write is the component's own, so it must not read back as an
    // attribute somebody outside changed.
    _adopt(): void {
      this._reflecting = true;
      try {
        for (const key of entry.keys) {
          if (entry.skipAccessor.has(key)) continue;
          if (!Object.prototype.hasOwnProperty.call(this, key)) continue;
          const value = (this as unknown as Record<string, unknown>)[key];
          delete (this as unknown as Record<string, unknown>)[key];
          this._writeAttribute(key, value);
        }
      } finally {
        this._reflecting = false;
      }
    }

    _read(): Record<string, unknown> {
      return resolveAttributes(entry, (name) =>
        this.hasAttribute(name) ? this.getAttribute(name) : undefined,
      );
    }

    // Reading a declared attribute off the element is how an effect states its
    // dependencies: whatever it reads while setting up is what it will be run
    // again for. Nothing internal comes through here — `render` and an action
    // are handed `_state` directly — so a read reaching this line is always the
    // author's, and there is no traffic of the library's own to untrack.
    //
    // Before hydration there is no state yet, so the attribute is read live.
    // That is what makes an element usable between `createElement` and
    // `connectedCallback`.
    _get(key: string): unknown {
      if (this._tracking) this._tracking.add(key);
      if (this._hydrated) return this._state[key];
      const field = entry.schema[key];
      const name = entry.attributeFor.get(key)!;
      const parsed = parseValue(
        field,
        this.hasAttribute(name) ? this.getAttribute(name) : undefined,
      );
      return parsed === undefined ? defaultValueFor(field) : parsed;
    }

    _set(key: string, value: unknown): void {
      if (!this._hydrated) {
        this._writeAttribute(key, value);
        return;
      }
      if (isLiveField(entry.schema[key])) this._dirty.add(key);
      const merged = { ...this._state, [key]: value };
      if (!validateAttributes(entry.schema, merged).valid) {
        report(
          "invalid-attribute",
          entry.tag,
          `<${entry.tag}>: property "${key}" assignment rejected — the value does not match the field's declared type, and the previous one was kept`,
        );
        return;
      }
      this._commit({ [key]: value }, { dirty: false });
    }

    _writeAttribute(key: string, value: unknown): void {
      const field = entry.schema[key];
      const name = entry.attributeFor.get(key)!;
      if (isBooleanField(field)) {
        if (value) this.setAttribute(name, "");
        else this.removeAttribute(name);
        return;
      }
      this.setAttribute(name, serializeValue(field, value));
    }

    // -------------------------------------------------------------- render

    // The markers are wherever the render put the hole, which need not be the
    // top level: what is between them is a run of siblings either way.
    // The call site's children, found in the subtree before the first render
    // does anything with it. Nothing is moved here: an island that interpolates
    // `args.children` is saying where they now belong, and where that is
    // already where they are — a served subtree the first render adopts — they
    // are left exactly where the server put them.
    //
    // The pair is the one stamped with this tag, not the first in the subtree:
    // a nested island's pair can come first, and this island's own pair can sit
    // inside a nested island's, so position says nothing about ownership.
    _capture(): void {
      const open = childrenOpen(entry.tag);
      const close = childrenClose(entry.tag);
      const nodes: Node[] = [];
      const walker = document.createTreeWalker(this, 0x80);
      let start: Comment | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node as Comment).data === open) {
          start = node as Comment;
          break;
        }
      }
      // Depth counted over this tag's own stamp: a render cannot nest one of
      // these pairs inside another as siblings, but markup a page authored by
      // hand can, and a miscounted close would claim nodes this island never
      // received rather than being told the markup does not match.
      let depth = 0;
      let end: Node | null = start?.nextSibling ?? null;
      for (; end; end = end.nextSibling) {
        if (end.nodeType === 8) {
          const data = (end as Comment).data;
          if (data === close) {
            if (depth === 0) break;
            depth -= 1;
          } else if (data === open) depth += 1;
        }
        nodes.push(end);
      }
      this._children = nodes.length > 0 ? new Children(null, nodes) : null;
      // Whether there is server markup here worth adopting. An island the
      // browser built holds nothing but the marker pair its call site's
      // children arrived in, so there is no first render to recognise — and
      // trying would cost a walk to find that out.
      this._serving =
        this.firstChild !== null &&
        (start !== this.firstChild || end !== this.lastChild);
    }

    // The other half of the old capture, kept for the render that could not
    // adopt: the children out of the way first, since what follows takes
    // everything else with it.
    _discard(): void {
      for (const node of this._children?.nodes ?? []) {
        (node as ChildNode).remove();
      }
      this.textContent = "";
    }

    _render(): void {
      const { value, childrenHoles } = inRender(
        entry.tag,
        null,
        () =>
          entry.render(this._state, {
            children: this._children,
            ancestors: {
              get: (tag: string) => {
                const found = this._ancestors.get(tag);
                return found ? { ...found._state } : undefined;
              },
            },
            pending: new Set(this._pending),
            errors: new Map(this._errors),
          }) as Html,
      );
      if (childrenHoles > 1 && !this._saidChildren) {
        this._saidChildren = true;
        reportChildren(entry.tag);
      }
      // The first render of a served subtree adopts it: the nodes the user is
      // already looking at become this render's own, and what they were holding
      // that the markup doesn't say — focus, selection, a scroll position, a
      // transition part way through — survives being hydrated. Where the markup
      // and the render disagree it says so and rebuilds, which is what every
      // render did before.
      if (this._root === null) {
        if (this._serving) {
          this._serving = false;
          const adopted = adopt(this, value, this);
          if (adopted) {
            this._root = adopted;
            return;
          }
          report(
            "hydration-mismatch",
            entry.tag,
            `<${entry.tag}>: the server's markup does not match this render, so the subtree was rebuilt rather than adopted — the nodes the page was showing have been replaced`,
          );
        }
        this._discard();
      }
      this._root = patch(this, value, this, this._root);
    }

    // -------------------------------------------------------------- commit

    _commit(
      fields: Record<string, unknown> | undefined,
      options: { name?: string; dirty?: boolean; redo?: string[] },
    ): boolean {
      const resolved =
        typeof fields === "function"
          ? (fields as (state: Any) => Any)(this._state)
          : fields;
      if (resolved === undefined) return false;
      const merged = { ...this._state, ...resolved };
      if (!validateAttributes(entry.schema, merged).valid) {
        report(
          "invalid-attribute",
          entry.tag,
          `<${entry.tag}>: action "${options.name}" update rejected — the fields it returned do not match the schema, and the state was left as it was`,
        );
        return false;
      }
      const changed = Object.keys(resolved).filter(
        (key) =>
          entry.keys.includes(key) && !sameValue(merged[key], this._state[key]),
      );
      if (options.dirty !== false) {
        for (const key of Object.keys(resolved)) {
          if (isLiveField(entry.schema[key])) this._dirty.add(key);
        }
      }
      this._state = merged;
      this._render();
      this._reflect(changed);
      for (const listener of [...this._listeners]) listener();
      this._react(changed, options.redo ?? []);
      return true;
    }

    // Writing the component's state back out to its attributes, so the DOM says
    // what the component is — which is what makes `<star-rating rating="4">`
    // true in devtools after a click, and what a parent's next render reads.
    //
    // A live field is exempt: its attribute was only ever the seed. Everything
    // else is round-tripped through `parseValue` first and reported rather than
    // written if it does not survive, because an attribute that reads back as a
    // different value would make the element disagree with itself on the next
    // upgrade.
    _reflect(keys: string[]): void {
      this._reflecting = true;
      try {
        for (const key of keys) {
          const field = entry.schema[key];
          if (isLiveField(field)) continue;
          const name = entry.attributeFor.get(key)!;
          const value = this._state[key];
          if (isBooleanField(field)) {
            this._writeAttribute(key, value);
            continue;
          }
          const text = serializeValue(field, value);
          if (!sameValue(parseValue(field, text), value)) {
            report(
              "reflection-mismatch",
              entry.tag,
              `<${entry.tag}>: not reflecting "${key}" — the value ${JSON.stringify(
                value,
              )} does not survive a round trip through its attribute ("${text}"); declare it Live() if it shouldn't reflect`,
            );
            continue;
          }
          if (this.getAttribute(name) !== text) this.setAttribute(name, text);
        }
      } finally {
        this._reflecting = false;
      }
    }

    // -------------------------------------------------------------- actions

    // Every action returns a promise, whether or not it had anything to wait
    // for — the way `video.play()` does — so a caller can `await` a command
    // without knowing how the component implements it. It resolves once the
    // action has *settled*: committed, re-rendered and announced, which for an
    // async action is after its own promise has.
    //
    // A failed action does not reject it. The rejection lands in `errors` for
    // `render` to show, which is the whole of that contract; an unhandled
    // rejection from a click handler would be nobody's to catch. A component
    // whose own `render` throws is another matter — nothing here catches that.
    _invoke(
      name: string,
      event: Event | null,
      element: Element,
      given: Record<string, unknown> | undefined,
    ): Promise<void> {
      if (!this._hydrated) return receipt(Promise.resolve());
      const action = entry.actions.get(name);
      if (!action) return receipt(Promise.resolve());
      const redo: string[] = [];
      // Whether this run *removed* an error, which is a change the far side can
      // see even if the action goes on to commit nothing. A store threads the
      // same bit through its own `cleared`.
      const cleared = this._errors.delete(name);
      const args = {
        event,
        element,
        params: this._params(name, action.params, element, given),
        ancestors: {
          get: (tag: string): Element | undefined => this._ancestors.get(tag),
        },
        rerun: (effect: string) => redo.push(effect),
      };
      const announce = event !== null && !entry.silent.has(name);
      const result = action.run(this._state, args);
      if (result instanceof Promise && !isReceipt(result)) {
        this._pending.add(name);
        this._render();
        return receipt(
          result.then(
            (value: unknown) => {
              this._pending.delete(name);
              const done = this._commit(value as Any, { name, redo });
              if (!done) this._render();
              this._after(redo, announce, name, done, false);
            },
            (error: unknown) => {
              this._pending.delete(name);
              this._errors.set(name, error);
              this._render();
              this._after(redo, false, name, false, false);
            },
          ),
        );
      }
      const committed = this._commit(result as Any, { name, redo });
      this._after(
        redo,
        announce && (committed || result === undefined),
        name,
        committed,
        cleared,
      );
      return receipt(Promise.resolve());
    }

    // A commit renders for itself and drains its own reruns. Without one there
    // are still two reasons to render: an effect the action asked to rerun has
    // something new to show, and an error this run cleared is one the far side
    // would otherwise go on displaying. Only the synchronous path can reach
    // here without having rendered — the async one renders the moment it adds
    // to `pending`, and again on either settlement.
    _after(
      redo: string[],
      announce: boolean,
      name: string,
      committed: boolean,
      cleared: boolean,
    ): void {
      const wanted = redo.filter((effect) => entry.effects.has(effect));
      if (!committed) {
        if (cleared || wanted.length > 0) this._render();
        for (const effect of wanted) this._effect(effect);
      }
      if (announce) this.dispatchEvent(new Event(name, { bubbles: true }));
    }

    _params(
      name: string,
      declared: Record<string, unknown>,
      element: Element,
      given: Record<string, unknown> | undefined,
    ): Record<string, unknown> {
      const params: Record<string, unknown> = {};
      const faults: string[] = [];
      for (const [key, field] of Object.entries(declared)) {
        if (given) {
          const value = given[key];
          if (validateAttributes({ [key]: field }, { [key]: value }).valid) {
            params[key] = value;
          } else {
            faults.push(
              `${key}: expected ${typeof defaultValueFor(field)}, received ${JSON.stringify(
                value,
              )}`,
            );
            params[key] = defaultValueFor(field);
          }
          continue;
        }
        const attribute = `data-${key.toLowerCase()}`;
        params[key] = resolveOne(
          key,
          field,
          element.hasAttribute(attribute)
            ? element.getAttribute(attribute)
            : undefined,
          faults,
        );
      }
      reportFaults(
        entry.tag,
        `action "${name}": the parameters listed fell back to their declared defaults`,
        faults,
      );
      return params;
    }

    // -------------------------------------------------------------- events

    bindEvents(names: string[]): void {
      for (const type of names) {
        if (this._bound.has(type)) continue;
        this._bound.add(type);
        this.addEventListener(type, (event: Event) => this._handle(event));
      }
    }

    _handle(event: Event): void {
      let node = event.target as Element | null;
      let island: Element | null = null;
      for (let walk = node; walk && walk !== this; walk = walk.parentElement) {
        if (isIsland(walk.localName)) island = walk;
      }
      node = island ?? node;
      for (; node && node !== this; node = node.parentElement) {
        const name = node.getAttribute(`on-${event.type}`);
        if (name !== null) {
          this._invoke(name, event, node, undefined);
          return;
        }
      }
    }

    // -------------------------------------------------------------- sources

    _subscribe(): void {
      entry.sources.forEach((source: Source, index: number) => {
        try {
          this._unsubscribes.push({
            at: index,
            off: source.subscribe(() => this._render()),
          });
        } catch (error) {
          reportWith(
            "source-error",
            entry.tag,
            `<${entry.tag}> source [${index}]: subscribe threw`,
            error,
          );
        }
      });
      for (const tag of entry.ancestors) {
        const found = this._ancestors.get(tag);
        if (!found) continue;
        const listener = () => this._render();
        found._listeners.add(listener);
        this._ancestorOff.push(() => found._listeners.delete(listener));
      }
    }

    // ------------------------------------------------------------ ancestors

    _resolveAncestors(): void {
      this._ancestors.clear();
      for (const tag of entry.ancestors) {
        let found: Element | null = this.parentElement;
        while (found && !(found.localName === tag && isIsland(tag))) {
          found = found.parentElement;
        }
        if (found) this._ancestors.set(tag, found as WombleElement);
        else reportMissingAncestor(entry.tag, tag);
      }
    }

    // -------------------------------------------------------------- effects

    // Tracking is turned off around the cleanup and back on for the setup, so
    // what the *previous* run reads while tearing itself down is not mistaken
    // for what the next one depends on. `_running` names the effect for the
    // benefit of `rerun`, which an action uses to ask for one by name.
    _effect(name: string): void {
      const deps = new Set<string>();
      const outerTracking = this._tracking,
        outerRunning = this._running;
      this._tracking = null;
      this._cleanup(name);
      this._tracking = deps;
      this._running = name;
      try {
        const cleanup = entry.effects.get(name)!({
          element: this,
          ancestors: {
            get: (tag: string): Element | undefined => this._ancestors.get(tag),
          },
        });
        // An effect returns `unknown`: the contract is "nothing, or a cleanup",
        // and only the shape it came back with can say which.
        this._cleanups.set(
          name,
          typeof cleanup === "function" ? (cleanup as () => void) : null,
        );
      } catch (error) {
        reportWith(
          "effect-error",
          entry.tag,
          `<${entry.tag}>: effect "${name}": setup threw`,
          error,
        );
      } finally {
        // Recorded once the setup has returned: what it read while it ran is
        // what it follows, and nothing it triggered in the meantime.
        this._deps.set(name, deps);
        this._tracking = outerTracking;
        this._running = outerRunning;
      }
    }

    _cleanup(name: string): void {
      const cleanup = this._cleanups.get(name);
      this._cleanups.delete(name);
      if (!cleanup) return;
      try {
        cleanup();
      } catch (error) {
        reportWith(
          "effect-error",
          entry.tag,
          `<${entry.tag}>: effect "${name}": cleanup threw`,
          error,
        );
      }
    }

    _react(changed: string[], redo: string[]): void {
      if (this._running === null) this._budget = REDO_LIMIT;
      const names = new Set(redo.filter((name) => entry.effects.has(name)));
      for (const [name, deps] of this._deps) {
        if (name === this._running) continue;
        if (changed.some((key) => deps.has(key))) names.add(name);
      }
      for (const name of names) {
        if (this._budget <= 0) {
          if (!this._cycled) {
            this._cycled = true;
            report(
              "effect-error",
              entry.tag,
              `<${entry.tag}>: effects stopped after ${REDO_LIMIT} reruns — two of them are changing what the other reads`,
            );
          }
          return;
        }
        this._budget -= 1;
        this._effect(name);
      }
    }
  }

  for (const key of entry.keys) {
    if (entry.skipAccessor.has(key)) continue;
    Object.defineProperty(WombleElement.prototype, key, {
      configurable: true,
      get(this: WombleElement) {
        return this._get(key);
      },
      set(this: WombleElement, value: unknown) {
        this._set(key, value);
      },
    });
  }
  for (const name of entry.actions.keys()) {
    if (entry.skipMethod.has(name)) continue;
    Object.defineProperty(WombleElement.prototype, name, {
      configurable: true,
      value(this: WombleElement, given?: Record<string, unknown>) {
        return this._invoke(name, null, this, given);
      },
    });
  }
  return WombleElement as unknown as CustomElementConstructor;
};
