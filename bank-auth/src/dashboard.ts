// The bank's dashboard scene: one button that asks the agent for the
// customer's balances, and a list it fills from the agent's answer.
//
// It exists to show sign-in started from a scene. "Show balances" sends a
// `custom` command (`balances`); the agent's custom turn needs
// `accounts:read`, so a signed-out user gets the same `authorization` request
// as from the chat. The host signs the user in in its own window, never in
// this frame (Portal.md, "Sign-in during a turn"). The agent then answers
// with a `balances` custom event, or `signedOut` when the user declined.
//
// The scene runs in the host's isolated frame and talks to the agent only
// through `window.scene` (Portal.md, "The bridge").

/** The `custom` input the scene sends to ask for balances. */
export const SHOW_BALANCES = "balances";

/** The agent's `custom` output with the balances: `{ accounts }`. */
export const BALANCES = "balances";

/** The agent's `custom` output when the user did not sign in. */
export const SIGNED_OUT = "signedOut";

/** The scene document. */
export const DASHBOARD_HTML = `<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; color: #1f2933; }
  h1 { font-size: 18px; margin: 0 0 12px; }
  button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid #1f6f50; background: #1f6f50; color: white; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  ul { list-style: none; padding: 0; margin: 16px 0 0; }
  li { display: flex; justify-content: space-between; max-width: 320px; padding: 6px 0; border-bottom: 1px solid #e4e7eb; }
  #note { margin-top: 12px; color: #616e7c; }
</style>
<h1>Example Bank</h1>
<button id="show" type="button" disabled>Show balances</button>
<ul id="accounts"></ul>
<p id="note">Balances need you to sign in to the bank.</p>
<script>
  const show = document.getElementById("show");
  const list = document.getElementById("accounts");
  const note = document.getElementById("note");
  let busy = true;

  function render(accounts) {
    list.replaceChildren(
      ...accounts.map((account) => {
        const item = document.createElement("li");
        const name = document.createElement("span");
        const balance = document.createElement("span");
        name.textContent = account.name;
        balance.textContent = "$" + account.balance.toFixed(2);
        item.append(name, balance);
        return item;
      }),
    );
  }

  window.scene.onStatus((status) => {
    busy = status.mode !== "live" || status.busy;
    show.disabled = busy;
  });
  window.scene.onEvent((event) => {
    const payload = event.payload;
    if (payload.type !== "custom") return;
    if (payload.name === "${BALANCES}") {
      render(payload.data.accounts);
      note.textContent = "Signed in. These are your accounts.";
    }
    if (payload.name === "${SIGNED_OUT}") {
      list.replaceChildren();
      note.textContent = "Not signed in, so no balances.";
    }
  });
  show.addEventListener("click", () => {
    if (busy) return;
    note.textContent = "Asking the bank...";
    window.scene.send("${SHOW_BALANCES}", {}).catch((error) => {
      note.textContent = "Could not ask: " + String(error && error.message || error);
    });
  });
</script>`;
