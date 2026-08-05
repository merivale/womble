// Events — the boundary a component meets the rest of the page across, in both
// directions.
//
// Inbound: an `on-<event>` attribute in the rendered markup is a declaration,
// not a listener. One delegated listener per event name is bound on the
// component itself, and the action that runs is the one named by the nearest
// `on-<event>` at or above whatever the event was dispatched on — so a template
// can grow branches, lists and helper functions without anything having to be
// bound or unbound as it does.
//
// Outbound: a committed action announces itself as a bubbling event named after
// itself, so a parent can hear about a child's state without either side
// writing a callback. Every script-initiated route into an action — a property,
// an attribute, a method, an effect — stays silent, exactly as setting
// `input.value` doesn't fire `input`.
//
// What an action does once it is reached is `actions.test.ts`; this chapter is
// only about how it is reached and what it says afterwards.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html, Live } from "womble";
import { q, tick } from "womble/testing";
import { assertSameNode } from "./lib/asserts.ts";
import { counting } from "./lib/components.ts";
import { harness, live, type Loose } from "./lib/harness.ts";

describe("events", () => {
  const ctx = harness();

  describe("how an action is reached", () => {
    describe("a delegated listener per event name in the rendered markup", () => {
      const listening = () =>
        ctx.component({
          attributes: { count: 0 },
          render: () =>
            html`
              <input
                on-click="bump"
                on-keydown="bump"
                on-keyup="bump"
                on-mouseover="bump"
                on-dblclick="bump"
                on-mousedown="bump"
                on-mouseup="bump"
                on-focusin="bump"
                on-focusout="bump"
              >
            `,
          actions: { bump: ({ count }) => ({ count: count + 1 }) },
        });

      const EVENTS = [
        "click",
        "keydown",
        "keyup",
        "mouseover",
        "dblclick",
        "mousedown",
        "mouseup",
        "focusin",
        "focusout",
      ];

      for (const type of EVENTS) {
        it(`runs the action named by on-${type}`, async () => {
          const el = await ctx.mount(listening(), { count: 0 });

          ctx.fire(el, "input", type);

          assertEquals(el.count, 1);
        });
      }

      it("runs one named by an arbitrary custom event, the mechanism being the same", async () => {
        const widget = ctx.component({
          attributes: { chosen: "" },
          render: ({ chosen }) =>
            html`
              <p>${chosen}</p><div on-select="choose">pick</div>
            `,
          actions: {
            choose: (_attributes, { event }) => ({
              chosen: (event as CustomEvent).detail,
            }),
          },
        });
        const el = await ctx.mount(widget, { chosen: "none" });

        ctx.fire(el, "div", "select", { detail: "red" });

        assertEquals(ctx.text(el, "p"), "red");
      });
    });

    // What to listen for is read out of the markup a render actually produced,
    // never out of `render`'s source: these are the cases where the two differ.
    describe("bound from the markup, not from render's source", () => {
      it("binds an on-<event> written in a helper function that render merely calls", async () => {
        const saveButton = () =>
          html`
            <button on-click="save">Save</button>
          `;
        const form = ctx.component({
          attributes: { saved: "" },
          render: ({ saved }) =>
            html`
              <p>${saved}</p>
              <div>${saveButton()}</div>
            `,
          actions: { save: () => ({ saved: "yes" }) },
        });
        const el = await ctx.mount(form, { saved: "no" });

        ctx.click(el, "button");

        assertEquals(ctx.text(el, "p"), "yes");
      });

      it("binds one a conditional branch contains the first time that branch renders", async () => {
        const menu = ctx.component({
          attributes: { showing: false, picked: "" },
          render: ({ showing, picked }) =>
            html`
              <p>${picked}</p>${
                showing
                  ? html`
                  <div class="menu" on-choose="pick">menu</div>
                `
                  : null
              }
            `,
          actions: { pick: () => ({ picked: "yes" }) },
        });
        const el = await ctx.mount(menu, { picked: "no" });
        assertEquals(el.querySelector(".menu"), null);

        el.showing = true;
        ctx.fire(el, ".menu", "choose");

        assertEquals(ctx.text(el, "p"), "yes");
      });

      // Counted through dispatches rather than by inspecting listeners: a
      // second listener for the same name would run the action twice.
      it("binds one listener per event name however many times the template is instantiated", async () => {
        let ran = 0;
        const list = ctx.component({
          attributes: { items: "" },
          render: ({ items }) =>
            html`
              <ul>${items.split(",").map(
                (item) =>
                  html`
                  <li on-click="bump">${item}</li>
                `,
              )}</ul>
            `,
          actions: {
            bump: () => {
              ran++;
            },
          },
        });
        const el = await ctx.mount(list, { items: "a" });

        el.items = "a,b";
        el.items = "a,b,c";
        ctx.click(el, "li");

        assertEquals(ran, 1);
      });

      it("keeps that one listener across the re-render the action itself caused", async () => {
        const counter = ctx.component(counting());
        const el = await ctx.mount(counter, { count: 0 });
        const button = ctx.node(el, "button");

        ctx.click(button);
        ctx.click(button);

        assertSameNode(button, ctx.node(el, "button"));
        assertEquals(ctx.text(el, "p"), "2");
      });
    });

    describe("the nearest on-<event> at or above the event's target", () => {
      it("dispatches the inner one when two carrying it are nested", async () => {
        const panel = ctx.component({
          attributes: { picked: "" },
          render: ({ picked }) =>
            html`
              <p>${picked}</p><div on-click="outer">
                <button on-click="inner">go</button>
              </div>
            `,
          actions: {
            outer: () => ({ picked: "outer" }),
            inner: () => ({ picked: "inner" }),
          },
        });
        const el = await ctx.mount(panel, { picked: "none" });

        ctx.click(el, "button");

        assertEquals(ctx.text(el, "p"), "inner");
      });

      it("silently ignores an event with no action-attributed ancestor", async () => {
        const counter = ctx.component(counting());
        const el = await ctx.mount(counter, { count: 0 });

        ctx.click(el, "p");

        assertEquals(counter.renders, 1);
        assertEquals(el.count, 0);
      });

      it("silently ignores an attribute naming an action the component doesn't have", async () => {
        const counter = ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="nope">go</button>
            `,
          actions: { inc: ({ count }) => ({ count: count + 1 }) },
        });
        const el = await ctx.mount(counter, { count: 0 });

        ctx.click(el, "button");

        assertEquals(counter.renders, 1);
        assertEquals(el.count, 0);
      });
    });

    // The walk up from the event's target stops at a registered tag, so a
    // child's own attributes are its own business and a parent's listener lives
    // on the island tag it wrote — the same place it would put `on-click` on a
    // `<button>`.
    describe("a nested island is a boundary", () => {
      it("gives a parent a custom event a child emitted, through on-<event> on the child's tag", async () => {
        const child = ctx.component("actions-emitter-child", {
          attributes: { value: "" },
          render: ({ value }) =>
            html`
              <button on-click="emit">emit ${value}</button>
            `,
          actions: {
            emit: (state, { event }) => {
              event!.currentTarget!.dispatchEvent(
                new CustomEvent("pick", { bubbles: true, detail: state.value }),
              );
            },
          },
        });
        const parent = ctx.component({
          attributes: { picked: "" },
          render: ({ picked }) =>
            html`
              <p>${picked}</p><w-actions-emitter-child
                value="red"
                on-pick="choose"
              ></w-actions-emitter-child>
            `,
          actions: {
            choose: (_attributes, { event }) => ({
              picked: (event as CustomEvent).detail,
            }),
          },
        });
        const el = await ctx.mount(parent, { picked: "none" });

        ctx.click(q(child.tag), "button");

        assertEquals(ctx.text(el, "p"), "red");
      });

      it("gives it a native event bubbling out of a child that binds that same event itself", async () => {
        const child = ctx.component("actions-boundary-child", {
          attributes: { value: "" },
          render: ({ value }) =>
            html`
              <b>${value}</b><input on-change="update" value="${value}" />
            `,
          actions: {
            update: (_attributes, { event }) => ({
              value: (event!.target as HTMLInputElement).value,
            }),
          },
        });
        const parent = ctx.component({
          attributes: { seen: "" },
          render: ({ seen }) =>
            html`
              <p>${seen}</p><w-actions-boundary-child
                value="one"
                on-change="record"
              ></w-actions-boundary-child>
            `,
          actions: {
            record: (_attributes, { event, element }) => ({
              seen: `${element.localName}:${
                (event!.target as HTMLInputElement).value
              }`,
            }),
          },
        });
        const el = await ctx.mount(parent, { seen: "none" });
        const input = ctx.node(q(child.tag), "input");

        input.value = "two";
        input.dispatchEvent(new Event("change", { bubbles: true }));

        // The child commits first, its root being nearer the target; the parent
        // then resolves the same event against the island element.
        assertEquals(ctx.text(q(child.tag), "b"), "two");
        assertEquals(ctx.text(el, "p"), `${child.tag}:two`);
      });

      it("leaves the parent's identically-named action alone when the child's own attribute matches", async () => {
        let parentRan = 0;
        const child = ctx.component("actions-shadow-child", {
          attributes: { value: "" },
          render: ({ value }) =>
            html`
              <button on-click="bump">${value}</button>
            `,
          actions: { bump: () => ({ value: "child" }) },
        });
        const parent = ctx.component({
          attributes: { label: "" },
          render: ({ label }) =>
            html`
              <p on-click="bump">${label}</p><w-actions-shadow-child
                value="start"
              ></w-actions-shadow-child>
            `,
          actions: {
            bump: () => {
              parentRan++;
              return { label: "parent" };
            },
          },
        });
        const el = await ctx.mount(parent, { label: "start" });

        ctx.click(q(child.tag), "button");

        assertEquals(parentRan, 0);
        assertEquals(ctx.text(el, "p"), "start");
        assertEquals(ctx.text(q(child.tag), "button"), "child");
      });

      it("doesn't bind an event name only the child's own markup contains", async () => {
        let parentRan = 0;
        const child = ctx.component("actions-unbound-child", {
          attributes: { value: "" },
          render: ({ value }) =>
            html`
              <button on-choose="bump">${value}</button>
            `,
          actions: { bump: () => ({ value: "child" }) },
        });
        const parent = ctx.component({
          attributes: { label: "" },
          render: ({ label }) =>
            html`
              <p>${label}</p><w-actions-unbound-child
                value="start"
              ></w-actions-unbound-child>
            `,
          actions: {
            bump: () => {
              parentRan++;
              return { label: "parent" };
            },
          },
        });
        const el = await ctx.mount(parent, { label: "start" });

        ctx.fire(q(child.tag), "button", "choose");

        assertEquals(parentRan, 0);
        assertEquals(ctx.text(el, "p"), "start");
        assertEquals(ctx.text(q(child.tag), "button"), "child");
      });
    });
  });
  describe("what a committed action announces", () => {
    it("a bubbling event named after itself, which a parent handles like any other", async () => {
      const child = ctx.component("actions-announce-child", {
        attributes: { rating: Live(0) },
        render: ({ rating }) =>
          html`
            <p>${rating}</p><button on-click="rate">x</button>
          `,
        actions: { rate: ({ rating }) => ({ rating: rating + 1 }) },
      });
      const parent = ctx.component({
        attributes: { seen: 0 },
        render: ({ seen }) =>
          html`
            <p>${seen}</p><w-actions-announce-child
              rating="1"
              on-rate="record"
            ></w-actions-announce-child>
          `,
        actions: {
          record: (_attributes, { element }) => ({
            seen: (element as unknown as { rating: number }).rating,
          }),
        },
      });
      const el = await ctx.mount(parent, { seen: 0 });

      ctx.click(q(child.tag), "button");

      assertEquals(ctx.text(el, "p"), "2");
    });

    // An event name is case-sensitive and the HTML parser lowercases an
    // attribute name, which is why the names to bind are read from the
    // template's own source text rather than from the parsed attributes.
    it("a camelCase name, heard through a camelCase on-<action> attribute", async () => {
      const child = ctx.component("actions-announce-camel-child", {
        attributes: { picked: Live("") },
        render: () =>
          html`
            <button on-click="pickItem">x</button>
          `,
        actions: { pickItem: () => ({ picked: "red" }) },
      });
      const parent = ctx.component({
        attributes: { seen: "" },
        render: ({ seen }) =>
          html`
            <p>${seen}</p><w-actions-announce-camel-child
              picked="none"
              on-pickItem="record"
            ></w-actions-announce-camel-child>
          `,
        actions: {
          record: (_attributes, { element }) => ({
            seen: (element as unknown as { picked: string }).picked,
          }),
        },
      });
      const el = await ctx.mount(parent, { seen: "none" });

      ctx.click(q(child.tag), "button");

      assertEquals(ctx.text(el, "p"), "red");
    });

    it("no payload at all: a plain Event, whose listener reads the announcing element", async () => {
      const seen: unknown[] = [];
      const counter = ctx.component({
        attributes: { count: 0 },
        render: () =>
          html`
            <button on-click="bump">+</button>
          `,
        actions: { bump: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      el.addEventListener("bump", (event: Event) => {
        seen.push({
          custom: event instanceof CustomEvent,
          detail: (event as CustomEvent).detail,
          count: (event.target as unknown as { count: number }).count,
        });
      });

      ctx.click(el, "button");

      assertEquals(seen, [{ custom: false, detail: undefined, count: 2 }]);
    });

    // "Changed nothing" is not "did nothing": a stateless child asking its
    // parent to do something is the commonest kind of child there is, and a
    // `<button>` fires `click` without changing any state either.
    it("itself even when it returned nothing, which is how a stateless child commands its parent", async () => {
      const red = ctx.component("actions-announce-red", {
        attributes: {},
        render: () =>
          html`
            <button on-click="pick">red</button>
          `,
        actions: { pick: () => undefined },
      });
      const blue = ctx.component("actions-announce-blue", {
        attributes: {},
        render: () =>
          html`
            <button on-click="pick">blue</button>
          `,
        actions: { pick: () => undefined },
      });
      const picker = ctx.component({
        attributes: { picked: "" },
        render: ({ picked }) =>
          html`
            <p>${picked}</p>
            <w-actions-announce-red on-pick="record" />
            <w-actions-announce-blue on-pick="record" />
          `,
        actions: {
          record: (_attributes, { element }) => ({
            picked: element.localName.replace("w-actions-announce-", ""),
          }),
        },
      });
      const el = await ctx.mount(picker, { picked: "" });

      ctx.click(q(blue.tag), "button");
      assertEquals(ctx.text(el, "p"), "blue");

      ctx.click(q(red.tag), "button");
      assertEquals(ctx.text(el, "p"), "red");
    });

    it("itself even when it rewrote the value already in state", async () => {
      const heard: string[] = [];
      const counter = ctx.component({
        attributes: { count: 0 },
        render: () =>
          html`
            <button on-click="keep">x</button>
          `,
        actions: { keep: ({ count }) => ({ count }) },
      });
      const el = await ctx.mount(counter, { count: 1 });
      el.addEventListener("keep", () => heard.push("keep"));

      ctx.click(el, "button");

      assertEquals(el.count, 1);
      assertEquals(heard, ["keep"]);
    });

    it("nothing for an update the schema rejected, the action not having completed", async () => {
      const heard: string[] = [];
      const counter = ctx.component({
        attributes: { count: 0 },
        render: () =>
          html`
            <button on-click="bump">+</button>
          `,
        actions: {
          bump: () =>
            ({ count: "not a number" }) as unknown as {
              count: number;
            },
        },
      });
      const el = await ctx.mount(counter, { count: 1 });
      el.addEventListener("bump", () => heard.push("bump"));
      ctx.expectReport({
        kind: "invalid-attribute",
        component: counter.tag,
        includes: ["update rejected"],
      });

      ctx.click(el, "button");

      assertEquals(el.count, 1);
      assertEquals(heard, []);
    });

    // Why it has to be last: src/README.md, "`announce` is a parameter, and
    // fires last".
    it("last of all, after any effect rerun the action asked for", async () => {
      const order: string[] = [];
      const counter = ctx.component({
        attributes: { count: 0 },
        render: () =>
          html`
            <button on-click="bump">+</button>
          `,
        actions: {
          bump: ({ count }, { rerun }) => {
            rerun("track");
            return { count: count + 1 };
          },
        },
        effects: { track: () => void order.push("effect") },
      });
      const el = await ctx.mount(counter, { count: 1 });
      el.addEventListener("bump", () => order.push("announce"));
      order.length = 0;

      ctx.click(el, "button");

      assertEquals(order, ["effect", "announce"]);
    });

    it("only once an async action resolves", async () => {
      const heard: string[] = [];
      let resolveAction!: () => void;
      const counter = ctx.component({
        attributes: { count: 0 },
        render: () =>
          html`
            <button on-click="refresh">x</button>
          `,
        actions: {
          refresh: ({ count }) =>
            new Promise((resolve) => {
              resolveAction = () => resolve({ count: count + 1 });
            }),
        },
      });
      const el = await ctx.mount(counter, { count: 1 });
      el.addEventListener("refresh", () => heard.push("refresh"));

      ctx.click(el, "button");
      assertEquals(heard, []);

      resolveAction();
      await tick();

      assertEquals(heard, ["refresh"]);
    });

    // The silence is also what stops a parent's re-render — which reaches a
    // child through its properties and attributes — bouncing an event straight
    // back at itself.
    describe("nothing for a programmatic route in", () => {
      const commanding = () => {
        const board = ctx.component("actions-routes-board", {
          attributes: { count: 0 },
          render: () =>
            html`
              <button on-click="bump">+</button><w-actions-routes-item />
            `,
          actions: {
            bump: ({ count }) => ({ count: count + 1 }),
            poke: (_attributes, { rerun }) => {
              rerun("kick");
            },
          },
          effects: {
            kick: ({ element }) => {
              element.bump();
            },
          },
        });
        const item = ctx.component("actions-routes-item", {
          attributes: {},
          ancestors: [board.tag],
          render: () =>
            html`
              <button on-click="ask">ask</button>
            `,
          actions: {
            ask: (_attributes, { ancestors }) => {
              live(ancestors.get(board.tag))?.bump();
            },
          },
        });
        return { board, item };
      };

      // Each route's expected `count` is what proves it arrived: the board's
      // own effect has already dispatched `bump` once by the time it hydrates,
      // so a route that reached the action leaves 3 rather than 2.
      const ROUTES: readonly [
        string,
        (el: Loose, item: Element) => void,
        number,
      ][] = [
        [
          "a property write",
          (el) => {
            el.count = 5;
          },
          5,
        ],
        [
          "an attribute change",
          (el) => {
            el.setAttribute("count", "6");
          },
          6,
        ],
        ["a method call", (el) => el.bump(), 3],
        ["an effect driving the element", (el) => el.poke(), 3],
        [
          "a descendant's ancestors map",
          (_el, item) => ctx.click(item, "button"),
          3,
        ],
      ];

      for (const [route, act, expected] of ROUTES) {
        it(`stays silent for ${route}`, async () => {
          const { board, item } = commanding();
          const el = await ctx.mount(board, { count: 1 });
          assertEquals(el.count, 2);
          const heard: string[] = [];
          el.addEventListener("bump", () => heard.push("bump"));

          act(el, q(item.tag));

          assertEquals(el.count, expected);
          assertEquals(heard, []);
        });
      }

      it("but announces the same action reached by a real DOM event", async () => {
        const { board } = commanding();
        const el = await ctx.mount(board, { count: 1 });
        const heard: string[] = [];
        el.addEventListener("bump", () => heard.push("bump"));

        ctx.click(el, "button");

        assertEquals(el.count, 3);
        assertEquals(heard, ["bump"]);
      });

      it("and stays silent when a parent's re-render re-asserts an interpolated prop", async () => {
        const heard: string[] = [];
        const child = ctx.component("actions-bounce-child", {
          attributes: { open: false },
          render: ({ open }) =>
            html`
              <button on-click="dismiss">${open}</button>
            `,
          actions: { dismiss: () => ({ open: false }) },
        });
        const parent = ctx.component({
          attributes: { open: false },
          render: ({ open }) =>
            html`
              <button on-click="flip">flip</button>
              <w-actions-bounce-child open="${open}" on-dismiss="record" />
            `,
          actions: {
            flip: (state) => ({ open: !state.open }),
            record: () => void heard.push("dismiss"),
          },
        });
        const el = await ctx.mount(parent, { open: true });

        ctx.click(el, "button");
        assertEquals(q(child.tag).hasAttribute("open"), false);
        assertEquals(heard, []);

        // The child's own click still announces, even though `dismiss` rewrites
        // the `false` the parent has just asserted.
        ctx.click(q(child.tag), "button");
        assertEquals(heard, ["dismiss"]);
      });
    });
  });
});
