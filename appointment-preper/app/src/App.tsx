import { useEffect, useState } from "react";
import { Flow } from "./pages/Flow";
import { Gallery } from "./pages/Gallery";

/** Hash routing only (a scene cannot navigate to another document). */
export function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.startsWith("#/gallery") ? <Gallery /> : <Flow />;
}
