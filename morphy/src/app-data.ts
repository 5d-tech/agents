// A screen's data: what an app on the canvas keeps (a to-do list, a
// tracker's entries, a game's score), apart from its markup. The designer
// writes it in the screen as
//
//   <script type="application/json" id="app-data">{"tasks":[…]}</script>
//
// and the screen's script draws itself from it. Shared by the canvas (which
// runs the script and saves its changes) and the agent (which keeps the data
// with the screen and lets the model read and change it).

import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";

/** The id of the element that holds a screen's data. */
export const DATA_ID = "app-data";

/** The most data a screen keeps, as JSON text. */
export const DATA_MAX_BYTES = 64 * 1024;

/** The data as the text of its element: JSON, with `<` escaped so that it
 * can never close the script. */
export function dataText(value: JsonValue): string {
  return JSON.stringify(value).replace(/</gu, "\\u003c");
}

/** Parses data from JSON text; undefined when it is not JSON or too big. */
export function parseData(text: string): JsonValue | undefined {
  return text.length > DATA_MAX_BYTES ? undefined : parseJsonText(text);
}
