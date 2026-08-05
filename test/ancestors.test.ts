// `ancestors` — a component naming an ancestor tag it wants to read, for the
// state that would otherwise be threaded as attributes through every component
// in between.
//
// The two substrates find that ancestor by different means: the server resolves
// against a stack of the islands it is currently inside, the browser walks up
// from `parentElement`. The promise is that they agree — the same tree resolves
// to the same ancestor, or to nothing at all, on both.
//
// What `ancestors` is not is a second way to write somebody else's attributes.
// `render` gets the ancestor's attributes and no methods at all; an action gets
// the live element, so every change it makes goes through one of that
// ancestor's own named actions, and what that does is the ancestor's business.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, qa } from "womble/testing";
import { harness, live } from "./lib/harness.ts";

describe("ancestors", () => {
  const ctx = harness();

  describe("resolving an ancestor", () => {
    it("reads its live state, and stays in sync as it commits", async () => {
      const board = ctx.component("ancestor-board", {
        attributes: { count: 0 },
        render: () =>
          html`
            <w-ancestor-item></w-ancestor-item><button on-click="inc">+</button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      ctx.component("ancestor-item", {
        attributes: {},
        ancestors: ["w-ancestor-board"],
        render: (_attributes, args) =>
          html`
            <span>${args.ancestors.get("w-ancestor-board")?.count}</span>
          `,
      });

      assertEquals(
        ctx.ssr(board, { count: 1 }),
        `<w-ancestor-board count="1"><w-ancestor-item><span>1</span></w-ancestor-item>` +
          `<button on-click="inc">+</button></w-ancestor-board>`,
      );

      const el = await ctx.mount(board, { count: 1 });
      assertEquals(ctx.text(q("w-ancestor-item"), "span"), "1");

      ctx.click(el, "button");

      assertEquals(ctx.text(q("w-ancestor-item"), "span"), "2");
    });

    it("resolves the wrapper of an island passed as another island's call-site children", async () => {
      const wrapper = ctx.component("ancestor-wrapper", {
        attributes: { label: "" },
        render: ({ label }, args) =>
          html`
            <div class="wrap">${label}${args.children}</div>
          `,
      });
      const inside = ctx.component("ancestor-inside", {
        attributes: {},
        ancestors: ["w-ancestor-wrapper"],
        render: (_attributes, args) =>
          html`
            <b>${args.ancestors.get("w-ancestor-wrapper")?.label}</b>
          `,
      });
      const children = `<${inside.tag}></${inside.tag}>`;

      assertEquals(
        ctx.ssr(wrapper, { label: "Hi" }, children),
        `<w-ancestor-wrapper label="Hi"><div class="wrap">Hi<!--children:w-ancestor-wrapper-->` +
          `<w-ancestor-inside><b>Hi</b></w-ancestor-inside>` +
          `<!--/children:w-ancestor-wrapper--></div></w-ancestor-wrapper>`,
      );

      await ctx.mount(wrapper, { label: "Hi" }, children);

      assertEquals(ctx.text(q(inside.tag), "b"), "Hi");
    });

    // The outermost instance has none above it, which is what it reports.
    describe("a component whose own tag is what it declares", () => {
      const nested = () =>
        ctx.component("ancestor-nested", {
          attributes: { depth: 0 },
          ancestors: ["w-ancestor-nested"],
          render: ({ depth }, args) => {
            const seen =
              args.ancestors.get("w-ancestor-nested")?.depth ?? "none";
            return depth === 2
              ? html`
                <p>${depth}:${seen}</p><w-ancestor-nested
                  depth="1"
                ></w-ancestor-nested>
              `
              : html`
                <p>${depth}:${seen}</p>
              `;
          },
        });

      it("resolves the nearest one above it, never itself, on the server", () => {
        ctx.expectReport({ kind: "missing-ancestor" });

        assertEquals(
          ctx.ssr(nested(), { depth: 2 }),
          `<w-ancestor-nested depth="2"><p>2:none</p>` +
            `<w-ancestor-nested depth="1"><p>1:2</p></w-ancestor-nested></w-ancestor-nested>`,
        );
      });

      it("resolves the nearest one above it, never itself, in the browser", async () => {
        ctx.expectReport({ kind: "missing-ancestor" });

        await ctx.mount(nested(), { depth: 2 });
        const [outer, inner] = qa("w-ancestor-nested");

        assertEquals(ctx.text(outer, "p"), "2:none");
        assertEquals(ctx.text(inner, "p"), "1:2");
      });
    });

    // A page is assembled from region templates rather than written out as one
    // literal, so expansion waits for the outermost stringification: a region
    // expanded on its own would have no provider on the stack yet.
    describe("a provider written around a hole", () => {
      const provider = () => {
        ctx.component("ancestor-provider", {
          attributes: { theme: "" },
          render: (_attributes, args) =>
            html`
              ${args.children}
            `,
        });
        ctx.component("ancestor-consumer", {
          attributes: {},
          ancestors: ["w-ancestor-provider"],
          render: (_attributes, args) =>
            html`
              <b>${
                args.ancestors.get("w-ancestor-provider")?.theme ?? "none"
              }</b>
            `,
        });
      };

      it("is still an ancestor of a consumer arriving through that hole", () => {
        provider();
        const page = ctx.component("ancestor-page", {
          attributes: {},
          render: () => {
            const region = html`
              <div class="region"><w-ancestor-consumer /></div>
            `;
            return html`
              <main>
                <w-ancestor-provider
                  theme="dark"
                >${region}</w-ancestor-provider>
              </main>
            `;
          },
        });

        assertEquals(
          ctx.ssr(page),
          `<w-ancestor-page><main><w-ancestor-provider theme="dark"><!--children:w-ancestor-provider-->` +
            `<div class="region"><w-ancestor-consumer><b>dark</b></w-ancestor-consumer></div>` +
            `<!--/children:w-ancestor-provider--></w-ancestor-provider></main></w-ancestor-page>`,
        );
      });

      it("is still an ancestor of consumers arriving as an array of nested results", () => {
        provider();
        const page = ctx.component("ancestor-page-list", {
          attributes: {},
          render: () => {
            const regions = [1, 2].map(
              (n) =>
                html`
                <div class="region-${n}"><w-ancestor-consumer /></div>
              `,
            );
            return html`
              <w-ancestor-provider theme="light">${regions}</w-ancestor-provider>
            `;
          },
        });

        assertEquals(
          ctx.ssr(page),
          `<w-ancestor-page-list><w-ancestor-provider theme="light"><!--children:w-ancestor-provider-->` +
            `<div class="region-1"><w-ancestor-consumer><b>light</b></w-ancestor-consumer></div>` +
            `<div class="region-2"><w-ancestor-consumer><b>light</b></w-ancestor-consumer></div>` +
            `<!--/children:w-ancestor-provider--></w-ancestor-provider></w-ancestor-page-list>`,
        );
      });
    });

    // Registration order is the bundle's business, not the page's: every
    // `define()` made in one tick registers in one batch, and no element
    // hydrates until the whole batch has, in document order. So a consumer
    // whose own tag was defined first still finds its ancestor hydrated above
    // it, and renders once with it rather than twice.
    it("resolves its ancestor first time even when its own tag is defined first", async () => {
      const item = ctx.component("ancestor-late-item", {
        attributes: {},
        ancestors: ["w-ancestor-late-board"],
        render: (_attributes, args) =>
          html`
            <span>${
              args.ancestors.get("w-ancestor-late-board")?.count ?? "none"
            }</span>
          `,
      });
      const board = ctx.component("ancestor-late-board", {
        attributes: { count: 0 },
        render: (_attributes, args) =>
          html`
            <div>${args.children}</div>
          `,
      });

      await ctx.mount(board, { count: 1 }, `<${item.tag}></${item.tag}>`);

      assertEquals(item.renders, 1);
      assertEquals(ctx.text(q(item.tag), "span"), "1");
    });
  });

  describe("no ancestor to resolve", () => {
    const orphan = () =>
      ctx.component({
        attributes: {},
        ancestors: ["w-ancestor-nowhere"],
        render: (_attributes, args) =>
          html`
            <span>${
              args.ancestors.get("w-ancestor-nowhere") === undefined
                ? "none"
                : "found"
            }</span>
          `,
      });

    it("resolves to undefined and reports, on the server", () => {
      ctx.expectReport({
        kind: "missing-ancestor",
        includes: [
          "w-ancestor-nowhere",
          `ancestors.get("w-ancestor-nowhere") is undefined`,
        ],
      });
      const alone = orphan();

      assertEquals(
        ctx.ssr(alone),
        `<${alone.tag}><span>none</span></${alone.tag}>`,
      );
    });

    it("resolves to undefined and reports, in the browser", async () => {
      const alone = orphan();
      ctx.expectReport({
        kind: "missing-ancestor",
        component: alone.tag,
        includes: [
          "w-ancestor-nowhere",
          `ancestors.get("w-ancestor-nowhere") is undefined`,
        ],
      });

      const el = await ctx.mount(alone);

      assertEquals(ctx.text(el, "span"), "none");
    });

    // The DOM walk finds a matching element, but nothing ever called `define()`
    // for that tag, so there is no state to read and nothing to subscribe to —
    // which is what tells this apart from the case above, where a registered
    // ancestor simply hasn't upgraded yet and nothing is reported.
    it("treats a matching tag that isn't a Womble component as no ancestor at all", async () => {
      const consumer = ctx.component({
        attributes: {},
        ancestors: ["w-ancestor-hand-written"],
        render: (_attributes, args) =>
          html`
            <span>${
              args.ancestors.get("w-ancestor-hand-written") === undefined
                ? "none"
                : "found"
            }</span>
          `,
      });
      ctx.expectReport({
        kind: "missing-ancestor",
        component: consumer.tag,
        includes: ["w-ancestor-hand-written"],
      });

      await ctx.mountMarkup(
        `<w-ancestor-hand-written><${consumer.tag}></${consumer.tag}></w-ancestor-hand-written>`,
      );

      assertEquals(ctx.text(q(consumer.tag), "span"), "none");
    });
  });

  describe("commanding an ancestor", () => {
    it("dispatches a named action on it, and reaches nothing else of it", async () => {
      const board = ctx.component("ancestor-command-board", {
        attributes: { count: 0 },
        render: () =>
          html`
            <w-ancestor-command-item></w-ancestor-command-item>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const item = ctx.component("ancestor-command-item", {
        attributes: {},
        ancestors: ["w-ancestor-command-board"],
        render: (_attributes, args) =>
          html`
            <span>${
              args.ancestors.get("w-ancestor-command-board")?.count
            }</span><button on-click="bump">+</button>
          `,
        actions: {
          bump: (_attributes, { ancestors }) => {
            const ancestor = ancestors.get("w-ancestor-command-board");
            // The element itself, not a bag standing in for it: what an action
            // holds is the ancestor's own public surface.
            assertEquals(ancestor, q("w-ancestor-command-board"));
            live(ancestor)?.inc();
          },
        },
      });
      await ctx.mount(board, { count: 1 });

      ctx.click(q(item.tag), "button");

      assertEquals(ctx.text(q(item.tag), "span"), "2");
    });

    // What `render` gets is the ancestor's attributes and nothing else, on
    // either substrate — which is why one render serves both. There is no live
    // element to command on the server, and `render` must not command one in
    // the browser either, so neither half offers the means.
    it("gives render the attributes alone, with no way to command anything", () => {
      const board = ctx.component("ancestor-ssr-board", {
        attributes: { count: 0 },
        render: () =>
          html`
            <w-ancestor-ssr-item></w-ancestor-ssr-item>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      ctx.component("ancestor-ssr-item", {
        attributes: {},
        ancestors: ["w-ancestor-ssr-board"],
        render: (_attributes, args) => {
          const ancestor = args.ancestors.get("w-ancestor-ssr-board");
          assertEquals(Object.keys(ancestor ?? {}), ["count"]);
          return html`
            <span>${ancestor?.count}</span>
          `;
        },
      });

      assertEquals(
        ctx.ssr(board, { count: 1 }),
        `<w-ancestor-ssr-board count="1">` +
          `<w-ancestor-ssr-item><span>1</span></w-ancestor-ssr-item></w-ancestor-ssr-board>`,
      );
    });
  });

  // A commit on the ancestor is what reaches these subscribers. The converse —
  // a `source` notification being a re-render rather than a commit, and so
  // reaching no ancestor subscriber at all — is in `sources.test.ts`.
  describe("subscribing to an ancestor", () => {
    // The consumer is passed as call-site children rather than written into the
    // board's own render: content the board writes is replaced the moment the
    // board hydrates, which renders the consumer twice and makes a render count
    // meaningless.
    const tree = () => {
      const board = ctx.component("ancestor-sub-board", {
        attributes: { count: 0 },
        render: (_attributes, args) =>
          html`
            <div>${args.children}</div>
          `,
      });
      const item = ctx.component("ancestor-sub-item", {
        attributes: {},
        ancestors: ["w-ancestor-sub-board"],
        render: (_attributes, args) =>
          html`
            <span>${args.ancestors.get("w-ancestor-sub-board")?.count}</span>
          `,
      });
      return { board, item };
    };

    it("re-resolves and re-renders on a reconnect", async () => {
      const { board, item } = tree();
      await ctx.mount(board, { count: 1 }, `<${item.tag}></${item.tag}>`);
      const el = q(item.tag);
      assertEquals(item.renders, 1);

      el.connectedCallback();

      assertEquals(item.renders, 2);
      assertEquals(ctx.text(el, "span"), "1");
    });

    it("unsubscribes on disconnect, so a later commit there no longer re-renders it", async () => {
      const { board, item } = tree();
      const provider = await ctx.mount(
        board,
        { count: 1 },
        `<${item.tag}></${item.tag}>`,
      );
      const el = q(item.tag);
      assertEquals(item.renders, 1);

      el.disconnectedCallback();
      // A property write is a real commit, and reaches ancestor subscribers by
      // the same path an action does.
      provider.count = 2;

      assertEquals(item.renders, 1);
      assertEquals(ctx.text(el, "span"), "1");
    });
  });
});
