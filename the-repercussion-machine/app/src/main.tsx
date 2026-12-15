// Entry. `./store` subscribes to window.scene on import, before React renders,
// so no replayed event is missed.
import "./store";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./fonts";
import "./index.css";
import "./App.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
