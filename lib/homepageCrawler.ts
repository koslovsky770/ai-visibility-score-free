import * as cheerio from "cheerio";
import type { PageSnapshot, PageRole } from "./types";
import { mapSiteLinks, type DiscoveredLink } from "./pageDiscovery";

export interface RawSiteMap {
  totalPagesFound: number;
  byRole: Record<Exclude<PageRole, "home" | "other">, DiscoveredLink[]>;
}

const USER_AGENT = "AIVisibilityScoreFreeBot/0.1 (+MVP homepage readiness checker)";
const FETCH_TIMEOUT_MS = 10_000;

function normalizeUrl(input: string): string {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

const MAX_BODY_BYTES = 2_000_000;

// The timer covers the body download too (not just the headers), and the
// body is cut at MAX_BODY_BYTES, so one huge/slow sitemap or page can never
// eat the whole function time budget.
async function fetchText(
  url: string,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<{ status: number; finalUrl: string; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,*/*" },
      redirect: "follow",
      signal: controller.signal,
    });
    const reader = res.body?.getReader();
    let text = "";
    if (reader) {
      const decoder = new TextDecoder();
      let received = 0;
      while (received < MAX_BODY_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
      reader.cancel().catch(() => {});
    }
    return { status: res.status, finalUrl: res.url || url, text };
  } finally {
    clearTimeout(timer);
  }
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function parseRobotsTxt(raw: string): { disallowedAll: boolean; disallowedPaths: string[]; sitemapUrls: string[] } {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const sitemapUrls: string[] = [];
  const disallowedPaths: string[] = [];
  let inWildcardBlock = false;
  let sawWildcardAgent = false;

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.startsWith("sitemap:")) {
      sitemapUrls.push(line.slice(line.indexOf(":") + 1).trim());
      continue;
    }
    if (lower.startsWith("user-agent:")) {
      const agent = line.slice(line.indexOf(":") + 1).trim();
      inWildcardBlock = agent === "*";
      if (inWildcardBlock) sawWildcardAgent = true;
      continue;
    }
    if (inWildcardBlock && lower.startsWith("disallow:")) {
      const path = line.slice(line.indexOf(":") + 1).trim();
      if (path) disallowedPaths.push(path);
    }
  }

  const disallowedAll = sawWildcardAgent && disallowedPaths.includes("/");
  return { disallowedAll, disallowedPaths, sitemapUrls };
}

async function fetchRobotsTxt(origin: string) {
  try {
    const res = await fetchText(`${origin}/robots.txt`, 4000);
    if (res.status >= 400) return { exists: false, disallowedAll: false, disallowedPaths: [], sitemapUrls: [] };
    return { exists: true, ...parseRobotsTxt(res.text) };
  } catch {
    return { exists: false, disallowedAll: false, disallowedPaths: [], sitemapUrls: [] };
  }
}

async function fetchSitemap(url: string): Promise<{ isIndex: boolean; locs: string[] } | null> {
  try {
    const res = await fetchText(url, 8000);
    if (res.status >= 400) return null;
    const $ = cheerio.load(res.text, { xmlMode: true });
    const isIndex = $("sitemapindex").length > 0;
    const locs = $(isIndex ? "sitemap > loc" : "url > loc")
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    return { isIndex, locs };
  } catch {
    return null;
  }
}

async function fetchSitemapUrls(origin: string, declaredSitemaps: string[]) {
  const candidates = declaredSitemaps.length > 0 ? declaredSitemaps : [`${origin}/sitemap.xml`];
  for (const sitemapUrl of candidates) {
    const sitemap = await fetchSitemap(sitemapUrl);
    if (!sitemap) continue;
    // A sitemap index only points at other sitemaps - count the pages inside them.
    const urls = sitemap.isIndex
      ? (await Promise.all(sitemap.locs.slice(0, 10).map(fetchSitemap))).flatMap((child) =>
          child && !child.isIndex ? child.locs : [],
        )
      : sitemap.locs;
    if (urls.length > 0) return { exists: true, urlCount: urls.length, urls };
  }
  return { exists: false, urlCount: 0, urls: [] as string[] };
}

async function fetchAndParseHomepage(url: string): Promise<PageSnapshot> {
  const base: Omit<PageSnapshot, "httpStatus" | "fetchError"> = {
    url,
    role: "home",
    title: null,
    metaDescription: null,
    canonical: null,
    robotsMeta: null,
    h1: [],
    h2: [],
    h3: [],
    bodyText: "",
    mainText: "",
    footerText: "",
    wordCount: 0,
    paragraphCount: 0,
    internalLinks: [],
    externalLinks: [],
    contactHrefs: [],
    images: [],
    jsonLd: [],
    hasBreadcrumbMarkup: false,
    scriptBytes: 0,
    htmlBytes: 0,
  };

  try {
    // Heavy, uncached pages can take well over 5 seconds, so allow time and retry once.
    const res = await fetchText(url, 20_000).catch(() => fetchText(url, 20_000));
    const html = res.text;
    // Everything below is relative to where the site actually landed after
    // redirects (e.g. example.com -> www.example.com), not what was typed.
    const finalUrl = res.finalUrl;
    const siteHostname = stripWww(new URL(finalUrl).hostname);
    const $ = cheerio.load(html);

    const scriptBytes = $("script")
      .toArray()
      .reduce((sum, el) => sum + ($(el).html()?.length ?? 0), 0);

    const jsonLd: unknown[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
      const raw = $(el).contents().text();
      try {
        jsonLd.push(JSON.parse(raw));
      } catch {
        // malformed JSON-LD — skip, don't crash the crawl
      }
    });

    // bodyText keeps nav/footer text — the rule engine's phone/email regex
    // checks (contact details, NAP-vs-schema consistency) rely on exactly
    // that content, since footers are where businesses often put it.
    const content = $.root().clone();
    content.find("script, style, noscript, svg").remove();
    const bodyText = content.text().replace(/\s+/g, " ").trim();

    // mainText additionally drops nav — used only for the LLM prompt, to
    // avoid paying to send repeated menu links. Footer and header are KEPT:
    // real AI engines reading the page do see them, and footers commonly
    // carry genuine business info (address, hours, phone) that the LLM
    // needs to correctly judge fields like "where does the business
    // operate" — stripping them caused false "unclear" verdicts.
    const mainContent = $.root().clone();
    mainContent.find("script, style, noscript, svg, nav").remove();
    const mainText = mainContent.text().replace(/\s+/g, " ").trim();

    // Kept separately (not just relied on within mainText) so it survives
    // the LLM prompt's character truncation regardless of how long the rest
    // of the page is — see freeLlmAnalysis.ts's footerExcerpt.
    let footerText = "";
    const footerEl = $("footer").first();
    if (footerEl.length > 0) {
      const footerClone = footerEl.clone();
      footerClone.find("script, style, noscript, svg").remove();
      footerText = footerClone.text().replace(/\s+/g, " ").trim();
    }

    const paragraphCount = $("p").filter((_, el) => $(el).text().trim().length > 0).length;

    const internalLinks: { href: string; text: string; context?: string }[] = [];
    const externalLinks: { href: string; text: string }[] = [];
    const contactHrefs: string[] = [];
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") ?? "";
      const text = $(el).text().trim().replace(/\s+/g, " ");
      if (!href || href.startsWith("#")) return;
      if (href.startsWith("mailto:") || href.startsWith("tel:")) {
        contactHrefs.push(href);
        return;
      }
      try {
        const abs = new URL(href, finalUrl);
        if (stripWww(abs.hostname) === siteHostname) {
          // Buttons like "לפרטים נוספים" say nothing on their own. Capture the
          // heading of the card/section they sit in (e.g. the service name)
          // so the AI can tell what the link leads to.
          let context: string | undefined;
          let node = $(el).parent();
          for (let depth = 0; depth < 4 && node.length > 0 && !context; depth++) {
            const heading = node.find("h1, h2, h3, h4, h5, strong").first().text().trim().replace(/\s+/g, " ");
            if (heading && heading !== text) context = heading.slice(0, 80);
            node = node.parent();
          }
          internalLinks.push({ href: abs.toString(), text, context });
        } else {
          externalLinks.push({ href: abs.toString(), text });
        }
      } catch {
        // ignore malformed hrefs
      }
    });

    const images: { src: string; alt: string | null }[] = [];
    $("img").each((_, el) => {
      const src = $(el).attr("src") ?? "";
      const alt = $(el).attr("alt") ?? null;
      if (src) images.push({ src, alt });
    });

    const hasBreadcrumbMarkup =
      jsonLd.some((b) => JSON.stringify(b).includes("BreadcrumbList")) ||
      $('[class*="breadcrumb" i], [aria-label*="breadcrumb" i]').length > 0;

    return {
      ...base,
      url: finalUrl,
      httpStatus: res.status,
      title: $("title").first().text().trim() || null,
      metaDescription: $('meta[name="description"]').attr("content")?.trim() || null,
      canonical: $('link[rel="canonical"]').attr("href")?.trim() || null,
      robotsMeta: $('meta[name="robots"]').attr("content")?.trim().toLowerCase() || null,
      h1: $("h1").map((_, el) => $(el).text().trim()).get().filter(Boolean),
      h2: $("h2").map((_, el) => $(el).text().trim()).get().filter(Boolean),
      h3: $("h3").map((_, el) => $(el).text().trim()).get().filter(Boolean),
      bodyText,
      mainText,
      footerText,
      wordCount: bodyText.split(/\s+/).filter(Boolean).length,
      paragraphCount,
      internalLinks,
      externalLinks,
      contactHrefs,
      images,
      jsonLd,
      hasBreadcrumbMarkup,
      scriptBytes,
      htmlBytes: html.length,
    };
  } catch (err) {
    return {
      ...base,
      httpStatus: null,
      fetchError: err instanceof Error ? err.message : "שגיאה לא ידועה בסריקת דף הבית",
    };
  }
}

export interface HomepageSnapshot {
  inputUrl: string;
  finalUrl: string;
  business: { name: string; field: string; region: string };
  robotsTxt: { exists: boolean; disallowedAll: boolean; disallowedPaths: string[]; sitemapUrls: string[] };
  sitemapXml: { exists: boolean; urlCount: number; urls: string[] };
  page: PageSnapshot;
  siteMap: RawSiteMap;
  crawlWarnings: string[];
  crawlFailed: boolean;
  crawlFailReason?: string;
}

export async function buildHomepageSnapshot(
  inputUrl: string,
  business: { name: string; field: string; region: string },
): Promise<HomepageSnapshot> {
  const homeUrl = normalizeUrl(inputUrl);
  const crawlWarnings: string[] = [];
  let origin: string;
  try {
    const parsed = new URL(homeUrl);
    origin = parsed.origin;
  } catch {
    return {
      inputUrl,
      finalUrl: homeUrl,
      business,
      robotsTxt: { exists: false, disallowedAll: false, disallowedPaths: [], sitemapUrls: [] },
      sitemapXml: { exists: false, urlCount: 0, urls: [] },
      page: { ...emptyPage(homeUrl), httpStatus: null, fetchError: "invalid_url" },
      siteMap: { totalPagesFound: 0, byRole: emptyByRole() },
      crawlWarnings: ["כתובת ה-URL שהוזנה אינה תקינה"],
      crawlFailed: true,
      crawlFailReason: "invalid_url",
    };
  }

  // Run the three network steps at the same time instead of one after the
  // other - sequentially they could add up to 20+ seconds before the AI
  // analysis even started, which is what pushed slow sites past the limit.
  const [robotsTxt, defaultSitemap, page] = await Promise.all([
    fetchRobotsTxt(origin),
    fetchSitemapUrls(origin, []),
    fetchAndParseHomepage(homeUrl),
  ]);
  if (robotsTxt.disallowedAll) {
    crawlWarnings.push("robots.txt של האתר חוסם סריקה גורפת — הבדיקה מתבססת על מידע חלקי בלבד");
  }

  let sitemapXml = defaultSitemap;
  const declared = robotsTxt.sitemapUrls.filter((u) => u !== `${origin}/sitemap.xml`);
  if (!sitemapXml.exists && declared.length > 0) {
    sitemapXml = await fetchSitemapUrls(origin, declared.slice(0, 2));
  }

  if (page.fetchError || (page.httpStatus !== null && page.httpStatus >= 400)) {
    return {
      inputUrl,
      finalUrl: homeUrl,
      business,
      robotsTxt,
      sitemapXml,
      page,
      siteMap: { totalPagesFound: 0, byRole: emptyByRole() },
      crawlWarnings: [
        ...crawlWarnings,
        "לא ניתן היה לגשת לדף הבית של האתר (חסימה, שגיאת שרת או timeout) — הבדיקה מבוססת על מידע חלקי בלבד",
      ],
      crawlFailed: true,
      crawlFailReason: page.fetchError ?? `http_${page.httpStatus}`,
    };
  }

  const navLinks: DiscoveredLink[] = page.internalLinks.map((l) => ({ url: l.href, text: l.text }));
  const landedUrl = page.url || homeUrl;
  const byRole = mapSiteLinks(navLinks, sitemapXml.urls, landedUrl);
  const totalPagesFound = Object.values(byRole).reduce((s, arr) => s + arr.length, 0);

  const totalWords = page.wordCount;
  if (page.htmlBytes > 0 && totalWords < 40 && page.scriptBytes > page.htmlBytes * 0.3) {
    crawlWarnings.push(
      "דף הבית נראה כמבוסס במידה רבה על JavaScript בצד לקוח (SPA). הכלי סורק HTML סטטי בלבד, ולכן חלק מהתוכן עשוי שלא להיראות בבדיקה — אין להסיק מכך בהכרח שהתוכן חסר בפועל.",
    );
  }

  return {
    inputUrl,
    finalUrl: landedUrl,
    business,
    robotsTxt,
    sitemapXml,
    page,
    siteMap: { totalPagesFound, byRole },
    crawlWarnings,
    crawlFailed: false,
  };
}

function emptyByRole(): RawSiteMap["byRole"] {
  return { about: [], contact: [], service: [], blog: [], faq: [], portfolio: [], testimonials: [] };
}

function emptyPage(url: string): PageSnapshot {
  return {
    url,
    role: "home",
    httpStatus: null,
    title: null,
    metaDescription: null,
    canonical: null,
    robotsMeta: null,
    h1: [],
    h2: [],
    h3: [],
    bodyText: "",
    mainText: "",
    footerText: "",
    wordCount: 0,
    paragraphCount: 0,
    internalLinks: [],
    externalLinks: [],
    contactHrefs: [],
    images: [],
    jsonLd: [],
    hasBreadcrumbMarkup: false,
    scriptBytes: 0,
    htmlBytes: 0,
  };
}
