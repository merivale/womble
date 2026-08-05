// Shows: an effect with a cleanup, `dispatch` from inside it, `getAttributes` for
// reading current state from a callback that outlives the setup, and `rerun`
// for the one case an effect has to be redone.

import { define, html, type InferAttributes, Live, type Schema } from "womble";

export const LIVE_CLOCK = "live-clock";

// `now` and `ticks` are live: they change once a second, and reflecting either
// would rewrite an attribute on every tick for no one's benefit. `rate` is
// config — it is a setting, and a serialize-and-reload should bring it back.
const attributes = {
  now: Live(""),
  ticks: Live(0),
  rate: 1000,
} satisfies Schema;

export type LiveClockAttributes = InferAttributes<typeof attributes>;

export const defineLiveClock = (): Promise<void> =>
  define(LIVE_CLOCK, {
    attributes,
    render: ({ now, ticks, rate }) =>
      html`
        <div class="clock">
          <p class="clock-time">${now === "" ? "—" : now}</p>
          <label class="clock-rate">
            Tick every
            <select on-change="setRate">
              <option value="1000" .selected="${rate === 1000}">second</option>
              <option value="2000" .selected="${
                rate === 2000
              }">2 seconds</option>
              <option value="5000" .selected="${
                rate === 5000
              }">5 seconds</option>
            </select>
          </label>
          <p class="clock-ticks">${ticks} ${
            ticks === 1 ? "tick" : "ticks"
          } since this island hydrated</p>
        </div>
      `,
    actions: {
      // Driving the component from an effect leaves `event` null — and, being
      // programmatic, commits silently: no announcement leaves the island.
      tick: ({ ticks }) => ({ now: formatTime(new Date()), ticks: ticks + 1 }),
      // Nothing re-runs an effect on its own. This action asks for it by name,
      // and the re-run lands once this dispatch has settled — so the interval
      // is rebuilt from the rate this action just committed.
      setRate: (_attributes, { event, rerun }) => {
        rerun("clock");
        return { rate: Number((event?.target as HTMLSelectElement).value) };
      },
    },
    effects: {
      // Runs once, after the first render. The element is a live handle, not a
      // snapshot: a callback registered now and fired minutes later still reads
      // current state off it.
      clock: ({ element }) => {
        const id = setInterval(() => element.tick(), element.rate);
        return () => clearInterval(id);
      },
    },
  });

export const formatTime = (date: Date): string =>
  [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
