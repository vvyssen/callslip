# Callslip · 取经

<img src="extension/icons/icon128.png" width="84" align="right" alt="Callslip: a call slip">

[中文说明](README.zh-CN.md)

**One-click download of INFORMS articles.** A Chrome extension that saves a paper as a properly named PDF in one click, through your own university library. It was built for INFORMS journals (*Management Science*, *Operations Research*, *M&SOM* and the rest) and works for other papers too.

<p>
  <img src="docs/screenshots/popup-on-page.png" width="270" alt="Opened on an INFORMS article: the paper is recognised">
  <img src="docs/screenshots/popup-page-list.png" width="270" alt="Opened on an issue page: its papers are listed">
  <img src="docs/screenshots/popup-results.png" width="270" alt="Matches for a pasted title">
</p>

## Why this exists

On the INFORMS site, signing in through my university no longer leads to a download. To get a paper I had to leave the article, go to the library's databases, search for the same paper again, and download it there. Callslip makes that trip for you:

- **One click from the article.** Open it on an INFORMS article or issue page and the paper is recognised from the page.
- **It finds your library's proxy.** Type your university's name once and its proxy link is filled in.
- **It downloads from EBSCO directly.** Once you are signed in to your library's EBSCO, the paper's own EBSCO page is opened by its DOI and the PDF your library has there is saved. No searching, and nothing to set up.
- **A title is enough.** When a title is all you have, it is looked up on Crossref and you pick the match.

It only ever uses your own university sign-in. See the [disclaimer](#disclaimer).

**The name.** A call slip is the form you hand in at a library desk to have one item brought up from the stacks: one slip, one item. That is what this does with a DOI. Its Chinese name, 取经, means "fetching the scriptures": in *Journey to the West* they are fetched by presenting a pass to be stamped at every gate on the way, not by going around the gates. The icon is that slip.

## What it does

**On an INFORMS page**

- On an article, click the Callslip button. The paper is recognised from the page; press <kbd>Enter</kbd> and it is saved. Switch **Auto-download** on and the click alone saves it. A page that is not recognised leaves you with the search box.
- On an issue, an Articles in Advance list or search results, the papers on the page are listed. Pick one with <kbd>↑</kbd> <kbd>↓</kbd> and press <kbd>Enter</kbd>.
- It works the same when you are reading INFORMS through your library's proxy.

**Anywhere else**

- Article pages of other publishers are recognised the same way, as long as the page names its DOI.
- Or paste any title or DOI. The paper is looked up on [Crossref](https://www.crossref.org/) and the matches are listed, best first.

**Getting the PDF.** The routes to the published paper are tried at the same time. The first one that answers with a PDF is downloaded and the others are stopped, so a slow or refusing site does not hold up one that works. Open access is the fallback when none of them delivers, because a free copy is often an earlier version of the paper. INFORMS papers are the exception to the race: libraries get them through EBSCO only, so EBSCO is asked first, and nothing is requested from the INFORMS site unless EBSCO has no answer.

| Route | Works when |
| --- | --- |
| This page | the page you are on links to its PDF and you have access there |
| Publisher | you are on campus or on the university VPN, or the article is free |
| Library proxy | you are signed in to your library's EZproxy |
| EBSCO | your library has the paper in EBSCO and you are signed in |
| Open access | [OpenAlex](https://openalex.org/) knows a free copy |

The file lands in Downloads as `<first author><year><first title word>.pdf`, for example `green2019sharp.pdf`. If every route fails, the popup says what each one ran into and offers one click to open the article through your library. The download keeps going if you close the popup, and you can ask for another paper while one is still on its way.

## Install

It is not on the Chrome Web Store yet. To load it from source:

1. Download this repository (Code → Download ZIP, then unzip) or `git clone` it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.

The settings page opens on first install.

## Set up for your library

| Your situation | What to do |
| --- | --- |
| On campus, or on the university VPN | Nothing. |
| Off campus | In settings, type your university's name, pick it, and press **Sign in**. |
| Your library has EBSCO | Sign in to EBSCO once in this browser. There is nothing else to set up. |
| Your library has no EBSCO | Switch EBSCO off in settings. |

Once you have signed in, the **Sign in** button in settings turns into a red **Sign out**, so you can see whether your library session is live and end it when you are done. The first time you press Sign in, Chrome asks whether Callslip may read your library proxy's pages; that is only used for this check, and declining leaves everything else working.

The university search covers about 1,500 libraries that use EZproxy, from the public list at [libproxy-db.org](https://libproxy-db.org/). If yours is not there, either paste any link from your library's website that goes through its proxy (it is trimmed to the part that matters), or open the popup while you are on your library's sign-in page and choose **Use it for downloads**.

## From a terminal

For when a list of DOIs is what you have: `cli/paper-fetch.mjs` asks Callslip for papers from a terminal and files them.

```
paper-fetch fetch 10.1287/mnsc.2018.3063 10.1111/poms.12848 --bib
```

It has no browser, cookies or download routes of its own. For each DOI it opens a page of the extension in the Chrome you use every day, Callslip fetches that paper the way it does for a click, with the sessions that browser is signed in to, and the page tells the command how it went. So there is one sign-in, the one in your browser, and one place where papers are fetched. The command then does what a terminal is for: it skips what is already there, checks that the file is the paper (its title or DOI on the first page), files it as `<outdir>/<year>/<cite key>.pdf` with a small record beside it and a BibTeX entry if asked, and exits with a code a script can act on (0 all there, 1 some failed, 2 a sign-in is needed, 3 Callslip could not be asked).

To set it up:

1. In Callslip's settings, switch on **Command line**. It is off until you do.
2. Put the command on your path, for example `ln -s "$PWD/cli/paper-fetch.mjs" ~/.local/bin/paper-fetch`.
3. Run the set-up line shown under that switch (`paper-fetch setup <extension id>`). `paper-fetch status` then says whether Callslip answers.

It needs Node 18 or later, and uses `pdfinfo` and `pdftotext` (poppler) for the check when they are installed. Chrome has to be the browser Callslip is installed in; if that is not your default Chrome profile, add `"chrome_args": ["--profile-directory=Profile 1"]` to `~/.config/paper-fetch/config.json`. A tab opens for each paper and closes itself when the paper is saved; it stays only when a sign-in is needed, with the button to sign in.

What it does not change: one paper per request, the same routes, and the same 30 papers an hour, counted together with the ones you click for. Only a program on your own computer can ask; a web page cannot.

## About EBSCO

EBSCO is not a subject database. It hosts many databases that libraries subscribe to, each with its own field: Business Source for business and management, Academic Search for general scholarship, and others for psychology, education, nursing and so on. For a business school the first is the one that matters, since it carries the full text of a great many management journals. Which databases and years you get depends on your library's subscription. Callslip uses EBSCO as one more way to reach a PDF when the publisher's site does not give it to you. For INFORMS journals it is the only way a library has: since 2026 INFORMS provides institutional online access through EBSCO alone.

**How Callslip uses it.** EBSCO publishes one address per article, by DOI. It is the door that library link resolvers and EBSCO's own Passport extension come in through. Callslip opens that address in a background tab. If you are signed in and your library has the full text, EBSCO forwards the tab to its PDF viewer. The moment the viewer asks EBSCO for the PDF, Callslip closes the tab and fetches that same address itself, so the file is fetched once. It checks that what arrived is a PDF and saves it from memory under its name, which is how EBSCO's own Download button saves it. A download manager that takes the browser's downloads over cannot take this one, so the paper does not end up as `retrieve.pdf`. It does not search EBSCO, type into its pages or press its buttons.

## What is and isn't covered

**INFORMS journals** all share one site and one address pattern, so all of them work: *Management Science*, *Operations Research*, *Manufacturing & Service Operations Management*, *Marketing Science*, *Information Systems Research*, *Organization Science*, *Mathematics of Operations Research*, *Transportation Science*, *INFORMS Journal on Computing*, *Decision Analysis*, *Strategy Science* and the others at pubsonline.informs.org.

**Other publishers with a direct PDF address:** Wiley, Springer (incl. Palgrave), Taylor & Francis, Sage, Nature, Science, PNAS, ACS, ACM, SIAM, Academy of Management, University of Chicago Press, Royal Society, ASCE and IOP. For the rest (Elsevier, IEEE, Oxford, Cambridge, JSTOR, …) Callslip uses the PDF link on the article page when you open it there, then EBSCO and open access, and otherwise hands you the article page.

**How far it has been tested.** The automated tests run every route against stand-in servers built to look like the real sites, plus live lookups on Crossref and OpenAlex and live downloads of two open-access articles. They cover the command line as well, with its page opened in the test browser; the command itself was run against a separate Chrome on the live network for an open-access paper and for an INFORMS paper without a sign-in, not yet with a signed-in library. The INFORMS site turns automated browsers away, so the popup was tested on a stand-in built from the addresses and tags of a real INFORMS article page, including one that is still loading, and not on the live site. In real use it has run against one university's library, and that includes the EBSCO route: a *Management Science* article was saved through the real EBSCO with that library's sign-in. Reports from other libraries are welcome, whether it worked or not.

**Known limits**

- The EBSCO route relies on three things on EBSCO's side: its per-DOI address, its PDF viewer, and the server the viewer loads the PDF from. If EBSCO changes any of them the route stops working until Callslip is updated; the popup then offers the paper's EBSCO page to open by hand.
- Another extension can rename what Callslip downloads. Chrome asks every extension that listens what a download should be called, and a download manager's extension typically answers. Callslip answers too, for its own downloads only, and Chrome goes by the extension installed last. So on the publisher, proxy and open-access routes a paper can still come out under the server's name if such an extension was installed after Callslip; the EBSCO route is not affected. If a download manager takes one of those downloads over altogether, the route reports "taken over by a download manager" and the file is wherever that program put it.
- Web-VPN portals that rewrite addresses (common at universities in mainland China) cannot be used as the proxy link. On campus or on a full VPN the publisher route works without it.
- Proxy links from the university list are used as listed there; some may be out of date. **Sign in** in settings shows at once whether yours works.
- The direct addresses for publishers other than INFORMS follow each platform's standard pattern; only Nature and IOP were confirmed against the live sites.

## Privacy

Callslip has no server and no analytics. The title or DOI you search goes to Crossref; the DOI of the paper you download goes to OpenAlex; the download itself goes to the publisher, your library proxy or EBSCO, as it would if you clicked the link yourself. When you click its button, it reads the address and article tags of the page you are on, and that stays in your browser. Settings stay in the browser. It uses the sessions you are already signed in to and never sees a password. If you switch the command line on, how each requested download went is told to the `paper-fetch` command on the same computer and goes no further. Details: [PRIVACY.md](PRIVACY.md).

Permissions it asks for: **activeTab** (read the page you click the button on), **downloads** (save the PDF), **storage** (settings), and **scripting on ebsco.com** (see where EBSCO's page has got to), **webRequest on EBSCO's sites** (be told which address EBSCO's viewer asks for the PDF at; requests are only observed, never blocked or changed), and **offscreen** (hold EBSCO's PDF in memory for the moment it takes to save it). Optionally, and only if you allow it when asked: **your library proxy's site**, to show whether you are signed in.

## Disclaimer

- **Your own access only.** Callslip downloads through the university sign-in you complete yourself, in your own browser. It has no account or access of its own and never sees your password.
- **Not a download service.** It does not supply papers, share anyone's access, or download on anyone's behalf. What your library does not give you, Callslip cannot get, apart from a legally open-access copy.
- **Do not bulk download.** Publisher licences forbid systematic downloading, and a library can have its access suspended over it. Callslip saves one paper per request and is built to stay that way (see [What it will not do](#what-it-will-not-do)). Do not use it, or its command line, to harvest issues or journals.
- You are responsible for following your library's and the publishers' terms of use. Callslip is an independent project, not affiliated with INFORMS, EBSCO, Crossref, OpenAlex, or any publisher or library.

## What it will not do

These are properties of the code, not requests to the user.

- **One request, one paper.** There is no queue, no "download all", no schedule, and nothing runs unless you press the button, or, once you have switched the command line on, the `paper-fetch` command on your own computer asks for a paper. Several papers can be on their way at once, but each was asked for by itself; the same paper is never fetched twice at the same time, and auto-download never fetches a paper it has already saved since the browser was opened.
- **30 papers an hour at most**, counting the ones still on their way. After that it says when the next one is possible. Nobody reading papers one at a time comes near this; a script would, and the command line counts towards the same 30.
- **No robot on anyone's pages.** It opens addresses that publishers and EBSCO publish for exactly this purpose and saves the PDF they send your browser. It does not fill in forms or press buttons on their sites.
- **For an INFORMS paper it asks the INFORMS site for nothing** beyond the page you are already reading, as long as EBSCO has the paper.
- **No way around a gate.** At a sign-in page, a paywall or an "are you human" check it stops and hands you the page.
- **No shadow libraries.** The only free copies it looks for are the legally open ones OpenAlex lists.

## Development

```
node tests/unit.mjs extension      # matching, naming, page and proxy-link handling
node tests/e2e.mjs                 # drives the real extension, and the command line, in headless Chrome
node tests/e2e.mjs --shots docs/screenshots
scripts/package.sh                 # dist/callslip-<version>.zip
node scripts/icons.mjs              # re-render the PNG icons from icons/icon.svg
```

The end-to-end test needs Chrome, `openssl` and a network connection. It uses its own throwaway browser profile.

```
extension/
  background.js   search, the download routes, download progress
  lib.js          Crossref/OpenAlex lookups, title matching, publisher table, file names
  popup.*         the popup, including reading the page it is opened on
  options.*       the settings page
  bridge.*        the page the paper-fetch command opens to ask for a paper
  offscreen.*     holds EBSCO's PDF in memory while it is saved
  theme.css       colours and shared controls (light and dark)
cli/              paper-fetch, the command for a terminal
tests/            unit and end-to-end tests, stand-in publisher and library sites, a stand-in download manager
```

No build step, no dependencies.

## License

[MIT](LICENSE)
