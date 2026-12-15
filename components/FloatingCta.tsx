"use client";

import { useEffect, useState } from "react";
import BrandDot from "./BrandDot";

/** A small pill that appears after scrolling and jumps back to the check form. */
export default function FloatingCta({ label, onClick }: { label: string; onClick: () => void }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > 520);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-hidden={!show}
      tabIndex={show ? 0 : -1}
      className={`fixed bottom-5 left-5 z-30 flex items-center gap-2.5 rounded-full border border-[#E6EAF2] bg-white px-5 py-3 text-sm font-bold text-slate-800 shadow-[0_10px_30px_rgba(20,35,90,0.18)] transition duration-300 hover:-translate-y-0.5 ${
        show ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 opacity-0"
      }`}
    >
      {label}
      <BrandDot className="h-2.5 w-2.5" />
    </button>
  );
}
