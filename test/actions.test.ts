// Actions — the only way a component's own attributes are allowed to change,
// and the three questions each one raises once it has been reached: what it
// receives, what it may declare as parameters, and what its result does.
//
// An action is a pure function of the attributes it is given: it returns the
// fields it wants changed and Womble commits them, or returns nothing and
// nothing happens. Returning a promise is the same contract deferred, with the
// bookkeeping in `args.pending` and `args.errors` while it is in flight.
//
// How an action is reached, and what it announces once it has committed, are
// `events.test.ts`.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { html } from "womble";
import { q, tick } from "womble/testing";
import { harness, type Loose } from "./lib/harness.ts";

describe("actions", () => {
  const ctx = harness();

  describe("what an action receives", () => {
    it("the attributes as they stand, and the DOM event that triggered it", async () => {
      let seen: { count: number; event: unknown } | null = null;
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="inc">+</button>
          `,
        actions: {
          inc: ({ count }, { event }) => {
            seen = { count, event };
            return { count: count + 1 };
          },
        },
      });
      const el = await ctx.mount(counter, { count: 1 });

      ctx.click(el, "button");

      assertEquals(seen!.count, 1);
      assertEquals((seen!.event as Event).type, "click");
      assertEquals(ctx.text(el, "p"), "2");
    });

    it("a null event when a method call triggered it instead", async () => {
      let seen: unknown = "unset";
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: {
          set: {
            params: { to: 0 },
            run: (_attributes, { event, params }) => {
              seen = event;
              return { count: params.to };
            },
          },
        },
      });
      const el = await ctx.mount(counter, { count: 1 });

      el.set({ to: 9 });

      assertEquals(seen, null);
      assertEquals(ctx.text(el, "p"), "9");
    });

    it("the element carrying the matching attribute, not the event's target", async () => {
      const picker = ctx.component({
        attributes: { value: 0 },
        render: ({ value }) =>
          html`
            <p>${value}</p>
            <button data-value="5" on-click="pick"><span>click me</span></button>
          `,
        actions: {
          pick: (_attributes, { element }) => ({
            value: Number(element.dataset.value),
          }),
        },
      });
      const el = await ctx.mount(picker, { value: 0 });

      ctx.click(el, "span");

      assertEquals(ctx.text(el, "p"), "5");
    });

    it("the host component as that element when no DOM event was involved", async () => {
      let seen: HTMLElement | undefined;
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p>
          `,
        actions: {
          bump: ({ count }, { element }) => {
            seen = element;
            return { count: count + 1 };
          },
        },
      });
      const el = await ctx.mount(counter, { count: 1 });

      el.bump();

      assertEquals(seen === el, true);
      assertEquals(ctx.text(el, "p"), "2");
    });
  });

  // Declared like attributes and, for the same reason, resolved like them: they
  // arrive as `data-*` on the element the call site wrote them on. One
  // declaration serves both routes in, so an action never has to ask which one
  // it came by.
  describe("an action's declared parameters", () => {
    const stepper = () =>
      ctx.component({
        attributes: { value: 0 },
        render: ({ value }) =>
          html`
            <p>${value}</p>
            <button on-click="add" data-amount="3">+3</button>
            <button class="five" on-click="add" data-amount="5">+5</button>
            <button class="silent" on-click="add">+?</button>
          `,
        actions: {
          add: {
            params: { amount: 1 },
            run: ({ value }, { params }) => ({ value: value + params.amount }),
          },
        },
      });

    it("reads each one from the data attribute of the same name", async () => {
      const el = await ctx.mount(stepper(), { value: 0 });

      ctx.click(el, "button");
      ctx.click(el, ".five");

      assertEquals(ctx.text(el, "p"), "8");
    });

    it("takes its declared default when the call site supplied nothing", async () => {
      const el = await ctx.mount(stepper(), { value: 0 });

      ctx.click(el, ".silent");
      assertEquals(ctx.text(el, "p"), "1");

      // The same rule on the other route in: a method call that names no
      // parameters is not a different case from an attribute nobody wrote.
      el.add();
      assertEquals(ctx.text(el, "p"), "2");
    });

    it("reads them off the element carrying on-<event>, not off the event's target", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: { value: 0 },
          render: ({ value }) =>
            html`
              <p>${value}</p>
              <button on-click="add" data-amount="4">
                <span data-amount="9">click me</span>
              </button>
            `,
          actions: {
            add: {
              params: { amount: 0 },
              run: ({ value }, { params }) => ({
                value: value + params.amount,
              }),
            },
          },
        }),
        { value: 0 },
      );

      ctx.click(el, "span");

      assertEquals(ctx.text(el, "p"), "4");
    });

    it("falls back and reports for one the markup wrote unusably", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: { value: 0 },
          render: ({ value }) =>
            html`
              <p>${value}</p><button on-click="add" data-amount="lots">+</button>
            `,
          actions: {
            add: {
              params: { amount: 2 },
              run: ({ value }, { params }) => ({
                value: value + params.amount,
              }),
            },
          },
        }),
        { value: 0 },
      );
      ctx.expectReport({
        kind: "invalid-attribute",
        includes: [`action "add"`, "the parameters listed fell back"],
      });

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "2");
    });

    it("declares none when the object form leaves params out, the same as a bare function", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: { value: 0 },
          render: ({ value }) =>
            html`
              <p>${value}</p><button on-click="add" data-amount="9">+</button>
            `,
          actions: {
            add: { run: ({ value }) => ({ value: value + 1 }) },
          },
        }),
        { value: 0 },
      );

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "1");
    });

    it("takes them from the object a method call passed instead", async () => {
      const el = await ctx.mount(stepper(), { value: 0 });

      el.add({ amount: 7 });

      assertEquals(ctx.text(el, "p"), "7");
    });

    it("falls back and reports for one a method call typed wrongly", async () => {
      const el = await ctx.mount(stepper(), { value: 0 });
      ctx.expectReport({
        kind: "invalid-attribute",
        includes: [`action "add"`, "the parameters listed fell back"],
      });

      el.add({ amount: "seven" });

      assertEquals(ctx.text(el, "p"), "1");
    });

    it("ignores a key the action never declared, as an undeclared attribute is", async () => {
      const el = await ctx.mount(stepper(), { value: 0 });

      el.add({ amount: 2, nonsense: true });

      assertEquals(ctx.text(el, "p"), "2");
    });

    it("gives a boolean parameter HTML's own presence rule", async () => {
      const el = await ctx.mount(
        ctx.component({
          attributes: { label: "" },
          render: ({ label }) =>
            html`
              <p>${label}</p>
              <button class="loud" on-click="say" data-shout>hi</button>
              <button class="quiet" on-click="say">hi</button>
            `,
          actions: {
            say: {
              params: { shout: false },
              run: (_attributes, { params }) => ({
                label: params.shout ? "HI" : "hi",
              }),
            },
          },
        }),
        { label: "" },
      );

      ctx.click(el, ".loud");
      assertEquals(ctx.text(el, "p"), "HI");

      ctx.click(el, ".quiet");
      assertEquals(ctx.text(el, "p"), "hi");
    });

    it("reports a parameter declaration no attribute could carry", async () => {
      ctx.expectReport({
        kind: "invalid-schema",
        includes: [`action "pick" parameter "choices" is declared as an array`],
      });

      await ctx.mount(
        ctx.component({
          attributes: {},
          render: () =>
            html`
              <p>x</p>
            `,
          actions: {
            pick: {
              params: { choices: [] },
              run: () => undefined,
            },
          },
        }),
      );
    });
  });

  describe("what an action's result does", () => {
    it("merges the fields it returned into the current state, leaving the rest", async () => {
      const counter = ctx.component({
        attributes: { count: 0, label: "" },
        render: ({ count, label }) =>
          html`
            <p>${label}:${count}</p><button on-click="inc">+</button>
          `,
        actions: { inc: ({ count }) => ({ count: count + 1 }) },
      });
      const el = await ctx.mount(counter, { count: 1, label: "hi" });

      ctx.click(el, "button");

      assertEquals(ctx.text(el, "p"), "hi:2");
    });

    it("treats undefined as a no-op: no state change, no re-render", async () => {
      const counter = ctx.component({
        attributes: { count: 0 },
        render: ({ count }) =>
          html`
            <p>${count}</p><button on-click="poke">poke</button>
          `,
        actions: { poke: () => undefined },
      });
      const el = await ctx.mount(counter, { count: 1 });
      assertEquals(counter.renders, 1);

      ctx.click(el, "button");

      assertEquals(counter.renders, 1);
      assertEquals(ctx.text(el, "p"), "1");
    });

    describe("rejecting an invalid result whole, keeping the state that was there", () => {
      type State = { count: number; label: string; on: boolean };

      const brittle = (result: unknown) =>
        ctx.component({
          attributes: { count: 0, label: "", on: false },
          render: ({ count, label, on }) =>
            html`
              <p>${label}:${count}:${on}</p><button on-click="break">go</button>
            `,
          actions: { break: () => result as Partial<State> },
        });

      const CASES: readonly [string, unknown][] = [
        ["a Number field given a string", { count: "5" }],
        ["a String field given a number", { label: 123 }],
        ["a Boolean field given a string", { on: "yes" }],
        ["a required field explicitly set to undefined", { label: undefined }],
      ];

      for (const [description, result] of CASES) {
        it(`rejects ${description}`, async () => {
          const component = brittle(result);
          const el = await ctx.mount(component, {
            count: 1,
            label: "hi",
            on: true,
          });
          ctx.expectReport({
            kind: "invalid-attribute",
            component: component.tag,
            includes: ['action "break"', "update rejected"],
          });

          ctx.click(el, "button");

          assertEquals(ctx.text(el, "p"), "hi:1:true");
        });
      }
    });

    // What an async result shares with a store action's — the flight entry, the
    // failure, and every edge that re-renders — is `async.test.ts`. This is the
    // half that is the component's alone: a resolved value still has a schema to
    // satisfy.
    describe("an async result", () => {
      // Nothing cancels on disconnect: the promise is the action's, and an
      // element taken out of the tree and put back is the same element with the
      // same state. Committing keeps it from coming back showing a value its
      // own action has already superseded.
      it("still commits when its element left the tree while it was in flight", async () => {
        let settle!: () => void;
        const counter = ctx.component({
          attributes: { count: 0 },
          render: ({ count }) =>
            html`
              <p>${count}</p><button on-click="inc">+</button>
            `,
          actions: {
            inc: ({ count }) =>
              new Promise((resolve) => {
                settle = () => resolve({ count: count + 1 });
              }),
          },
        });
        const el = await ctx.mount(counter, { count: 1 });

        ctx.click(el, "button");
        el.remove();
        settle();
        await tick();

        assertEquals(el.count, 2);
        assertEquals(ctx.text(el, "p"), "2");
      });

      it("rejects one the schema can't accept, but still re-renders to clear pending", async () => {
        let resolveAction!: () => void;
        const counter = ctx.component({
          attributes: { count: 0 },
          render: ({ count }, args) =>
            html`
              <p>${count}:${args.pending.has("break")}</p><button
                on-click="break"
              >
                go
              </button>
            `,
          actions: {
            break: () =>
              new Promise<{ count: number }>((resolve) => {
                resolveAction = () =>
                  resolve({ count: "nope" } as unknown as { count: number });
              }),
          },
        });
        const el = await ctx.mount(counter, { count: 1 });
        ctx.expectReport({
          kind: "invalid-attribute",
          component: counter.tag,
          includes: ['action "break"', "update rejected"],
        });

        ctx.click(el, "button");
        assertEquals(ctx.text(el, "p"), "1:true");

        resolveAction();
        await tick();

        assertEquals(ctx.text(el, "p"), "1:false");
      });
    });

    // A command hands back a promise of its own settling, and an action that
    // does nothing but pass a command along is written as a concise arrow — so
    // that promise *is* the action's return value. It is a receipt rather than
    // a result: this action committed nothing and has nothing to wait for, and
    // reading the receipt as an async result would park its name in `pending`
    // for work belonging to someone else.
    describe("a result that is another command's receipt", () => {
      it("leaves an action bridging to a store synchronous", async () => {
        const tasks = ctx.store({
          state: { n: 0 },
          actions: { toggle: ({ n }) => ({ n: n + 1 }) },
        });
        const board = ctx.component({
          attributes: {},
          sources: [tasks],
          render: (_attributes, args) =>
            html`
              <p>${tasks.get("n")}:${[...args.pending].join(",") || "idle"}</p>
              <button on-click="relay">go</button>
            `,
          actions: { relay: () => tasks.dispatch("toggle") },
        });
        const el = await ctx.mount(board);

        ctx.click(el, "button");

        // Both halves in the same turn: the store committed, and this action
        // never entered `pending`.
        assertEquals(ctx.text(el, "p"), "1:idle");
      });

      it("leaves an action bridging to another element's method synchronous", async () => {
        ctx.component("actions-bridge-inner", {
          attributes: { n: 0 },
          actions: { bump: ({ n }) => ({ n: n + 1 }) },
          render: ({ n }) =>
            html`
              <i>${n}</i>
            `,
        });
        const outer = ctx.component({
          attributes: {},
          render: (_attributes, args) =>
            html`
              <p>${[...args.pending].join(",") || "idle"}</p><button
                on-click="relay"
              >
                go
              </button><w-actions-bridge-inner></w-actions-bridge-inner>
            `,
          actions: {
            relay: () =>
              (q("w-actions-bridge-inner") as Loose).bump() as
                Promise<void> | undefined,
          },
        });
        const el = await ctx.mount(outer);

        ctx.click(el, "button");

        assertEquals(ctx.text(el, "p"), "idle");
        assertEquals(ctx.text(el, "i"), "1");
      });

      // The receipt is only special as a *return value*. Awaiting one is how an
      // author says they do mean to wait, and that produces a promise of their
      // own with no mark on it — so the action is async, as written.
      it("makes the action async when its body awaits the command instead", async () => {
        const tasks = ctx.store({
          state: { n: 0 },
          actions: {
            toggle: () =>
              new Promise<{ n: number }>((resolve) =>
                setTimeout(() => resolve({ n: 1 }), 0),
              ),
          },
        });
        const board = ctx.component({
          attributes: { done: false },
          sources: [tasks],
          render: ({ done }, args) =>
            html`
              <p>${String(done)}:${[...args.pending].join(",") || "idle"}</p>
              <button on-click="relay">go</button>
            `,
          actions: {
            relay: async () => {
              await tasks.dispatch("toggle");
              return { done: true };
            },
          },
        });
        const el = await ctx.mount(board);

        ctx.click(el, "button");
        assertEquals(ctx.text(el, "p"), "false:relay");

        await tick();

        assertEquals(ctx.text(el, "p"), "true:idle");
      });
    });
  });
});
