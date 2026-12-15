import { StrictMode } from "react";
import "../fonts";
import { createRoot } from "react-dom/client";
import { Playground } from "./Playground";
import "./Playground.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Playground />
  </StrictMode>,
);
