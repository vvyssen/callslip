const STOPWORDS = new Set([
  "a", "an", "the", "of", "for", "on", "in", "to", "with", "and", "or",
  "under", "when", "from", "by", "at", "as", "is", "are", "its", "their",
]);

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeTitle(value) {
  return (value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // accents off: "Cahlíková" -> "Cahlikova"
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/[“”‘’]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function tokens(value) {
  return normalizeTitle(value)
    .split(" ")
    .filter((word) => word && !STOPWORDS.has(word));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function titleSimilarity(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const edit = 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return Math.max(0, edit);
  let shared = 0;
  for (const word of ta) if (tb.has(word)) shared += 1;
  const jaccard = shared / (ta.size + tb.size - shared);
  // One title containing the other usually means a dropped subtitle. Only trust
  // that when the shorter one is a real share of the longer one; otherwise a
  // one-word title such as "Resilience" would score 0.9 against any query that
  // happens to mention it, which is enough to trigger auto-download.
  let containment = 0;
  if (na.includes(nb) || nb.includes(na)) {
    const share = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    containment = 0.9 * Math.min(1, share / 0.5);
  }
  return Math.min(1, Math.max(edit * 0.85, jaccard * 0.95, containment));
}

function lastName(value) {
  const parts = normalizeTitle(value).split(" ").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

export function scoreCandidate(query, candidate) {
  const titleScore = titleSimilarity(query.title, candidate.title);
  let score = titleScore;
  if (query.year && candidate.year) {
    const delta = Math.abs(Number(query.year) - Number(candidate.year));
    if (delta <= 1) score += 0.05;
  }
  if (query.author) {
    const wanted = lastName(query.author);
    const names = (candidate.authors || []).map(lastName);
    if (wanted && names.includes(wanted)) score += 0.05;
  }
  return { score: Math.min(1, score), titleScore };
}

function candidateYear(item) {
  for (const key of ["published-print", "published-online", "issued"]) {
    const part = item[key]?.["date-parts"]?.[0]?.[0];
    if (part) return Number(part);
  }
  return null;
}

// Crossref titles can carry inline markup (<i>, <sub>) and a few entities.
function plainText(value) {
  return (value || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function toCandidate(item) {
  const people = item.author || [];
  return {
    doi: item.DOI,
    title: plainText((item.title || [""])[0]),
    authors: people
      .map((entry) => [entry.given, entry.family].filter(Boolean).join(" "))
      .filter(Boolean),
    families: people.map((entry) => entry.family || entry.name).filter(Boolean),
    year: candidateYear(item),
    journal: plainText((item["container-title"] || [""])[0]),
    type: item.type || "",
    // Where it was printed: a second way to name the article to a library.
    issn: (item.ISSN || [])[0] || "",
    volume: item.volume || "",
    issue: item.issue || "",
    firstPage: (item.page || "").split("-")[0].trim(),
    pages: item.page || "",
  };
}

// Returns parsed JSON, or null for 404. Retries only what can succeed on retry.
// No key is sent: this is Crossref's free public pool (one request a second
// per IP at the time of writing), and a search is a single request.
//
// A server that takes the request and then says nothing would otherwise be
// waited on for good, with the popup stuck on "Searching". So each attempt gets
// `wait` to answer, and all of them together no longer than `budget`.
//
// Looking a DOI up takes Crossref about a second, so an attempt that has heard
// nothing after a few is given up and made again. A search by title is another
// matter: on a busy day it can take Crossref ten seconds and more, and asking
// again would only start it over. It gets one long wait instead (SEARCH_WAIT),
// kept under the 30 seconds after which Chrome shuts down a background worker
// that is still waiting for an answer.
const LOOKUP_WAIT = 8000;
const SEARCH_WAIT = 25000;

async function crossrefGet(url, budget = 15000, wait = LOOKUP_WAIT) {
  const deadline = Date.now() + budget;
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) {
      const pause = 1200 * attempt;
      if (deadline - Date.now() <= pause) break;
      await sleep(pause);
    }
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(Math.max(1, Math.min(wait, deadline - Date.now()))),
      });
    } catch (error) {
      lastError = new Error(
        error?.name === "TimeoutError"
          ? "Crossref is not answering. Try again in a moment."
          : "Can't reach Crossref. Check your connection.",
      );
      continue;
    }
    if (response.status === 404) return null;
    if (response.ok) return response.json();
    lastError = new Error(
      response.status === 429
        ? "Crossref is rate-limiting requests. Try again in a moment."
        : `Crossref returned HTTP ${response.status}.`,
    );
    if (response.status < 500 && response.status !== 429) break;
  }
  throw lastError;
}

async function crossrefWorks(params, rows) {
  const url = new URL("https://api.crossref.org/works");
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set("rows", String(rows));
  url.searchParams.set(
    "select",
    "DOI,title,author,issued,published-print,published-online,container-title,type,ISSN,volume,issue,page",
  );
  const payload = await crossrefGet(url, SEARCH_WAIT, SEARCH_WAIT);
  return (payload?.message?.items || [])
    .map(toCandidate)
    .filter((candidate) => candidate.doi && candidate.title);
}

// Crossref's title field is asked first. Its whole-reference search ranks a
// short title ("Bargaining Chains") below longer titles that merely contain
// those words, so the paper itself can be missing from the first page while a
// working-paper version of it comes out on top. The whole-reference search is
// kept for when the title field finds nothing close, which is what happens
// when something other than a title was pasted.
export async function crossrefSearch({ title, author, year, rows = 10 }) {
  const byTitle = await crossrefWorks(
    { "query.title": title, ...(author ? { "query.author": author } : {}) },
    rows,
  );
  if (byTitle.some((candidate) => titleSimilarity(title, candidate.title) >= 0.5)) return byTitle;
  const reference = [title, author, year].filter(Boolean).join(" ");
  const byReference = await crossrefWorks({ "query.bibliographic": reference }, rows * 2);
  const seen = new Set(byTitle.map((candidate) => candidate.doi.toLowerCase()));
  return [...byTitle, ...byReference.filter((candidate) => !seen.has(candidate.doi.toLowerCase()))];
}

export async function crossrefByDoi(doi, budget) {
  const payload = await crossrefGet(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, budget);
  const candidate = payload?.message ? toCandidate(payload.message) : null;
  return candidate && candidate.doi && candidate.title ? candidate : null;
}

// The paper as its own page describes it, from the tags scholarly sites
// publish for search engines (citation_*, Dublin Core). Used when Crossref
// cannot be asked: the page has already named the paper. Null without a DOI
// and a title. `tags` is what scanPage() in the popup collects.
export function paperFromTags(tags) {
  const doi = parseDoi(tags?.doi || "");
  const title = plainText(tags?.title || "");
  if (!doi || !title) return null;
  // "Green, Etan A." and "Etan A. Green" both occur; the family name goes last.
  const authors = (tags.authors || [])
    .map((name) => {
      const [family, given] = plainText(name).split(/\s*,\s*/);
      return given ? `${given} ${family}` : family;
    })
    .filter(Boolean);
  const year = (tags.dates || [])
    .map((date) => String(date).match(/\b(1[89]|20)\d\d\b/))
    .find(Boolean);
  return {
    doi,
    title,
    authors,
    families: authors.map((name) => name.split(" ").pop()),
    year: year ? Number(year[0]) : null,
    journal: plainText(tags.journal || ""),
    type: "",
  };
}

// A DOI or a DOI link pasted in place of a title.
export function parseDoi(value) {
  const match = (value || "").trim().match(/10\.\d{4,9}\/[^\s"'<>]+/i);
  return match ? match[0].replace(/[.,;:)\]]+$/, "") : null;
}

// The DOI in an article page's address, such as /doi/full/10.1287/mnsc.2019.3426
// or /content/pdf/10.1007/s10479-019-03454-4.pdf. Null when there is none.
export function doiFromUrl(value) {
  let path;
  try {
    path = decodeURIComponent(new URL(value).pathname);
  } catch {
    return null;
  }
  const match = path.match(/10\.\d{4,9}\/[^\s"'<>]+/);
  if (!match) return null;
  return match[0]
    .replace(/\/(pdf|epdf|full|abs|abstract|meta|html)$/i, "") // a view of the article, not part of the DOI
    .replace(/\.pdf$/i, "")
    .replace(/[.,;:)\]]+$/, "");
}

// Publishers whose PDF address follows from the DOI alone. `prefixes` are DOI
// prefixes; most of these sites run the same platform and share /doi/pdf/<doi>.
const atypon = (host) => (doi) => `https://${host}/doi/pdf/${doi}`;
const PUBLISHERS = [
  {
    name: "Wiley",
    prefixes: ["10.1111/", "10.1002/"],
    pdf: (doi) => `https://onlinelibrary.wiley.com/doi/pdfdirect/${doi}`,
  },
  {
    name: "INFORMS",
    prefixes: ["10.1287/"],
    pdf: atypon("pubsonline.informs.org"),
    // Since 1 January 2026 libraries get INFORMS journals only through EBSCO's
    // Business Source databases; its own site no longer serves institutions.
    // So EBSCO is asked first and alone, and INFORMS's site only if EBSCO has
    // no answer.
    ebscoFirst: true,
  },
  { name: "Sage", prefixes: ["10.1177/"], pdf: atypon("journals.sagepub.com") },
  {
    name: "Springer",
    prefixes: ["10.1007/", "10.1057/"],
    pdf: (doi) => `https://link.springer.com/content/pdf/${doi}.pdf`,
  },
  {
    name: "Taylor & Francis",
    short: "T&F",
    prefixes: ["10.1080/"],
    pdf: atypon("www.tandfonline.com"),
  },
  {
    name: "Nature",
    prefixes: ["10.1038/"],
    pdf: (doi) => `https://www.nature.com/articles/${doi.slice(doi.indexOf("/") + 1)}.pdf`,
  },
  { name: "Science", prefixes: ["10.1126/"], pdf: atypon("www.science.org") },
  { name: "PNAS", prefixes: ["10.1073/"], pdf: atypon("www.pnas.org") },
  { name: "ACS", prefixes: ["10.1021/"], pdf: atypon("pubs.acs.org") },
  { name: "ACM", prefixes: ["10.1145/"], pdf: atypon("dl.acm.org") },
  { name: "SIAM", prefixes: ["10.1137/"], pdf: atypon("epubs.siam.org") },
  { name: "Academy of Management", short: "AOM", prefixes: ["10.5465/"], pdf: atypon("journals.aom.org") },
  { name: "Chicago", prefixes: ["10.1086/"], pdf: atypon("www.journals.uchicago.edu") },
  { name: "Royal Society", prefixes: ["10.1098/"], pdf: atypon("royalsocietypublishing.org") },
  { name: "ASCE", prefixes: ["10.1061/"], pdf: atypon("ascelibrary.org") },
  {
    name: "IOP",
    prefixes: ["10.1088/"],
    pdf: (doi) => `https://iopscience.iop.org/article/${doi}/pdf`,
  },
];

// The publishers we know a direct PDF address for; null for everything else.
export function publisherOf(doi) {
  const value = (doi || "").toLowerCase();
  return PUBLISHERS.find((entry) => entry.prefixes.some((prefix) => value.startsWith(prefix))) || null;
}

export function publisherPdfUrl(doi) {
  const publisher = publisherOf(doi);
  return publisher ? publisher.pdf(doi) : null;
}

// EBSCO's public address for an article ("OpenURL Connection"): the door that
// library link resolvers and EBSCO's own Passport extension come in through.
// Opened where you are signed in to EBSCO, it forwards to the article in your
// library's EBSCO databases. No customer code is needed.
const EBSCO_DOOR = "https://openurl.ebsco.com/";

export function ebscoByDoi(doi) {
  return `${EBSCO_DOOR}contentitem/doi:${encodeURIComponent(doi)}`;
}

// The same article named the way a library catalogue would: journal, volume and
// first page. For the records EBSCO holds without a DOI. Null when Crossref did
// not say where the article was printed.
export function ebscoByIssue(candidate) {
  const { issn, volume, firstPage } = candidate || {};
  if (!issn || !volume || !firstPage) return null;
  const url = new URL(`${EBSCO_DOOR}openurl`);
  const fields = {
    genre: "article",
    issn,
    volume,
    issue: candidate.issue,
    spage: firstPage,
    date: candidate.year,
    atitle: candidate.title,
  };
  for (const [name, value] of Object.entries(fields)) {
    if (value) url.searchParams.set(name, String(value));
  }
  return url.href;
}

// The publisher's PDF address as seen from the page you are on, when that page
// is the publisher's site read through a library proxy. Such proxies rewrite
// pubsonline.informs.org into pubsonline-informs-org.<proxy host>, and the
// session you are signed in to lives on that host. Null when the page is not
// a proxied copy of this DOI's publisher.
export function pdfNear(doi, pageUrl) {
  const direct = publisherPdfUrl(doi);
  if (!direct) return null;
  try {
    const page = new URL(pageUrl);
    const pdf = new URL(direct);
    if (!page.hostname.startsWith(`${pdf.hostname.replaceAll(".", "-")}.`)) return null;
    pdf.protocol = page.protocol;
    pdf.host = page.host;
    return pdf.href;
  } catch {
    return null;
  }
}

// ---- library proxy ----
//
// A library proxy is reached through a sign-in link that takes the address you
// want as its last parameter. EZproxy (the common one, also when hosted at
// idm.oclc.org) takes it as-is after "url="; "qurl=" and the OpenAthens
// redirector want it percent-encoded. "{url}" marks the spot in anything else.

// Turns whatever was pasted into the settings field into such a link: a bare
// host, the sign-in page, or a full proxied link copied from the library site.
export function normalizeProxy(value) {
  let text = (value || "").trim();
  if (!text) return "";
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  if (text.includes("{url}")) return text;
  const upToParameter = text.match(/^.*?[?&]q?url=/i);
  if (upToParameter) return upToParameter[0];
  let url;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path || "/login"}?url=`;
}

// The proxy link of the library whose sign-in page this is, or null. EZproxy
// sign-in pages look like <host>/login?url=<the address you wanted>.
export function proxyFromUrl(value) {
  try {
    const url = new URL(value);
    const target = url.searchParams.get("url") || url.searchParams.get("qurl") || "";
    if (!/\/login\/?$/.test(url.pathname) || !/^https?:\/\//i.test(target)) return null;
    return normalizeProxy(value);
  } catch {
    return null;
  }
}

export function proxied(proxy, target) {
  if (proxy.includes("{url}")) return proxy.replace("{url}", encodeURIComponent(target));
  const encoded = /[?&]qurl=$/i.test(proxy) || /\/\/go\.openathens\.net\//i.test(proxy);
  return proxy + (encoded ? encodeURIComponent(target) : target);
}

// The proxy's own name: its sign-in host without the "login." in front. The
// sites it proxies appear as <site>.<this name>.
function proxyName(proxy) {
  try {
    const url = new URL(proxy.replace("{url}", ""));
    if (!/^https?:$/.test(url.protocol) || url.hostname === "go.openathens.net") return null;
    return { url, name: url.hostname.replace(/^login\./, "") };
  } catch {
    return null;
  }
}

// Host patterns covering the proxy's sign-in page and the sites behind it;
// what the extension must be allowed to read to tell whether you are signed
// in. Null for links this cannot be worked out for.
export function proxyScope(proxy) {
  const found = proxyName(proxy);
  if (!found) return null;
  const patterns = [`https://*.${found.name}/*`];
  if (found.url.protocol === "http:") patterns.push(`http://*.${found.name}/*`);
  return patterns;
}

// Sites most libraries proxy, used only to see whether a session exists.
const SESSION_PROBES = [
  "https://onlinelibrary.wiley.com/",
  "https://pubsonline.informs.org/",
  "https://www.jstor.org/",
];

// Whether the browser holds a live session with the library proxy: "in" or
// "out". Needs the permission from proxyScope().
//
// Only things a session alone produces count as "in". The absence of a
// password box does not: libraries with single sign-on answer a signed-out
// visitor with a bare page that forwards to the university's sign-in.
export async function proxySession(proxy) {
  const found = proxyName(proxy);
  if (!found) return "out";
  const { url: login, name } = found;
  const land = async (address) => {
    try {
      const response = await fetch(address, {
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      response.body?.cancel();
      return new URL(response.url);
    } catch {
      return null; // forwarded to a site we may not read (the university's sign-in), or too slow
    }
  };
  const inside = (host) => host === name || host.endsWith(`.${name}`);

  // 1. EZproxy sends someone who is already signed in from /login to /menu.
  const menu = await land(`${login.origin}/login`);
  if (menu && inside(menu.hostname) && /^\/menu\b/.test(menu.pathname)) return "in";

  // 2. Asked for a site it proxies, it hands a signed-in visitor on to the
  //    proxied copy (<site>.<name>); anyone else stays at the sign-in.
  const landings = await Promise.all(SESSION_PROBES.map((target) => land(proxied(proxy, target))));
  const handedOn = landings.some(
    (at) => at && inside(at.hostname) && at.hostname !== name && !at.hostname.startsWith("login."),
  );
  return handedOn ? "in" : "out";
}

export function citeKey(candidate) {
  const family = lastName((candidate.authors || [])[0] || "anon") || "anon";
  const year = String(candidate.year || "nd");
  const word = tokens(candidate.title)[0] || "paper";
  return `${family}${year}${word}`.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

// Path relative to the browser's Downloads folder.
export function downloadPath(candidate, subfolder) {
  const year = String(candidate.year || "nd");
  const key = citeKey(candidate) || "paper";
  const base = (subfolder || "")
    .split(/[\\/]+/)
    .map((part) => part.replace(/[:*?"<>|]+/g, "_").trim())
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
  if (!base) return `${key}.pdf`;
  return `${base}/${year}/${key}.pdf`;
}

// Open-access copies of a DOI, from OpenAlex: direct PDF links, best first, and
// the open-access article page for when no location has a direct link. OpenAlex
// often lists only the page for its "best" location while a repository further
// down the list has the file. `unreachable` is set when OpenAlex could not be
// asked at all, which is not the same as there being no free copy.
export async function openAccess(doi) {
  const address =
    `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}` +
    "?select=open_access,best_oa_location,locations";
  let work = null;
  let unreachable = false;
  for (let attempt = 0; attempt < 3 && !work; attempt += 1) {
    if (attempt) await sleep(1200 * attempt);
    unreachable = true;
    try {
      const response = await fetch(address, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) work = await response.json();
      // Shared addresses run into its rate limit (429) quite often; a moment
      // later the same request goes through. A 404 means it has no such work.
      else if (response.status !== 429 && response.status < 500) unreachable = false;
      if (!unreachable) break;
    } catch {}
  }
  if (!work) return { pdfs: [], page: null, unreachable };
  const locations = [work.best_oa_location, ...(work.locations || [])].filter(
    (location) => location && location.is_oa !== false,
  );
  const pdfs = [...new Set(locations.map((location) => location.pdf_url).filter(Boolean))];
  const page =
    work.open_access?.oa_url ||
    locations.map((location) => location.landing_page_url).find(Boolean) ||
    null;
  return { pdfs, page: pdfs.includes(page) ? null : page, unreachable: false };
}
