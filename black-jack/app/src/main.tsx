// The casino host subscribes to window.scene when it is imported, before React
// renders, so the host's replay of the log is never missed.
import "./casino/host";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./games/blackjack/game.css";
import "./casino/table.css";
import App from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
