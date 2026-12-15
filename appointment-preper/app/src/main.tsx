// Entry. `./store` subscribes to window.scene on import, before React renders,
// so no replayed event is missed.
import "./store";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme/tokens.css";
import "./theme/base.css";
import "./components/layout/layout.css";
import "./components/panels/panels.css";
import "./components/forms/forms.css";
import "./components/guide/guide.css";
import "./components/report/report.css";
import "./pages/steps/steps.css";

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
