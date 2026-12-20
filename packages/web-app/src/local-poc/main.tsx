import React from "react";
import ReactDOM from "react-dom/client";
import "@cloudscape-design/global-styles/index.css";
import { LocalPocApp } from "./LocalPocApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LocalPocApp />
  </React.StrictMode>,
);
