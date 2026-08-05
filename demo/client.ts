// The browser bundle. Three jobs, in this order:
//
//  1. Install a log sink, so Womble's reports are visible in the page rather
//     than only in the console.
//  2. Define every component — which is what upgrades and hydrates the
//     server-rendered markup already on the page.
//  3. Wire up the page's own non-island buttons, which reach their islands the
//     way any outside code does: through the element.
//
// The `await` between 2 and 3 is load-bearing. An action's method arrives with
// the tag's `customElements.define` call, which `define()` parks one microtask
// away — so a command issued before that resolves would find no method there.

import { setLogger } from "womble";
import { defineComponents } from "./components/mod.ts";
import { reports } from "./components/report-store.ts";
import { wirePage } from "./page-wiring.ts";

setLogger((entry) => reports.dispatch("record", { entry }));

await defineComponents();

wirePage();
