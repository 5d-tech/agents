// The bridge must be imported first: it registers the scene host handlers
// synchronously, before React renders, so the history replay is not missed.
import "./bridge";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import "./page.css";
import SceneApp from "./SceneApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SceneApp />
  </StrictMode>,
);
