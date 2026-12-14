"use client";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Clapperboard } from "lucide-react";
import { FILMS } from "@/lib/films";

/** v29.24 "Watch" button in the page header; nothing on pages without a film. */
export function CinemaButton() {
  const path = (usePathname() || "/").replace(/\/$/, "") || "/";
  const Film = FILMS[path];
  const [open, setOpen] = useState(false);
  if (!Film) return null;
  return (
    <>
      <button type="button" className="btn cinema-btn" onClick={() => setOpen(true)} aria-label="Watch this page as a short film">
        <Clapperboard size={15} />
        <span>Watch</span>
      </button>
      {open && createPortal(<Film onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
