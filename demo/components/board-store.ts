// Shows: a store — state no single component owns. The tasks are a list, so
// they can't be a component prop: no attribute in HTML carries one. The store
// holds them, `<task-board>` follows it as a source, and the page seeds it per
// request so the browser starts from what the server rendered against.

import { store } from "womble";

export type Task = { id: number; title: string; done: boolean };

export type BoardValue = {
  tasks: Task[];
  saved: boolean;
  /** Makes `save` fail, so the demo's error path is a switch rather than a dice roll. */
  flaky: boolean;
};

export const SAVE_LATENCY_MS = 500;

export const board = store("board", {
  state: { tasks: [], saved: true, flaky: false } as BoardValue,
  // A store action takes its arguments as one object, undeclared and unchecked
  // against any wire format — there is no element here, so no DOM event and
  // nothing that has to survive a trip through an attribute. It returns the
  // fields it changed, which are merged one level deep.
  actions: {
    toggle: ({ tasks }, { id }: { id: number }) => ({
      tasks: tasks.map((task) =>
        task.id === id ? { ...task, done: !task.done } : task,
      ),
      saved: false,
    }),
    discard: ({ tasks }, { id }: { id: number }) => ({
      tasks: tasks.filter((task) => task.id !== id),
      saved: false,
    }),
    append: ({ tasks }, { title }: { title: string }) => ({
      tasks: [...tasks, { id: nextId(tasks), title, done: false }],
      saved: false,
    }),
    setFlaky: (_state, { flaky }: { flaky: boolean }) => ({ flaky }),
    // Async, so while it runs its name is in `board.pending` and a rejection
    // lands in `board.errors` — both shared by every component reading this
    // store, because the store is.
    save: async ({ flaky }) => {
      await delay(SAVE_LATENCY_MS);
      if (flaky) throw new Error("The server didn't answer. Try again.");
      return { saved: true };
    },
  },
});

const nextId = (tasks: readonly Task[]): number =>
  tasks.reduce((max, task) => Math.max(max, task.id), 0) + 1;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
