// "Server–browser mismatches are impossible" is Womble's headline claim, and
// every other chapter tests one clause of it. This one tests the sentence: a
// small page — a provider island wrapping a list of child islands, with
// call-site children, a `Live` field, a defaulted field, a `Boolean` field, an
// array prop and a property binding — built three ways and compared.
//
// It is an acceptance test, not a second functional suite. When it fails,
// whichever chapter owns the clause that broke says which one.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, Live } from "womble";
import { q, qa } from "womble/testing";
import { assertSameNode } from "./lib/asserts.ts";
import { type Context, harness } from "./lib/harness.ts";

const TITLE = "Studio";
const SEATS = "Ada,Grace";
const CHILDREN = `<p class="lede">Book early</p>`;

describe("parity", () => {
  const ctx = harness();

  // Declared in this order because `customElements.define` runs in it: a
  // consumer registered ahead of its ancestor resolves nothing at first
  // (`ancestors.test.ts`), which is a different subject from this one.
  const page = () => {
    const room = ctx.component("parity-room", {
      attributes: { heading: "", seats: "", open: false },
      render: ({ heading, seats, open }, args) =>
        html`
          <h2>${heading}</h2><div class="intro">${args.children}</div><input
            class="filter"
            .value="${heading}"
          /><ul>${seats.split(",").map(
            (seat, index) =>
              html`
                <li>
                  <w-parity-seat
                    name="${seat}"
                    rating="${index}"
                    booked="${index === 0}"
                  ></w-parity-seat>
                </li>
              `,
          )}</ul><p class="state">${open ? "open" : "closed"}</p>
        `,
      actions: { touch: (state) => state },
    });
    const seat = ctx.component("parity-seat", {
      attributes: {
        name: "",
        rating: Live(0),
        booked: false,
        note: "unrated",
      },
      ancestors: ["w-parity-room"],
      render: ({ name, rating, booked, note }, args) =>
        html`
          <span class="who">${name}</span><span class="rating">${rating}</span><span
            class="note"
          >${note}</span><span class="where">${
            args.ancestors.get("w-parity-room")?.heading
          }</span><button
            on-click="book"
          >
            ${booked ? "cancel" : "book"}
          </button>
        `,
      actions: {
        book: ({ booked }) => ({ booked: !booked }),
        rate: ({ rating }) => ({ rating: rating + 1 }),
      },
    });
    return { room, seat };
  };

  const PROPS = { heading: TITLE, seats: SEATS, open: true };

  it("hydrates the server's own markup back into the tree the server sent", async () => {
    const { room } = page();
    const markup = ctx.ssr(room, PROPS, CHILDREN);

    await ctx.mount(room, PROPS, CHILDREN);

    assertEquals(shape(ctx, document.body), shape(ctx, parse(markup)));
    assertEquals(document.body.textContent, parse(markup).textContent);
  });

  // The islands alone, because this parent writes its children through a hole,
  // where a string is escaped text rather than markup. Projection itself is the
  // last case in this file.
  it("gives a client-side parent writing the same tags the same islands, attributes and all", async () => {
    const { room, seat } = page();
    const markup = ctx.ssr(room, PROPS, CHILDREN);
    const host = ctx.component({
      attributes: {},
      render: () =>
        html`
          <w-parity-room
            heading="${TITLE}"
            seats="${SEATS}"
            open="${true}"
          >${CHILDREN}</w-parity-room>
        `,
    });

    await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);

    const islands = `${room.tag}, ${seat.tag}`;
    const server = shape(ctx, parse(markup), islands);
    assertEquals(server, [
      "<w-parity-room heading=Studio open= seats=Ada,Grace>",
      `<w-parity-seat booked= name=Ada note=unrated rating=0>`,
      `<w-parity-seat name=Grace note=unrated rating=1>`,
    ]);
    assertEquals(shape(ctx, document.body, islands), server);
  });

  it("changes no node and no attribute when the tree re-renders on unchanged state", async () => {
    const { room } = page();
    const el = await ctx.mount(room, PROPS, CHILDREN);
    const before = [...document.body.querySelectorAll("*")];
    const attributes = shape(ctx, document.body);

    el.touch();

    [...document.body.querySelectorAll("*")].forEach((node, index) =>
      assertSameNode(node, before[index]),
    );
    assertEquals(shape(ctx, document.body), attributes);
  });

  it("leaves every other node alone when one hydrated child acts, and reflects its own state", async () => {
    const { room, seat } = page();
    await ctx.mount(room, PROPS, CHILDREN);
    const [first, second] = qa(seat.tag);
    const nodes = [...document.body.querySelectorAll("*")];
    const neighbour = ctx.attributes(first);

    ctx.click(second, "button");

    [...document.body.querySelectorAll("*")].forEach((node, index) =>
      assertSameNode(node, nodes[index]),
    );
    assertEquals(ctx.attributes(first), neighbour);
    assertEquals(ctx.text(second, "button"), "cancel");
    assertEquals(second.getAttribute("booked"), "");
  });

  // The marker pair a component reads its children back out of is written by
  // `patch` as well as by the server, so a tag written in a browser projects
  // what a call site put between its tags exactly as a served one does.
  it("projects a client-side parent's call-site children, as the server's markup does", async () => {
    const { room } = page();
    const host = ctx.component({
      attributes: {},
      // deno-fmt-ignore — the children are literal markup, not an escaped hole
      render: () =>
        html`<w-parity-room heading="${TITLE}" seats="${[]}" open="${true}"><p class="lede">Book early</p></w-parity-room>`,
    });

    assertEquals(
      ctx.ssr(room, { ...PROPS, seats: "" }, CHILDREN).includes(CHILDREN),
      true,
    );

    await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);

    assertEquals(q(`${room.tag} .intro`).innerHTML, CHILDREN);
  });
});

// Every element in document order, as its tag name and its sorted attributes —
// the whole of what the substrates promise to agree about. Comments are not
// elements, which is what lets the server's `<!--children:tag-->` markers, consumed
// by hydration, be the one documented difference this doesn't have to spell out.
const shape = (ctx: Context, root: ParentNode, selector = "*"): string[] =>
  [...root.querySelectorAll(selector)].map(
    (element) => `<${element.localName} ${ctx.attributes(element).join(" ")}>`,
  );

// A `<template>`'s content is inert, so the server's markup can be read as a
// tree without any of it upgrading into live components.
const parse = (markup: string): DocumentFragment => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  return template.content;
};
