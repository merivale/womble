// Names — what a component may call an attribute or an action, and what happens
// when that name is already taken.
//
// Three separate collisions live here, because they are one question to whoever
// is choosing a name. A key that isn't lowercase meets HTML, which has no case:
// the attribute is lowercased on the wire while the declared spelling stays the
// name of the property and of the render argument. A name the platform has
// already defined on an element — `title`, `remove`, `connectedCallback` —
// keeps its platform meaning, and Womble reports rather than overwriting it. An
// action named after a native DOM event runs, and stays silent, because
// announcing it would be indistinguishable from the platform's own event.
//
// Every one of them degrades: the component still hydrates, still renders and
// is still reachable. What is lost is the one route the name collided over.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { define, html } from "womble";
import { q } from "womble/testing";
import { showing } from "./lib/components.ts";
import { harness } from "./lib/harness.ts";
import { parity, wire } from "./lib/parity.ts";

describe("names", () => {
  const ctx = harness();

  describe("a key that isn't already lowercase", () => {
    // The runtime fallback behind the compile-time rule that a schema key is
    // lowercase (`types.test.ts`), for the schemas the checker can't see: the key
    // itself is untouched — `render`'s argument and `element.maxCount` both keep
    // it — and only the attribute is lowercased.
    parity(ctx, "is read from the attribute the call site actually wrote", {
      component: showing({ maxCount: 0 }),
      attributes: { maxCount: "3" },
      expect: { markup: "maxCount=3" },
    });

    parity(ctx, "is read from the lowercased spelling just the same", {
      component: showing({ maxCount: 0 }),
      attributes: { maxcount: "3" },
      expect: { markup: "maxCount=3" },
    });

    wire(ctx, "is written back to the lowercased attribute", {
      island: { name: "wire-camel", definition: showing({ maxCount: 0 }) },
      call: () =>
        html`
          <w-wire-camel maxCount="${3}"></w-wire-camel>
        `,
      expect: {
        attributes: ["maxcount=3"],
        markup: "maxCount=3",
        served: `<w-wire-camel maxcount="3">maxCount=3</w-wire-camel>`,
      },
    });

    wire(
      ctx,
      "carries through a property binding as the key, not the attribute name",
      {
        island: {
          name: "wire-camel-bound",
          definition: showing({ maxCount: 0 }),
        },
        call: () =>
          html`
            <w-wire-camel-bound .maxCount="${7}"></w-wire-camel-bound>
          `,
        expect: {
          attributes: ["maxcount=7"],
          markup: "maxCount=7",
          served: `<w-wire-camel-bound maxcount="7">maxCount=7</w-wire-camel-bound>`,
        },
      },
    );

    // `define()` rejects a camelCase key outright (`types.test.ts`), so these
    // are about the runtime fallback behind that: a schema built dynamically
    // has no literal keys to check, and a consumer writing JS has no checker at
    // all. Lowercasing has to make both of those work, rather than leaving an
    // element that hydrates and reflects but quietly ignores its own attribute.
    // The harness reaches it because `Definition<S>` carries no such check —
    // only `define()`'s own signature does.
    const dial = () =>
      ctx.component({
        attributes: { maxCount: 0 },
        render: ({ maxCount }) =>
          html`
            <p>${maxCount}</p>
          `,
      });

    it("responds to its attribute however the call site spelled it", async () => {
      const el = await ctx.mount(dial(), { maxCount: 3 });

      el.setAttribute("maxCount", "9");
      assertEquals(el.maxCount, 9);
      assertEquals(ctx.text(el, "p"), "9");

      el.setAttribute("maxcount", "12");

      assertEquals(el.maxCount, 12);
      assertEquals(ctx.text(el, "p"), "12");
    });

    it("keeps the declared spelling for the property and the render argument", async () => {
      const component = dial();
      const el = await ctx.mount(component, { maxCount: 3 });

      el.maxCount = 8;

      assertEquals(component.attributesSeen.at(-1), { maxCount: 8 });
      assertEquals(el.maxCount, 8);
    });

    it("reflects a camelCase field to the lowercased attribute, and reads it back", async () => {
      const dial = ctx.component({
        attributes: { maxCount: 0 },
        render: ({ maxCount }) =>
          html`
            <p>${maxCount}</p><button on-click="bump">+</button>
          `,
        actions: { bump: ({ maxCount }) => ({ maxCount: maxCount + 1 }) },
      });
      const el = await ctx.mount(dial, { maxCount: 3 });
      assertEquals(ctx.attributes(el), ["maxcount=3"]);

      ctx.click(el, "button");

      assertEquals(ctx.attributes(el), ["maxcount=4"]);
      assertEquals(el.maxCount, 4);
    });
  });

  // The platform's own members come first: a component that shadowed one would
  // be a custom element that no longer behaves like an element, which is the
  // one promise the library cannot break to keep its own.
  describe("a name the platform has already taken", () => {
    // Overwriting `HTMLElement.prototype.title` would break the element in ways
    // its author would struggle to diagnose; skipping the accessor costs only
    // `element.title`. The demo's own `info-card` declares one, so this is not
    // hypothetical.
    it("skips the accessor for a field named after a built-in DOM property, leaving the attribute and render working", async () => {
      const card = ctx.component({
        attributes: { title: "" },
        render: ({ title }) =>
          html`
            <h3>${title}</h3>
          `,
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: card.tag,
        includes: [
          'no property accessor defined for "title"',
          "built-in DOM property",
        ],
      });
      const el = await ctx.mount(card, { title: "Hello" });

      assertEquals(ctx.text(el, "h3"), "Hello");
      // Still the native property, reading the attribute the component wrote.
      assertEquals(el.title, "Hello");
    });

    it("skips the accessor for a field named after a lifecycle callback", async () => {
      const card = ctx.component({
        attributes: { connectedCallback: "" },
        render: ({ connectedCallback }) =>
          html`
            <p>${connectedCallback}</p>
          `,
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: card.tag,
        includes: ["library's own element members"],
      });
      const el = await ctx.mount(card, { connectedCallback: "hi" });

      assertEquals(ctx.text(el, "p"), "hi");
    });

    it("skips the accessor for a field named after the library's own internals", async () => {
      const card = ctx.component({
        attributes: { _state: "" },
        render: ({ _state }) =>
          html`
            <p>${_state}</p>
          `,
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: card.tag,
        includes: ['"_state"', 'names starting with "_" are reserved'],
      });
      const el = await ctx.mount(card, { _state: "hi" });

      assertEquals(ctx.text(el, "p"), "hi");
    });

    it("skips the method for an action named after a built-in DOM method, leaving the action reachable from a DOM event", async () => {
      const row = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="remove">go</button>
          `,
        actions: { remove: ({ count }) => ({ count: count + 1 }) },
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: row.tag,
        includes: ['no method defined for action "remove"'],
      });
      const el = await ctx.mount(row, { count: 0 });

      ctx.click(el, "button");
      assertEquals(el.count, 1);

      // Still the native method: it detaches the element rather than
      // dispatching the action again.
      el.remove();

      assertEquals(el.isConnected, false);
      assertEquals(el.count, 1);
    });

    // Reported as a state collision rather than as "one of the library's own
    // members", since that is what tells the author which of their two
    // declarations to rename.
    it("reports an action colliding with the component's own attribute as exactly that", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: { count: ({ count }) => ({ count: count + 1 }) },
      });
      ctx.expectReport({
        kind: "reserved-name",
        component: counter.tag,
        includes: ["own attribute"],
      });
      const el = await ctx.mount(counter, { count: 4 });

      // The accessor was defined first and won: reading gives the field.
      assertEquals(el.count, 4);
    });
  });

  // The one name Womble does not choose: the tag is the consumer's, and the
  // platform's rule for it is the platform's. Both halves are consistent — the
  // markup is never an island — but only the browser says why.
  describe("a tag the platform will not register", () => {
    // The suite's one licence to call `define()` with a name of its own: the
    // harness generates a hyphenated tag, which is exactly what this case can't
    // have.
    it("is left as written by the server, and reports in the browser rather than half-registering", async () => {
      const definition = {
        attributes: { count: 0 },
        render: ({ count }: { count: number }) =>
          html`
            <p>${count}</p>
          `,
      };
      await define("nohyphen", definition);

      assertEquals(
        ctx.raw(`<nohyphen count="3"></nohyphen>`),
        `<nohyphen count="3"></nohyphen>`,
      );

      ctx.expectReport({
        kind: "registration-failed",
        component: "nohyphen",
        includes: ["registration failed"],
      });

      await ctx.open(`<nohyphen count="3"></nohyphen>`);
      await define("nohyphen", definition);
      await ctx.flush();

      assertEquals(q("nohyphen").innerHTML, "");
      assertEquals(q("nohyphen").count, undefined);
    });
  });

  describe("an action named after a native DOM event", () => {
    it("runs, and stays silent, since its own announcement would be indistinguishable from the platform's event", async () => {
      const heard: string[] = [];
      const panel = ctx.component({
        attributes: { open: false },
        render: () =>
          html`
            <button on-click="toggle">x</button>
          `,
        actions: { toggle: ({ open }) => ({ open: !open }) },
      });
      ctx.expectReport({
        kind: "native-event-action",
        component: panel.tag,
        includes: ['action "toggle" will not announce itself'],
      });
      const el = await ctx.mount(panel);
      el.addEventListener("toggle", () => heard.push("toggle"));

      ctx.click(el, "button");

      assertEquals(el.open, true);
      assertEquals(heard, []);
    });
  });
});
