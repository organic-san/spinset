import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TimerAlertView } from "./components/TimerAlertView";
import "./index.css";

const isTimerAlert = window.location.hash === "#timer-alert";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isTimerAlert ? <TimerAlertView /> : <App />}
  </React.StrictMode>
);
