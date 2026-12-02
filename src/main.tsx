import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { syncRemoteAppConfig } from "./lib/supabase";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void syncRemoteAppConfig().catch(() => undefined);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void syncRemoteAppConfig().catch(() => undefined);
  }
});
