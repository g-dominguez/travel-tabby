// PROTOTYPE (#32): three look-and-feel directions for a Traveler's Trip screen
// (Balance, Trip view, Expense list), switchable via ?variant=A|B|C on /prototype-look.html.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import { PrototypeSwitcher } from "./PrototypeSwitcher";
import { VariantA } from "./VariantA";
import { VariantB } from "./VariantB";
import { VariantC } from "./VariantC";

const variants = [
  { key: "A", name: "Calm ledger", Component: VariantA },
  { key: "B", name: "Travel journal", Component: VariantB },
  { key: "C", name: "Boarding pass", Component: VariantC },
];

function Prototype() {
  const [current, setCurrent] = useState(() => new URLSearchParams(location.search).get("variant") ?? "A");
  const change = (key: string) => {
    const url = new URL(location.href);
    url.searchParams.set("variant", key);
    history.replaceState(null, "", url);
    setCurrent(key);
    window.scrollTo(0, 0);
  };
  const { Component } = variants.find((v) => v.key === current) ?? variants[0];
  return (
    <>
      <Component />
      <PrototypeSwitcher variants={variants} current={current} onChange={change} />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Prototype />
  </StrictMode>,
);
