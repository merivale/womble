// What the first render does with the markup it finds: it adopts it. The nodes
// the server sent become this render's own — bound to its holes, patched from
// then on — rather than being replaced by nodes built from the same template.
//
// Two halves, and the second is what makes the first safe: the walk claims only
// markup that agrees with what the render produced, and where it does not it
// rebuilds, reports, and carries on. So every case here is either "these are the
// same nodes" or "this markup was not this render's, and hydration said so".

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { assertSameNode } from "./lib/asserts.ts";
import { harness } from "./lib/harness.ts";

// The shapes a walk has to cross to claim this subtree: a comment, static
// attributes, a text hole, a nested result, and a list.
const RICH =
  `<section class="panel" data-kind="rich"><!--heading-->` +
  `<h2 class="title">Hi</h2><p class="lede">the lede</p>` +
  `<ul><li class="item">a</li><li class="item">b</li></ul></section>`;

describe("hydration", () => {
  const ctx = harness();

  const rich = () =>
    ctx.component("hydrate-rich", {
      attributes: { label: "", items: "" },
      render: ({ label, items }) =>
        html`
          <section class="panel" data-kind="rich">
            <!--heading-->
            <h2
              class="title"
            >
              ${label}
            </h2>${html`
              <p class="lede">the lede</p>
            `}<ul>${items.split(",").map(
              (item) =>
                html`
                <li class="item">${item}</li>
              `,
            )}</ul>
          </section>
        `,
    });

  const box = () =>
    ctx.component("hydrate-box", {
      attributes: {},
      render: (_attributes, { children }) =>
        html`
          <div class="box">${children}</div>
        `,
    });

  describe("adopting the markup the server sent", () => {
    it("renders what the server rendered, node for node", async () => {
      const panel = rich();
      const markup = ctx.ssr(panel, { label: "Hi", items: "a,b" });
      await ctx.open(markup);
      const before = {
        section: q("section"),
        heading: q("h2"),
        lede: q("p"),
        items: [...q("ul").children],
        text: q("h2").firstChild,
      };

      await ctx.ready();

      const el = q(panel.tag);
      assertEquals(ctx.markup(el), RICH);
      assertSameNode(ctx.node(el, "section"), before.section);
      assertSameNode(ctx.node(el, "h2"), before.heading);
      assertSameNode(ctx.node(el, "p.lede"), before.lede);
      assertSameNode(ctx.node(el, "h2").firstChild, before.text);
      assertEquals(ctx.nodes(el, "li"), before.items);
    });

    // The argument for adopting at all: a rebuilt node is a new node, and
    // everything the DOM was holding that the markup does not describe goes
    // with the old one.
    it("keeps what a node was holding that the markup does not say", async () => {
      const form = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <label>${label}<input name="who" /></label>
          `,
      });
      await ctx.open(ctx.ssr(form, { label: "Who?" }));
      const typed = q("input");
      typed.value = "already typed";

      await ctx.ready();

      assertSameNode(q("input"), typed);
      assertEquals(q("input").value, "already typed");
    });

    it("patches the nodes it adopted, rather than replacing them on the next render", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p class="out">${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      const paragraph = ctx.node(el, "p");
      const text = paragraph.firstChild;

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "2");
      assertSameNode(ctx.node(el, "p"), paragraph);
      assertSameNode(ctx.node(el, "p").firstChild, text);
    });

    it("claims call-site children where the server left them, without moving them", async () => {
      const container = box();
      const markup = ctx.ssr(container, {}, `<p class="given">inside</p>`);
      await ctx.open(markup);
      const given = q("p.given");

      await ctx.ready();

      const el = q(container.tag);
      assertEquals(
        ctx.markup(el),
        `<div class="box"><p class="given">inside</p></div>`,
      );
      assertSameNode(ctx.node(el, "p.given"), given);
    });

    it("claims the children a parent island projected into a child island", async () => {
      box();
      const parent = ctx.component({
        attributes: { note: "" },
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: ({ note }) =>
          html`<w-hydrate-box><p class="given">${note}</p></w-hydrate-box><button on-click="edit">e</button>`,
        actions: { edit: ({ note }) => ({ note: `${note}!` }) },
      });
      const el = await ctx.mount(parent, { note: "projected" });
      const given = ctx.node(el, "p.given");

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p.given"), "projected!");
      assertSameNode(ctx.node(el, "p.given"), given);
    });

    // Two shapes where an island's own marker pair is not the first one in its
    // subtree, and finding the pair by position rather than by stamp took the
    // wrong one: here a nested island's pair comes first, and below the
    // island's own pair sits *inside* a nested island's.
    it("claims its own children when a nested island's markers come first", async () => {
      ctx.component("hydrate-inner", {
        attributes: {},
        render: (_attributes, { children }) =>
          html`
            <p>${children}</p>
          `,
      });
      const outer = ctx.component({
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: (_attributes, { children }) =>
          html`<w-hydrate-inner>bee</w-hydrate-inner><div class="box">${children}</div>`,
      });

      const el = await ctx.mount(outer, {}, `<em>mine</em>`);
      const mine = ctx.node(el, "em");

      assertEquals(
        ctx.markup(el),
        `<w-hydrate-inner><p>bee</p></w-hydrate-inner>` +
          `<div class="box"><em>mine</em></div>`,
      );
      assertSameNode(ctx.node(el, "em"), mine);
    });

    it("claims its own children where it projected them into a child island", async () => {
      ctx.component("hydrate-relay", {
        attributes: {},
        render: (_attributes, { children }) =>
          html`
            <p>${children}</p>
          `,
      });
      const outer = ctx.component({
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: (_attributes, { children }) =>
          html`<w-hydrate-relay>${children}</w-hydrate-relay>`,
      });
      await ctx.open(ctx.ssr(outer, {}, `<em>mine</em>`));
      const mine = q("em");

      await ctx.ready();

      const el = q(outer.tag);
      assertEquals(
        ctx.markup(el),
        `<w-hydrate-relay><p><em>mine</em></p></w-hydrate-relay>`,
      );
      assertSameNode(q("em"), mine);
    });

    it("seeds a property binding on the node the server sent, as a fresh one is seeded", async () => {
      const field = ctx.component({
        attributes: { text: "" },
        render: ({ text }) =>
          html`
            <input .value="${text}" />
          `,
      });
      await ctx.open(ctx.ssr(field, { text: "seeded" }));
      const input = q("input");

      await ctx.ready();

      assertSameNode(q("input"), input);
      assertEquals(q("input").value, "seeded");
      assertEquals(q("input").getAttribute("value"), "seeded");
      assertEquals(q("input").hasAttribute(".value"), false);
    });

    // Holes are written, not compared: the render's own value is the answer,
    // whatever the markup happened to carry it as.
    it("writes a hole's attribute onto a node whose markup left it off", async () => {
      const badge = ctx.component("hydrate-badge", {
        attributes: { tone: "" },
        render: ({ tone }) =>
          html`
            <p class="badge ${tone}">tagged</p>
          `,
      });

      await ctx.mountMarkup(
        `<${badge.tag} tone="warn"><p>tagged</p></${badge.tag}>`,
      );

      assertEquals(
        ctx.markup(q(badge.tag)),
        `<p class="badge warn">tagged</p>`,
      );
    });
  });

  describe("when the markup and the render disagree", () => {
    const mangled: readonly { when: string; markup: string }[] = [
      {
        when: "a different element",
        markup: RICH.replace("<section", "<div").replace(
          "</section>",
          "</div>",
        ),
      },
      {
        when: "static text that differs",
        markup: RICH.replace("the lede", "the lead"),
      },
      {
        when: "a static attribute that differs",
        markup: RICH.replace(`data-kind="rich"`, `data-kind="plain"`),
      },
      {
        when: "a comment the render does not write",
        markup: RICH.replace("<!--heading-->", "<!--other-->"),
      },
      {
        when: "a hole whose value differs",
        markup: RICH.replace(">Hi<", ">Ho<"),
      },
      {
        when: "an element where a hole's text belongs",
        markup: RICH.replace(">Hi<", "><em>Hi</em><"),
      },
      {
        when: "a list item that isn't there",
        markup: RICH.replace(`<li class="item">b</li>`, ""),
      },
      {
        when: "more inside than the render describes",
        markup: RICH.replace("</section>", "<hr></section>"),
      },
      {
        when: "more beside it than the render describes",
        markup: `${RICH}<hr>`,
      },
    ];

    for (const { when, markup } of mangled) {
      it(`rebuilds and reports, for ${when}`, async () => {
        const panel = rich();
        ctx.expectReport({
          kind: "hydration-mismatch",
          component: panel.tag,
        });

        await ctx.mountMarkup(
          `<${panel.tag} label="Hi" items="a,b">${markup}</${panel.tag}>`,
        );

        assertEquals(ctx.markup(q(panel.tag)), RICH);
      });
    }

    it("rebuilds and reports when the children markers are not where the hole is", async () => {
      const container = box();
      ctx.expectReport({
        kind: "hydration-mismatch",
        component: container.tag,
      });

      await ctx.mountMarkup(
        `<${container.tag}><div class="box"><p>inside</p></div></${container.tag}>`,
      );

      assertEquals(ctx.markup(q(container.tag)), `<div class="box"></div>`);
    });

    it("rebuilds and reports when the children markers are never closed", async () => {
      const container = box();
      ctx.expectReport({
        kind: "hydration-mismatch",
        component: container.tag,
      });

      await ctx.mountMarkup(
        `<${container.tag}><div class="box"><!--children:${container.tag}--><p>inside</p></div></${container.tag}>`,
      );

      assertEquals(
        ctx.markup(q(container.tag)),
        `<div class="box"><p>inside</p></div>`,
      );
    });

    // The capture reads from the first pair stamped with its own tag, so a
    // second pair wearing the same stamp leaves the hole claiming nodes the
    // capture never took.
    it("rebuilds and reports when a stray marker pair claims the children first", async () => {
      const container = box();
      ctx.expectReport({
        kind: "hydration-mismatch",
        component: container.tag,
      });

      await ctx.mountMarkup(
        `<${container.tag}><!--children:${container.tag}--><em>stray</em>` +
          `<!--/children:${container.tag}-->` +
          `<div class="box"><!--children:${container.tag}--><p>inside</p>` +
          `<!--/children:${container.tag}--></div></${container.tag}>`,
      );

      assertEquals(
        ctx.markup(q(container.tag)),
        `<div class="box"><em>stray</em></div>`,
      );
    });

    it("rebuilds and reports when a child island the parent gave children to dropped them", async () => {
      ctx.component("hydrate-deaf", {
        attributes: {},
        render: () =>
          html`
            <div class="deaf">nothing projected</div>
          `,
      });
      const parent = ctx.component({
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: () =>
          html`<w-hydrate-deaf><p class="given">inside</p></w-hydrate-deaf>`,
      });
      ctx.expectReport({
        kind: "hydration-mismatch",
        component: parent.tag,
      });

      const el = await ctx.mount(parent);

      assertEquals(
        ctx.markup(el),
        `<w-hydrate-deaf><div class="deaf">nothing projected</div></w-hydrate-deaf>`,
      );
    });

    it("rebuilds and reports when a list's plain value isn't where the markup says", async () => {
      const mixed = ctx.component("hydrate-mixed", {
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <ul>${[
              html`
                <li>${label}</li>
              `,
              "and text",
            ]}</ul>
          `,
      });
      ctx.expectReport({ kind: "hydration-mismatch", component: mixed.tag });

      await ctx.mountMarkup(
        `<${mixed.tag} label="one"><ul><li>one</li><em>x</em></ul></${mixed.tag}>`,
      );

      assertEquals(ctx.markup(q(mixed.tag)), "<ul><li>one</li>and text</ul>");
    });

    it("rebuilds and reports when the content projected into a child island differs", async () => {
      box();
      const parent = ctx.component("hydrate-parent", {
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: () =>
          html`<w-hydrate-box><p class="given">inside</p></w-hydrate-box>`,
      });
      ctx.expectReport({
        kind: "hydration-mismatch",
        component: parent.tag,
      });

      await ctx.mountMarkup(
        `<${parent.tag}><w-hydrate-box><div class="box">` +
          `<!--children:w-hydrate-box--><p class="given">something else</p>` +
          `<!--/children:w-hydrate-box-->` +
          `</div></w-hydrate-box></${parent.tag}>`,
      );

      assertEquals(
        ctx.markup(q(parent.tag), "w-hydrate-box"),
        `<div class="box"><p class="given">inside</p></div>`,
      );
    });
  });

  // An island the browser builds — a call site's own render, or a tag nothing
  // served — has no markup to adopt, and takes the same path every first render
  // took before adoption existed.
  describe("when there is no server markup to adopt", () => {
    it("builds a run of holes with nothing static between them", async () => {
      const pair = ctx.component({
        attributes: { first: "", second: "" },
        render: ({ first, second }) =>
          html`
            <p>${first}${second}</p>
          `,
      });

      await ctx.mountMarkup(
        `<${pair.tag} first="one" second="two"></${pair.tag}>`,
      );

      assertEquals(ctx.markup(q(pair.tag)), "<p>onetwo</p>");
    });

    it("builds a list holding both results and plain values", async () => {
      const mixed = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <ul>${[
              html`
                <li>${label}</li>
              `,
              "and text",
            ]}</ul>
          `,
      });

      await ctx.mountMarkup(`<${mixed.tag} label="one"></${mixed.tag}>`);

      assertEquals(ctx.markup(q(mixed.tag)), "<ul><li>one</li>and text</ul>");
    });
  });
});
