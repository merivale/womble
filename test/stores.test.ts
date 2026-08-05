// Womble's own store — the place state goes when it doesn't belong to any one
// element: shared between islands, list-shaped, or simply too big for an
// attribute.
//
// A store is a plain module object with a value, named actions that are the
// only way to change it, and a subscription that says "read me again" — which
// is exactly the `Source` shape, so a component declares one with no adapter.
// The two things that make it more than a global: it can be seeded per render
// on the server and carry that seed into the browser, and it can coalesce a
// burst of commits into one notification.
//
// What an async store action does while in flight is shared with a component's,
// and is `async.test.ts`.

import { assertEquals, assertThrows } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, store, storeSeeds, withStores } from "womble";
import { mount, q, resetStore, tick } from "womble/testing";
import { harness } from "./lib/harness.ts";

describe("stores", () => {
  const ctx = harness();

  describe("the value and its actions", () => {
    // The one thing the harness's own `ctx.store` can't say, since it supplies
    // the id itself: the name a store is declared under is the name it keeps,
    // and is the key its seed travels under.
    it("takes the id it was declared with", () => {
      const doc = store("my-document", { state: { n: 0 } });

      assertEquals(doc.id, "my-document");
      assertEquals(doc.seed({ n: 1 }), { id: "my-document", seed: { n: 1 } });
    });

    it("merges the fields an action returns into the value", () => {
      const doc = ctx.store({
        state: { name: "untitled", dirty: false },
        actions: { rename: (_attributes, next: string) => ({ name: next }) },
      });

      doc.dispatch("rename", "report.md");

      assertEquals(doc.get("name"), "report.md");
      assertEquals(doc.get("dirty"), false);
    });

    it("notifies every subscriber on a commit, until it unsubscribes", () => {
      const doc = ctx.store({
        state: { n: 0 },
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      const seen: number[] = [];
      const unsubscribe = doc.subscribe(() => seen.push(doc.get("n")));

      doc.dispatch("bump");
      doc.dispatch("bump");
      unsubscribe();
      doc.dispatch("bump");

      assertEquals(seen, [1, 2]);
      assertEquals(doc.get("n"), 3);
    });

    it("commits nothing when an action returns undefined", () => {
      const doc = ctx.store({
        state: { n: 1 },
        actions: { touch: () => undefined },
      });
      let notified = 0;
      doc.subscribe(() => notified++);

      doc.dispatch("touch");

      assertEquals(doc.get("n"), 1);
      assertEquals(notified, 0);
    });

    it("notifies on a commit that wrote back the value already there", () => {
      const doc = ctx.store({
        state: { n: 1 },
        actions: { keep: (state) => ({ n: state.n }) },
      });
      let notified = 0;
      doc.subscribe(() => notified++);

      doc.dispatch("keep");

      assertEquals(notified, 1);
    });

    it("reports a listener that throws, and still notifies the rest", () => {
      const doc = ctx.store({
        state: { n: 0 },
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      ctx.expectReport({
        kind: "store-error",
        includes: [`store "${doc.id}"`, "a listener threw"],
        hasDetail: true,
      });
      let reached = 0;
      doc.subscribe(() => {
        throw new Error("no");
      });
      doc.subscribe(() => reached++);

      doc.dispatch("bump");

      assertEquals(reached, 1);
    });

    // Actions live behind `dispatch` rather than becoming methods, which is what
    // leaves the store's own names free: nothing an action is called can shadow
    // anything the store already has.
    it("takes an action named after one of its own members without shadowing it", () => {
      const doc = ctx.store({
        state: { n: 1 },
        actions: { pending: () => ({ n: 2 }) },
      });

      doc.dispatch("pending");

      assertEquals(doc.pending instanceof Set, true);
      assertEquals(doc.get("n"), 2);
    });

    it("reports a dispatch naming no declared action, and changes nothing", () => {
      const doc = ctx.store({
        state: { n: 1 },
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      let notified = 0;
      doc.subscribe(() => notified++);
      ctx.expectReport({
        kind: "store-error",
        includes: [`store "${doc.id}"`, `no action "nope"`],
      });

      (doc.dispatch as (name: string) => void)("nope");

      assertEquals(doc.get("n"), 1);
      assertEquals(notified, 0);
    });

    it("drives a component that declares it as a source", async () => {
      const doc = ctx.store({
        state: { title: "first" },
        actions: { set: (_attributes, next: string) => ({ title: next }) },
      });
      const el = await ctx.mount(
        ctx.component({
          attributes: {},
          sources: [doc],
          render: () =>
            html`
            <p>${doc.get("title")}</p>
          `,
        }),
      );
      assertEquals(ctx.text(el, "p"), "first");

      doc.dispatch("set", "second");

      assertEquals(ctx.text(el, "p"), "second");
    });
  });

  // What an async store action shares with a component's — the flight entry,
  // the failure, the copies, and every edge that notifies — is `async.test.ts`.
  // What is left here is the store's alone: the receipt a dispatch hands back,
  // and putting a store back where it started.
  describe("async actions", () => {
    // A store is declared at module level, so it outlives any one test that
    // dispatches against it. This is the only way back to where it started, and
    // it is test-only for that reason.
    it("goes back to its declared state, seed and all, when a test resets it", async () => {
      let rejectSave!: () => void;
      const doc = ctx.store({
        state: { n: 0 },
        actions: {
          bump: ({ n }) => ({ n: n + 1 }),
          save: () =>
            new Promise<never>((_resolve, reject) => {
              rejectSave = () => reject(new Error("nope"));
            }),
        },
      });

      doc.dispatch("bump");
      doc.dispatch("save");
      rejectSave();
      await tick();

      assertEquals(doc.get("n"), 1);
      assertEquals([...doc.errors.keys()], ["save"]);

      resetStore(doc);

      assertEquals(doc.get("n"), 0);
      assertEquals([...doc.errors.keys()], []);
      assertEquals([...doc.pending], []);
    });

    // The same receipt an element's action method hands back, and for the same
    // reason: a caller that wants to know when the work finished shouldn't have
    // to know whether the action it called happens to be async.
    it("hands back a promise of the dispatch settling", async () => {
      const order: string[] = [];
      let resolveSave!: () => void;
      const doc = ctx.store({
        state: { n: 0, saved: false },
        actions: {
          bump: ({ n }) => ({ n: n + 1 }),
          save: () =>
            new Promise<{ saved: boolean }>((resolve) => {
              resolveSave = () => resolve({ saved: true });
            }),
        },
      });

      // A synchronous action has already committed by the time it returns, and
      // still gives something to await.
      const bumped = doc.dispatch("bump");
      assertEquals(doc.get("n"), 1);
      assertEquals(bumped instanceof Promise, true);
      assertEquals(await bumped, undefined);

      const saving = doc.dispatch("save").then(() => order.push("awaited"));
      assertEquals(doc.get("saved"), false);

      resolveSave();
      order.push("resolved");
      await saving;

      assertEquals(doc.get("saved"), true);
      assertEquals(order, ["resolved", "awaited"]);
    });

    it("hands back a settled one for a dispatch that named no action", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        actions: { bump: ({ n }) => ({ n: n + 1 }) },
      });
      ctx.expectReport({
        kind: "store-error",
        includes: [`store "${doc.id}"`, `no action "nope"`],
      });

      assertEquals(
        await (doc.dispatch as (name: string) => Promise<void>)("nope"),
        undefined,
      );
    });

    // A store action bridging to another store is the same concise arrow an
    // element action uses, and its body's value is the same receipt — so it
    // commits nothing here and never enters this store's `pending`.
    it("leaves a store action bridging to another dispatch synchronous", () => {
      const inner = ctx.store({
        state: { n: 0 },
        actions: { bump: ({ n }) => ({ n: n + 1 }) },
      });
      const outer = ctx.store({
        state: { relayed: 0 },
        actions: { relay: () => inner.dispatch("bump") },
      });

      outer.dispatch("relay");

      assertEquals(inner.get("n"), 1);
      assertEquals([...outer.pending], []);
    });

    it("refuses to reset something that isn't a store", () => {
      assertThrows(
        () => resetStore({ id: "not-a-store" }),
        TypeError,
        "not a store made by store()",
      );
    });
  });

  describe("coalescing notifications", () => {
    it("re-renders a subscribing component once for a burst of commits", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      const args = ctx.component("bursty-args", {
        attributes: {},
        sources: [doc],
        render: () =>
          html`
            <p>${doc.get("n")}</p>
          `,
      });
      const el = await ctx.mount(args);
      const before = args.renders;

      doc.dispatch("bump");
      doc.dispatch("bump");
      doc.dispatch("bump");
      await tick();

      assertEquals(args.renders - before, 1);
      assertEquals(ctx.text(el, "p"), "3");
    });

    // The gap, stated: the same component over an uncoalesced store renders
    // once per commit. This is what makes a store written by a machine's
    // instruction loop, rather than by a person, affordable at all.
    it("re-renders once per commit without it", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      const args = ctx.component("unbursty-args", {
        attributes: {},
        sources: [doc],
        render: () =>
          html`
            <p>${doc.get("n")}</p>
          `,
      });
      await ctx.mount(args);
      const before = args.renders;

      doc.dispatch("bump");
      doc.dispatch("bump");
      doc.dispatch("bump");
      await tick();

      assertEquals(args.renders - before, 3);
    });

    it("commits at once, deferring only the telling", () => {
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      let notified = 0;
      doc.subscribe(() => notified++);

      doc.dispatch("bump");

      assertEquals(doc.get("n"), 1);
      assertEquals(notified, 0);
    });

    it("gives a later burst its own notification", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      const seen: number[] = [];
      doc.subscribe(() => seen.push(doc.get("n")));

      doc.dispatch("bump");
      doc.dispatch("bump");
      await tick();
      doc.dispatch("bump");
      await tick();

      assertEquals(seen, [2, 3]);
    });

    it("does not tell a subscriber that unsubscribed before the flush", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      let notified = 0;
      const unsubscribe = doc.subscribe(() => notified++);

      doc.dispatch("bump");
      unsubscribe();
      await tick();

      assertEquals(notified, 0);
      assertEquals(doc.get("n"), 1);
    });

    it("notifies once for a burst of async settlements too", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: {
          save: async (state) => {
            await gate;
            return { n: state.n + 1 };
          },
        },
      });
      let notified = 0;
      doc.subscribe(() => notified++);

      doc.dispatch("save");
      await tick();
      assertEquals(notified, 1); // the pending edge
      release();
      await tick();

      assertEquals(notified, 2);
      assertEquals(doc.get("n"), 1);
    });

    // jsdom is not built `pretendToBeVisual`, so there is no animation frame
    // here and the microtask fallback is what every other case above exercises.
    // This one installs a frame to prove the preferred path is taken when a
    // host has one — the same deliberate, marked substitution failures.test.ts
    // makes for `console.error`.
    it("uses an animation frame where the host has one", async () => {
      const frames: Array<() => void> = [];
      const host = globalThis as { requestAnimationFrame?: unknown };
      host.requestAnimationFrame = (callback: () => void) =>
        frames.push(callback);
      try {
        const doc = ctx.store({
          state: { n: 0 },
          coalesce: true,
          actions: { bump: (state) => ({ n: state.n + 1 }) },
        });
        let notified = 0;
        doc.subscribe(() => notified++);

        doc.dispatch("bump");
        doc.dispatch("bump");
        await tick();

        assertEquals(frames.length, 1);
        assertEquals(notified, 0);
        frames[0]();
        assertEquals(notified, 1);
      } finally {
        delete host.requestAnimationFrame;
      }
    });

    // Passes with no code of its own, which is the point: a scoped commit
    // returns before the scheduler is reached, so the guarantee is structural
    // rather than a branch anyone has to remember to write.
    it("schedules nothing during a seeded server render", async () => {
      const doc = ctx.store({
        state: { n: 0 },
        coalesce: true,
        actions: { bump: (state) => ({ n: state.n + 1 }) },
      });
      let notified = 0;
      doc.subscribe(() => notified++);

      withStores([doc.seed({ n: 10 })], () => {
        doc.dispatch("bump");
        return null;
      });
      await tick();

      assertEquals(notified, 0);
      assertEquals(doc.get("n"), 0);
    });
  });

  describe("seeding a server render", () => {
    // A scope nests inside another because the render it wraps does, so it
    // narrows what is around it rather than replacing it: a store the outer
    // render seeded and the inner one didn't keeps the outer value, and the
    // seed script carries both.
    it("layers over the scope around it when one withStores nests inside another", () => {
      const outer = ctx.store({ state: { n: 0 } });
      const inner = ctx.store({ state: { m: 0 } });

      const seen = withStores(
        [outer.seed({ n: 1 })],
        () =>
          `${outer.get("n")}/${inner.get("m")} ` +
          withStores(
            [inner.seed({ m: 2 })],
            () => `${outer.get("n")}/${inner.get("m")} ${storeSeeds()}`,
          ) +
          ` ${outer.get("n")}/${inner.get("m")}`,
      );

      assertEquals(
        seen,
        `1/0 1/2 <script type="application/json" data-womble-stores>` +
          `{"${outer.id}":{"n":1},"${inner.id}":{"m":2}}</script> 1/0`,
      );
    });

    it("lets an inner seed override the field an outer one named, and inherit the rest", () => {
      const doc = ctx.store({ state: { name: "module", locale: "en" } });

      const seen = withStores([doc.seed({ name: "outer", locale: "fr" })], () =>
        withStores(
          [doc.seed({ name: "inner" })],
          () => `${doc.get("name")}/${doc.get("locale")}`,
        ),
      );

      assertEquals(seen, "inner/fr");
    });

    it("seeds the value a render reads, and leaves the module value alone", () => {
      const doc = ctx.store({ state: { name: "module" } });
      const args = ctx.component("seeded-args", {
        attributes: {},
        render: () =>
          html`
            <p>${doc.get("name")}</p>
          `,
      });

      const markup = withStores([doc.seed({ name: "request" })], () =>
        ctx.ssr(args),
      );

      assertEquals(markup, `<w-seeded-args><p>request</p></w-seeded-args>`);
      assertEquals(doc.get("name"), "module");
    });

    it("leaves the fields a partial seed doesn't mention", () => {
      const doc = ctx.store({ state: { name: "module", dirty: false } });

      const inside = withStores([doc.seed({ name: "request" })], () =>
        doc.get("name"),
      );

      assertEquals(inside, "request");
      assertEquals(doc.get("dirty"), false);
    });

    it("keeps two renders' seeds apart", () => {
      const doc = ctx.store({ state: { name: "module" } });

      const first = withStores([doc.seed({ name: "A" })], () =>
        doc.get("name"),
      );
      const second = withStores([doc.seed({ name: "B" })], () =>
        doc.get("name"),
      );

      assertEquals([first, second], ["A", "B"]);
      assertEquals(doc.get("name"), "module");
    });

    it("reads the module value for a store the scope did not seed", () => {
      const seeded = ctx.store({ state: { n: 1 } });
      const untouched = ctx.store({ state: { n: 99 } });

      assertEquals(
        withStores([seeded.seed({ n: 2 })], () => untouched.get("n")),
        99,
      );
    });

    it("commits an action inside a scope to the scope, not the module", () => {
      const doc = ctx.store({
        state: { name: "module" },
        actions: { rename: (_attributes, next: string) => ({ name: next }) },
      });

      const inside = withStores([doc.seed({ name: "request" })], () => {
        doc.dispatch("rename", "changed");
        return doc.get("name");
      });

      assertEquals(inside, "changed");
      assertEquals(doc.get("name"), "module");
    });

    it("pops its scope when the render throws", () => {
      const doc = ctx.store({ state: { name: "module" } });

      assertThrows(() =>
        withStores([doc.seed({ name: "request" })], () => {
          throw new Error("boom");
        }),
      );

      assertEquals(doc.get("name"), "module");
    });
  });

  describe("carrying a seed into the browser", () => {
    it("emits the scope's seeds as one inert script", () => {
      const doc = ctx.store({ state: { n: 0, other: "x" } });

      const markup = withStores([doc.seed({ n: 7 })], () =>
        String(storeSeeds()),
      );

      assertEquals(
        markup,
        `<script type="application/json" data-womble-stores>{"${doc.id}":{"n":7}}</script>`,
      );
    });

    it("renders nothing outside a render scope", () => {
      assertEquals(String(storeSeeds()), "");
    });

    it("escapes < so a seeded value can neither close the script nor expand as an island", () => {
      const args = ctx.component("escape-args", {
        attributes: {},
        render: () =>
          html`
            <em>island</em>
          `,
      });
      const doc = ctx.store({ state: { text: "" } });

      const page = withStores(
        [doc.seed({ text: `</script><${args.tag}/>` })],
        () => ctx.raw(`<body>${storeSeeds()}</body>`),
      );

      assertEquals(page.split("</script>").length - 1, 1);
      assertEquals(page.includes("<em>island</em>"), false);
      assertEquals(page.includes("\\u003c"), true);
    });

    it("reports a seed that cannot be serialized, and omits only that one", () => {
      const circular = ctx.store({ state: { loop: null as unknown } });
      const plain = ctx.store({ state: { n: 1 } });
      ctx.expectReport({
        kind: "store-error",
        includes: [`store "${circular.id}"`, "could not be serialized"],
        hasDetail: true,
      });
      const loop: Record<string, unknown> = {};
      loop.self = loop;

      const markup = withStores(
        [circular.seed({ loop }), plain.seed({ n: 2 })],
        () => String(storeSeeds()),
      );

      assertEquals(markup.includes(circular.id), false);
      assertEquals(markup.includes(`"${plain.id}":{"n":2}`), true);
    });

    it("adopts the seed on the first read, merged over the module value", async () => {
      const doc = ctx.store({ state: { name: "module", dirty: false } });
      const args = ctx.component("carried-args", {
        attributes: {},
        render: () =>
          html`
            <p>${doc.get("name")}:${String(doc.get("dirty"))}</p>
          `,
      });

      const page = withStores(
        [doc.seed({ name: "from the server" })],
        () => `${storeSeeds()}${ctx.ssr(args)}`,
      );
      assertEquals(page.includes("<p>from the server:false</p>"), true);

      await ctx.mountMarkup(page);

      assertEquals(q(args.tag).innerHTML, "<p>from the server:false</p>");
      assertEquals(doc.get("name"), "from the server");
    });

    // Two pages in one process, which only a test ever does — and the reason
    // this is written longhand rather than through the harness, which keeps one
    // document per test and resets every store it made.
    //
    // The store here is read on the first page and never written to, so nothing
    // about it looks like state worth resetting. Adoption still has to notice
    // that the second page is a different page: keyed on anything else, the
    // first read — including one on a page carrying no seed script at all —
    // would answer for every page after it, and the second page's seed would be
    // skipped in silence.
    it("adopts again on a second page, having been read on a first that had no seed", async () => {
      const doc = store("stores-second-page", { state: { name: "module" } });
      try {
        const { teardown } = await mount(`<p>no seed script here</p>`);
        assertEquals(doc.get("name"), "module");
        teardown();

        const page = withStores([doc.seed({ name: "from the server" })], () =>
          String(storeSeeds()),
        );
        const second = await mount(page);
        try {
          assertEquals(doc.get("name"), "from the server");
        } finally {
          second.teardown();
        }
      } finally {
        resetStore(doc);
      }
    });

    it("seeds the serializable fields of a store whose other fields aren't", async () => {
      const tree = { nodes: [] };
      const doc = ctx.store({
        state: { name: "untitled", tree: null as unknown },
        actions: { parse: () => ({ tree }) },
      });
      doc.dispatch("parse");
      const args = ctx.component("document-args", {
        attributes: {},
        render: () =>
          html`
            <p>${doc.get("name")}:${
              doc.get("tree") === null ? "no tree" : "tree"
            }</p>
          `,
      });

      // Only `name` crosses the wire; `tree` is never serialized, and the
      // browser rebuilds it for itself.
      const page = withStores(
        [doc.seed({ name: "report.md" })],
        () => `${storeSeeds()}${ctx.ssr(args)}`,
      );
      await ctx.mountMarkup(page);

      assertEquals(q(args.tag).innerHTML, "<p>report.md:tree</p>");
    });

    it("adopts once, so a later action is not overwritten by the seed", async () => {
      const doc = ctx.store({
        state: { name: "module" },
        actions: { rename: (_attributes, next: string) => ({ name: next }) },
      });
      const args = ctx.component("once-args", {
        attributes: {},
        sources: [doc],
        render: () =>
          html`
            <p>${doc.get("name")}</p>
          `,
      });
      const page = withStores(
        [doc.seed({ name: "seeded" })],
        () => `${storeSeeds()}${ctx.ssr(args)}`,
      );

      await ctx.mountMarkup(page);
      doc.dispatch("rename", "later");

      assertEquals(q(args.tag).innerHTML, "<p>later</p>");
    });

    it("leaves a store the seed script does not mention at its module value", async () => {
      const mentioned = ctx.store({ state: { n: 1 } });
      const absent = ctx.store({ state: { n: 99 } });
      const args = ctx.component("absent-args", {
        attributes: {},
        render: () =>
          html`
            <p>${mentioned.get("n")}:${absent.get("n")}</p>
          `,
      });

      const page = withStores(
        [mentioned.seed({ n: 2 })],
        () => `${storeSeeds()}${ctx.ssr(args)}`,
      );
      await ctx.mountMarkup(page);

      assertEquals(q(args.tag).innerHTML, "<p>2:99</p>");
    });

    it("reports a seed script that isn't a JSON object, and keeps the module value", async () => {
      ctx.expectReport({
        kind: "store-error",
        includes: ["store seeds", "seed script could not be read"],
        hasDetail: true,
      });
      const doc = ctx.store({ state: { name: "module" } });
      const args = ctx.component("notobject-args", {
        attributes: {},
        render: () =>
          html`
            <p>${doc.get("name")}</p>
          `,
      });

      await ctx.mountMarkup(
        `<script type="application/json" data-womble-stores>7</script>${ctx.ssr(
          args,
        )}`,
      );

      assertEquals(q(args.tag).innerHTML, "<p>module</p>");
    });

    it("reports a malformed seed script, and keeps the module value", async () => {
      ctx.expectReport({
        kind: "store-error",
        includes: ["store seeds", "seed script could not be read"],
        hasDetail: true,
      });
      const doc = ctx.store({ state: { name: "module" } });
      const args = ctx.component("malformed-args", {
        attributes: {},
        render: () =>
          html`
            <p>${doc.get("name")}</p>
          `,
      });

      await ctx.mountMarkup(
        `<script type="application/json" data-womble-stores>{not json</script>${ctx.ssr(
          args,
        )}`,
      );

      assertEquals(q(args.tag).innerHTML, "<p>module</p>");
    });
  });
});
