// `args.children` — the content a call site wrote between a component's tags,
// which the component places wherever its own render puts the hole.
//
// The server and the browser are two ends of one mechanism, which is why they
// are one chapter: the server wraps the call-site content in a
// `<!--children:tag-->` pair stamped with the island whose render reads it,
// marker pair and leaves it where the render put it, and hydration reads what is
// between those markers back out. Neither half means anything without the other.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q } from "womble/testing";
import { assertReports, assertSameNode } from "./lib/asserts.ts";
import { harness } from "./lib/harness.ts";

describe("children", () => {
  const ctx = harness();

  const card = () =>
    ctx.component("children-card", {
      attributes: { label: "" },
      render: ({ label }, args) =>
        html`
          <div class="card"><h2>${label}</h2>${args.children}</div>
        `,
    });

  const counter = () =>
    ctx.component("children-counter", {
      attributes: { count: 0 },
      render: ({ count }) =>
        html`
          <p>${count}</p><button on-click="inc">+</button>
        `,
      actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
    });

  describe("the marker pair the server writes", () => {
    it("splices call-site children in at the hole, like a nested result", () => {
      assertEquals(
        ctx.ssr(card(), { label: "Hi" }, "<p>inside</p>"),
        `<w-children-card label="Hi"><div class="card"><h2>Hi</h2>` +
          `<!--children:w-children-card--><p>inside</p><!--/children:w-children-card--></div></w-children-card>`,
      );
    });

    it("writes no markers at all for a tag with no call-site content, args.children being null", () => {
      assertEquals(
        ctx.ssr(card(), { label: "Hi" }),
        `<w-children-card label="Hi"><div class="card"><h2>Hi</h2></div></w-children-card>`,
      );
    });

    it("expands an island in another island's children recursively", () => {
      const inner = counter();
      assertEquals(
        ctx.ssr(
          card(),
          { label: "Outer" },
          `<${inner.tag} count="1"></${inner.tag}>`,
        ),
        `<w-children-card label="Outer"><div class="card"><h2>Outer</h2><!--children:w-children-card-->` +
          `<w-children-counter count="1"><p>1</p><button on-click="inc">+</button></w-children-counter>` +
          `<!--/children:w-children-card--></div></w-children-card>`,
      );
    });

    it("expands one that itself projects children exactly once", () => {
      const panel = ctx.component("children-panel", {
        attributes: { label: "" },
        render: ({ label }, args) =>
          html`
            <section>${label}${args.children}</section>
          `,
      });
      assertEquals(
        ctx.ssr(
          card(),
          { label: "Outer" },
          `<${panel.tag} label="Inner"><p>deep</p></${panel.tag}>`,
        ),
        `<w-children-card label="Outer"><div class="card"><h2>Outer</h2><!--children:w-children-card-->` +
          `<w-children-panel label="Inner"><section>Inner<!--children:w-children-panel--><p>deep</p>` +
          `<!--/children:w-children-panel--></section>` +
          `</w-children-panel><!--/children:w-children-card--></div></w-children-card>`,
      );
      assertEquals(panel.renders, 1);
    });
  });

  // `patch` writes the same marker pair when it instantiates a registered tag
  // that has content between its tags, so a client-side parent projects
  // children by exactly the mechanism the server uses.
  describe("the same marker pair a client-side parent writes", () => {
    it("projects what a parent's own render wrote between an island's tags", async () => {
      card();
      const host = ctx.component({
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: () =>
          html`<w-children-card label="${"Hi"}"><p>inside</p></w-children-card>`,
      });

      await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);

      assertEquals(
        q("w-children-card").innerHTML,
        `<div class="card"><h2>Hi</h2><p>inside</p></div>`,
      );
    });

    it("hydrates a child island written as another island's call-site content", async () => {
      card();
      const child = counter();
      const host = ctx.component({
        attributes: {},
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: () =>
          html`<w-children-card label="${"Hi"}"><w-children-counter count="${1}"></w-children-counter></w-children-card>`,
      });

      await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);
      assertEquals(q(`w-children-card ${child.tag}`) !== null, true);

      ctx.click(q(child.tag), "button");

      assertEquals(ctx.text(q(child.tag), "p"), "2");
    });

    // The children the markers wrap are the parent's own template nodes, so a
    // hole among them stays the parent's to write — a projected child updating
    // on the parent's re-render, which is the half a call site can't reach when
    // the content comes from outside the parent's render.
    it("keeps a hole the parent interpolated among them live across its re-renders", async () => {
      card();
      const host = ctx.component({
        attributes: { label: "" },
        // deno-fmt-ignore — the children are literal markup, not an escaped hole
        render: ({ label }) =>
          html`<w-children-card label="${"Hi"}"><p>${label}</p></w-children-card><button on-click="rename">r</button>`,
        actions: { rename: ({ label }) => ({ label: label + "!" }) },
      });

      const el = await ctx.mount(host, { label: "one" });
      assertEquals(ctx.text(q("w-children-card"), "p"), "one");

      ctx.click(el, "button");

      assertEquals(ctx.text(q("w-children-card"), "p"), "one!");
    });

    it("writes no markers for a registered tag a parent wrote nothing between", async () => {
      const box = ctx.component("children-empty", {
        attributes: {},
        render: (_attributes, args) =>
          html`
            <p>${args.children === null ? "none" : "some"}</p>
          `,
      });
      const host = ctx.component({
        attributes: {},
        render: () =>
          html`
            <w-children-empty></w-children-empty>
          `,
      });

      await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);

      assertEquals(ctx.text(q(box.tag), "p"), "none");
    });

    it("leaves a tag nothing has registered exactly as the parent wrote it", async () => {
      const host = ctx.component({
        attributes: {},
        render: () =>
          html`
            <not-an-island><p>inside</p></not-an-island>
          `,
      });

      await ctx.mountMarkup(`<${host.tag}></${host.tag}>`);

      assertEquals(q("not-an-island").innerHTML, "<p>inside</p>");
    });
  });

  describe("what hydration captures between them", () => {
    it("leaves the children where render put them, inside the component's own markup", async () => {
      const el = await ctx.mount(card(), { label: "Hi" }, "<p>inside</p>");

      assertEquals(
        el.innerHTML,
        `<div class="card"><h2>Hi</h2><p>inside</p></div>`,
      );
    });

    it("hydrates a child island passed as call-site content exactly once, though projecting moves it", async () => {
      const child = counter();
      const el = await ctx.mount(
        card(),
        { label: "Hi" },
        `<${child.tag} count="1"></${child.tag}>`,
      );
      assertEquals(el.querySelectorAll(".card").length, 1);
      assertEquals(child.renders, 1);

      ctx.click(q(child.tag), "button");

      assertEquals(ctx.text(q(child.tag), "p"), "2");
    });

    it("gives args.children as null, not an empty children object, when the markers are empty", async () => {
      const box = ctx.component({
        attributes: {},
        render: (_attributes, args) =>
          html`
            <div>${args.children}</div><p>${
              args.children === null ? "none" : "some"
            }</p>
          `,
      });
      // Markers with nothing between them are not markup this render produces —
      // it renders "none" where this says "some" — so hydration rebuilds and
      // says so. What the test is about happens first: the capture that decides
      // whether there are children at all.
      ctx.expectReport({ kind: "hydration-mismatch", component: box.tag });
      await ctx.mountMarkup(
        `<${box.tag}><div><!--children:${box.tag}--><!--/children:${box.tag}--></div><p>some</p></${box.tag}>`,
      );

      assertEquals(ctx.text(q(box.tag), "p"), "none");
    });
  });

  describe("independence from the parent's own renders", () => {
    it("leaves projected children as the same nodes, carrying the state they reached", async () => {
      const child = counter();
      const parent = ctx.component("children-titled", {
        attributes: { label: "" },
        render: ({ label }, args) =>
          html`
            <h2>${label}</h2>${
              args.children
            }<button on-click="rename">r</button>
          `,
        actions: {
          rename: (state) => ({ ...state, label: state.label + "!" }),
        },
      });
      const el = await ctx.mount(
        parent,
        { label: "Hi" },
        `<${child.tag} count="1"></${child.tag}>`,
      );
      const projected = q(child.tag);

      // The child acts on its own account: the parent hears nothing of it.
      ctx.click(projected, "button");
      assertEquals(ctx.text(projected, "p"), "2");
      assertEquals(ctx.text(el, "h2"), "Hi");

      // The parent re-renders on its own account. Selected by its action
      // attribute, since the child's button is a descendant of the parent too.
      ctx.click(el, '[on-click="rename"]');

      assertSameNode(q(child.tag), projected);
      assertEquals(ctx.text(el, "h2"), "Hi!");
      assertEquals(ctx.text(projected, "p"), "2");
    });

    it("detaches and reattaches the same nodes when a hole toggles args.children on and off", async () => {
      const child = counter();
      const parent = ctx.component("children-flip", {
        attributes: { show: false },
        render: ({ show }, args) =>
          html`
            <div>${
              show ? args.children : null
            }</div><button on-click="flip">t</button>
          `,
        actions: { flip: (state) => ({ ...state, show: !state.show }) },
      });
      const el = await ctx.mount(
        parent,
        { show: true },
        `<${child.tag} count="1"></${child.tag}>`,
      );
      const projected = q(child.tag);

      ctx.click(el, '[on-click="flip"]');
      assertEquals(el.querySelector(child.tag), null);

      ctx.click(el, '[on-click="flip"]');

      assertSameNode(q(child.tag), projected);
      assertEquals(ctx.text(projected, "p"), "1");
    });
  });

  // Both of these follow from the same fact: what a call site wrote between
  // the tags is a set of live nodes, not a value that can be rendered twice.
  describe("live nodes, and what follows from that", () => {
    // The children are live nodes and can only be in one place, so a second
    // hole can't have them. What both substrates do about that has to agree,
    // and an empty hole looks exactly like a conditional that went the other
    // way — so it is reported rather than left to be found.
    it("fills only the last of two args.children holes, reporting, on both substrates", async () => {
      const twice = ctx.component("children-twice", {
        render: (_attributes, args) =>
          html`
            <div class="a">${args.children}</div><div class="b">${
              args.children
            }</div>
          `,
      });
      assertEquals(
        ctx.ssr(twice, {}, "<p>inside</p>"),
        `<w-children-twice><div class="a"></div>` +
          `<div class="b"><!--children:w-children-twice--><p>inside</p>` +
          `<!--/children:w-children-twice--></div></w-children-twice>`,
      );
      assertReports(ctx.logs, [
        {
          kind: "invalid-template",
          component: twice.tag,
          includes: [
            "args.children is interpolated more than once",
            "only the last hole is filled",
          ],
        },
      ]);

      // The browser says the same thing for itself: `mount` discards the server
      // pass's reports, exactly as a real page never sees them.
      ctx.expectReport({
        kind: "invalid-template",
        component: twice.tag,
        includes: ["args.children is interpolated more than once"],
      });
      // The markup the server sent is the one the *last* hole produced, so the
      // first hole has nothing to claim where it stands and hydration rebuilds
      // rather than adopting — the honest answer for a template whose two
      // substrates only agree on the result, not on the way there.
      ctx.expectReport({ kind: "hydration-mismatch", component: twice.tag });
      const el = await ctx.mount(twice, {}, "<p>inside</p>");

      assertEquals(
        ctx.markup(el),
        `<div class="a"></div><div class="b"><p>inside</p></div>`,
      );
    });

    // Projected content is the one thing a hole places that isn't already in the
    // parent: hydration's own first render detaches it before the hole writes it
    // back. `moveBefore` has nothing to move in that case — it is the platform's
    // "keep this element connected across a move", and these nodes are not
    // connected — so placement asks for it only for a node it is genuinely moving
    // within one parent, and takes the ordinary insert here.
    it("inserts projected content rather than asking the platform to move it", async () => {
      const bare = ctx.component("children-bare", {
        attributes: {},
        render: (_attributes, args) =>
          html`
            ${args.children}
          `,
      });

      // Opened without registering, so the element is still a plain one and can
      // be given a `moveBefore` before its own hydration projects anything into
      // it. Its render puts the hole at the top level, so the element itself is
      // the parent that placement works against.
      await ctx.open(ctx.ssr(bare, {}, "<p>inside</p>"));
      const el = q(bare.tag);
      const asked: unknown[] = [];
      (el as unknown as { moveBefore: unknown }).moveBefore = (
        node: unknown,
      ) => {
        asked.push(node);
        throw new Error("nothing to move");
      };

      await ctx.ready();

      assertEquals(asked, []);
      assertEquals(el.innerHTML, "<p>inside</p>");
    });
  });
});
