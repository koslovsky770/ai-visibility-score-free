"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Image from "next/image";
import type { FreeAnalysisReport } from "@/lib/types";
import { track } from "@/lib/analytics";
import BrandDot from "@/components/BrandDot";
import Reveal from "@/components/Reveal";
import FloatingCta from "@/components/FloatingCta";
import ScanningLoader from "@/components/ScanningLoader";
import ScoreHeader from "@/components/ScoreHeader";
import BusinessSnapshot from "@/components/BusinessSnapshot";
import SiteMapSummary from "@/components/SiteMapSummary";
import CategoryCard from "@/components/CategoryCard";
import FindingsList from "@/components/FindingsList";
import FullAuditUpsell from "@/components/FullAuditUpsell";

type FormStep = "url" | "contact";

type ViewState =
  | { status: "form" }
  | { status: "loading" }
  | { status: "report"; report: FreeAnalysisReport }
  | { status: "error"; message: string; warnings?: string[] };

const EMPTY_FORM = { name: "", email: "", url: "", businessName: "", field: "", region: "" };

// Soft client-side sanity check only — the server crawl is what actually
// determines whether a URL is reachable and worth analyzing.
const URL_RE = /^(https?:\/\/)?[a-zA-Z0-9][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)+(\/\S*)?$/;

// Shared card treatment used by the value-props and URL cards.
const CARD_CLASS = "rounded-[24px] border border-[#E6EAF2] shadow-[0_10px_30px_rgba(20,35,90,0.07)]";

export default function Home() {
  const [view, setView] = useState<ViewState>({ status: "form" });
  const [form, setForm] = useState(EMPTY_FORM);
  const [formStep, setFormStep] = useState<FormStep>("url");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const trackedLanding = useRef(false);

  useEffect(() => {
    if (!trackedLanding.current) {
      trackedLanding.current = true;
      track("landing_view");
    }
  }, []);

  function handleUrlStepSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = form.url.trim();
    if (!trimmed || !URL_RE.test(trimmed)) {
      setUrlError("נראה שזו לא כתובת אתר תקינה. בדקו ונסו שוב (לדוגמה: https://example.co.il).");
      return;
    }
    setUrlError(null);
    track("url_submitted", { url: trimmed });
    setFormStep("contact");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setView({ status: "loading" });
    track("audit_started");
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, marketingConsent: consent }),
      });
      let data;
      try {
        data = await res.json();
      } catch {
        console.error("Non-JSON response from /api/analyze", res.status, res.statusText);
        setView({
          status: "error",
          message:
            res.status === 504 || res.status === 408
              ? "הבדיקה ארכה זמן רב מדי. נסו שוב."
              : `השרת החזיר תגובה לא תקינה (קוד ${res.status}). נסו שוב בעוד רגע.`,
        });
        return;
      }

      if (!res.ok) {
        setView({ status: "error", message: data.error ?? "אירעה שגיאה. נסו שוב." });
        return;
      }
      if (data.crawlFailed) {
        setView({ status: "error", message: data.message, warnings: data.crawlWarnings });
        return;
      }
      track("lead_submitted");
      const report = data.report as FreeAnalysisReport;
      track("business_detected", { unclearCount: report.businessSnapshot.unclear.length });
      track("audit_completed", { score: report.totalScore });
      setView({ status: "report", report });
    } catch (err) {
      console.error("Analyze request failed", err);
      const detail = err instanceof Error ? ` (${err.name}: ${err.message})` : "";
      setView({ status: "error", message: `אירעה שגיאת תקשורת. בדקו את החיבור ונסו שוב.${detail}` });
    }
  }

  function resetAll() {
    setForm(EMPTY_FORM);
    setFormStep("url");
    setConsent(false);
    setUrlError(null);
    setView({ status: "form" });
  }

  function goToForm() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <main className="relative mx-auto w-full flex-1 overflow-x-clip px-4 pb-8">
      {view.status !== "report" && <BackgroundGlow />}
      {view.status !== "report" && <Ticker />}
      {view.status !== "report" && <TopBar />}

      {view.status === "form" && formStep === "url" && (
        <div>
          {/* ---------- Hero: headline + form on the first screen ---------- */}
          <section className="mx-auto grid max-w-5xl items-center gap-6 pt-2 pb-10 sm:pt-6 lg:grid-cols-[1.35fr_1fr] lg:gap-4 lg:pb-16">
            <div className="text-center lg:text-right">
              <h1 className="text-[2.6rem] font-extrabold leading-[1.05] tracking-tight text-[#0F172A] sm:text-6xl lg:text-7xl">
                האם ה-AI מבין
                <br />
                את העסק שלך?
                <BrandDot className="mr-3 inline-block h-4 w-4 sm:h-5 sm:w-5" />
                <span className="mt-2 block bg-[linear-gradient(90deg,#3563FF_0%,#6D4CFF_100%)] bg-clip-text text-transparent">
                  מספיק כדי להמליץ עליו
                </span>
              </h1>
              <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-[#475569] sm:text-xl lg:mx-0">
                יותר ויותר לקוחות מחפשים עסקים דרך ChatGPT, Gemini ומנועי AI. בדקו תוך כדקה מה הם
                מבינים על העסק שלכם.
              </p>

              <form
                onSubmit={handleUrlStepSubmit}
                className="mx-auto mt-8 max-w-xl lg:mx-0"
                aria-label="בדיקת אתר"
              >
                <div
                  className={`flex flex-col gap-2 rounded-[28px] border bg-white p-2 shadow-[0_18px_50px_rgba(60,70,200,0.16)] sm:flex-row sm:items-center sm:rounded-full ${
                    urlError ? "border-rose-300" : "border-[#E3E8F6]"
                  }`}
                >
                  <div className="relative flex-1">
                    <IconLink className="pointer-events-none absolute top-1/2 right-5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      required
                      dir="ltr"
                      aria-label="כתובת האתר שלך"
                      value={form.url}
                      onChange={(e) => {
                        setForm((f) => ({ ...f, url: e.target.value }));
                        if (urlError) setUrlError(null);
                      }}
                      placeholder="https://example.co.il"
                      className="h-14 w-full rounded-full bg-transparent pr-12 pl-5 text-left text-lg text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="group flex h-14 shrink-0 items-center justify-center gap-2.5 rounded-full bg-[linear-gradient(90deg,#2F67FF_0%,#6D37FF_100%)] px-8 text-base font-bold text-white shadow-[0_9px_22px_rgba(83,76,255,0.3)] transition hover:brightness-110"
                  >
                    בדקו את האתר
                    <IconArrowLeft className="h-4 w-4 transition group-hover:-translate-x-1" />
                  </button>
                </div>
                {urlError ? (
                  <p className="mt-3 text-sm text-rose-600">{urlError}</p>
                ) : (
                  <p className="mt-3 text-sm text-slate-400">
                    בדיקה חינמית של דף הבית · תוצאה תוך כדקה
                  </p>
                )}
              </form>

              <div className="mt-8 flex items-center justify-center gap-4 lg:justify-start">
                <EngineRow />
              </div>
            </div>

            <div className="order-first flex justify-center lg:order-none lg:justify-start">
              <Mascot />
            </div>
          </section>

          {/* ---------- What you get ---------- */}
          <section className="mx-auto max-w-4xl py-10 sm:py-16">
            <Reveal>
              <p className="mb-10 text-center text-2xl font-bold text-slate-700 sm:text-3xl">
                בבדיקה תקבלו
                <BrandDot className="mr-2 inline-block h-2.5 w-2.5" />
              </p>
            </Reveal>
            <ValueProps />
          </section>

          <section className="mx-auto max-w-3xl py-10 text-center sm:py-16">
            <Reveal>
              <p className="text-3xl font-extrabold leading-tight text-[#0F172A] sm:text-5xl">
                ה-AI כבר מדבר עם הלקוחות שלכם.
              </p>
            </Reveal>
            <Reveal delayMs={150}>
              <p className="mt-4 text-3xl font-extrabold leading-tight text-[#6D4CFF] sm:text-5xl">
                השאלה היא מה הוא אומר עליכם.
              </p>
            </Reveal>
            <Reveal delayMs={300}>
              <button
                type="button"
                onClick={goToForm}
                className="mt-10 inline-flex h-14 items-center gap-3 rounded-full bg-[#0F172A] px-9 text-base font-bold text-white shadow-[0_12px_30px_rgba(15,23,42,0.25)] transition hover:bg-[#1e293b]"
              >
                לבדיקה החינמית
                <BrandDot className="h-2.5 w-2.5" />
              </button>
            </Reveal>
          </section>

          <FloatingCta label="בדקו את האתר שלי" onClick={goToForm} />
        </div>
      )}

      {view.status === "form" && formStep === "contact" && (
        <div className="mx-auto max-w-md pt-4">
          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-[28px] border border-[#E6EAF2] bg-white p-7 shadow-[0_18px_50px_rgba(60,70,200,0.12)]"
          >
            <button
              type="button"
              onClick={() => setFormStep("url")}
              className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              ← חזרה
            </button>
            <p className="truncate rounded-full bg-[#F4F6FD] px-4 py-2 text-sm text-slate-500">
              בודקים את: <span className="font-medium text-slate-700">{form.url}</span>
            </p>
            <h2 className="text-2xl font-extrabold text-slate-900">
              לאן לשלוח את התוצאות?
              <BrandDot className="mr-2 inline-block h-2.5 w-2.5" />
            </h2>
            <Field
              label="שם מלא"
              required
              value={form.name}
              onChange={(v) => setForm((f) => ({ ...f, name: v }))}
              placeholder="השם שלך"
            />
            <Field
              label="אימייל"
              required
              type="email"
              value={form.email}
              onChange={(v) => setForm((f) => ({ ...f, email: v }))}
              placeholder="you@example.com"
            />
            <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-500">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>אשמח לקבל גם טיפים ועדכונים על שיווק דיגיטלי לעסקים (ניתן להסיר בכל עת)</span>
            </label>
            <button
              type="submit"
              className="h-14 w-full rounded-full bg-[linear-gradient(90deg,#2F67FF_0%,#6D37FF_100%)] text-base font-bold text-white shadow-[0_9px_22px_rgba(83,76,255,0.3)] transition hover:brightness-110"
            >
              קבלו את תוצאות הבדיקה
            </button>
          </form>
        </div>
      )}

      {view.status === "loading" && (
        <div className="mx-auto max-w-2xl">
          <ScanningLoader />
        </div>
      )}

      {view.status === "error" && (
        <div className="mx-auto max-w-2xl space-y-4 rounded-[28px] border border-rose-200 bg-rose-50 p-8 text-center">
          <p className="font-semibold text-rose-800">{view.message}</p>
          {view.warnings && view.warnings.length > 1 && (
            <ul className="text-sm text-rose-600">
              {view.warnings.slice(1).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => {
              setFormStep("url");
              setView({ status: "form" });
            }}
            className="rounded-full bg-rose-600 px-6 py-2.5 font-medium text-white hover:bg-rose-700"
          >
            נסו שוב
          </button>
        </div>
      )}

      {view.status === "report" && (
        <div className="mx-auto max-w-3xl space-y-8 pt-8 sm:pt-14">
          <ScoreHeader report={view.report} />

          {view.report.crawlWarnings.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              <p className="font-semibold">שימו לב:</p>
              <ul className="mt-1 list-inside list-disc space-y-1">
                {view.report.crawlWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <Reveal>
            <BusinessSnapshot snapshot={view.report.businessSnapshot} />
          </Reveal>

          <div className="grid gap-4 sm:grid-cols-2">
            {view.report.categories.map((cat, i) => (
              <Reveal key={cat.category} delayMs={(i % 2) * 120}>
                <CategoryCard category={cat} />
              </Reveal>
            ))}
          </div>

          <Reveal>
            <FindingsList whatWorks={view.report.whatWorks} whatIsMissing={view.report.whatIsMissing} />
          </Reveal>
          <Reveal>
            <SiteMapSummary siteMap={view.report.siteMap} />
          </Reveal>
          <Reveal>
            <FullAuditUpsell
              missingCount={view.report.whatIsMissing.length}
              onCtaClick={() => track("full_report_cta_clicked")}
            />
          </Reveal>

          <div className="text-center">
            <button type="button" onClick={resetAll} className="text-sm font-medium text-indigo-600 hover:text-indigo-800">
              בדקו אתר נוסף
            </button>
          </div>
        </div>
      )}

      <footer className="mt-10 space-y-2 pb-4 text-center">
        <a
          href="https://odesign.co.il/"
          target="_blank"
          rel="noopener noreferrer"
          className="block text-sm text-[#667085] hover:text-[#5266E8] hover:underline"
        >
          פותח על ידי Odesign - אסטרטגיה, שיווק ודיגיטל
        </a>
        <a
          href={PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="block text-sm text-[#667085] hover:text-[#5266E8] hover:underline"
        >
          מדיניות פרטיות
        </a>
      </footer>
    </main>
  );
}

const PRIVACY_POLICY_URL =
  "https://odesign.co.il/%D7%9E%D7%93%D7%99%D7%A0%D7%99%D7%95%D7%AA-%D7%A4%D7%A8%D7%98%D7%99%D7%95%D7%AA-%D7%90%D7%95%D7%93%D7%99%D7%96%D7%99%D7%99%D7%9F/";

// Very soft depth plus one large, thin circle (echoes the "round table" feel
// of the reference) - decorative only.
function BackgroundGlow() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-20 overflow-hidden">
      <div className="absolute -top-24 -right-24 h-80 w-80 rounded-full bg-[#EEF2FF] opacity-80 blur-3xl" />
      <div className="absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-[#F0ECFF] opacity-70 blur-3xl" />
      <div className="absolute top-[8%] left-1/2 h-[1100px] w-[1100px] -translate-x-1/2 rounded-full border border-[#E3E8F6]" />
    </div>
  );
}

// Thin gradient strip with true, benefit-led lines scrolling past.
function Ticker() {
  const items = ["בדיקה חינמית של דף הבית", "תוצאה תוך כדקה", "מה ה-AI מבין על העסק שלכם", "המלצות ראשונות לשיפור"];
  const row = [...items, ...items, ...items, ...items];
  return (
    <div
      aria-hidden
      className="-mx-4 mb-6 overflow-hidden bg-[linear-gradient(90deg,#2F67FF_0%,#6D37FF_100%)] py-2 text-xs font-bold text-white"
    >
      <div className="marquee-track flex w-max gap-8 whitespace-nowrap">
        {[0, 1].map((k) => (
          <div key={k} className="flex shrink-0 gap-8">
            {row.map((t, i) => (
              <span key={`${k}-${i}`} className="flex items-center gap-8">
                {t}
                <span className="h-1 w-1 rounded-full bg-white/70" />
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TopBar() {
  return (
    <div className="mx-auto mb-4 flex max-w-5xl items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-900">
        AI Visibility
        <BrandDot className="h-2.5 w-2.5" />
      </div>
    </div>
  );
}

function Mascot() {
  return (
    <div className="float-slow relative flex h-[200px] w-[200px] shrink-0 items-center justify-center sm:h-[300px] sm:w-[300px] lg:h-[380px] lg:w-[380px]">
      <div aria-hidden className="absolute inset-0 -z-10">
        <div className="absolute -top-4 right-2 h-40 w-40 rounded-full bg-[#EEF2FF] blur-2xl sm:h-56 sm:w-56" />
        <div className="absolute bottom-0 left-0 h-32 w-32 rounded-full bg-[#E9F2FF] blur-2xl sm:h-48 sm:w-48" />
        <div className="absolute left-1/2 top-1/3 h-28 w-28 -translate-x-1/2 rounded-full bg-[#F0ECFF] blur-2xl sm:h-44 sm:w-44" />
      </div>
      <Image
        src="/robot-main.png"
        alt="דמות רובוט ידידותית של AI Visibility"
        width={660}
        height={660}
        priority
        sizes="(min-width: 1024px) 380px, (min-width: 640px) 300px, 200px"
        className="relative h-full w-full object-contain"
      />
    </div>
  );
}

function EngineRow() {
  const engines: { name: string; src: string }[] = [
    { name: "ChatGPT", src: "/logo-chatgpt.png" },
    { name: "Gemini", src: "/logo-gemini.png" },
    { name: "Claude", src: "/logo-claude.png" },
  ];
  return (
    <div className="flex flex-wrap items-center justify-center gap-4 opacity-90">
      {engines.map((e, i) => (
        <Fragment key={e.name}>
          {i > 0 && <span aria-hidden className="h-6 w-px bg-[#DCE3F0]" />}
          <Image src={e.src} alt={e.name} width={198} height={79} className="h-6 w-auto object-contain sm:h-7" />
        </Fragment>
      ))}
    </div>
  );
}

function ValueProps() {
  const items: { n: string; src: string; title: string; text: string }[] = [
    { n: "01", src: "/icon-bars.png", title: "ציון ברור לדף הבית", text: "מספר אחד שמסכם עד כמה דף הבית מוכן לעידן ה-AI." },
    { n: "02", src: "/icon-document.png", title: "מה ה-AI מבין על העסק", text: "בדיוק מה הוא הצליח להבין ממה שכתוב אצלכם, ומה נשאר לו לא ברור." },
    { n: "03", src: "/icon-lightbulb.png", title: "מה חסר וההמלצות לשיפור", text: "הצעות ראשונות, ברורות ומעשיות, שאפשר ליישם כבר השבוע." },
  ];
  return (
    <div className="grid gap-5 sm:grid-cols-3">
      {items.map((it, i) => (
        <Reveal key={it.n} delayMs={i * 120}>
          <div className="h-full rounded-[28px] border border-[#E6EAF2] bg-white p-7 shadow-[0_10px_30px_rgba(20,35,90,0.06)] transition hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(60,70,200,0.14)]">
            <div className="flex items-center justify-between">
              <Image src={it.src} alt="" width={128} height={128} className="h-14 w-14 object-contain" />
              <span className="text-4xl font-extrabold text-[#E3E8F6]">{it.n}</span>
            </div>
            <p className="mt-5 text-xl font-extrabold text-slate-900">{it.title}</p>
            <p className="mt-2 leading-relaxed text-slate-500">{it.text}</p>
          </div>
        </Reveal>
      ))}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  required,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  type?: "text" | "email";
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </span>
      <input
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-12 w-full rounded-2xl border border-[#DCE4F2] px-4 text-slate-900 placeholder:text-slate-400 focus:border-[#6D4CFF] focus:outline-none focus:ring-1 focus:ring-[#6D4CFF]"
      />
    </label>
  );
}

function IconLink({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 17H7A5 5 0 0 1 7 7h2" />
      <path d="M15 7h2a5 5 0 1 1 0 10h-2" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}

function IconArrowLeft({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}
