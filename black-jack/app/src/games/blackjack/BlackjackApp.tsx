// The blackjack table: its intro page while a game is in "intro", the table
// otherwise, both chosen by the game phase in the agent's state. A new game
// puts the phase back to "intro", so the intro page appears every time a
// game starts.

import GamePage from "./GamePage";
import Lobby from "./Lobby";
import { useTable } from "./store";

export default function BlackjackApp() {
  const snapshot = useTable();
  const view = snapshot.view;
  if (!view)
    return (
      <div className="table-loading" role="status">
        Shuffling up…
      </div>
    );
  if (view.phase === "intro") return <Lobby snapshot={snapshot} view={view} />;
  return <GamePage snapshot={snapshot} view={view} />;
}
