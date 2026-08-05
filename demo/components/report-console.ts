// Shows: a second component reading a second store, and what Womble's own
// failure reports look like. Whatever `setLogger` receives (see client.ts)
// lands here.

import { define, html, type InferAttributes, type Schema } from "womble";
import { reports } from "./report-store.ts";

export const REPORT_CONSOLE = "report-console";

const attributes = { heading: "" } satisfies Schema;

export type ReportConsoleAttributes = InferAttributes<typeof attributes>;

export const defineReportConsole = (): Promise<void> =>
  define(REPORT_CONSOLE, {
    attributes,
    // Nothing is passed in by a source: `render` reads the store's own `get`,
    // and a notification re-renders this element without committing anything
    // to its state.
    sources: [reports],
    render: ({ heading }) => {
      const entries = reports.get("entries");
      return html`
        <div class="console">
          <div class="console-bar">
            <h3>${heading}</h3>
            <button type="button" class="chip" on-click="clear" disabled="${
              entries.length === 0
            }">
              Clear
            </button>
          </div>
          ${
            entries.length === 0
              ? html`
              <p class="empty">Womble has reported nothing.</p>
            `
              : html`
              <ol class="console-list">${entries.map(
                (entry) =>
                  html`
                  <li>
                    <code class="console-kind">${entry.kind}</code>
                    <span class="console-message">${entry.message}</span>
                  </li>
                `,
              )}</ol>
            `
          }
        </div>
      `;
    },
    actions: {
      clear: () => {
        reports.dispatch("clear");
        return undefined;
      },
    },
  });
