import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { appConfig } from "@/config/app";
import { AgentWorkspace } from "./components/agent-workspace";
import { ThemeProvider } from "./components/theme-provider";

document.title = `${appConfig.name} — ${appConfig.agentLabel}`;
const descMeta = document.querySelector('meta[name="description"]');
if (descMeta) descMeta.setAttribute("content", appConfig.description);
const iconLink = document.querySelector('link[rel="icon"]');
if (iconLink) iconLink.setAttribute("href", appConfig.icon);
document.documentElement.style.setProperty("--accent", appConfig.accent);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <AgentWorkspace />
    </ThemeProvider>
  </StrictMode>,
);
