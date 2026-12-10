import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "./design-system/theme.js";
import App from "./App.js";
import "./design-system/tokens.css";
import "./styles.css";
import "./design-system/components.css";
import "./components/application-shell.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Application root element is missing.");

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>
);
