// Unit checks for the pure helpers in extension/lib.js.  node unit.mjs <extensionDir>
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const lib = await import(pathToFileURL(join(process.argv[2], "lib.js")).href);
let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};
const near = (name, got, lo, hi) => {
  const ok = got >= lo && got <= hi;
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${got.toFixed(3)}, expected ${lo}..${hi})`);
};

// EBSCO's address for an article
eq("EBSCO: by DOI", lib.ebscoByDoi("10.1287/mnsc.1100.1251"), "https://openurl.ebsco.com/contentitem/doi:10.1287%2Fmnsc.1100.1251");
eq(
  "EBSCO: by journal, volume and page",
  lib.ebscoByIssue({ issn: "0025-1909", volume: "56", issue: "12", firstPage: "2282", year: 2010, title: "Bargaining Chains" }),
  "https://openurl.ebsco.com/openurl?genre=article&issn=0025-1909&volume=56&issue=12&spage=2282&date=2010&atitle=Bargaining+Chains",
);
eq("EBSCO: no volume or page, no second address", lib.ebscoByIssue({ issn: "0025-1909", volume: "", firstPage: "", title: "x" }), null);
eq("EBSCO: nothing known, no second address", lib.ebscoByIssue({ title: "x" }), null);

// proxy link clean-up
const P = "https://login.ezproxy.uni.edu/login?url=";
eq("proxy: already a prefix", lib.normalizeProxy(P), P);
eq("proxy: bare host", lib.normalizeProxy("login.ezproxy.uni.edu"), P);
eq("proxy: sign-in page", lib.normalizeProxy("https://login.ezproxy.uni.edu/login"), P);
eq("proxy: full proxied link pasted", lib.normalizeProxy(P + "https://www.jstor.org/stable/1?seq=2&url=x"), P);
eq("proxy: OCLC-hosted", lib.normalizeProxy("https://uni.idm.oclc.org/login?url=https://a.b/c"), "https://uni.idm.oclc.org/login?url=");
eq("proxy: qurl kept", lib.normalizeProxy("https://ezproxy.uni.edu/login?qurl=https%3A%2F%2Fa"), "https://ezproxy.uni.edu/login?qurl=");
eq("proxy: OpenAthens redirector", lib.normalizeProxy("https://go.openathens.net/redirector/uni.edu"), "https://go.openathens.net/redirector/uni.edu?url=");
eq("proxy: template kept", lib.normalizeProxy("https://x.edu/go?to={url}&v=1"), "https://x.edu/go?to={url}&v=1");
eq("proxy: blank", lib.normalizeProxy("   "), "");
const T = "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1111/poms.12848";
eq("proxied: EZproxy raw", lib.proxied(P, T), P + T);
eq("proxied: qurl encoded", lib.proxied("https://e.edu/login?qurl=", T), "https://e.edu/login?qurl=" + encodeURIComponent(T));
eq("proxied: OpenAthens encoded", lib.proxied("https://go.openathens.net/redirector/uni.edu?url=", T), "https://go.openathens.net/redirector/uni.edu?url=" + encodeURIComponent(T));
eq("proxied: template", lib.proxied("https://x.edu/go?to={url}&v=1", T), "https://x.edu/go?to=" + encodeURIComponent(T) + "&v=1");

// publishers
eq("publisher: Wiley", lib.publisherPdfUrl("10.1111/poms.12848"), T);
eq("publisher: Nature strips the prefix", lib.publisherPdfUrl("10.1038/s41586-020-2649-2"), "https://www.nature.com/articles/s41586-020-2649-2.pdf");
eq("publisher: IOP", lib.publisherPdfUrl("10.1088/1674-1137/aea108"), "https://iopscience.iop.org/article/10.1088/1674-1137/aea108/pdf");
eq("publisher: T&F short label", lib.publisherOf("10.1080/00207543.2015.1037934").short, "T&F");
eq("publisher: unknown prefix", lib.publisherPdfUrl("10.1016/j.ijpe.2018.01.001"), null);
eq("publisher: prefix match is case-insensitive", lib.publisherOf("10.1002/ABC").name, "Wiley");

// DOI parsing
eq("doi: link", lib.parseDoi("https://doi.org/10.1371/journal.pone.0115253"), "10.1371/journal.pone.0115253");
eq("doi: trailing punctuation", lib.parseDoi("see doi:10.1111/poms.12848)."), "10.1111/poms.12848");
eq("doi: a title is not a DOI", lib.parseDoi("Supply chain resilience in 10 steps"), null);

// what a page's address gives away
eq("page doi: INFORMS full text", lib.doiFromUrl("https://pubsonline.informs.org/doi/full/10.1287/mnsc.2019.3426?af=R"), "10.1287/mnsc.2019.3426");
eq("page doi: PDF open in the viewer", lib.doiFromUrl("https://pubsonline.informs.org/doi/pdf/10.1287/mnsc.2018.3063"), "10.1287/mnsc.2018.3063");
eq("page doi: proxied host", lib.doiFromUrl("https://pubsonline-informs-org.ezproxy.uni.edu/doi/10.1287/opre.2020.2001"), "10.1287/opre.2020.2001");
eq("page doi: trailing view is dropped", lib.doiFromUrl("https://iopscience.iop.org/article/10.1088/1674-1137/aea108/meta"), "10.1088/1674-1137/aea108");
eq("page doi: .pdf is dropped", lib.doiFromUrl("https://link.springer.com/content/pdf/10.1007/s10479-019-03454-4.pdf"), "10.1007/s10479-019-03454-4");
eq("page doi: encoded slash", lib.doiFromUrl("https://doi.org/10.1287%2Fmnsc.2018.3063"), "10.1287/mnsc.2018.3063");
eq("page doi: none", lib.doiFromUrl("https://www.nature.com/articles/s41586-020-2649-2"), null);
eq("page doi: not a web address", lib.doiFromUrl("chrome://extensions"), null);
eq("pdf near: proxied copy of the publisher", lib.pdfNear("10.1287/mnsc.2018.3063", "https://pubsonline-informs-org.ezproxy.uni.edu/doi/10.1287/mnsc.2018.3063"), "https://pubsonline-informs-org.ezproxy.uni.edu/doi/pdf/10.1287/mnsc.2018.3063");
eq("pdf near: the publisher itself is left to the publisher route", lib.pdfNear("10.1287/mnsc.2018.3063", "https://pubsonline.informs.org/doi/10.1287/mnsc.2018.3063"), null);
eq("pdf near: some other site", lib.pdfNear("10.1287/mnsc.2018.3063", "https://scholar.google.com/scholar?q=x"), null);
eq("pdf near: unknown publisher", lib.pdfNear("10.1016/j.ijpe.2017.12.006", "https://www-sciencedirect-com.ezproxy.uni.edu/x"), null);
eq("proxy from page: EZproxy sign-in", lib.proxyFromUrl(P + "https://pubsonline.informs.org/doi/10.1287/x"), P);
eq("proxy from page: qurl form", lib.proxyFromUrl("https://e.edu/login?qurl=https%3A%2F%2Fa.org%2Fb"), "https://e.edu/login?qurl=");
eq("proxy from page: an ordinary login page is not one", lib.proxyFromUrl("https://example.com/login?url=/dashboard"), null);
eq("proxy from page: an article page is not one", lib.proxyFromUrl("https://pubsonline.informs.org/doi/10.1287/x"), null);

// which pages the sign-in check has to be allowed to read
eq("scope: login host and its sibling sites", lib.proxyScope("https://login.ezproxy.uni.edu/login?url="), ["https://*.ezproxy.uni.edu/*"]);
eq("scope: proxy named without login.", lib.proxyScope("https://uni.idm.oclc.org/login?url="), ["https://*.uni.idm.oclc.org/*"]);
eq("scope: an http link may be upgraded by the server", lib.proxyScope("http://libproxy.uni.edu/login?url="), ["https://*.libproxy.uni.edu/*", "http://*.libproxy.uni.edu/*"]);
eq("scope: OpenAthens has no such check", lib.proxyScope("https://go.openathens.net/redirector/uni.edu?url="), null);
eq("scope: not a link", lib.proxyScope("nonsense"), null);

// the paper as its own page describes it, for when Crossref cannot be asked
eq(
  "page paper: Dublin Core tags, as on INFORMS",
  lib.paperFromTags({ doi: "10.1287/mnsc.2018.3063", title: "A Sharp Test of the Portability of Expertise", authors: ["Etan A. Green", "Justin M. Rao"], dates: ["2019-08-01"], journal: "Management Science" }),
  { doi: "10.1287/mnsc.2018.3063", title: "A Sharp Test of the Portability of Expertise", authors: ["Etan A. Green", "Justin M. Rao"], families: ["Green", "Rao"], year: 2019, journal: "Management Science", type: "" },
);
const inverted = lib.paperFromTags({ doi: "doi:10.1016/j.ijpe.2017.12.006", title: " On technical   inefficiency ", authors: ["Färe, Rolf", "Karagiannis, Giannis"], dates: ["2018/03"] });
eq("page paper: 'Family, Given' is turned round", inverted.authors, ["Rolf Färe", "Giannis Karagiannis"]);
eq("page paper: and names the file the same way", lib.citeKey(inverted), "fare2018technical");
eq("page paper: the DOI and title are cleaned up", [inverted.doi, inverted.title], ["10.1016/j.ijpe.2017.12.006", "On technical inefficiency"]);
eq("page paper: no date, no year", lib.paperFromTags({ doi: "10.1287/x", title: "T", authors: [], dates: ["n.d."] }).year, null);
eq("page paper: a page that gives no title describes nothing", lib.paperFromTags({ doi: "10.1287/x", title: "" }), null);
eq("page paper: nor does one without a DOI", lib.paperFromTags({ doi: "", title: "A title" }), null);
eq("page paper: a page that could not be read", lib.paperFromTags({ doi: "10.1287/x" }), null);

// matching
eq("similarity: identical after normalising", lib.titleSimilarity("Supply-Chain Resilience: A Review", "supply chain resilience – a review"), 1);
near("similarity: one-word title inside a long query stays low", lib.titleSimilarity("Supply chain resilience under disruption risk and uncertainty", "Resilience"), 0, 0.5);
near("similarity: dropped subtitle still high", lib.titleSimilarity("Supply chain resilience: definition, review and theoretical foundations", "Supply chain resilience"), 0.55, 0.92);
near("similarity: unrelated", lib.titleSimilarity("Supply chain resilience", "Deep learning for protein folding"), 0, 0.3);
const scored = lib.scoreCandidate({ title: "Supply chain resilience", year: "2015", author: "J. Busby" }, { title: "Supply chain resilience", year: 2015, authors: ["Jerry Busby"] });
eq("score: capped at 1", scored.score, 1);
const bonus = lib.scoreCandidate({ title: "Supply chain resilience review", year: "2015" }, { title: "Supply chain resilience", year: 2016, authors: [] });
near("score: year within one adds the bonus", bonus.score - bonus.titleScore, 0.049, 0.051);

// file names
eq("citekey", lib.citeKey({ authors: ["Benjamin R. Tukamuhabwa"], year: 2015, title: "The supply chain" }), "tukamuhabwa2015supply");
eq("citekey: accents are folded, not dropped", lib.citeKey({ authors: ["Jana Cahlíková"], year: 2020, title: "How Stress Affects Performance" }), "cahlikova2020how");
eq("citekey: umlaut", lib.citeKey({ authors: ["Rolf Färe"], year: 2018, title: "On technical inefficiency" }), "fare2018technical");
eq("similarity: accents do not matter", lib.titleSimilarity("Économie de la résilience", "Economie de la resilience"), 1);
eq("path: no folder", lib.downloadPath({ authors: ["A Smith"], year: 2018, title: "Supply" }, ""), "smith2018supply.pdf");
eq("path: folder adds the year", lib.downloadPath({ authors: ["A Smith"], year: 2018, title: "Supply" }, "Papers"), "Papers/2018/smith2018supply.pdf");
eq("path: cannot climb out of Downloads", lib.downloadPath({ authors: ["A Smith"], year: 2018, title: "Supply" }, "../../etc/./x"), "etc/x/2018/smith2018supply.pdf");
eq("path: no year", lib.downloadPath({ authors: [], year: null, title: "" }, ""), "anonndpaper.pdf");

console.log(failed ? `\n${failed} FAILED` : "\nALL UNIT CHECKS PASSED");
process.exit(failed ? 1 : 0);
