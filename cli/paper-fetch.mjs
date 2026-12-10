#!/usr/bin/env node
// paper-fetch: save papers by DOI from a terminal, through Callslip in your own
// Chrome.
//
//   paper-fetch setup <extension id>      once; the id is shown in Callslip's settings
//   paper-fetch fetch <doi>... [--outdir DIR] [--force] [--bib] [--no-oa]
//   paper-fetch status
//
// This command has no browser, no cookies and no download routes of its own.
// For each DOI it opens Callslip's command-line page in the Chrome you use
// every day (extension/bridge.js) and waits to be told how it went. Callslip
// fetches the paper the way it does for a click, with the sessions that
// browser is signed in to. What is done here is the part a terminal is for:
// skipping what is already there, checking that the file is the paper, filing
// it under <outdir>/<year>/<cite key>.pdf with a record next to it, and an exit
// code a script can act on:
//
//   0  every paper is there        2  a sign-in is needed (sign in in Chrome, run again)
//   1  some could not be fetched   3  Callslip could not be asked (not installed, or switched off)
//
// One line of JSON per paper goes to standard output; everything else to
// standard error. Needs Node 18 or later; pdfinfo and pdftotext (poppler) are
// used to check the file when they are installed. No other dependencies.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { citeKey, crossrefByDoi, normalizeTitle, parseDoi, sleep } from "../extension/lib.js";

const CONFIG_PATH = process.env.PAPER_FETCH_CONFIG || join(homedir(), ".config", "paper-fetch", "config.json");
const DEFAULTS = {
  outdir: join(homedir(), "Papers"),
  chrome: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  chrome_args: [], // e.g. ["--profile-directory=Profile 1"] when Callslip is in another Chrome profile
  delay: 2.5, // seconds between papers
  extension_id: "",
};

// Callslip could not be asked at all: nothing about the paper is known.
export class Unreachable extends Error {}

const log = (text) => process.stderr.write(`[paper-fetch] ${text}\n`);

export function loadConfig(path = CONFIG_PATH) {
  let stored = {};
  try {
    stored = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  return { ...DEFAULTS, ...stored };
}

function saveConfig(patch, path = CONFIG_PATH) {
  let stored = {};
  try {
    stored = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...stored, ...patch }, null, 2) + "\n");
}

// ------------------------------------------------------------- the browser

// Hands an address to Chrome. A second launch of Chrome passes its arguments
// to the one already running and exits, so this opens a tab there; when Chrome
// is not running it starts. On a Mac it is launched in the background so the
// terminal keeps the keyboard.
export function openInChrome(url, config) {
  const args = [...(config.chrome_args || []), url];
  const app = config.chrome.match(/^(.*?\.app)\//)?.[1];
  const child =
    process.platform === "darwin" && app
      ? spawn("open", ["-n", "-g", "-a", app, "--args", ...args], { stdio: "ignore", detached: true })
      : spawn(config.chrome, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

// Opens Callslip's command-line page with `params` and resolves with what it
// reports: { event: "refused" | "pong" | "done", ... }. The page talks to a
// listener on this computer that lives for this one request and only answers
// the extension, and only for the token it was opened with.
export async function ask(config, params, { open = openInChrome, startWait = 20000, doneWait = 330000 } = {}) {
  if (!/^[a-p]{32}$/.test(config.extension_id || "")) {
    throw new Unreachable("paper-fetch does not know which extension to ask. Open Callslip's settings, switch on “Command line” and run the set-up command shown there.");
  }
  const origin = `chrome-extension://${config.extension_id}`;
  const token = randomBytes(16).toString("hex");
  let heard = () => {};
  const server = http.createServer((req, res) => {
    if (req.headers.origin !== origin) {
      res.writeHead(403);
      return void res.end();
    }
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Allow-Private-Network": "true",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return void res.end();
    }
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      let message = null;
      try {
        message = JSON.parse(body);
      } catch {}
      const ok = req.method === "POST" && message?.token === token;
      res.writeHead(ok ? 200 : 403, { ...cors, "Content-Type": "application/json" });
      res.end(ok ? '{"ok":true}' : "{}");
      if (ok) heard(message);
    });
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  // The next thing the page says, or null when it has said nothing in time.
  const next = (wait) =>
    new Promise((done) => {
      const timer = setTimeout(() => done(null), wait);
      heard = (message) => {
        clearTimeout(timer);
        done(message);
      };
    });
  try {
    const query = new URLSearchParams({ ...params, port: String(server.address().port), token });
    const first = next(startWait);
    await open(`${origin}/bridge.html?${query}`, config);
    let message = await first;
    if (!message) {
      throw new Unreachable(
        "Callslip did not answer. Is Chrome able to open, is the extension installed in the profile it opens, and is its id still " +
          `${config.extension_id}? (It is shown in Callslip's settings, under “Command line”.)`,
      );
    }
    if (message.event === "started") {
      message = await next(doneWait);
      if (!message) throw new Error("Callslip started on the paper and was not heard from again (was its tab closed?)");
    }
    return message;
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
}

// ----------------------------------------------------------------- the file

function hasTool(name) {
  return spawnSync(name, ["-v"], { stdio: "ignore" }).error === undefined;
}

// Whether the file is a PDF and, when poppler is installed, whether it is this
// paper: two words of the title on its first page, or its DOI.
export function verifyPdf(path, meta) {
  const size = statSync(path).size;
  const head = readFileSync(path).subarray(0, 1024).toString("latin1");
  if (!head.includes("%PDF") || size < 10000) return { ok: false, pages: 0, how: "not a PDF" };
  if (!hasTool("pdfinfo") || !hasTool("pdftotext")) return { ok: true, pages: null, how: "header only (poppler is not installed)" };
  const info = spawnSync("pdfinfo", [path], { encoding: "utf8" }).stdout || "";
  const pages = Number(info.match(/Pages:\s+(\d+)/)?.[1] || 0);
  const text = spawnSync("pdftotext", ["-f", "1", "-l", "1", path, "-"], { encoding: "utf8" }).stdout || "";
  const first = normalizeTitle(text);
  const words = normalizeTitle(meta.title || "").split(" ").filter((word) => word.length > 3).slice(0, 6);
  const hits = words.filter((word) => first.includes(word)).length;
  const titleOk = words.length > 0 && hits >= Math.min(2, words.length);
  const doiOk = text.toLowerCase().includes(meta.doi.toLowerCase());
  return { ok: pages > 0 && (titleOk || doiOk), pages, how: titleOk ? "title on first page" : doiOk ? "DOI on first page" : "first page does not name the paper" };
}

function move(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch {
    copyFileSync(from, to); // another disk
    unlinkSync(from);
  }
}

function bibEntry(meta, key) {
  const title = (meta.title || "").replace(/[{}]/g, "\\$&");
  return (
    `@article{${key},\n` +
    `  author  = {${(meta.authors || []).join(" and ")}},\n` +
    `  title   = {{${title}}},\n` +
    `  journal = {${meta.journal || ""}},\n` +
    `  volume  = {${meta.volume || ""}},\n` +
    `  number  = {${meta.issue || ""}},\n` +
    `  pages   = {${meta.pages || ""}},\n` +
    `  year    = {${meta.year || ""}},\n` +
    `  doi     = {${meta.doi}}\n` +
    `}\n`
  );
}

// ---------------------------------------------------------------- one paper

// Result: { doi, status: "ok" | "exists" | "failed" | "unverified", ... }.
// `login` is set when a sign-in is what stood in the way, `limit` when
// Callslip's hourly limit did. Throws Unreachable when Callslip cannot be asked.
export async function fetchOne(doi, config, { outdir = config.outdir, force = false, bib = false, oa = true, open, note = () => {} } = {}) {
  // Who wrote it and when: for the file's name and place, and to check it.
  let meta = await crossrefByDoi(doi).catch(() => null);
  const placeFor = (paper) => join(resolve(outdir), String(paper.year || "nd"), `${citeKey(paper)}.pdf`);
  if (meta && existsSync(placeFor(meta)) && !force) {
    return { doi, status: "exists", path: placeFor(meta), source: "local" };
  }

  note("asking Callslip");
  const answer = await ask(config, { doi, ...(oa ? {} : { oa: "0" }) }, { open });
  if (answer.event === "refused") {
    throw new Unreachable("Callslip is not taking requests from the command line. Open its settings and switch on “Command line”.");
  }
  if (answer.status === "refused") {
    return { doi, status: "failed", reasons: [answer.reason], ...(/limit/i.test(answer.reason || "") ? { limit: true } : {}) };
  }
  const failed = (answer.steps || []).filter((step) => step.state === "failed");
  if (answer.status !== "done" || !answer.file) {
    return {
      doi,
      status: "failed",
      reasons: failed.length ? failed.map((step) => `${step.label}: ${step.detail}`) : ["Callslip could not download it"],
      ...(failed.some((step) => step.detail === "sign-in required") ? { login: true } : {}),
    };
  }

  // Crossref could not be asked from here: go by what Callslip found out.
  if (!meta) meta = answer.candidate?.authors?.length ? { ...answer.candidate, doi } : null;
  const paper = meta || { doi, title: "", authors: [], year: null };
  const checked = verifyPdf(answer.file, paper);
  if (!checked.ok) {
    const aside = join(resolve(outdir), ".unverified", basename(answer.file));
    move(answer.file, aside);
    return { doi, status: "unverified", path: aside, pages: checked.pages, why: checked.how, source: answer.provider };
  }
  // Without a record of the paper the file keeps the name Callslip gave it.
  const final = meta ? placeFor(meta) : join(resolve(outdir), "nd", basename(answer.file));
  move(answer.file, final);
  const sidecar = final.replace(/\.pdf$/, ".json");
  writeFileSync(
    sidecar,
    JSON.stringify(
      { ...paper, source: answer.provider, fetched: new Date().toISOString(), pdf_pages: checked.pages, checked: checked.how, sha256: createHash("sha256").update(readFileSync(final)).digest("hex") },
      null,
      2,
    ) + "\n",
  );
  const result = { doi, status: "ok", path: final, source: answer.provider, pages: checked.pages, sidecar };
  if (bib) {
    result.bib = final.replace(/\.pdf$/, ".bib");
    writeFileSync(result.bib, bibEntry(paper, basename(final, ".pdf")));
  }
  return result;
}

// ----------------------------------------------------------------- commands

async function cmdFetch(args, config) {
  const options = { outdir: config.outdir, force: false, bib: false, oa: true };
  const dois = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--outdir") options.outdir = args[(index += 1)];
    else if (arg === "--force") options.force = true;
    else if (arg === "--bib") options.bib = true;
    else if (arg === "--no-oa") options.oa = false;
    else if (arg === "--keep" || arg === "--close") continue; // from when this command ran a browser of its own
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else dois.push(arg);
  }
  if (!dois.length || !options.outdir) throw new Error("usage: paper-fetch fetch <doi>... [--outdir DIR] [--force] [--bib] [--no-oa]");

  const results = [];
  let code = 0;
  for (const [index, raw] of dois.entries()) {
    const doi = parseDoi(raw);
    let result;
    if (!doi) {
      result = { doi: raw, status: "failed", reasons: ["not a DOI"] };
    } else {
      try {
        result = await fetchOne(doi, config, { ...options, note: (text) => log(`${doi}: ${text}`) });
      } catch (error) {
        if (error instanceof Unreachable) {
          log(error.message);
          return 3;
        }
        result = { doi, status: "failed", reasons: [error.message] };
      }
    }
    results.push(result);
    process.stdout.write(JSON.stringify(result) + "\n");
    // A sign-in, or the hourly limit, would stop every paper after this one too.
    if (result.login) {
      log("A sign-in is needed. Sign in in Chrome (the tab Callslip left open shows where), then run this again.");
      code = 2;
      break;
    }
    if (result.limit) break;
    if (index < dois.length - 1 && result.status !== "exists" && config.delay) await sleep(Number(config.delay) * 1000);
  }
  if (code) return code;
  return results.length === dois.length && results.every((result) => ["ok", "exists"].includes(result.status)) ? 0 : 1;
}

async function status(config) {
  const answer = await ask(config, { ping: "1" });
  if (answer.event === "refused") return { extension: "installed", command_line: "off" };
  return {
    extension: "installed",
    version: answer.version,
    command_line: "on",
    ebsco: answer.ebsco ? (answer.ebscoSeen ? "on, signed in at least once" : "on, not used yet") : "off",
    library_proxy: answer.proxy ? "set" : "not set",
  };
}

async function cmdStatus(args, config) {
  try {
    const state = await status(config);
    process.stdout.write(JSON.stringify(state, null, 2) + "\n");
    if (state.command_line === "off") {
      log("Callslip is installed, but “Command line” is switched off in its settings.");
      return 3;
    }
    return 0;
  } catch (error) {
    if (!(error instanceof Unreachable)) throw error;
    log(error.message);
    return 3;
  }
}

async function cmdSetup(args, config) {
  const id = (args[0] || "").trim();
  if (!/^[a-p]{32}$/.test(id)) throw new Error("usage: paper-fetch setup <extension id>   (32 letters, shown in Callslip's settings under “Command line”)");
  saveConfig({ extension_id: id });
  log(`saved to ${CONFIG_PATH}`);
  return cmdStatus([], { ...config, extension_id: id });
}

const GONE = "is not needed any more: paper-fetch now works through Callslip in your own Chrome, so there is no separate browser to sign in to, start or close. Sign in to your library or EBSCO in Chrome as you normally do.";

const COMMANDS = {
  fetch: cmdFetch,
  status: cmdStatus,
  setup: cmdSetup,
  config: async (args, config) => (process.stdout.write(JSON.stringify(config, null, 2) + "\n"), 0),
  ...Object.fromEntries(["login", "save", "start", "close"].map((name) => [name, async () => (log(`“${name}” ${GONE}`), 0)])),
};

async function main(argv) {
  const [name, ...args] = argv;
  const command = COMMANDS[name];
  if (!command) {
    process.stderr.write("usage: paper-fetch {fetch,status,setup,config} ...\n  paper-fetch fetch <doi>... [--outdir DIR] [--force] [--bib] [--no-oa]\n  paper-fetch setup <extension id>\n");
    return name === "-h" || name === "--help" ? 0 : 1;
  }
  try {
    return await command(args, loadConfig());
  } catch (error) {
    log(`error: ${error.message}`);
    return 1;
  }
}

// Run as a command (also through a link in a bin folder), not when imported.
const invoked = (() => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invoked) {
  process.exit(await main(process.argv.slice(2)));
}
