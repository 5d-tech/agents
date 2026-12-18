// The casino: the floor, or the table the player sits at, chosen by the
// agent's casino.state (never by the URL or local memory). Each table is
// its own app under games/.

import "./App.css";
import Floor from "./casino/Floor";
import { useCasino } from "./casino/store";
import BaccaratApp from "./games/baccarat/BaccaratApp";
import BlackjackApp from "./games/blackjack/BlackjackApp";
import HoldemApp from "./games/holdem/HoldemApp";

function App() {
  const casino = useCasino();
  const state = casino.state;
  if (!state)
    return (
      <div className="table-loading" role="status">
        Opening the room…
      </div>
    );
  switch (state.current) {
    case "blackjack":
      return <BlackjackApp />;
    case "baccarat":
      return <BaccaratApp />;
    case "holdem":
      return <HoldemApp />;
    default:
      return <Floor casino={casino} state={state} />;
  }
}

export default App;
