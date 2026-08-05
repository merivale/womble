// A store is a component's state model with the element removed, so it is
// testable with no DOM at all: call an action, read `get()`.

import { assertEquals, assertInstanceOf } from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import { withStores } from "womble";
import {
  board,
  SAVE_LATENCY_MS,
  type Task,
} from "../components/board-store.ts";
import { resetStore } from "womble/testing";
import { fakeTime, testPage } from "./_page.ts";

describe("the board store", () => {
  const page = testPage();

  // A module-level store outlives one test, and `pending`/`errors` are shared
  // because the store is. Everything else each test needs is seeded.
  afterEach(() => {
    resetStore(board);
  });

  const tasks: Task[] = [
    { id: 1, title: "Review pull request", done: false },
    { id: 2, title: "Deploy to staging", done: true },
  ];

  /**
   * A scope is what a route gives one request, and what gives one test a store
   * it hasn't inherited: reads and writes inside see the seed, and the module's
   * own value is untouched.
   */
  const seeded = <T>(run: () => T): T =>
    withStores(
      [board.seed({ tasks: tasks.map((task) => ({ ...task })), saved: true })],
      run,
    );

  it("appends a task with the next free id", () => {
    seeded(() => {
      board.dispatch("append", { title: "Write release notes" });

      assertEquals(board.get("tasks").at(-1), {
        id: 3,
        title: "Write release notes",
        done: false,
      });
    });
  });

  it("leaves the module's own value alone, whatever a scope did to it", () => {
    seeded(() => board.dispatch("append", { title: "Write release notes" }));

    assertEquals(board.get("tasks"), []);
  });

  it("flips one task's done, and returns the fields it changed", () => {
    seeded(() => {
      board.dispatch("toggle", { id: 1 });

      assertEquals(
        board.get("tasks").map((task) => task.done),
        [true, true],
      );
      assertEquals(board.get("saved"), false);
    });
  });

  it("discards by id", () => {
    seeded(() => {
      board.dispatch("discard", { id: 2 });

      assertEquals(
        board.get("tasks").map((task) => task.id),
        [1],
      );
    });
  });

  // Outside a scope on purpose: a commit inside one writes to the scope and
  // notifies nobody, because nothing subscribes to a store on a server.
  it("tells its subscribers, and stops when one unsubscribes", () => {
    let notifications = 0;
    const unsubscribe = board.subscribe(() => notifications++);

    board.dispatch("setFlaky", { flaky: true });
    assertEquals(notifications, 1);

    unsubscribe();
    board.dispatch("setFlaky", { flaky: false });
    assertEquals(notifications, 1);
  });

  it("puts an async action in pending while its promise is in flight", async () => {
    const time = fakeTime();
    try {
      board.dispatch("save");
      assertEquals(board.pending.has("save"), true);

      await time.advance(SAVE_LATENCY_MS);

      assertEquals(board.pending.has("save"), false);
      assertEquals(board.get("saved"), true);
    } finally {
      time.restore();
    }
  });

  it("lands a rejection in errors, and clears it on the next dispatch", async () => {
    const time = fakeTime();
    try {
      board.dispatch("setFlaky", { flaky: true });
      board.dispatch("save");
      await time.advance(SAVE_LATENCY_MS);

      assertInstanceOf(board.errors.get("save"), Error);
      assertEquals(
        (board.errors.get("save") as Error).message,
        "The server didn't answer. Try again.",
      );

      board.dispatch("setFlaky", { flaky: false });
      board.dispatch("save");
      assertEquals(board.errors.has("save"), false);

      await time.advance(SAVE_LATENCY_MS);
      assertEquals(board.get("saved"), true);
    } finally {
      time.restore();
    }
  });

  it("seeds only what it was given, leaving the rest at the module's value", () => {
    withStores([board.seed({ flaky: true })], () => {
      assertEquals(board.get("flaky"), true);
      assertEquals(board.get("tasks"), []);
    });

    assertEquals(board.get("flaky"), false);
  });

  // The store is not a component: it has no element, so nothing here needed a
  // page at all. `page` is here for its log capture — a test that says nothing
  // about reports is asserting there were none.
  it("reports nothing in ordinary use", () => {
    assertEquals(page.reports.length, 0);
  });
});
