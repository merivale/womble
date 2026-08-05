// Effects — the way out of the declarative world, for the things rendering
// can't express: a subscription, a timer, a measurement, a fetch. An effect is
// named, runs once the element has rendered and is in the document, and hands
// back a cleanup that runs when it leaves.
//
// Three routes lead back in from there. The element itself carries every action
// as a method, so an effect drives its own component the same way anything
// holding a reference to it would; an attribute the setup read is a dependency,
// so changing it tears the effect down and sets it up again; and `rerun` asks
// for the same thing explicitly, for the effect that has no dependency to
// follow. Both rerun paths are deferred until the commit that asked for them has
// settled, so the effect sees the state that was committed rather than the state
// it started from.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, tick } from "womble/testing";
import { assertSameNode } from "./lib/asserts.ts";
import { harness, live } from "./lib/harness.ts";

describe("effects", () => {
  const ctx = harness();

  describe("setup", () => {
    it("runs a named effect once after the first render, with the live element it can read its own attributes off", async () => {
      let seenElement: Element | undefined, seenCount: unknown;
      const clock = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        effects: {
          log: ({ element }) => {
            seenElement = element;
            seenCount = element.count;
          },
        },
      });
      const el = await ctx.mount(clock, { count: 1 });

      assertSameNode(seenElement ?? null, el);
      assertEquals(seenCount, 1);
      // The element had already rendered when the effect read it.
      assertEquals(ctx.text(el, "p"), "1");
      assertEquals(clock.renders, 1);
    });

    it("gives an effect the same ancestors an action gets", async () => {
      let seenCount: unknown;
      const board = ctx.component("effect-board", {
        attributes: { count: 0 },
        render: () =>
          html`
            <w-effect-item></w-effect-item>
          `,
      });
      ctx.component("effect-item", {
        attributes: {},
        ancestors: ["w-effect-board"],
        render: () =>
          html`
            <span>item</span>
          `,
        effects: {
          log: ({ ancestors }) => {
            seenCount = live(ancestors.get("w-effect-board"))?.count;
          },
        },
      });

      await ctx.mount(board, { count: 1 });

      assertEquals(seenCount, 1);
    });

    it("mounts for a component whose attribute was unusable and fell back", async () => {
      const calls: string[] = [];
      const gauge = ctx.component("effect-defaulted", {
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        effects: {
          sub: () => {
            calls.push("setup");
            return () => calls.push("cleanup");
          },
        },
      });
      ctx.expectReport({ kind: "invalid-attribute", component: gauge.tag });
      // The markup is nothing this component would render, so the first render
      // rebuilds rather than adopting it, and reports that too.
      ctx.expectReport({ kind: "hydration-mismatch", component: gauge.tag });

      await ctx.mountMarkup(
        `<w-effect-defaulted count="notanumber"><em>server</em></w-effect-defaulted>`,
      );
      const el = q(gauge.tag);
      assertEquals(el.innerHTML, "<p>0</p>");
      assertEquals(calls, ["setup"]);

      el.remove();
      assertEquals(calls, ["setup", "cleanup"]);
    });
  });

  describe("cleanup", () => {
    it("runs an effect's returned cleanup on disconnect, and not before", async () => {
      let cleanups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: {},
          render: () =>
            html`
            <p>hi</p>
          `,
          effects: {
            sub: () => () => {
              cleanups++;
            },
          },
        }),
      );
      assertEquals(cleanups, 0);

      el.disconnectedCallback();

      assertEquals(cleanups, 1);
    });

    it("treats a non-function return value as no cleanup, and doesn't throw on disconnect", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: {},
          render: () =>
            html`
            <p>hi</p>
          `,
          effects: { noop: () => "not a function" as unknown as undefined },
        }),
      );

      el.disconnectedCallback();

      assertEquals(ctx.text(el, "p"), "hi");
    });
  });

  describe("isolation", () => {
    it("reports a setup that throws and runs the others, hydration unaffected", async () => {
      let otherRan = false;
      const widget = ctx.component({
        attributes: {},
        render: () =>
          html`
            <p>hi</p>
          `,
        effects: {
          broken: () => {
            throw new Error("boom");
          },
          fine: () => {
            otherRan = true;
          },
        },
      });
      ctx.expectReport({
        kind: "effect-error",
        component: widget.tag,
        includes: ['effect "broken"', "setup threw"],
      });

      const el = await ctx.mount(widget);

      assertEquals(ctx.text(el, "p"), "hi");
      assertEquals(otherRan, true);
    });

    it("reports a cleanup that throws and runs the others", async () => {
      let otherCleanedUp = false;
      const widget = ctx.component({
        attributes: {},
        render: () =>
          html`
            <p>hi</p>
          `,
        effects: {
          broken: () => () => {
            throw new Error("boom");
          },
          fine: () => () => {
            otherCleanedUp = true;
          },
        },
      });
      ctx.expectReport({
        kind: "effect-error",
        component: widget.tag,
        includes: ['effect "broken"', "cleanup threw"],
      });

      const el = await ctx.mount(widget);

      el.disconnectedCallback();

      assertEquals(otherCleanedUp, true);
    });
  });

  // An effect has no `dispatch` of its own: the element it was handed already
  // carries every action as a method, so driving the component from an effect
  // and driving it from outside are the same call.
  describe("driving the component from an effect", () => {
    it("runs a named action as a method, with its parameters and a null event", async () => {
      let seenEvent: unknown = "unset";
      const el = await ctx.mount(
        ctx.component({
          attributes: { count: 0, note: "" },
          render: ({ count, note }) =>
            html`
              <p>${count}:${note}</p>
            `,
          actions: {
            bump: {
              params: { note: "" },
              run: (attributes, { event, params }) => {
                seenEvent = event;
                return {
                  count: attributes.count + 1,
                  note: params.note,
                };
              },
            },
          },
          effects: {
            poke: ({ element }) => {
              element.bump({ note: "hello" });
            },
          },
        }),
        { count: 1, note: "none" },
      );

      assertEquals(ctx.text(el, "p"), "2:hello");
      assertEquals(seenEvent, null);
    });
  });

  // What the setup reads is what it follows: the tracking window is the
  // synchronous run of the effect body, so a callback the body defines but
  // doesn't call is outside it.
  describe("attribute dependencies", () => {
    it("reruns an effect when an attribute its setup read is changed from outside", async () => {
      const calls: string[] = [];
      const chat = ctx.component({
        attributes: { room: 0 },
        render: ({ room }) =>
          html`
            <p>${room}</p>
          `,
        effects: {
          join: ({ element }) => {
            const room = element.room;
            calls.push(`join ${room}`);
            return () => calls.push(`leave ${room}`);
          },
        },
      });
      const el = await ctx.mount(chat, { room: 1 });
      assertEquals(calls, ["join 1"]);

      el.room = 2;

      assertEquals(calls, ["join 1", "leave 1", "join 2"]);
    });

    it("reruns when the change arrives as an attribute rather than a property", async () => {
      const seen: unknown[] = [];
      const gauge = ctx.component({
        attributes: { limit: 10 },
        render: ({ limit }) =>
          html`
            <p>${limit}</p>
          `,
        effects: {
          watch: ({ element }) => {
            seen.push(element.limit);
          },
        },
      });
      const el = await ctx.mount(gauge, { limit: 10 });

      el.setAttribute("limit", "20");

      assertEquals(seen, [10, 20]);
    });

    it("reruns when an action commits the attribute, with no `rerun` asked for", async () => {
      const seen: unknown[] = [];
      const el = await ctx.mount(
        ctx.component({
          attributes: { speed: 100 },
          render: ({ speed }) =>
            html`
              <p>${speed}</p><button on-click="faster">go</button>
            `,
          actions: { faster: ({ speed }) => ({ speed: speed + 100 }) },
          effects: {
            timer: ({ element }) => {
              seen.push(element.speed);
            },
          },
        }),
        { speed: 100 },
      );

      ctx.click(el, "button");

      assertEquals(seen, [100, 200]);
    });

    it("leaves an effect that never read the changed attribute alone", async () => {
      const follows: unknown[] = [],
        ignores: string[] = [];
      const panel = ctx.component({
        attributes: { limit: 1, label: "" },
        render: ({ limit, label }) =>
          html`
            <p>${label}${limit}</p>
          `,
        effects: {
          follows: ({ element }) => {
            follows.push(element.limit);
          },
          ignores: () => {
            ignores.push("setup");
          },
        },
      });
      const el = await ctx.mount(panel, { limit: 1, label: "a" });

      el.limit = 2;

      assertEquals([follows, ignores], [[1, 2], ["setup"]]);
    });

    it("ignores a commit that leaves the attribute it read unchanged", async () => {
      const seen: unknown[] = [];
      const el = await ctx.mount(
        ctx.component({
          attributes: { limit: 5 },
          render: ({ limit }) =>
            html`
              <p>${limit}</p>
            `,
          effects: {
            watch: ({ element }) => {
              seen.push(element.limit);
            },
          },
        }),
        { limit: 5 },
      );

      el.limit = 5;

      assertEquals(seen, [5]);
    });

    it("doesn't follow an attribute read only inside a callback the setup never called", async () => {
      const clicked: unknown[] = [];
      let setups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { limit: 1 },
          render: ({ limit }) =>
            html`
              <button>${limit}</button>
            `,
          effects: {
            watch: ({ element }) => {
              setups++;
              const onClick = () => clicked.push(element.limit);
              element.addEventListener("click", onClick);
              return () => element.removeEventListener("click", onClick);
            },
          },
        }),
        { limit: 1 },
      );

      el.limit = 2;
      ctx.click(el, "button");

      // Not a dependency, and the listener reads the current value anyway.
      assertEquals([setups, clicked], [1, [2]]);
    });

    it("follows an attribute read by a callback the setup calls itself", async () => {
      let setups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { limit: 1 },
          render: ({ limit }) =>
            html`
              <p>${limit}</p>
            `,
          effects: {
            watch: ({ element }) => {
              setups++;
              [1].map(() => element.limit);
            },
          },
        }),
        { limit: 1 },
      );

      el.limit = 2;

      assertEquals(setups, 2);
    });

    it("recomputes what it depends on each time it runs", async () => {
      const seen: unknown[] = [];
      const el = await ctx.mount(
        ctx.component({
          attributes: { mode: "narrow", limit: 1 },
          render: ({ mode, limit }) =>
            html`
              <p>${mode}:${limit}</p>
            `,
          effects: {
            watch: ({ element }) => {
              seen.push(element.mode === "wide" ? element.limit : null);
            },
          },
        }),
        { mode: "narrow", limit: 1 },
      );

      el.limit = 2;
      assertEquals(seen, [null]);

      el.mode = "wide";
      el.limit = 3;

      assertEquals(seen, [null, 2, 3]);
    });

    it("doesn't pick up a dependency from another effect's cleanup", async () => {
      const joined: unknown[] = [],
        left: unknown[] = [];
      let joinSetups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { room: 1 },
          render: ({ room }) =>
            html`
              <p>${room}</p>
            `,
          actions: { enter: () => ({ room: 2 }) },
          effects: {
            watch: ({ element }) => {
              joined.push(element.room);
              return () => left.push(element.room);
            },
            join: ({ element }) => {
              joinSetups++;
              element.enter();
            },
          },
        }),
        { room: 1 },
      );
      assertEquals([joined, left, joinSetups], [[1, 2], [2], 1]);

      el.room = 3;

      assertEquals([joined, joinSetups], [[1, 2, 3], 1]);
    });

    it("follows only the element's own attributes, not an ancestor's", async () => {
      const seen: unknown[] = [];
      const board = ctx.component("dep-board", {
        attributes: { limit: 1 },
        render: () =>
          html`
            <w-dep-item></w-dep-item>
          `,
      });
      ctx.component("dep-item", {
        attributes: {},
        ancestors: ["w-dep-board"],
        render: () =>
          html`
            <span>item</span>
          `,
        effects: {
          watch: ({ ancestors }) => {
            seen.push(live(ancestors.get("w-dep-board"))?.limit);
          },
        },
      });
      const el = await ctx.mount(board, { limit: 1 });

      el.limit = 2;

      assertEquals(seen, [1]);
    });

    it("leaves an effect alone while its element is disconnected", async () => {
      const seen: unknown[] = [];
      const el = await ctx.mount(
        ctx.component({
          attributes: { limit: 1 },
          render: ({ limit }) =>
            html`
              <p>${limit}</p>
            `,
          effects: {
            watch: ({ element }) => {
              seen.push(element.limit);
            },
          },
        }),
        { limit: 1 },
      );

      el.disconnectedCallback();
      el.limit = 2;

      assertEquals(seen, [1]);
    });

    it("doesn't rerun an effect because of a change its own setup made", async () => {
      const seen: unknown[] = [];
      const el = await ctx.mount(
        ctx.component({
          attributes: { limit: 500 },
          render: ({ limit }) =>
            html`
              <p>${limit}</p>
            `,
          effects: {
            clamp: ({ element }) => {
              seen.push(element.limit);
              if (element.limit > 100) element.limit = 100;
            },
          },
        }),
        { limit: 500 },
      );
      assertEquals([seen, ctx.text(el, "p")], [[500], "100"]);

      el.limit = 700;

      assertEquals([seen, ctx.text(el, "p")], [[500, 700], "100"]);
    });

    it("reports and stops a pair of effects that each change what the other read", async () => {
      const setups: string[] = [];
      const cycle = ctx.component({
        attributes: { mode: "wide" },
        render: ({ mode }) =>
          html`
            <p>${mode}</p>
          `,
        effects: {
          widen: ({ element }) => {
            setups.push("widen");
            if (element.mode === "narrow") element.mode = "wide";
          },
          narrow: ({ element }) => {
            setups.push("narrow");
            if (element.mode === "wide") element.mode = "narrow";
          },
        },
      });
      ctx.expectReport({
        kind: "effect-error",
        component: cycle.tag,
        includes: ["stopped after 20 reruns"],
      });
      const el = await ctx.mount(cycle, { mode: "wide" });
      const settled = setups.length;

      el.mode = "narrow";

      // Ten reruns per effect, and the component declares two.
      assertEquals(setups.length - settled, 20);
    });
  });

  describe("rerun", () => {
    it("cleans up and sets up again, seeing the state the requesting action committed", async () => {
      let setups = 0,
        cleanups = 0,
        seenRoomId: number | undefined;
      const el = await ctx.mount(
        ctx.component({
          attributes: { roomId: 0 },
          render: ({ roomId }) =>
            html`
              <p>${roomId}</p><button on-click="switchRoom">go</button>
            `,
          effects: {
            room: ({ element }) => {
              setups++;
              seenRoomId = element.roomId;
              return () => {
                cleanups++;
              };
            },
          },
          actions: {
            switchRoom: (state, { rerun }) => {
              rerun("room");
              return { ...state, roomId: state.roomId + 1 };
            },
          },
        }),
        { roomId: 1 },
      );
      assertEquals([setups, cleanups, seenRoomId], [1, 0, 1]);

      ctx.click(el, "button");

      // Not the snapshot the action started from — the state it committed.
      assertEquals([setups, cleanups, seenRoomId], [2, 1, 2]);
    });

    it("silently ignores a name that matches no effect", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="go">go</button>
            `,
          actions: {
            go: (state, { rerun }) => {
              rerun("nope");
              return { ...state, count: state.count + 1 };
            },
          },
        }),
        { count: 1 },
      );

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "2");
    });

    it("runs for a side-effecting action that returns no state update", async () => {
      let setups = 0;
      const poker = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="poke">poke</button>
          `,
        effects: {
          sub: () => {
            setups++;
          },
        },
        actions: {
          poke: (_attributes, { rerun }) => {
            rerun("sub");
          },
        },
      });
      const el = await ctx.mount(poker, { count: 1 });
      assertEquals([poker.renders, setups], [1, 1]);

      ctx.click(el, "button");

      assertEquals([poker.renders, setups], [2, 2]);
    });

    it("runs for an action whose returned attributes were rejected as invalid", async () => {
      let setups = 0;
      const breaker = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="break">go</button>
          `,
        effects: {
          sub: () => {
            setups++;
          },
        },
        actions: {
          break: (_attributes, { rerun }) => {
            rerun("sub");
            return { count: "nope" } as unknown as { count: number };
          },
        },
      });
      ctx.expectReport({
        kind: "invalid-attribute",
        component: breaker.tag,
        includes: ['action "break"', "update rejected"],
      });
      const el = await ctx.mount(breaker, { count: 1 });
      assertEquals(setups, 1);

      ctx.click(el, "button");

      assertEquals(setups, 2);
      assertEquals(ctx.text(el, "p"), "1");
    });

    it("waits for an async action's promise to settle", async () => {
      let resolveAction!: () => void;
      let setups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="go">go</button>
            `,
          effects: {
            sub: () => {
              setups++;
            },
          },
          actions: {
            go: (state, { rerun }) => {
              rerun("sub");
              return new Promise((resolve) => {
                resolveAction = () =>
                  resolve({ ...state, count: state.count + 1 });
              });
            },
          },
        }),
        { count: 1 },
      );
      assertEquals(setups, 1);

      ctx.click(el, "button");
      assertEquals(setups, 1);

      resolveAction();
      await tick();

      assertEquals(setups, 2);
      assertEquals(ctx.text(el, "p"), "2");
    });

    it("runs even when the async action that requested it rejects", async () => {
      let rejectAction!: () => void;
      let setups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="go">go</button>
            `,
          effects: {
            sub: () => {
              setups++;
            },
          },
          actions: {
            go: (_attributes, { rerun }) => {
              rerun("sub");
              return new Promise<never>((_resolve, reject) => {
                rejectAction = () => reject(new Error("boom"));
              });
            },
          },
        }),
        { count: 1 },
      );
      assertEquals(setups, 1);

      ctx.click(el, "button");
      rejectAction();
      await tick();

      assertEquals(setups, 2);
    });
  });

  describe("remount", () => {
    it("mounts again on a disconnect/reconnect pair, even though hydration doesn't redo", async () => {
      let setups = 0,
        cleanups = 0;
      const el = await ctx.mount(
        ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="inc">+</button>
            `,
          effects: {
            sub: () => {
              setups++;
              return () => {
                cleanups++;
              };
            },
          },
          actions: { inc: (state) => ({ ...state, count: state.count + 1 }) },
        }),
        { count: 1 },
      );
      assertEquals([setups, cleanups], [1, 0]);

      el.disconnectedCallback();
      assertEquals([setups, cleanups], [1, 1]);

      el.connectedCallback();
      assertEquals([setups, cleanups], [2, 1]);

      // State and actions are untouched by the reconnect: the action carries on
      // from where the state already was.
      ctx.click(el, "button");
      assertEquals(ctx.text(el, "p"), "2");
    });
  });
});
