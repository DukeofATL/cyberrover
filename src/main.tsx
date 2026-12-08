import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "./styles.css";
import App from "./App";
import { CrashGuard, UpdateBanner } from "./Shell";
import { Preview } from "./ui/Preview";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashGuard>
      {location.hash.startsWith("#preview") ? <Preview /> : <App />}
    </CrashGuard>
    <UpdateBanner />
  </StrictMode>,
);
