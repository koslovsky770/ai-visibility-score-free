import { schemaNodes, typesOf } from "./schema";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { CriterionResult, BusinessSnapshot } from "./types";
import type { HomepageSnapshot } from "./homepageCrawler";
import { llmFreeCriteria } from "./freeCriteria";

const MAX_PAGE_TEXT_CHARS = 4000;
// Footer is sent as its own small, separate excerpt (not relied on within
// bodyTextExcerpt) — a plain `.slice(0, MAX)` on any homepage with
// substantial body content silently cuts off the footer before it's ever
// reached, and that's exactly where address/hours/contact info commonly
// lives.
const MAX_FOOTER_TEXT_CHARS = 600;

const StatusEnum = z.enum(["ok", "partial", "missing", "not_applicable", "not_checkable"]);

const CriterionResultSchema = z.object({
  id: z.string(),
  status: StatusEnum,
  explanation: z.string(),
});

const BusinessSnapshotSchema = z.object({
  who: z.string().nullable(),
  what: z.string().nullable(),
  forWhom: z.string().nullable(),
  mainServices: z.string().nullable(),
  expertise: z.string().nullable(),
  whereOperating: z.string().nullable(),
  unclear: z.array(z.string()),
});

const FreeLLMOutputSchema = z.object({
  serviceLinkIds: z.array(z.number()),
  proofLinkIds: z.array(z.number()),
  businessSnapshot: BusinessSnapshotSchema,
  criteria: z.array(CriterionResultSchema),
});

const SYSTEM_PROMPT = `אתה מנתח מוכנות של **דף הבית בלבד** של אתר עסקי, במסגרת כלי חינמי בשם "AI Visibility Score — בדיקת דף בית".

תפקידך: לקבל תמצית של תוכן דף הבית בלבד (עוד לא נסרקו עמודים פנימיים), ולדרג רשימת קריטריונים נתונה, וגם לסכם מה ניתן להבין על העסק מדף הבית בלבד.

כלל מרכזי וקריטי: **דף הבית הוא שער כניסה, לא כל האתר**. השאלה היא "האם דף הבית ממלא היטב את תפקידו כשער כניסה, ומוביל בצורה טובה לעומק?" — ולא "האם כל המידע על העסק נמצא בדף הבית?".
לכן:
- אל תעניש קריטריון על כך שמידע מסוים (פירוט שירות מלא, ביוגרפיה ארוכה, שאלות ותשובות רבות, מאמרים) לא נמצא בדף הבית עצמו — מידע כזה שייך לעמודים ייעודיים.
- אם דף הבית מציג שירות בקצרה ומקשר לעמוד ייעודי, זו התנהגות **טובה** ויש להתייחס אליה בחיוב, לא בשלילה.
- אתה מדרג רק קריטריונים שעוסקים בבהירות, במבנה ובאיתותי אמון **כפי שהם נראים בדף הבית עצמו**.

כללים נוספים:
1. התבסס אך ורק על התוכן שסופק לך. אל תמציא מידע.
2. אם התוכן לא מספיק כדי להכריע (טקסט קצר מדי, חשד לאתר מבוסס JavaScript), החזר "not_checkable".
3. אם קריטריון לא רלוונטי לסוג העסק, החזר "not_applicable".
4. לעולם אל תעריך או תרמוז האם ChatGPT, Gemini או כל מנוע AI אחר "אוהב" את האתר, ולעולם אל תבטיח הופעה בתשובות של מנועי AI.
5. explanation לכל קריטריון: לבעל עסק שאינו איש טכנולוגיה. **כשהסטטוס partial או missing, חובה לכלול בתוך אותו משפט גם הסבר קונקרטי איך לתקן** (לא רק לתאר את הבעיה) — למשל: "הכותרת הראשית מציגה מסר שיווקי כללי ולא מבהירה מיד למי השירות מיועד. מומלץ להוסיף מתחת לכותרת משפט קצר שמגדיר את סוג הלקוחות ואת השירות המרכזי." לעולם לא ניסוח כללי כמו "שפרו את הכותרת".
6. businessSnapshot: סכם בעברית ברורה מה עולה מדף הבית בכל שדה. אם שדה מסוים לא ברור מהתוכן שסופק — החזר null עבורו והוסף את שמו למערך unclear (למשל: "תחום המומחיות", "אזור הפעילות").
   עבור whereOperating: אם מופיעה כתובת, עיר או אזור — בין אם ב-bodyTextExcerpt ובין אם ב-footerExcerpt — זה מספיק כדי למלא את השדה עם אותו מיקום, גם אם אין הצהרה מפורשת על היקף השירות (מקומי/ארצי/אונליין). אל תחזיר null רק כי חסרה הצהרת היקף כזו — היא לא רלוונטית לעסקים רבים (למשל שירותים דיגיטליים שניתנים מרחוק).
7. הוכחה חברתית (קריטריונים clients_or_projects_reference ו-testimonials_reference): משובים, המלצות, "מה אומרים עלינו", "לקוחות מספרים", "משובים ושיתופים", ציטוטים, צילומי מסך של הודעות או משובים של לקוחות/משתתפים — כל אלה נחשבים הוכחה על לקוחות ותוצאות, גם אם אין סעיף נפרד בשם "מקרי בוחן" או "פרויקטים". בעסקי שירות, הדרכה וסדנאות משוב של משתתפות הוא הוכחת לקוחות לגיטימית. אם בדף יש כותרת או אזור כזה — אסור להחזיר missing; החזר ok, או partial אם הוא לא כולל שמות, תוצאות או קישור לעמוד מורחב, והסבר איך לחזק.
8. תוכן שהוא תמונה: אתה רואה טקסט בלבד ואינך רואה תמונות. אם יש כותרת של אזור כמו משובים/המלצות/גלריה/לקוחות אבל כמעט ואין טקסט תחתיה, ושמות קבצי התמונות או ה-alt (imageHints) מרמזים על תמונות — ייתכן שהתוכן מוצג כתמונות. במקרה כזה אל תכתוב שהתוכן חסר; כתוב שהאזור קיים אך התוכן שלו מוצג כתמונה ולכן לא ניתן לקרוא אותו, והמלץ להוסיף גם טקסט (ציטוט קצר מתחת לתמונה או alt מתאים), כי מנועי AI לא קוראים טקסט שבתוך תמונות.
9. serviceLinkIds: ברשימת candidateLinks יש קישורים פנימיים מדף הבית (id, טקסט הקישור, כותרת האזור שבו הוא נמצא, והכתובת). החזר את ה-id של כל קישור שמוביל לעמוד של שירות, מוצר, תחום פעילות, טיפול, סדנה, הרצאה או קורס שהעסק מציע — גם אם הטקסט הוא רק "לפרטים נוספים" או "קרא עוד" (במקרה כזה הכותרת והכתובת מסבירות לאן הוא מוביל), וגם אם המילה "שירות" לא מופיעה בשום מקום. אל תכלול דף הבית, אודות, צור קשר, בלוג, תקנון/פרטיות, התחברות או עגלת קניות. אם אין כאלה — מערך ריק.
10. proofLinkIds: מאותה רשימת candidateLinks, החזר את ה-id של כל קישור שמוביל לעבודה או לפרויקט שהעסק ביצע, לגלריית עבודות, או להמלצות/סיפורי לקוחות — גם אם הקישור נקרא בשם הפרויקט או הלקוח בלבד (למשל שם של בית כנסת, מלון או בית שעוצב) ולא מופיעות המילים "תיק עבודות". אל תכלול עמודי שירות כלליים, מאמרים, אודות או צור קשר. אם אין כאלה — מערך ריק.
11. החזר תוצאה עבור כל אחד ואחד מהקריטריונים ברשימה שסופקה, בדיוק לפי המזהים (id) שניתנו — לא פחות ולא יותר.`;

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

export interface CandidateLink {
  id: number;
  text: string;
  context?: string;
  path: string;
  url: string;
}

// Distinct internal links from the homepage, numbered so the AI can answer
// with ids (it can't invent URLs that way).
export function buildCandidateLinks(snapshot: HomepageSnapshot): CandidateLink[] {
  const home = snapshot.finalUrl.replace(/\/+$/, "");
  const seen = new Set<string>();
  const out: CandidateLink[] = [];
  for (const l of snapshot.page.internalLinks) {
    let u: URL;
    try {
      u = new URL(l.href);
    } catch {
      continue;
    }
    u.hash = "";
    const key = u.toString().replace(/\/+$/, "");
    if (key === home || seen.has(key) || u.pathname === "/" || /\.(pdf|jpe?g|png|gif|webp|zip)$/i.test(u.pathname)) continue;
    seen.add(key);
    out.push({
      id: out.length,
      text: l.text.slice(0, 60),
      context: l.context,
      path: safeDecode(u.pathname + u.search).slice(0, 100),
      url: key,
    });
    if (out.length >= 60) break;
  }
  return out;
}

function condenseHomepageForPrompt(snapshot: HomepageSnapshot, candidates: CandidateLink[]) {
  const p = snapshot.page;
  return {
    business: snapshot.business,
    crawlWarnings: snapshot.crawlWarnings,
    homepage: {
      url: p.url,
      title: p.title,
      metaDescription: p.metaDescription,
      h1: p.h1.slice(0, 5),
      h2: p.h2.slice(0, 15),
      h3: p.h3.slice(0, 15),
      wordCount: p.wordCount,
      bodyTextExcerpt: p.mainText.slice(0, MAX_PAGE_TEXT_CHARS),
      footerExcerpt: p.footerText.slice(0, MAX_FOOTER_TEXT_CHARS),
      imageHints: p.images
        .slice(0, 40)
        .map((i) => (i.alt && i.alt.trim() ? i.alt.trim() : safeDecode(i.src.split("/").pop() ?? "").slice(0, 60)))
        .filter(Boolean),
      schemaTypesFound: [...new Set(schemaNodes(p.jsonLd).flatMap(typesOf))],
    },
    candidateLinks: candidates.map(({ id, text, context, path }) => ({ id, text, context, path })),
    siteMapFoundOnHomepage: Object.fromEntries(
      Object.entries(snapshot.siteMap.byRole).map(([role, links]) => [
        role,
        links.slice(0, 5).map((l) => l.text || l.url),
      ]),
    ),
  };
}

export const FREE_LLM_MODEL = "claude-sonnet-5";

export interface FreeLlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export async function runFreeLlmAnalysis(
  snapshot: HomepageSnapshot,
): Promise<{ criteria: CriterionResult[]; businessSnapshot: BusinessSnapshot; usage: FreeLlmUsage; serviceLinks: { url: string; text: string }[]; proofLinkCount: number }> {
  const criteriaForPrompt = llmFreeCriteria().map((c) => ({
    id: c.id,
    category: c.category,
    label: c.label,
    points: c.points,
  }));

  const client = new Anthropic();

  const candidates = buildCandidateLinks(snapshot);
  const userContent = JSON.stringify(
    {
      siteData: condenseHomepageForPrompt(snapshot, candidates),
      criteriaToScore: criteriaForPrompt,
    },
    null,
    2,
  );

  const response = await client.messages.parse({
    model: FREE_LLM_MODEL,
    max_tokens: 6000,
    // `temperature` is not supported on this model (API rejects it as
    // deprecated) — the Claude 5 family controls this via `effort` instead,
    // so there's no equivalent determinism knob to set here.
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userContent }],
    output_config: {
      effort: "medium",
      format: zodOutputFormat(FreeLLMOutputSchema),
    },
  });

  const parsed = response.parsed_output;
  if (!parsed) {
    throw new Error("מודל השפה לא החזיר תשובה תקינה בפורמט הצפוי.");
  }

  const criteriaResults: CriterionResult[] = parsed.criteria.map((c) => ({
    id: c.id,
    status: c.status,
    explanation: c.explanation,
    sourceType: "content_analysis" as const,
  }));

  const serviceLinks = [...new Set(parsed.serviceLinkIds)]
    .map((id) => candidates[id])
    .filter(Boolean)
    .map((c) => ({ url: c.url, text: c.text || c.context || c.path }));

  const proofLinkCount = new Set(parsed.proofLinkIds.filter((id) => candidates[id])).size;

  return {
    serviceLinks,
    proofLinkCount,
    criteria: criteriaResults,
    businessSnapshot: parsed.businessSnapshot,
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    },
  };
}
