// A list reconciles without keys — the part of patching a consumer is most
// likely to disbelieve, and the reason Womble asks for no `key` prop.
//
// An array of results in a child hole is matched against what is already there
// by fingerprinting each item's own values, falling back to call-site position
// for an item whose values can't be fingerprinted. A matched item is patched
// where it stands, a moved one is moved rather than rebuilt, and a new one is
// inserted in its place — which is what carries focus, a running transition and
// a nested island's whole hydrated state across a reorder.
//
// Everything else about a re-render is `rendering.test.ts`.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { assertSameNode } from "./lib/asserts.ts";
import { harness } from "./lib/harness.ts";

// A list-shaped field is not an attribute, so the components here carry their
// lists the way HTML's own do — as a delimited string, the way "class" and
// "rel" carry theirs. What is under test is the reconciliation, not the
// transport.
const list = (csv: string): string[] => (csv === "" ? [] : csv.split(","));

describe("lists", () => {
  const ctx = harness();

  const listing = () =>
    ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>${item}</li>
            `,
          )}</ul><button on-click="shout">!</button>
        `,
      actions: {
        shout: ({ items }) => ({ items: items.toUpperCase() }),
      },
    });

  it("renders each result in an array as its own nodes, not as [object Object]", async () => {
    const el = await ctx.mount(listing(), { items: "a,b" });

    assertEquals(ctx.markup(el, "ul"), "<li>a</li><li>b</li>");
  });

  it("joins an array of plain values with the comma-space the server writes", async () => {
    const tags = ctx.component({
      attributes: { tags: "" },
      render: ({ tags }) =>
        html`
          <p>${list(tags)}</p>
        `,
    });
    const el = await ctx.mount(tags, { tags: "a,b,c" });
    assertEquals(ctx.text(el, "p"), "a, b, c");

    el.tags = "d,e";

    assertEquals(ctx.text(el, "p"), "d, e");
  });

  it("patches an item whose call site is unchanged rather than rebuilding it", async () => {
    const el = await ctx.mount(listing(), { items: "a,b" });
    const first = ctx.node(el, "li");

    ctx.click(el, "button");

    assertSameNode(ctx.node(el, "li"), first);
    assertEquals(ctx.markup(el, "ul"), "<li>A</li><li>B</li>");
  });

  it("moves an item's existing nodes on a reorder, so focus, transitions and a nested island's state ride along", async () => {
    const reorderable = ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>${item}</li>
            `,
          )}</ul><button on-click="reverse">r</button>
        `,
      actions: {
        reverse: ({ items }) => ({ items: list(items).reverse().join(",") }),
      },
    });
    const el = await ctx.mount(reorderable, { items: "a,b" });
    const [first, second] = ctx.nodes(el, "li");

    ctx.click(el, "button");

    const moved = ctx.nodes(el, "li");
    assertSameNode(moved[0], second);
    assertSameNode(moved[1], first);
    assertEquals(ctx.markup(el, "ul"), "<li>b</li><li>a</li>");
  });

  // Re-inserting a node already in place is still a remove and an insert, and
  // a nested island can't tell that apart from a real move: it would clean up
  // and set up its effects, resubscribe its sources and re-resolve its
  // ancestors on every one of its parent's renders.
  it("leaves an item whose nodes are already in place where they are, so a nested island isn't remounted", async () => {
    let mounts = 0;
    ctx.component("rendering-list-island", {
      attributes: {},
      render: () =>
        html`
          <b>x</b>
        `,
      effects: {
        count: () => {
          mounts += 1;
        },
      },
    });
    const listing = ctx.component({
      attributes: { items: "", tick: 0 },
      render: ({ items, tick }) =>
        html`
          <span>${tick}</span><ul>${list(items).map(
            (item) =>
              html`
              <li>${item}<w-rendering-list-island></w-rendering-list-island></li>
            `,
          )}</ul><button on-click="bump">t</button>
        `,
      actions: { bump: ({ tick }) => ({ tick: tick + 1 }) },
    });
    const el = await ctx.mount(listing, { items: "a,b", tick: 0 });
    // Counted from here: hydration replaces the server's markup wholesale, so
    // the islands in it mount, disconnect and mount again. That is the
    // lifecycle chapter's subject, not this one's.
    mounts = 0;

    ctx.click(el, "button");

    assertEquals(mounts, 0);
    assertEquals(ctx.text(el, "span"), "1");
  });

  it("still remounts one whose item genuinely moved, a reorder being a real move", async () => {
    const mounted: string[] = [];
    ctx.component("rendering-moved-island", {
      attributes: { name: "" },
      render: ({ name }) =>
        html`
          <b>${name}</b>
        `,
      effects: {
        count: ({ element }) => {
          mounted.push(element.name);
        },
      },
    });
    const listing = ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>
                <w-rendering-moved-island
                  name="${item}"
                ></w-rendering-moved-island>
              </li>
            `,
          )}</ul><button on-click="reverse">r</button>
        `,
      actions: {
        reverse: ({ items }) => ({ items: list(items).reverse().join(",") }),
      },
    });
    const el = await ctx.mount(listing, { items: "a,b" });
    mounted.length = 0;

    ctx.click(el, "button");

    // One of the two, not both: placing runs backwards from the anchor, so
    // "a" moves to the end and "b" is then already in front of it.
    assertEquals(mounted, ["a"]);
  });

  // Each new item is mounted at its own anchor rather than at the far end of
  // the hole and dragged into position, which would drag everything after it
  // along too — so prepending one item to a list of N islands would cost N
  // remounts.
  it("mounts a new item in its place, leaving the items after it untouched", async () => {
    const mounted: string[] = [];
    ctx.component("rendering-inserted-island", {
      attributes: { name: "" },
      render: ({ name }) =>
        html`
          <b>${name}</b>
        `,
      effects: {
        count: ({ element }) => {
          mounted.push(element.name);
        },
      },
    });
    const listing = ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>
                <w-rendering-inserted-island
                  name="${item}"
                ></w-rendering-inserted-island>
              </li>
            `,
          )}</ul>
        `,
    });
    const el = await ctx.mount(listing, { items: "a,b,c" });
    const [first] = ctx.nodes(el, "li");
    mounted.length = 0;

    el.items = "z,a,b,c";

    assertEquals(mounted, ["z"]);
    assertEquals(
      ctx.nodes(el, "li").map((li) => ctx.text(li, "b")),
      ["z", "a", "b", "c"],
    );
    // The item that was first is still the very same node, one place along.
    assertSameNode(ctx.nodes(el, "li")[1], first);
  });

  // The other half of that: an item that has gone takes its nodes with it, and
  // the ones around it are left where they stand.
  it("removes the nodes of an item that has left the list, leaving its neighbours alone", async () => {
    const el = await ctx.mount(listing(), { items: "a,b,c" });
    const [first, , third] = ctx.nodes(el, "li");

    el.items = "a,c";

    assertEquals(ctx.markup(el, "ul"), "<li>a</li><li>c</li>");
    assertSameNode(ctx.nodes(el, "li")[0], first);
    assertSameNode(ctx.nodes(el, "li")[1], third);
  });

  // `moveBefore` keeps a custom element connected across a move, where
  // `insertBefore` on an already-parented node is a remove and an insert that
  // no island can tell from a real disconnect. jsdom doesn't implement it —
  // it is new to the platform — so what this pins is the half that is
  // testable here: Womble asks for it when the host has it, for a node it is
  // genuinely moving within one parent, and the whole suite around this test
  // is the fallback working without it.
  it("moves an item with moveBefore where the platform has one", async () => {
    const reorderable = ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>${item}</li>
            `,
          )}</ul>
        `,
    });
    const el = await ctx.mount(reorderable, { items: "a,b" });
    const ul = ctx.node(el, "ul");
    const moves: (string | null)[][] = [];
    (ul as unknown as { moveBefore: unknown }).moveBefore = function (
      node: ChildNode,
      next: ChildNode | null,
    ) {
      moves.push([node.textContent, next && next.textContent]);
      return ul.insertBefore(node, next);
    };

    el.items = "b,a";

    assertEquals(moves, [["a", null]]);
    assertEquals(ul.innerHTML, "<li>b</li><li>a</li>");
  });

  // `moveBefore` throws rather than degrading for a move it can't do — across
  // documents, or out of a tree that isn't connected — so the call is wrapped
  // and the ordinary insert finishes the job. The list still ends up in the
  // right order, which is the only thing a component author can observe.
  it("falls back to an ordinary insert when moveBefore refuses", async () => {
    const reorderable = ctx.component({
      attributes: { items: "" },
      render: ({ items }) =>
        html`
          <ul>${list(items).map(
            (item) =>
              html`
              <li>${item}</li>
            `,
          )}</ul>
        `,
    });
    const el = await ctx.mount(reorderable, { items: "a,b" });
    const ul = ctx.node(el, "ul");
    (ul as unknown as { moveBefore: unknown }).moveBefore = () => {
      throw new Error("HierarchyRequestError");
    };

    el.items = "b,a";

    assertEquals(ul.innerHTML, "<li>b</li><li>a</li>");
  });

  it("reuses an unchanged text node in a list mixing results with plain values", async () => {
    const mixed = ctx.component({
      attributes: { count: 0 },
      render: ({ count }) =>
        html`
          <p>${[
            "fixed",
            html`
              <b>${count}</b>
            `,
          ]}</p><button on-click="inc">+</button>
        `,
      actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
    });
    const el = await ctx.mount(mixed, { count: 1 });
    const text = ctx.node(el, "p").firstChild;

    ctx.click(el, "button");

    assertSameNode(ctx.node(el, "p").firstChild, text);
    assertEquals(ctx.markup(el, "p"), "fixed<b>2</b>");
  });

  it("renders and clears a hole toggling between a result and null", async () => {
    const conditional = ctx.component({
      attributes: { show: false },
      render: ({ show }) =>
        html`
          <div>${
            show
              ? html`
              <p>shown</p>
            `
              : null
          }</div><button on-click="flip">t</button>
        `,
      actions: { flip: (state) => ({ ...state, show: !state.show }) },
    });
    const el = await ctx.mount(conditional, { show: true });
    assertEquals(ctx.markup(el, "div"), "<p>shown</p>");

    ctx.click(el, "button");

    assertEquals(ctx.markup(el, "div"), "");
  });

  it("falls back to call-site matching for items whose values can't be fingerprinted", async () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    const unfingerprintable = ctx.component({
      attributes: { count: 0 },
      render: ({ count }) =>
        html`
          <ul>${[circular, count].map(
            (item) =>
              html`
              <li>${item}</li>
            `,
          )}</ul><button on-click="inc">+</button>
        `,
      actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
    });
    const el = await ctx.mount(unfingerprintable, { count: 1 });
    const [first, second] = ctx.nodes(el, "li");

    ctx.click(el, "button");

    const after = ctx.nodes(el, "li");
    assertSameNode(after[0], first);
    assertSameNode(after[1], second);
    assertEquals(ctx.markup(el, "ul"), "<li>[object Object]</li><li>2</li>");
  });
});
