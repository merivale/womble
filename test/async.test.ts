// An action that returns a promise — on a component and on a store alike.
//
// Womble has two things called an action, and they keep the same promise while
// one is in flight: its name sits in `pending` until it settles, what it
// resolves to is committed, what it rejects with lands in `errors` under that
// name, and every edge re-renders whoever is watching. A consumer writes the
// same in-flight spinner and the same error banner either way.
//
// Every rule here is stated once and asserted on both surfaces, so a rule that
// held on one side only fails rather than passing quietly. Where the two do
// differ, the case says so with an answer per surface.
//
// What is specific to one surface is its own chapter: an action's parameters,
// results and validation are `actions.test.ts`, and a store's dispatch receipts,
// notification schedule and seeding are `stores.test.ts`.

import { assertEquals } from "@std/assert";
import { describe } from "@std/testing/bdd";
import { asyncRule } from "./lib/async.ts";
import { harness } from "./lib/harness.ts";

describe("async actions", () => {
  const ctx = harness();

  asyncRule(ctx, "starts with nothing in flight and nothing failed", (s) => {
    assertEquals(s.probe(), "n=0 flight= failed=");
    return Promise.resolve();
  });

  asyncRule(
    ctx,
    "holds the action's name in flight until it settles, then commits what it resolved to",
    async (s) => {
      s.dispatch("first");
      assertEquals(s.probe(), "n=0 flight=first failed=");

      await s.resolve("first");

      assertEquals(s.probe(), "n=1 flight= failed=");
    },
  );

  asyncRule(
    ctx,
    "re-renders to clear the flight entry when it resolves to nothing, leaving the value alone",
    async (s) => {
      s.dispatch("first");
      const rendered = s.renders();

      await s.resolve("first", "nothing");

      assertEquals(s.probe(), "n=0 flight= failed=");
      assertEquals(s.renders(), rendered + 1);
    },
  );

  asyncRule(
    ctx,
    "re-renders on both edges, so in-flight UI appears and then clears",
    async (s) => {
      const rendered = s.renders();

      s.dispatch("first");
      assertEquals(s.renders(), rendered + 1);

      await s.resolve("first");

      assertEquals(s.renders(), rendered + 2);
    },
  );

  asyncRule(
    ctx,
    "surfaces a rejection under the action's own name, clearing its flight entry and leaving the value alone",
    async (s) => {
      s.dispatch("first");

      await s.reject("first", "network down");

      assertEquals(s.probe(), "n=0 flight= failed=first:network down");
    },
  );

  asyncRule(
    ctx,
    "clears that failure as soon as the same action is dispatched again",
    async (s) => {
      s.dispatch("first");
      await s.reject("first", "boom");

      s.dispatch("first");

      assertEquals(s.probe(), "n=0 flight=first failed=");
      await s.resolve("first");
      assertEquals(s.probe(), "n=1 flight= failed=");
    },
  );

  asyncRule(
    ctx,
    "re-renders when a dispatch clears a failure, even though the action itself changed nothing",
    async (s) => {
      s.dispatch("first");
      await s.reject("first", "boom");
      const rendered = s.renders();

      s.dispatch("first");

      assertEquals(s.probe(), "n=0 flight=first failed=");
      assertEquals(s.renders(), rendered + 1);
      await s.resolve("first", "nothing");
    },
  );

  asyncRule(
    ctx,
    "keeps one failure per action, so a second doesn't erase the first",
    async (s) => {
      s.dispatch("first");
      s.dispatch("second");

      await s.reject("first", "first failed");
      await s.reject("second", "second failed");

      assertEquals(
        s.probe(),
        "n=0 flight= failed=first:first failed,second:second failed",
      );
    },
  );

  asyncRule(
    ctx,
    "tracks two actions in flight at once, each clearing its own entry as it settles",
    async (s) => {
      s.dispatch("first");
      s.dispatch("second");
      assertEquals(s.probe(), "n=0 flight=first,second failed=");

      await s.resolve("first");
      assertEquals(s.probe(), "n=1 flight=second failed=");

      await s.resolve("second");
      assertEquals(s.probe(), "n=10 flight= failed=");
    },
  );

  // The counterpart of the rule above, and the reason the deferred form exists.
  // An action is handed the value as it stood when it was dispatched, so one
  // that computes from it and takes time doing so commits what it read before
  // it waited — and whatever landed meanwhile is lost.
  asyncRule(
    ctx,
    "commits what a late action computed from the value it was handed, the value being a snapshot rather than a live view",
    async (s) => {
      s.dispatch("first");
      s.dispatch("second");

      await s.resolve("first");
      await s.resolve("second");

      assertEquals(s.probe(), "n=10 flight= failed=");
    },
  );

  // Which is what an action resolving to a *function* of the value fixes: the
  // read happens at the commit rather than at the dispatch, so both steps
  // count. Womble cannot do this for an action that resolves to a value —
  // by then what it resolved to carries no record of what it was computed from.
  asyncRule(
    ctx,
    "commits against the value as it stands for a late action that resolved to a function of it",
    async (s) => {
      s.dispatch("first");
      s.dispatch("second");

      await s.resolve("first", "deferred");
      await s.resolve("second", "deferred");

      assertEquals(s.probe(), "n=11 flight= failed=");
    },
  );

  asyncRule(
    ctx,
    "treats a function resolving to nothing as a no-op, exactly as the fields themselves would be",
    async (s) => {
      s.dispatch("first");
      const rendered = s.renders();

      await s.resolve("first", "nothing");

      assertEquals(s.probe(), "n=0 flight= failed=");
      assertEquals(s.renders(), rendered + 1);
    },
  );

  asyncRule(
    ctx,
    "clears a failed action's error the next time it runs, even when that run commits nothing",
    async (s) => {
      s.dispatch("first");
      await s.reject("first", "boom");
      assertEquals(s.probe(), "n=0 flight= failed=first:boom");

      // Asserted through the render rather than the bookkeeping: dropping the
      // entry is half the job, and a far side still showing an error that is
      // already gone is the half a consumer would see.
      const rendered = s.renders();
      s.quiet("first");

      assertEquals(s.probe(), "n=0 flight= failed=");
      assertEquals(s.renders(), rendered + 1);

      // And the complement: run it again and there is no error left to drop,
      // nothing committed and nothing for the far side to see, so nothing
      // renders. "Cleared" has to mean removed, not asked to remove.
      s.quiet("first");

      assertEquals(s.renders(), rendered + 1);
    },
  );

  asyncRule(
    ctx,
    "hands out what is in flight and what failed as copies, taken when they are read",
    async (s) => {
      const before = s.handed();

      s.dispatch("first");
      await s.reject("first", "boom");

      assertEquals([...before.pending], []);
      assertEquals([...before.errors.keys()], []);
      assertEquals(s.probe(), "n=0 flight= failed=first:boom");
    },
  );

  asyncRule(
    ctx,
    "reports nothing for a rejection, which is the consumer's to show rather than a failure of Womble's",
    async (s) => {
      s.dispatch("first");

      await s.reject("first", "network down");

      assertEquals(ctx.logs, []);
    },
  );
});
