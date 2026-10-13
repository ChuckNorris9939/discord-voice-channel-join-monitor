import "@blueprintjs/core/lib/css/blueprint.css";
import "@blueprintjs/table/lib/css/table.css";
import "@blueprintjs/select/lib/css/blueprint-select.css";
import "@blueprintjs/datetime/lib/css/blueprint-datetime.css";
import "./theme.css";

import { Icons } from "@blueprintjs/icons";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// One bundle with every icon instead of a request per icon. Everything is
// served by Flask itself - no CDN, so the UI also works without internet.
Icons.setLoaderOptions({ loader: "all" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
