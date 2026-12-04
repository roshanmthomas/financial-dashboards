"use client";
import { useEffect, useState } from "react";

/** True when the viewport is phone-sized (≤ 640px). False during server render. */
export function useIsPhone(query = "(max-width: 640px)") {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}
