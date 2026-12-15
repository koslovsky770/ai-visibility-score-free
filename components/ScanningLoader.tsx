"use client";

import { useEffect, useState } from "react";

const STAGES = [
  "מתחברים לאתר…",
  "קוראים את דף הבית…",
  "מאתרים עמודים מרכזיים (אודות, צור קשר, שירותים)…",
  "בודקים מבנה, כותרות ונתונים מובנים…",
  "מנתחים מה ה-AI מצליח להבין על העסק…",
  "מחשבים ציון ומרכיבים את הדוח…",
];

const STAGE_INTERVAL_MS = 2700;

export default function ScanningLoader() {
  const [stageIndex, setStageIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setStageIndex((i) => Math.min(i + 1, STAGES.length - 1));
    }, STAGE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  const progress = ((stageIndex + 1) / STAGES.length) * 100;

  return (
    <div className="px-2 py-10 text-center sm:py-16">
      {/* The brand dot, pulsing outward like a sonar. */}
      <div className="relative mx-auto flex h-40 w-40 items-center justify-center">
        <span className="absolute inset-0 rounded-full border border-[#C9D3F5] [animation:ring-pulse_2.8s_ease-out_infinite]" />
        <span className="absolute inset-0 rounded-full border border-[#C9D3F5] [animation:ring-pulse_2.8s_ease-out_infinite] [animation-delay:0.9s]" />
        <span className="absolute inset-0 rounded-full border border-[#C9D3F5] [animation:ring-pulse_2.8s_ease-out_infinite] [animation-delay:1.8s]" />
        <span className="brand-dot h-8 w-8" />
      </div>

      <p className="mt-10 text-3xl font-extrabold text-[#0F172A] sm:text-4xl">ה-AI קורא את האתר שלכם</p>

      {/* One stage at a time, big - the wait becomes part of the experience. */}
      <p key={stageIndex} className="stage-in mx-auto mt-5 min-h-[3.5rem] max-w-md text-lg text-slate-500 sm:text-xl">
        {STAGES[stageIndex]}
      </p>

      <div className="mx-auto mt-8 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#E6EAF2]">
        <div
          className="h-full rounded-full bg-[linear-gradient(90deg,#2F67FF_0%,#6D37FF_100%)] transition-[width] duration-700 ease-out"
          style={{ width: `${progress}%` }}
        />
      </div>
      <p className="mt-3 text-sm text-slate-400">זה יכול לקחת עד כדקה</p>
    </div>
  );
}
