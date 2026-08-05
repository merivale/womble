// The compile-time half of the contract. `InferAttributes`, `InferType`,
// `CustomElement`, `definition`, `Schema` and `Source` are public, and what they
// promise — that `render` receives the attributes its own schema describes, that
// a declared default widens to its own type rather than to itself, that an
// action can only return attributes it declared, that an array is not an
// attribute at all — is checked by the type checker or by nothing at all.
//
// So this file is unusual twice over. Its assertions are `@ts-expect-error`
// comments, which fail the run by *not* erroring, and `deno test`'s own
// type-check pass is what executes them; the runtime bodies exist only to give
// the checker something to look at. And it is the one chapter with no harness:
// nothing here reaches the DOM, and a `define()` at module scope with no page
// open is a registry write and nothing more.

import { describe, it } from "@std/testing/bdd";
import { assertEquals } from "@std/assert";
import {
  type CustomElement,
  define,
  definition,
  html,
  type InferAttributes,
  type InferType,
  Live,
  type Schema,
  type Source,
} from "womble";

// A value of `T` that never exists, for a case whose whole assertion is that the
// annotation type-checks. `describe`/`it` still run, so the bodies have to be
// safe to execute.
const typed = <T>(): T => undefined as T;

// Declared at module scope because `declare global` has to be: this is the
// documented way a component publishes its type, and the whole of what makes a
// descendant's `ancestors.get("types-board")` resolve to anything but an
// `HTMLElement`.
const typesBoard = definition({
  attributes: { owner: "" },
  actions: {
    toggleDone: {
      params: { taskid: 0 },
      run: () => undefined,
    },
  },
  render: ({ owner }) =>
    html`
      ${owner}
    `,
});

define("types-board", typesBoard);

declare global {
  interface HTMLElementTagNameMap {
    "types-board": CustomElement<typeof typesBoard>;
  }
}

describe("the compile-time contract", () => {
  describe("render receives the attributes its schema describes", () => {
    it("infers a primitive field as its primitive", () => {
      define("types-primitives", {
        attributes: { name: "", count: 0, open: false },
        render: ({ name, count, open }) => {
          const asString: string = name;
          const asNumber: number = count;
          const asBoolean: boolean = open;
          return html`
            ${asString}${asNumber}${asBoolean}
          `;
        },
      });
    });

    it("infers an object field as the nested object, however deep", () => {
      define("types-structured", {
        attributes: {
          user: { name: "", age: 0 },
          profile: { owner: { name: "" }, locale: "en" },
        },
        render: ({ user, profile }) => {
          const asObject: { name: string; age: number } = user;
          const asNested: { owner: { name: string }; locale: string } = profile;
          return html`
            ${asObject.name}${asNested.owner.name}
          `;
        },
      });
    });

    it("unwraps Live to the value inside it", () => {
      define("types-wrappers", {
        attributes: {
          rating: Live(0),
          note: Live(""),
          owner: Live({ name: "" }),
        },
        render: ({ rating, note, owner }) => {
          const asNumber: number = rating;
          const asString: string = note;
          const asObject: { name: string } = owner;
          return html`
            ${asNumber}${asString}${asObject.name}
          `;
        },
      });
    });

    // The declared value is the field's *default*, not the only thing it can
    // hold: `language: "en"` is a string field. If the literal survived, every
    // one of these actions would be assigning outside its own field's type.
    it("widens a declared literal to its own type, wrapped or not", () => {
      define("types-widening", {
        attributes: { language: "en", size: 20, shown: false, seed: Live(1) },
        render: ({ language, size, shown, seed }) =>
          html`
            ${language}${size}${shown}${seed}
          `,
        actions: {
          translate: () => ({ language: "fr" }),
          grow: ({ size }) => ({ size: size + 1 }),
          toggle: ({ shown }) => ({ shown: !shown }),
          reseed: ({ seed }) => ({ seed: seed * 2 }),
        },
      });
    });

    it("rejects reading a field as a type it isn't", () => {
      define("types-wrong-read", {
        attributes: { count: 0, user: { name: "" } },
        render: ({ count, user }) => {
          // @ts-expect-error a number field is not a string
          const wrong: string = count;
          // @ts-expect-error an object field is not one of its keys
          const alsoWrong: string = user;
          return html`
            ${wrong}${alsoWrong}
          `;
        },
      });
    });

    it("gives InferType and InferAttributes the same answers on their own", () => {
      const schema = { count: 0, user: { name: "" } };
      const asNumber: InferType<number> = 1;
      const asState: InferAttributes<typeof schema> = {
        count: 1,
        user: { name: "Ada" },
      };

      assertEquals(asNumber, 1);
      assertEquals(asState, { count: 1, user: { name: "Ada" } });
    });

    // `as const` is the one way a schema's own literals survive inference, and
    // the widening has to reach them there too — otherwise a schema written
    // that way would declare fields nothing could ever be assigned to.
    it("widens a schema written as const", () => {
      const schema = { language: "en", size: 20 } as const;
      const attributes: InferAttributes<typeof schema> = {
        language: "fr",
        size: 21,
      };

      assertEquals(attributes, { language: "fr", size: 21 });
    });
  });

  // The half of the schema that stays strict at runtime too: an action's result
  // is real JS from real code, so a wrong field or a wrong type is a bug rather
  // than a value to resolve.
  describe("an action returns fields of its own attributes", () => {
    it("accepts a subset, all of them, or nothing at all", () => {
      define("types-action-results", {
        attributes: { count: 0, label: "" },
        render: ({ count, label }) =>
          html`
            ${label}${count}
          `,
        actions: {
          bump: ({ count }) => ({ count: count + 1 }),
          replace: (state) => ({ ...state, label: "x" }),
          shout: () => undefined,
          later: ({ count }) => Promise.resolve({ count: count + 1 }),
        },
      });
    });

    it("accepts a function of the attributes, in place of the fields or through a promise", () => {
      define("types-action-deferred", {
        attributes: { count: 0, label: "" },
        render: ({ count, label }) =>
          html`
            ${label}${count}
          `,
        actions: {
          bump:
            () =>
            ({ count }: { count: number }) => ({ count: count + 1 }),
          later: () =>
            Promise.resolve(({ count }: { count: number }) => ({
              count: count + 1,
            })),
          maybe: () => () => undefined,
        },
      });
    });

    it("checks what that function returns like any other result", () => {
      define("types-action-deferred-wrong", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            ${count}
          `,
        actions: {
          // @ts-expect-error count is a number, however late it is computed
          mistyped: () => () => ({ count: "lots" }),
          // @ts-expect-error "total" is not a field of this component's attributes
          stray: () => Promise.resolve(() => ({ total: 1 })),
        },
      });
    });

    it("rejects a field the schema doesn't declare, or one of the wrong type", () => {
      define("types-action-wrong", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            ${count}
          `,
        actions: {
          // @ts-expect-error "total" is not a field of this component's state
          stray: () => ({ total: 1 }),
          // @ts-expect-error count is a number
          mistyped: () => ({ count: "lots" }),
          // @ts-expect-error the same, through a promise
          asyncMistyped: () => Promise.resolve({ count: "lots" }),
        },
      });
    });

    it("rejects a render that returns markup as a plain string", () => {
      define("types-render-string", {
        attributes: {},
        // @ts-expect-error render returns an HtmlResult, so patch() has holes to diff
        render: () => "<p>hi</p>",
      });
    });
  });

  // No attribute in HTML carries a list, so an array is not a field. The
  // checker says so where it is written, quoting the three places list-shaped
  // state can live instead; `checkSchema` is the runtime backstop, and the one
  // that reaches a nested array this mapped type can't see.
  describe("an array is not a field", () => {
    it("rejects one declared at the top level, naming the alternatives", () => {
      define("types-array-field", {
        // @ts-expect-error no attribute in HTML carries a list
        attributes: { tags: ["a"] },
        render: () =>
          html`
            x
          `,
      });
    });

    it("still accepts every field an attribute can carry", () => {
      define("types-array-siblings", {
        attributes: { name: "", count: 0, open: false, user: { name: "" } },
        render: ({ name }) =>
          html`
            ${name}
          `,
      });
    });
  });

  // What a consumer holding a reference to an element gets, and the whole reason
  // `definition()` exists: the element's type is derived from the definition
  // itself, so there are never two descriptions of one component to keep in
  // step.
  describe("CustomElement types the element a consumer reaches for", () => {
    const drawerPanel = definition({
      attributes: { expanded: false, heading: "" },
      actions: {
        reveal: () => ({ expanded: true }),
        moveTo: {
          params: { slot: 0 },
          run: () => undefined,
        },
      },
      render: ({ heading }) =>
        html`
          ${heading}
        `,
    });
    type Drawer = CustomElement<typeof drawerPanel>;

    it("gives it a writable property per declared attribute", () => {
      const drawer = typed<Drawer>();

      if (drawer) {
        const asBoolean: boolean = drawer.expanded;
        const asString: string = drawer.heading;
        drawer.expanded = true;
        assertEquals(typeof asBoolean, typeof asString);
      }
    });

    it("gives it a method per declared action, checking that action's own parameters", () => {
      const drawer = typed<Drawer>();

      if (drawer) {
        drawer.reveal();
        drawer.moveTo({ slot: 2 });
        // @ts-expect-error "slot" is a number
        drawer.moveTo({ slot: "2" });
        // @ts-expect-error an action that declared no parameters takes none
        drawer.reveal({ slot: 2 });
        // @ts-expect-error there is no such action
        drawer.hide();
      }
    });

    it("is an HTMLElement throughout", () => {
      const drawer = typed<Drawer>();

      if (drawer) {
        const asString: string = drawer.tagName;
        assertEquals(typeof asString, "string");
      }
    });
  });

  // The same element, computed for the definition's own effects rather than for
  // a consumer holding one — and the one place where a name the checker doesn't
  // recognise is worse than a wrong type. Reading an attribute off `element` is
  // how an effect declares a dependency, so a misspelling reads `undefined`
  // *and* registers nothing to follow: the effect simply never runs again, and
  // nothing at runtime is in a position to say so.
  describe("an effect is handed its own element, typed the same way", () => {
    it("gives it the attributes and the actions declared beside it", () => {
      define("types-effect", {
        attributes: { speed: 1000, label: "" },
        actions: {
          tick: ({ speed }) => ({ speed: speed + 1 }),
          moveTo: { params: { slot: 0 }, run: () => undefined },
        },
        effects: {
          setup: ({ element }) => {
            const asNumber: number = element.speed;
            const asString: string = element.label;
            element.speed = asNumber + 1;
            element.tick();
            element.moveTo({ slot: 2 });
            // The platform's own members are there too — an effect registers
            // its listeners through them.
            const asDocument: Document = element.ownerDocument;
            return () => assertEquals(typeof asString, typeof asDocument.title);
          },
        },
        render: ({ label }) =>
          html`
            ${label}
          `,
      });
    });

    it("rejects a name the definition never declared, or a wrong reading of one", () => {
      define("types-effect-wrong", {
        attributes: { speed: 1000 },
        actions: { tick: ({ speed }) => ({ speed: speed + 1 }) },
        effects: {
          setup: ({ element }) => {
            // @ts-expect-error the attribute is "speed" — this reads undefined
            // and follows nothing
            const misspelled: number = element.sped;
            // @ts-expect-error a number attribute is not a string
            const wrong: string = element.speed;
            // @ts-expect-error there is no such action
            element.tikc();
            // @ts-expect-error an action that declared no parameters takes none
            element.tick({ slot: 2 });
            assertEquals(typeof misspelled, typeof wrong);
          },
        },
        render: ({ speed }) =>
          html`
            ${speed}
          `,
      });
    });

    // A definition with no `actions` gives the checker nothing to infer them
    // from, and what it falls back on is keyed by `string`. Left alone, that
    // would put a method of every name on the element — and with it a property
    // of every name, which is the misspelling above going quiet again.
    it("gives a component that declared no actions no methods, rather than every method", () => {
      define("types-effect-actionless", {
        attributes: { speed: 1000 },
        effects: {
          setup: ({ element }) => {
            const asNumber: number = element.speed;
            // @ts-expect-error nothing was declared under that name
            const misspelled: number = element.sped;
            // @ts-expect-error there are no actions at all
            element.tick();
            assertEquals(typeof asNumber, typeof misspelled);
          },
        },
        render: ({ speed }) =>
          html`
            ${speed}
          `,
      });
    });

    // The names the runtime skips — `skipAccessor` and `skipMethod` — are the
    // names the element type leaves out, so what is claimed is what is really
    // there. A declared type that disagreed with the platform's would otherwise
    // reduce the whole intersection to `never`, and take every other attribute
    // on the element down with it.
    it("leaves a name the platform or the component itself already owns to its owner", () => {
      define("types-effect-reserved", {
        attributes: { title: "", maxCount: 0 },
        actions: {
          // Skipped as a method: the component's own attribute has the name.
          maxCount: () => undefined,
          // Skipped as a method: `HTMLElement` has the name.
          remove: () => undefined,
        },
        effects: {
          setup: ({ element }) => {
            // The platform's `title`, not the component's — and the rest of the
            // element survives the disagreement.
            const asString: string = element.title;
            const asNumber: number = element.maxCount;
            // The platform's method: it returns nothing to await.
            const removed: void = element.remove();
            assertEquals(typeof asString, typeof asNumber, `${removed}`);
          },
        },
        render: ({ title }) =>
          html`
            ${title}
          `,
      });
    });

    // `element` is typed from the actions declared beside it, and an object
    // literal's properties are resolved in the order they are written — so the
    // documented order is not a matter of taste. An `effects` block written
    // first sees the element without its methods, which is a reason to say so
    // here rather than to leave it to be discovered.
    it("has the methods only where actions were written above the effects", () => {
      define("types-effect-ordered", {
        attributes: { speed: 1000 },
        effects: {
          setup: ({ element }) => {
            const asNumber: number = element.speed;
            // @ts-expect-error the actions below this point are not in scope yet
            element.tick();
            assertEquals(typeof asNumber, "number");
          },
        },
        actions: { tick: ({ speed }) => ({ speed: speed + 1 }) },
        render: ({ speed }) =>
          html`
            ${speed}
          `,
      });
    });
  });

  // Two sides of one map, and the difference between them is the rule that
  // `render` may read an ancestor but never command it — a compiler error
  // rather than a convention to remember.
  describe("ancestors resolve through the tag-name map", () => {
    it("gives render a readonly property per attribute, and no methods", () => {
      define("types-reader", {
        attributes: {},
        ancestors: ["types-board"],
        render: (_attributes, { ancestors }) => {
          const board = ancestors.get("types-board");
          const owner: string | undefined = board?.owner;
          // @ts-expect-error render gets no methods at all
          board?.toggleDone({ taskid: 1 });
          return html`
            ${owner}
          `;
        },
      });
    });

    it("gives an action the live element, methods included", () => {
      define("types-commander", {
        attributes: { taskid: 0 },
        ancestors: ["types-board"],
        render: () =>
          html`
            x
          `,
        actions: {
          flip: ({ taskid }, { ancestors }) => {
            ancestors.get("types-board")?.toggleDone({ taskid });
            // @ts-expect-error "taskid" is a number
            ancestors.get("types-board")?.toggleDone({ taskid: "1" });
            return undefined;
          },
        },
      });
    });

    it("refuses a tag the component never declared", () => {
      define("types-typo", {
        attributes: {},
        ancestors: ["types-board"],
        render: (_attributes, { ancestors }) => {
          // @ts-expect-error not one of this component's declared ancestors
          ancestors.get("types-nowhere");
          return html`
            x
          `;
        },
      });
    });
  });

  describe("a Source is anything that can hand back an unsubscribe", () => {
    it("accepts a store declaring nothing but subscribe", () => {
      let listeners = 0;
      const store: Source = {
        subscribe: (listener: () => void) => {
          listeners += 1;
          listener();
          return () => {
            listeners -= 1;
          };
        },
      };

      const unsubscribe = store.subscribe(() => {});
      assertEquals(listeners, 1);
      unsubscribe();
      assertEquals(listeners, 0);
    });

    it("rejects one whose subscribe returns nothing to unsubscribe with", () => {
      // @ts-expect-error subscribe has to return a cleanup function
      const store: Source = { subscribe: () => {} };

      assertEquals(typeof store.subscribe, "function");
    });
  });

  // An attribute has only its lowercased spelling, but that is `attributeFor`
  // and `keyFor`'s business rather than the author's: a `maxCount` field
  // travels as `maxcount` and resolves back to `maxCount` on every side of the
  // wire (pinned end to end in element.test.ts and wire-format.test.ts). So a
  // key's spelling is not something the checker has an opinion about.
  describe("a schema key keeps whatever spelling it was declared with", () => {
    it("accepts a lowercase name", () => {
      define("types-wire-names", {
        attributes: { count: 0, maxcount: 0, "data-x": "" },
        render: ({ count, maxcount }) =>
          html`
            ${count}${maxcount}
          `,
      });
    });

    it("accepts a camelCase one, and types render's argument from it", () => {
      define("types-wire-camel", {
        attributes: { maxCount: 0 },
        render: ({ maxCount }) =>
          html`
            ${maxCount.toFixed(0)}
          `,
      });
    });

    // The array check that remains can only be made where the keys are
    // literal. A schema reaching `define()` as a bare `Schema` — built
    // dynamically, or passed through a helper like the test harness's own — has
    // `string` for a key and nothing to check, which is the case `checkSchema`
    // is the runtime backstop for.
    it("has nothing to say about a schema whose keys aren't literal", () => {
      const built: Schema = { count: 0 };

      define("types-wire-erased", {
        attributes: built,
        render: () =>
          html`
            x
          `,
      });
    });
  });

  // `Schema` is what a definition's `state` is checked against. Its members are
  // the values a field can hold, because a schema *is* the default state — so
  // what it admits is what an attribute can carry, and nothing else.
  describe("Schema admits the values an attribute can carry", () => {
    it("accepts every form a field can take", () => {
      const schema: Schema = {
        name: "",
        count: 0,
        open: false,
        language: "en",
        user: { name: "", age: 0 },
        rating: Live(0),
      };

      assertEquals(Object.keys(schema).length, 6);
    });

    it("rejects a value no attribute could carry", () => {
      const schema: Schema = {
        // @ts-expect-error a constructor is not a value
        when: Date,
        // @ts-expect-error nor is a function
        onthing: () => {},
        // @ts-expect-error nor is null, which has no attribute text
        missing: null,
      };

      assertEquals(Object.keys(schema).length, 3);
    });
  });
});
