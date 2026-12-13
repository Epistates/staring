import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PLATFORM } from "./platform";

// Lets styles adapt to the platform, such as scrollbars outside macOS.
document.documentElement.dataset.platform = PLATFORM;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
