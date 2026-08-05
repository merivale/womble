// What survives a re-render, and what it costs. A render returns a whole
// template every time, and the promise this chapter keeps is that saying so
// costs almost nothing: the same call site reuses the nodes it built, only the
// holes whose values changed are written, and a hole keeps its own place among
// its siblings. That is why a consumer needs no memoisation and no virtual DOM
// — and why the canvas, the focused input and the nested island half way down
// the tree are all still there afterwards.
//
// The one part of this a consumer is most likely to disbelieve — that a list
// reorders without keys — is `lists.test.ts`.

import { assertEquals, assertNotStrictEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, unsafeHtml } from "womble";
import { q, qa } from "womble/testing";
import { assertSameNode } from "./lib/asserts.ts";
import { harness } from "./lib/harness.ts";

// A list-shaped field is not an attribute, so the components here carry their
// lists the way HTML's own do — as a delimited string, the way "class" and
// "rel" carry theirs. What is under test is the reconciliation, not the
// transport.
const list = (csv: string): string[] => (csv === "" ? [] : csv.split(","));

describe("rendering", () => {
  const ctx = harness();

  describe("the same call site patches, a different one rebuilds", () => {
    it("reuses the existing nodes when the same template renders again", async () => {
      const counter = ctx.component({
        attributes: { label: "", count: 0 },
        render: ({ label, count }) =>
          html`
            <p>${label}: ${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const el = await ctx.mount(counter, { label: "Count", count: 1 });
      const paragraph = ctx.node(el, "p");

      ctx.click(el, "button");

      assertSameNode(ctx.node(el, "p"), paragraph);
      assertEquals(ctx.text(el, "p"), "Count: 2");
    });

    it("builds new ones when a branch returns a different template", async () => {
      const either = ctx.component({
        attributes: { show: false, label: "" },
        render: ({ show, label }) =>
          show
            ? html`
              <p>${label}</p><button on-click="flip">t</button>
            `
            : html`
              <div>${label}</div><button on-click="flip">t</button>
            `,
        actions: { flip: (state) => ({ ...state, show: !state.show }) },
      });
      const el = await ctx.mount(either, { show: true, label: "hi" });
      assertEquals(ctx.text(el, "p"), "hi");

      ctx.click(el, "button");

      assertEquals(ctx.markup(el), "<div>hi</div><button>t</button>");
    });

    it("patches two elements rendering the same call site independently", async () => {
      const named = ctx.component({
        attributes: { name: "" },
        render: ({ name }) =>
          html`
            <p>${name}</p><button on-click="rename">r</button>
          `,
        actions: { rename: (state) => ({ ...state, name: state.name + "!" }) },
      });
      await ctx.mountMarkup(
        `<${named.tag} name="a"></${named.tag}><${named.tag} name="b"></${named.tag}>`,
      );
      const [first, second] = qa(named.tag);

      ctx.click(first, "button");

      assertEquals(ctx.text(first, "p"), "a!");
      assertEquals(ctx.text(second, "p"), "b");
    });
  });

  // `unsafeHtml` is the template language's one escape hatch, and both of its
  // consequences are about what happens *after* the string is written: it has
  // no call-site identity to patch against, and what it splices is markup on
  // this side too. The language rule itself is `templates.test.ts`'s.
  describe("a hole holding unsafeHtml", () => {
    it("rebuilds its nodes on every render, and leaves the rest of the template patching", async () => {
      const article = ctx.component({
        attributes: { body: "", count: 0 },
        render: ({ body, count }) =>
          html`
            <div>${unsafeHtml(
              `<b>${body}</b>`,
            )}</div><p>${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const el = await ctx.mount(article, { body: "same", count: 1 });
      const bold = ctx.node(el, "b");
      const paragraph = ctx.node(el, "p");

      ctx.click(el, "button");

      // Unchanged markup, and still a new node: there is no template identity
      // to compare, so the string is reparsed whatever it says.
      assertNotStrictEquals(ctx.node(el, "b"), bold);
      assertEquals(ctx.text(el, "b"), "same");
      assertSameNode(ctx.node(el, "p"), paragraph);
      assertEquals(ctx.text(el, "p"), "2");
    });

    // The precondition the name is carrying. A registered tag inside the string
    // is expanded by the server and upgraded by the browser's parser, so what
    // goes in has to be markup that is trusted to instantiate components — not
    // merely markup that won't inject a `<script>`.
    it("renders an island tag inside it as that island, on both substrates", async () => {
      const badge = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <em>${label}</em>
          `,
      });
      // Closed over rather than passed as a prop: the string is what a CMS or a
      // markdown renderer would have handed the component, and putting it on
      // the host tag would only be asserting attribute escaping twice.
      const fragment = `<${badge.tag} label="spliced"></${badge.tag}>`;
      const page = ctx.component({
        render: () =>
          html`
            <div>${unsafeHtml(fragment)}</div>
          `,
      });

      assertEquals(
        ctx.ssr(page),
        `<${page.tag}><div><${badge.tag} label="spliced"><em>spliced</em></${badge.tag}></div></${page.tag}>`,
      );

      const el = await ctx.mount(page);
      assertEquals(ctx.text(el, badge.tag), "spliced");
    });
  });

  describe("only the holes whose values changed are written", () => {
    // Counting coercions is the honest way to assert a hole wasn't touched: the
    // value is only stringified where it is written into the DOM.
    const counted = () => {
      let calls = 0;
      return {
        value: {
          toString: () => {
            calls++;
            return "tracked";
          },
        },
        get calls() {
          return calls;
        },
        reset: () => (calls = 0),
      };
    };

    it("skips a text hole whose value is unchanged since the previous render", async () => {
      const tracked = counted();
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${tracked.value} ${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      assertEquals(ctx.text(el, "p"), "tracked 1");
      tracked.reset();

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "tracked 2");
      assertEquals(tracked.calls, 0);
    });

    it("skips an attribute hole whose value is unchanged since the previous render", async () => {
      const tracked = counted();
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p class="${tracked.value}">${count}</p><button on-click="inc">
              +
            </button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      assertEquals(ctx.node(el, "p").getAttribute("class"), "tracked");
      tracked.reset();

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "2");
      assertEquals(tracked.calls, 0);
    });

    it("leaves an untouched hole's nodes identical, which is what carries focus and transitions", async () => {
      const panel = ctx.component({
        attributes: { heading: "" },
        render: ({ heading }) =>
          html`
            <h2>${heading}</h2><div>${html`
              <input class="kept" />
            `}</div><button on-click="rename">r</button>
          `,
        actions: {
          rename: (state) => ({ ...state, heading: state.heading + "!" }),
        },
      });
      const el = await ctx.mount(panel, { heading: "Hi" });
      const input = ctx.node(el, "input");

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "h2"), "Hi!");
      assertSameNode(ctx.node(el, "input"), input);
    });
  });

  describe("an attribute value is written when one of its holes changes", () => {
    it("sets the attribute a hole is the whole value of, on the node it already has", async () => {
      const box = ctx.component({
        attributes: { cls: "" },
        render: ({ cls }) =>
          html`
            <p class="${cls}">hi</p><button on-click="flip">t</button>
          `,
        actions: {
          flip: ({ cls }) => ({
            cls: cls === "active" ? "inactive" : "active",
          }),
        },
      });
      const el = await ctx.mount(box, { cls: "active" });
      const paragraph = ctx.node(el, "p");
      assertEquals(paragraph.getAttribute("class"), "active");

      ctx.click(el, "button");

      assertSameNode(ctx.node(el, "p"), paragraph);
      assertEquals(paragraph.getAttribute("class"), "inactive");
    });

    // The server rescues an unquoted hole by supplying the quotes (see
    // `lifecycle.test.ts`), and the browser has to agree with it: the hole is a
    // whole attribute value on both sides, so it patches in place like any
    // other rather than rebuilding the node around it.
    // Hoisted, because a call site is identified by its strings array: built
    // fresh inside `render` this would be a new template every time, and the
    // rebuild it caused would have nothing to do with the quoting.
    const unquoted = [
      `<p data-n=`,
      `>hi</p><button on-click="bump">t</button>`,
    ] as unknown as TemplateStringsArray;

    it("patches an unquoted whole-value hole in place, exactly as the quoted form does", async () => {
      const box = ctx.component({
        attributes: { n: 0 },
        render: ({ n }) => html(unquoted, n),
        actions: { bump: ({ n }) => ({ n: n + 1 }) },
      });
      // Once per render — the hydrating render below, then the one the click
      // causes. The scan itself is cached per call site, but what it found is
      // re-reported each time, because a report names the component that is
      // rendering and the same template can be rendered by more than one.
      ctx.expectReport({ kind: "invalid-template", component: box.tag });
      ctx.expectReport({ kind: "invalid-template", component: box.tag });
      const el = await ctx.mount(box, { n: 1 });
      const paragraph = ctx.node(el, "p");
      assertEquals(paragraph.getAttribute("data-n"), "1");

      ctx.click(el, "button");

      assertSameNode(ctx.node(el, "p"), paragraph);
      assertEquals(paragraph.getAttribute("data-n"), "2");
    });

    it("rebuilds a mixed value from all of its static segments, not the changed one alone", async () => {
      const box = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p class="item-${count} fixed">hi</p><button on-click="inc">
              +
            </button>
          `,
        actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
      });
      const el = await ctx.mount(box, { count: 1 });
      assertEquals(ctx.node(el, "p").getAttribute("class"), "item-1 fixed");

      ctx.click(el, "button");

      assertEquals(ctx.node(el, "p").getAttribute("class"), "item-2 fixed");
    });

    it("joins several holes in one value with the static text between them", async () => {
      const box = ctx.component({
        attributes: { a: "", b: "" },
        render: ({ a, b }) =>
          html`
            <p class="${a}-${b}">hi</p>
          `,
      });
      const el = await ctx.mount(box, { a: "x", b: "y" });
      assertEquals(ctx.node(el, "p").getAttribute("class"), "x-y");

      el.b = "z";

      assertEquals(ctx.node(el, "p").getAttribute("class"), "x-z");
    });

    // The same "nothing renders as nothing" the server applies to a partial
    // hole — templates.test.ts pins that half. A segment that rendered the text
    // "null" here and nothing there would be the two substrates disagreeing
    // about one template, which is the failure the whole library is shaped to
    // make impossible.
    it("empties a segment whose value is nothing, exactly as the server writes it", async () => {
      const box = ctx.component({
        attributes: { modifier: "" },
        render: ({ modifier }) =>
          html`
            <p class="card ${modifier === "" ? null : modifier}">hi</p>
          `,
      });
      const el = await ctx.mount(box, { modifier: "wide" });
      assertEquals(ctx.node(el, "p").getAttribute("class"), "card wide");

      el.modifier = "";

      assertEquals(ctx.node(el, "p").getAttribute("class"), "card ");
      assertEquals(
        ctx.ssr(box, { modifier: "" }),
        `<${box.tag} modifier=""><p class="card ">hi</p></${box.tag}>`,
      );
    });
  });

  // Where a hole puts its content, relative to the holes beside it. Two holes
  // with no static node between them have nothing to sit in front of, so each
  // has to look along its siblings at write time.
  describe("a child hole keeps its own place", () => {
    const pair = () =>
      ctx.component({
        attributes: { a: "", b: "" },
        render: ({ a, b }) =>
          html`
            <p>${a}${b}</p>
          `,
      });

    const changes: [string, (el: Record<string, string>) => void, string][] = [
      ["the first of two adjacent holes changes", (el) => (el.a = "Y"), "Y1"],
      ["the second changes", (el) => (el.b = "2"), "X2"],
      [
        "both change",
        (el) => {
          el.a = "Y";
          el.b = "2";
        },
        "Y2",
      ],
      [
        "the first changes repeatedly",
        (el) => {
          el.a = "Y";
          el.a = "Z";
          el.a = "W";
        },
        "W1",
      ],
    ];

    for (const [when, change, expected] of changes) {
      it(`when ${when}`, async () => {
        const el = await ctx.mount(pair(), { a: "X", b: "1" });
        assertEquals(ctx.text(el, "p"), "X1");

        change(el);

        assertEquals(ctx.text(el, "p"), expected);
      });
    }

    it("with three adjacent holes, whichever one changes", async () => {
      const trio = ctx.component({
        attributes: { a: "", b: "", c: "" },
        render: ({ a, b, c }) =>
          html`
            <p>${a}${b}${c}</p>
          `,
      });
      const el = await ctx.mount(trio, { a: "1", b: "2", c: "3" });
      assertEquals(ctx.text(el, "p"), "123");

      el.a = "A";
      assertEquals(ctx.text(el, "p"), "A23");
      el.b = "B";
      assertEquals(ctx.text(el, "p"), "AB3");
      el.c = "C";
      assertEquals(ctx.text(el, "p"), "ABC");
      el.a = "Z";
      assertEquals(ctx.text(el, "p"), "ZBC");
    });

    it("ahead of a following static sibling as well as a following hole", async () => {
      const withStatic = ctx.component({
        attributes: { a: "", b: "" },
        render: ({ a, b }) =>
          html`
            <p>${a}${b}<em>end</em></p>
          `,
      });
      const el = await ctx.mount(withStatic, { a: "X", b: "1" });
      assertEquals(ctx.text(el, "p"), "X1end");

      el.a = "Y";

      assertEquals(ctx.text(el, "p"), "Y1end");
    });

    it("looking past a neighbour that rendered nothing", async () => {
      const withEmpty = ctx.component({
        attributes: { a: "", b: "", show: false },
        render: ({ a, b, show }) =>
          html`
            <p>${a}${show ? b : null}<em>end</em></p>
          `,
      });
      const el = await ctx.mount(withEmpty, { a: "X", b: "1" });
      assertEquals(ctx.text(el, "p"), "Xend");

      el.a = "Y";
      assertEquals(ctx.text(el, "p"), "Yend");
      el.show = true;
      assertEquals(ctx.text(el, "p"), "Y1end");
      el.a = "Z";
      assertEquals(ctx.text(el, "p"), "Z1end");
    });

    // A hole that rebuilt its nodes has none of its own left to sit in front
    // of, so it has to find the neighbour that kept its.
    it("ahead of a neighbour whose own nodes it did not rebuild", async () => {
      const emphasised = html`
        <em>A</em>
      `;
      const swapping = ctx.component({
        attributes: { boxed: false, b: "" },
        render: ({ boxed, b }) =>
          html`
            <p>${boxed ? emphasised : "A"}${b}</p>
          `,
      });
      const el = await ctx.mount(swapping, { boxed: false, b: "1" });
      assertEquals(ctx.text(el, "p"), "A1");

      el.boxed = true;

      assertEquals(ctx.markup(el, "p"), "<em>A</em>1");
    });

    it("when the holes render whole templates and lists rather than text", async () => {
      const lists = ctx.component({
        attributes: { left: "", items: "" },
        render: ({ left, items }) =>
          html`
            <ul>${html`
              <li>${left}</li>
            `}${list(items).map(
              (item) =>
                html`
                <li>${item}</li>
              `,
            )}</ul>
          `,
      });
      const el = await ctx.mount(lists, { left: "first", items: "a,b" });
      const items = () =>
        ctx
          .nodes(el, "li")
          .map((li: Element) => li.textContent)
          .join(",");
      assertEquals(items(), "first,a,b");

      el.left = "changed";
      assertEquals(items(), "changed,a,b");
      el.items = "a,b,c";
      assertEquals(items(), "changed,a,b,c");
      el.left = "again";
      assertEquals(items(), "again,a,b,c");
    });
  });

  describe("an island a patch creates", () => {
    const badge = () =>
      ctx.component("rendering-badge", {
        attributes: { seat: 0 },
        render: ({ seat }) =>
          html`
            <span>${seat}</span>
          `,
      });

    it("reads its dynamic attribute as its real value, not the hole marker, the moment it connects", async () => {
      const child = badge();
      const host = ctx.component({
        attributes: { seat: 0, show: false },
        render: ({ seat, show }) =>
          html`
            <div>${
              show
                ? html`
                <w-rendering-badge seat="${seat}"></w-rendering-badge>
              `
                : null
            }</div><button on-click="reveal">show</button>
          `,
        actions: { reveal: (state) => ({ ...state, show: true }) },
      });
      const el = await ctx.mount(host, { seat: 5, show: false });

      ctx.click(el, "button");

      assertEquals(q(child.tag).innerHTML, "<span>5</span>");
      assertEquals(child.renders, 1);
    });

    it("does so in a list item the same patch created, which reaches it by another path", async () => {
      const child = badge();
      const host = ctx.component({
        attributes: { seats: "" },
        render: ({ seats }) =>
          html`
            <ul>${list(seats).map(
              (seat) =>
                html`
                <li>
                  <w-rendering-badge seat="${seat}"></w-rendering-badge>
                </li>
              `,
            )}</ul><button on-click="add">+</button>
          `,
        actions: { add: ({ seats }) => ({ seats: `${seats},2` }) },
      });
      const el = await ctx.mount(host, { seats: "1" });

      ctx.click(el, "button");

      assertEquals(
        qa(child.tag).map((badge: Element) => badge.innerHTML),
        ["<span>1</span>", "<span>2</span>"],
      );
    });

    // A self-closing tag is the one piece of markup the two substrates can't
    // treat alike: the HTML parser ignores the trailing slash, so a registered
    // component's `<x-y />` is rewritten to an open/close pair before parsing,
    // and an unregistered tag is left exactly as the server leaves it.
    it("keeps a self-closing registered tag's siblings its siblings, rather than its children", async () => {
      const child = ctx.component("rendering-selfclose", {
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <p>${label}</p>
          `,
      });
      const parent = ctx.component({
        attributes: {},
        render: () =>
          html`
            <div>
              <w-rendering-selfclose label="one" /><w-rendering-selfclose
                label="two"
              /><b>after</b>
            </div>
          `,
      });
      await ctx.mountMarkup(`<${parent.tag}></${parent.tag}>`);

      assertEquals(
        [...q(`${parent.tag} div`).children].map((el: Element) => el.localName),
        [child.tag, child.tag, "b"],
      );
      assertEquals(
        qa(`${child.tag} p`).map((p: Element) => p.textContent),
        ["one", "two"],
      );
    });

    it("leaves an unregistered self-closing hyphenated tag exactly as written", async () => {
      const host = ctx.component({
        attributes: { label: "" },
        render: ({ label }) =>
          html`
            <not-a-component /><span>${label}</span>
          `,
      });
      const el = await ctx.mount(host, { label: "hi" });

      assertEquals(ctx.text(el, "not-a-component span"), "hi");
    });
  });
});
