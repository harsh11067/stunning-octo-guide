import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

// No StrictMode: it mounts twice in development, and the scene owns its canvas.
createRoot(document.getElementById("root")!).render(<App />);
