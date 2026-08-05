// Sources — an external store a component reads, and the subscription Womble
// keeps to it for as long as that component is connected.
//
// A source is anything with a `subscribe` that hands back an unsubscribe, so a
// store somebody else wrote needs no adapter. Womble neither owns the value nor
// transports it: a notification means "read me again", and the component
// re-renders reading the store directly. That is why a notify is not a commit —
// nothing is reflected to an attribute and nothing is announced.
//
// Womble's own store is one of these, and has a chapter of its own in
// `stores.test.ts`.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, type Source } from "womble";
import { q } from "womble/testing";
import { assertReports } from "./lib/asserts.ts";
import { harness } from "./lib/harness.ts";
import { createStore } from "./lib/stores.ts";

describe("sources", () => {
  const ctx = harness();

  it("subscribes to nothing on the server, where render reads the store's initial value", () => {
    const store = createStore("server value");
    const args = ctx.component("source-args", {
      attributes: {},
      sources: [store],
      render: () =>
        html`
          <p>${store.get()}</p>
        `,
    });

    assertEquals(
      ctx.ssr(args),
      `<w-source-args><p>server value</p></w-source-args>`,
    );
    assertEquals(store.listenerCount(), 0);
  });

  it("re-renders when the source notifies, reading the store live", async () => {
    const store = createStore("first");
    const el = await ctx.mount(
      ctx.component({
        attributes: {},
        sources: [store],
        render: () =>
          html`
          <p>${store.get()}</p>
        `,
      }),
    );
    assertEquals(ctx.text(el, "p"), "first");
    assertEquals(store.listenerCount(), 1);

    store.set("second");

    assertEquals(ctx.text(el, "p"), "second");
  });

  it("subscribes to every declared source independently", async () => {
    const left = createStore("a");
    const right = createStore("1");
    const el = await ctx.mount(
      ctx.component({
        attributes: {},
        sources: [left, right],
        render: () =>
          html`
          <p><em>${left.get()}</em><i>${right.get()}</i></p>
        `,
      }),
    );
    assertEquals(ctx.text(el, "p"), "a1");

    left.set("b");
    assertEquals(ctx.text(el, "p"), "b1");
    right.set("2");
    assertEquals(ctx.text(el, "p"), "b2");
  });

  it("unsubscribes on disconnect and resubscribes on reconnect", async () => {
    const store = createStore("first");
    const el = await ctx.mount(
      ctx.component({
        attributes: {},
        sources: [store],
        render: () =>
          html`
          <p>${store.get()}</p>
        `,
      }),
    );
    assertEquals(store.listenerCount(), 1);

    el.disconnectedCallback();
    assertEquals(store.listenerCount(), 0);

    // A notification while detached reaches nothing, and the store's own value
    // moves on regardless.
    store.set("while detached");
    assertEquals(ctx.text(el, "p"), "first");

    el.connectedCallback();
    assertEquals(store.listenerCount(), 1);
    // Mounting only subscribes: the stale markup a reconnect leaves behind is
    // corrected by the next notification, not by the reconnect itself.
    store.set("after reconnect");
    assertEquals(ctx.text(el, "p"), "after reconnect");
  });

  it("mounts sources before effects, so an effect's setup can already notify", async () => {
    const store = createStore("initial");
    const args = ctx.component({
      attributes: {},
      sources: [store],
      render: () =>
        html`
          <p>${store.get()}</p>
        `,
      effects: {
        load: () => {
          store.set("loaded");
        },
      },
    });
    const el = await ctx.mount(args);

    assertEquals(args.renders, 2);
    assertEquals(ctx.text(el, "p"), "loaded");
  });

  it("does not commit: a notify neither reflects to an attribute nor announces", async () => {
    const store = createStore("first");
    const el = await ctx.mount(
      ctx.component({
        attributes: { label: "" },
        sources: [store],
        render: ({ label }) =>
          html`
            <p>${label}${store.get()}</p>
          `,
        actions: { refresh: () => undefined },
      }),
      { label: "L" },
    );

    let announced = 0;
    el.addEventListener("refresh", () => announced++);
    let attributeWrites = 0;
    const setAttribute = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      attributeWrites++;
      setAttribute(name, value);
    };

    store.set("second");

    assertEquals(ctx.text(el, "p"), "Lsecond");
    assertEquals(attributeWrites, 0);
    assertEquals(announced, 0);
  });

  it("does not notify the component's own ancestor subscribers", async () => {
    // The other half of "a notify is a render, not a commit": a consumer reads
    // a provider through its state, and the provider's state hasn't moved.
    const store = createStore("first");
    const provider = ctx.component("source-provider", {
      attributes: { count: 0 },
      sources: [store],
      render: () =>
        html`
          <p>${store.get()}</p><w-source-consumer></w-source-consumer>
        `,
    });
    const consumer = ctx.component("source-consumer", {
      attributes: {},
      ancestors: ["w-source-provider"],
      render: () =>
        html`
          <em>consumer</em>
        `,
    });
    const el = await ctx.mount(provider, { count: 1 });
    const rendersBefore = consumer.renders;

    store.set("second");

    assertEquals(ctx.text(el, "p"), "second");
    assertEquals(consumer.renders, rendersBefore);
  });

  it("handles a source that notifies from inside a render", async () => {
    const store = createStore("a");
    const args = ctx.component({
      attributes: {},
      sources: [store],
      render: () => {
        // Once, on the render the first notification triggers — the re-entrant
        // case a store deriving one value from another genuinely produces.
        if (args.renders === 2) store.set("c");
        return html`
          <p>${store.get()}</p>
        `;
      },
    });
    const el = await ctx.mount(args);
    assertEquals(args.renders, 1);

    store.set("b");

    // The inner render runs to completion first and the outer one then re-reads
    // the store, so both write the same, latest value.
    assertEquals(args.renders, 3);
    assertEquals(ctx.text(el, "p"), "c");
  });

  it("reports a source whose subscribe throws, and still mounts the others", async () => {
    const broken: Source = {
      subscribe: () => {
        throw new Error("no");
      },
    };
    const store = createStore("first");
    const args = ctx.component({
      attributes: {},
      sources: [broken, store],
      render: () =>
        html`
          <p>${store.get()}</p>
        `,
    });
    ctx.expectReport({
      kind: "source-error",
      component: args.tag,
      includes: ["source [0]", "subscribe threw"],
    });

    const el = await ctx.mount(args);

    // The working store, declared after the broken one, is still live.
    store.set("second");
    assertEquals(ctx.text(el, "p"), "second");
  });

  it("reports a source whose unsubscribe throws, and still cleans up the others", async () => {
    const broken: Source = {
      subscribe: () => () => {
        throw new Error("no");
      },
    };
    const store = createStore("first");
    const args = ctx.component({
      attributes: {},
      sources: [broken, store],
      render: () =>
        html`
          <p>${store.get()}</p>
        `,
    });
    ctx.expectReport({
      kind: "source-error",
      component: args.tag,
      includes: ["source [0]", "unsubscribe threw"],
    });

    const el = await ctx.mount(args);
    assertReports(ctx.logs, []);

    el.disconnectedCallback();

    assertEquals(store.listenerCount(), 0);
  });

  it("subscribes a component that had to fall back to a default attribute value", async () => {
    const store = createStore("first");
    const args = ctx.component("source-defaulted", {
      attributes: { count: 0 },
      sources: [store],
      render: ({ count }) =>
        html`
          <p>${count}:${store.get()}</p>
        `,
    });
    ctx.expectReport({ kind: "invalid-attribute", component: args.tag });
    ctx.expectReport({ kind: "hydration-mismatch", component: args.tag });

    // Hand-authored server markup: an unusable `count` reports and falls back,
    // and hydration carries on, so the subscription is made like any other. The
    // markup is nothing this component would render, so hydration rebuilds it
    // and says so — which is the second report, not a second failure.
    await ctx.mountMarkup(
      `<w-source-defaulted count="notanumber"><em>server</em></w-source-defaulted>`,
    );
    const el = q(args.tag);

    assertEquals(el.innerHTML, "<p>0:first</p>");
    assertEquals(store.listenerCount(), 1);

    store.set("second");
    assertEquals(el.innerHTML, "<p>0:second</p>");
  });
});
