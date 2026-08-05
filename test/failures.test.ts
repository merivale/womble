import { assertEquals } from "@std/assert";
import { afterEach, beforeEach, describe, it } from "@std/testing/bdd";
import { define, html, type LogEntry, setLogger } from "womble";
import { qa, setupDom, teardownDom } from "womble/testing";
import { assertReports, type ExpectedReport } from "./lib/asserts.ts";
import { type Context, harness } from "./lib/harness.ts";
import { createStore } from "./lib/stores.ts";

// "A failure degrades and reports; it doesn't throw" is the principle a
// consumer has to trust before any of the rest is safe. This chapter owns it:
// where a report goes, what every kind of report says, and that the component
// carries on either way.
//
// Message *wording* is asserted here and nowhere else, so rephrasing one
// touches one test. Elsewhere a test names the `kind`, and quotes a fragment
// only when the fragment identifies which thing failed.

/** What one entry in the catalogue arranges, and what it expects to be told about it. */
type Provoked = {
  /** The cause, as a phrase completing "<kind>, for …". */
  when: string;
  /** Arranges that cause, and returns the report it expects — the kind is the key it is filed under. */
  provoke: (
    ctx: Context,
  ) => Omit<ExpectedReport, "kind"> | Promise<Omit<ExpectedReport, "kind">>;
};

const CATALOGUE = {
  "invalid-attribute": [
    {
      when: "an attribute the schema can't read",
      provoke: async (ctx) => {
        const list = ctx.component("report-invalid", {
          attributes: { tags: { first: "", second: "" } },
          render: ({ tags }) =>
            html`
              <p>${tags.first}</p>
            `,
        });
        await ctx.mountMarkup(
          `<w-report-invalid tags="not json"></w-report-invalid>`,
        );
        return {
          component: list.tag,
          includes: [
            "invalid attributes (the attributes listed fell back to their defaults)",
            `- tags: expected object, received "not json" (could not be parsed)`,
          ],
          hasDetail: false,
        };
      },
    },
    {
      // A `Number` attribute that isn't one parses to `NaN` rather than
      // throwing, so this is the type-mismatch path rather than the parse-error
      // path above — but the value it names is still the text the author wrote.
      when: "a Number the schema can't use, naming the attribute text",
      provoke: async (ctx) => {
        const counter = ctx.component("report-nan", {
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p>
            `,
        });
        await ctx.mountMarkup(
          `<w-report-nan count="notanumber"></w-report-nan>`,
        );
        return {
          component: counter.tag,
          includes: [`- count: expected number, received "notanumber"`],
        };
      },
    },
    {
      // The exception to the rule above: an error about one part of a
      // structured attribute names that part's own value, which says more than
      // the whole blob would.
      when: "one bad entry in an object attribute, naming the offending key",
      provoke: async (ctx) => {
        const list = ctx.component("report-item", {
          attributes: { counts: { first: 0, second: 0 } },
          render: ({ counts }) =>
            html`
              <p>${counts.first}</p>
            `,
        });
        await ctx.mountMarkup(
          `<w-report-item counts='{"first":1,"second":"two"}'></w-report-item>`,
        );
        return {
          component: list.tag,
          includes: [`- counts.second: expected number, received "two"`],
        };
      },
    },
  ],

  "invalid-schema": {
    when: "an attribute no attribute could carry",
    provoke: (ctx) => {
      const bad = ctx.component({
        // deno-lint-ignore no-explicit-any
        attributes: { tags: ["a"] } as any,
        render: () =>
          html`
            <p>x</p>
          `,
      });
      ctx.raw("");
      return {
        component: bad.tag,
        includes: [`attribute "tags" is declared as an array`],
      };
    },
  },

  // Every way of asking, in a template, for something no substrate can do,
  // which is why they share a kind: none is about a value, and each is fixed by
  // rewriting the template rather than by changing any data.
  "invalid-template": [
    {
      // Provoked on the server, where this template makes exactly this one
      // report. In the browser it makes a second — the first hole has nothing
      // to claim in markup only the last hole filled, so hydration rebuilds and
      // says so — which is `children.test.ts`'s to state, not the catalogue's.
      when: "args.children interpolated more than once",
      provoke: (ctx) => {
        const twice = ctx.component({
          render: (_attributes, args) =>
            html`
              <div>${args.children}</div><div>${args.children}</div>
            `,
        });
        ctx.ssr(twice, {}, "<p>inside</p>");
        return {
          component: twice.tag,
          includes: [
            "args.children is interpolated more than once",
            "only the last hole is filled",
          ],
        };
      },
    },
    {
      when: "a property binding written with a partial value",
      provoke: async (ctx) => {
        const field = ctx.component({
          attributes: { label: "" },
          render: ({ label }) =>
            html`
              <input .value="a${label}" />
            `,
        });
        await ctx.mount(field, { label: "b" });
        return {
          component: field.tag,
          includes: [
            `property binding ".value" is written with a partial value`,
            "write the whole value as one hole",
          ],
        };
      },
    },
    {
      when: "an island tag the markup never closes",
      provoke: (ctx) => {
        const box = ctx.component("report-unclosed", {
          attributes: { label: "" },
          render: ({ label }) =>
            html`
              <p>${label}</p>
            `,
        });
        ctx.raw(`<w-report-unclosed label="x">`);
        return {
          component: box.tag,
          includes: ["island tag is never closed", "left exactly as written"],
        };
      },
    },
  ],

  "missing-ancestor": [
    {
      when: "a declared ancestor that isn't in the tree",
      provoke: async (ctx) => {
        const orphan = orphaned(ctx);
        await ctx.mount(orphan);
        return absent(orphan.tag);
      },
    },
    {
      when: "the same ancestor on the server, where it is equally absent",
      provoke: (ctx) => {
        const orphan = orphaned(ctx);
        ctx.ssr(orphan);
        return absent(orphan.tag);
      },
    },
  ],

  "reserved-name": [
    {
      when: "an attribute that collides with a DOM property",
      provoke: async (ctx) => {
        const card = ctx.component({
          attributes: { title: "" },
          render: ({ title }) =>
            html`
              <h3>${title}</h3>
            `,
        });
        await ctx.mount(card, { title: "Hello" });
        return {
          component: card.tag,
          includes: [
            `no property accessor defined for "title"`,
            "it collides with a built-in DOM property or method",
            "The attribute still works, and render() still receives the field",
          ],
        };
      },
    },
    {
      when: "an action that collides with a DOM method",
      provoke: async (ctx) => {
        const row = ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p>
            `,
          actions: { remove: ({ count }) => ({ count: count + 1 }) },
        });
        await ctx.mount(row, { count: 1 });
        return {
          component: row.tag,
          includes: [
            `no method defined for action "remove"`,
            "The action still runs from a DOM event",
          ],
        };
      },
    },
    {
      // The server has no element prototype to consult, so the two explicit
      // name lists are what make the answer the same on both — including for a
      // name that collides with the library's own members rather than the
      // platform's.
      when: "a lifecycle callback's name on the server, as in the browser",
      provoke: (ctx) => {
        const card = ctx.component({
          attributes: { connectedCallback: "" },
          render: ({ connectedCallback }) =>
            html`
              <p>${connectedCallback}</p>
            `,
        });
        ctx.ssr(card, { connectedCallback: "hi" });
        return {
          component: card.tag,
          includes: ["library's own element members"],
        };
      },
    },
  ],

  "native-event-action": {
    when: "an action named after a DOM event",
    provoke: async (ctx) => {
      const panel = ctx.component({
        attributes: { open: false },
        render: ({ open }) =>
          html`
            <p>${open}</p>
          `,
        actions: { toggle: ({ open }) => ({ open: !open }) },
      });
      await ctx.mount(panel);
      return {
        component: panel.tag,
        includes: [
          `action "toggle" will not announce itself`,
          "the name is a native DOM event",
        ],
      };
    },
  },

  "effect-error": [
    {
      when: "an effect whose setup throws",
      provoke: async (ctx) => {
        const args = ctx.component({
          render: () =>
            html`
              <p>hi</p>
            `,
          effects: {
            broken: () => {
              throw new Error("boom");
            },
          },
        });
        await ctx.mount(args);
        return {
          component: args.tag,
          includes: [`effect "broken": setup threw`],
          hasDetail: true,
        };
      },
    },
    {
      when: "an effect whose cleanup throws",
      provoke: async (ctx) => {
        const args = ctx.component({
          render: () =>
            html`
              <p>hi</p>
            `,
          effects: {
            broken: () => () => {
              throw new Error("boom");
            },
          },
        });
        const el = await ctx.mount(args);
        el.disconnectedCallback();
        return {
          component: args.tag,
          includes: [`effect "broken": cleanup threw`],
          hasDetail: true,
        };
      },
    },
  ],

  "source-error": [
    {
      when: "a store whose subscribe throws",
      provoke: async (ctx) => {
        const args = ctx.component({
          sources: [
            {
              subscribe: () => {
                throw new Error("no");
              },
            },
          ],
          render: () =>
            html`
              <p>hi</p>
            `,
        });
        await ctx.mount(args);
        return {
          component: args.tag,
          includes: [`<${args.tag}> source [0]: subscribe threw`],
          hasDetail: true,
        };
      },
    },
    {
      when: "a store whose unsubscribe throws",
      provoke: async (ctx) => {
        const args = ctx.component({
          sources: [
            {
              subscribe: () => () => {
                throw new Error("no");
              },
            },
          ],
          render: () =>
            html`
              <p>hi</p>
            `,
        });
        const el = await ctx.mount(args);
        el.disconnectedCallback();
        return {
          component: args.tag,
          includes: [`<${args.tag}> source [0]: unsubscribe threw`],
          hasDetail: true,
        };
      },
    },
  ],

  // A store isn't a component, so this is the one kind whose `component` is
  // null: the id in the message is what identifies it.
  "store-error": [
    {
      when: "a dispatch naming no declared action",
      provoke: (ctx) => {
        const doc = ctx.store({ state: { n: 0 }, actions: {} });
        (doc.dispatch as (name: string) => void)("nope");
        return {
          component: null,
          includes: [`store "${doc.id}"`, `no action "nope"`],
        };
      },
    },
    {
      when: "a listener that throws when the store notifies it",
      provoke: (ctx) => {
        const doc = ctx.store({
          state: { n: 0 },
          actions: { bump: ({ n }) => ({ n: n + 1 }) },
        });
        doc.subscribe(() => {
          throw new Error("boom");
        });
        doc.dispatch("bump");
        return {
          component: null,
          includes: [`store "${doc.id}"`, "a listener threw"],
          hasDetail: true,
        };
      },
    },
  ],

  "registration-failed": {
    when: "a custom element registration that throws",
    provoke: async (ctx) => {
      await ctx.open();
      const doomed = ctx.component({
        render: () =>
          html`
            x
          `,
      });
      const registry = globalThis.customElements;
      const original = registry.define;
      registry.define = () => {
        throw new Error("nope");
      };
      try {
        await ctx.ready();
      } finally {
        registry.define = original;
      }
      return {
        component: doomed.tag,
        includes: [`<${doomed.tag}>: registration failed`],
        hasDetail: true,
      };
    },
  },

  "reflection-mismatch": [
    {
      when: "a value that can't survive its own attribute",
      provoke: async (ctx) => {
        const counter = ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p>
            `,
        });
        const el = await ctx.mount(counter, { count: 1 });

        // `-0` serializes to "0" and reads back as `0`, so writing the
        // attribute would replace the state with its own round trip.
        el.count = -0;

        return {
          component: counter.tag,
          includes: [
            `not reflecting "count"`,
            "does not survive a round trip through its attribute",
          ],
        };
      },
    },
    {
      when: "an object field carrying a key its schema doesn't declare",
      provoke: async (ctx) => {
        const panel = ctx.component({
          attributes: { user: { name: "" } },
          render: ({ user }) =>
            html`
              <p>${user.name}</p><button on-click="smuggle">x</button>
            `,
          // The wire format has room for the declared keys and nothing else, so
          // the extra one is dropped by the round trip rather than reaching the
          // far side.
          actions: { smuggle: () => ({ user: { name: "Ada", extra: 1 } }) },
        });
        const el = await ctx.mount(panel, { user: { name: "" } });

        ctx.click(el, "button");

        // The state keeps what the action returned and the attribute is left
        // alone, rather than the DOM being allowed to disagree with it silently.
        assertEquals(el.user.extra, 1);
        assertEquals(el.getAttribute("user"), '{"name":""}');
        return {
          component: panel.tag,
          includes: [
            "does not survive a round trip",
            "declare it Live() if it shouldn't reflect",
          ],
        };
      },
    },
  ],
  "hydration-mismatch": {
    when: "markup that isn't what the component renders",
    provoke: async (ctx) => {
      const greeting = ctx.component("report-stale", {
        attributes: {},
        render: () =>
          html`
            <p>hello</p>
          `,
      });
      // A page carrying an older render of this component, or one built by
      // something else: the first render can't claim what is there, so it
      // rebuilds — the nodes the page was showing go, which is the part worth
      // hearing about.
      await ctx.mountMarkup(`<w-report-stale><em>stale</em></w-report-stale>`);
      assertEquals(qa(greeting.tag)[0].innerHTML, "<p>hello</p>");
      return {
        component: greeting.tag,
        includes: [
          "the server's markup does not match this render",
          "rebuilt rather than adopted",
        ],
      };
    },
  },
} satisfies Record<LogEntry["kind"], Provoked | Provoked[]>;

const orphaned = (ctx: Context) =>
  ctx.component({
    ancestors: ["w-nowhere"],
    render: () =>
      html`
        <p>alone</p>
      `,
  });

const absent = (tag: string) => ({
  component: tag,
  includes: [
    `<${tag}>: no ancestor <w-nowhere> found in the tree — ancestors.get("w-nowhere") is undefined`,
  ],
});

describe("failures", () => {
  // No harness in this block: it is about the sink itself, and the harness
  // installs a sink of its own.
  describe("the sink", () => {
    const unusable = (tag: string): string => {
      define(tag, {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            ${count}
          `,
      });
      return String(
        html([
          `<${tag} count="notanumber"></${tag}>`,
        ] as unknown as TemplateStringsArray),
      );
    };

    it("routes reports to the installed logger instead of console.error", () => {
      const entries: LogEntry[] = [];
      const restore = setLogger((entry) => entries.push(entry));
      try {
        unusable("w-sink-routed");
      } finally {
        restore();
      }

      assertReports(entries, [
        {
          kind: "invalid-attribute",
          component: "w-sink-routed",
        },
      ]);
    });

    it("restores whatever logger was installed before it, once its own restore is called", () => {
      const outer: LogEntry[] = [];
      const restoreOuter = setLogger((entry) => outer.push(entry));
      const inner: LogEntry[] = [];
      const restoreInner = setLogger((entry) => inner.push(entry));
      restoreInner();

      try {
        unusable("w-sink-restored");
      } finally {
        restoreOuter();
      }

      assertEquals(inner, []);
      assertReports(outer, [{ kind: "invalid-attribute" }]);
    });

    describe("the default logger", () => {
      let calls: unknown[][];
      let original: typeof console.error;

      beforeEach(() => {
        calls = [];
        original = console.error;
        console.error = (...args: unknown[]) => calls.push(args);
      });
      afterEach(() => {
        console.error = original;
      });

      it("prints one argument for a report with no detail", () => {
        unusable("w-sink-message-only");

        assertEquals(calls.length, 1);
        assertEquals(calls[0].length, 1);
        assertEquals(
          (calls[0][0] as string).includes(
            "<w-sink-message-only>: invalid attributes",
          ),
          true,
        );
      });

      it("prints the detail as a second argument for a report that carries one", async () => {
        setupDom();
        try {
          const registry = globalThis.customElements;
          const original = registry.define;
          registry.define = () => {
            throw new Error("nope");
          };
          try {
            await define("w-sink-with-detail", {
              attributes: {},
              render: () =>
                html`
                  x
                `,
            });
          } finally {
            registry.define = original;
          }
        } finally {
          teardownDom();
        }

        assertEquals(calls.length, 1);
        assertEquals(calls[0].length, 2);
        assertEquals(
          calls[0][0],
          "[merivale/womble] <w-sink-with-detail>: registration failed",
        );
        assertEquals((calls[0][1] as Error).message, "nope");
      });
    });
  });

  // The catalogue: one entry per kind of report Womble can make, provoked by
  // its most ordinary cause, asserting the whole entry.
  //
  // It is keyed by the kind itself and checked against `LogEntry` with
  // `satisfies`, so a kind added to the library fails to compile until
  // something here says what makes Womble emit it — which is the only way "if a
  // kind isn't here, nothing states what makes Womble emit it" can be a fact
  // rather than a hope.
  describe("what gets reported", () => {
    const ctx = harness();

    for (const [kind, entry] of Object.entries(CATALOGUE)) {
      for (const { when, provoke } of [entry].flat()) {
        it(`${kind}, for ${when}`, async () => {
          ctx.expectReport({
            kind: kind as LogEntry["kind"],
            ...(await provoke(ctx)),
          });
        });
      }
    }

    // Two kinds at once, and the only case where the interesting part is where
    // the check happens rather than what it says: both are mistakes in the
    // definition rather than facts about the page, so both are made by
    // `define()` itself — which is also the server, and so surfaces them in a
    // build rather than only in a browser.
    it("both a reserved name and a native-event action from define() alone, on the server", () => {
      const both = ctx.component({
        attributes: { title: "" },
        render: ({ title }) =>
          html`
            <p>${title}</p>
          `,
        actions: { toggle: () => undefined },
      });
      ctx.expectReport({
        kind: "native-event-action",
        component: both.tag,
        includes: [`action "toggle" will not announce itself`],
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: both.tag,
        includes: [`no property accessor defined for "title"`],
      });

      ctx.ssr(both, { title: "hi" });
    });
  });

  describe("and then it carries on", () => {
    const ctx = harness();

    it("hydrates and stays interactive after a prop fell back to its default", async () => {
      const counter = ctx.component("degrade-interactive", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      ctx.expectReport({ kind: "invalid-attribute", component: counter.tag });
      ctx.expectReport({ kind: "hydration-mismatch", component: counter.tag });

      await ctx.mountMarkup(
        `<w-degrade-interactive count="notanumber"><em>server markup</em></w-degrade-interactive>`,
      );
      const el = qa(counter.tag)[0];
      assertEquals(ctx.text(el, "p"), "0");

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "1");
    });

    it("renders, and runs its other effects, when one effect throws", async () => {
      let otherRan = false;
      const args = ctx.component({
        attributes: {},
        render: () =>
          html`
            <p>hi</p>
          `,
        effects: {
          broken: () => {
            throw new Error("boom");
          },
          fine: () => {
            otherRan = true;
          },
        },
      });
      ctx.expectReport({ kind: "effect-error", component: args.tag });

      const el = await ctx.mount(args);

      assertEquals(ctx.text(el, "p"), "hi");
      assertEquals(otherRan, true);
    });

    it("leaves a valid island on the same page untouched by a broken one", async () => {
      const counter = ctx.component("degrade-neighbour", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
      });
      const page = `<w-degrade-neighbour count="1"></w-degrade-neighbour><w-degrade-neighbour count="oops"></w-degrade-neighbour>`;

      const served = ctx.raw(page);
      assertReports(ctx.logs, [
        {
          kind: "invalid-attribute",
          component: counter.tag,
        },
      ]);
      assertEquals(served.includes("<p>1</p>"), true);
      assertEquals(served.includes("<p>0</p>"), true);

      ctx.logs.length = 0;
      ctx.expectReport({ kind: "invalid-attribute", component: counter.tag });
      await ctx.mountMarkup(page);

      assertEquals(
        qa(counter.tag).map((el: Element) => el.innerHTML),
        ["<p>1</p>", "<p>0</p>"],
      );
    });

    it("keeps a store subscription for a component whose prop fell back", async () => {
      const store = createStore("first");
      const args = ctx.component("degrade-store", {
        attributes: { count: 0 },
        sources: [store],
        render: ({ count }) =>
          html`
            <p>${count}:${store.get()}</p>
          `,
      });
      ctx.expectReport({ kind: "invalid-attribute", component: args.tag });

      await ctx.mountMarkup(
        `<w-degrade-store count="notanumber"></w-degrade-store>`,
      );

      store.set("second");
      assertEquals(ctx.text(qa(args.tag)[0], "p"), "0:second");
    });
  });
});
