// The door for the paper-fetch command (cli/paper-fetch.mjs).
//
// The command cannot reach into the browser, and the extension does nothing by
// itself. So the command opens this page in the browser, with the DOI it wants
// and a port on this computer it is listening on:
//
//   bridge.html?doi=<doi>&port=<port>&token=<token>[&oa=0]
//   bridge.html?ping=1&port=<port>&token=<token>
//
// The page asks the background worker for that one paper, exactly as the popup
// would, and tells the command how it went. That way the command downloads
// with the sessions this browser is signed in to, and there is one place where
// papers are fetched.
//
// What keeps this narrow:
// - It is off until switched on in settings.
// - Only a program on this computer can open the page; a web page cannot
//   navigate to it (it is not listed as web-accessible).
// - Nothing is fetched unless the command answers on its port first. An
//   address left in the history or brought back with a restored session finds
//   nobody listening and does nothing.
// - One paper per page, through the background worker, so the limit of 30
//   papers an hour and "not the same paper twice at once" hold here too.
// - It reports to 127.0.0.1 only.
import { parseDoi } from "./lib.js";

const $ = (id) => document.getElementById(id);

function send(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response);
    });
  });
}

const params = new URLSearchParams(location.search);
const port = Number(params.get("port"));
const token = params.get("token") || "";
const doi = parseDoi(params.get("doi") || "");
const ping = params.has("ping");
const openAccess = params.get("oa") !== "0";
const wellFormed =
  Number.isInteger(port) && port >= 1024 && port <= 65535 && /^[A-Za-z0-9_-]{16,64}$/.test(token) && (ping || Boolean(doi));

function say(text, kind = "") {
  $("status").textContent = text;
  $("status").className = "lede" + (kind ? ` ${kind}` : "");
}

function offer(label, run) {
  const button = $("act");
  button.textContent = label;
  button.hidden = false;
  button.onclick = run;
}

// Tells the command something. False when nobody is listening any more.
async function report(event, data = {}) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, event, version: chrome.runtime.getManifest().version, ...data }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function closeSelf() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (tab) await chrome.tabs.remove(tab.id);
  } catch {}
}

// Where a running job has got to, in a few words.
function progress(job) {
  const active = job.steps.filter((step) => step.state === "running");
  if (!active.length) return "Starting";
  return active.map((step) => (step.detail ? `${step.label}: ${step.detail}` : step.label)).join(", ");
}

// Resolves with the job once it is no longer running.
function finished(id) {
  return new Promise((resolve) => {
    const look = (jobs) => {
      const job = (jobs || []).find((item) => item.id === id);
      if (!job) return;
      if (job.status === "running") {
        say(`Downloading. ${progress(job)}`);
        return;
      }
      chrome.storage.onChanged.removeListener(changed);
      resolve(job);
    };
    const changed = (changes, area) => {
      if (area === "session" && changes.jobs) look(changes.jobs.newValue);
    };
    chrome.storage.onChanged.addListener(changed);
    chrome.storage.session.get("jobs").then((data) => look(data.jobs));
  });
}

function showSteps(job) {
  const list = $("steps");
  list.textContent = "";
  for (const step of job.steps) {
    if (step.state !== "failed") continue;
    const row = document.createElement("li");
    row.textContent = `${step.label}: ${step.detail}`;
    list.append(row);
  }
  list.hidden = !list.childElementCount;
}

async function main() {
  if (!wellFormed) {
    say("This page is opened by the paper-fetch command. There is nothing to do here by hand.");
    return;
  }
  const { settings } = await send({ type: "settings:get" });
  if (!settings.bridge) {
    // A question about the state of things is answered and the page goes away;
    // a request for a paper leaves the page, which says how to allow it.
    if (ping) {
      await report("refused", { reason: "disabled" });
      await closeSelf();
      return;
    }
    say("The paper-fetch command asked Callslip for a paper, and that is switched off. To allow it, switch on “Command line” in settings and run the command again.");
    offer("Open settings", () => chrome.runtime.openOptionsPage());
    await report("refused", { reason: "disabled" });
    return;
  }
  if (ping) {
    await report("pong", { ebsco: settings.useEbsco !== false, ebscoSeen: Boolean(settings.ebscoSeen), proxy: Boolean(settings.proxy) });
    await closeSelf();
    return;
  }

  $("what").textContent = doi;
  say("Starting");
  // Nobody listening means nobody asked: stop here.
  if (!(await report("started", { doi }))) {
    say("The command that asked for this paper is no longer waiting, so nothing was downloaded.");
    return;
  }

  const lookup = await send({ type: "lookup", doi }).catch(() => null);
  const candidate = lookup?.candidate || { doi, title: doi };
  $("what").textContent = candidate.title;
  const started = await send({ type: "download", candidate, options: { openAccess } }).catch((error) => ({ error: error.message }));
  if (!started?.id) {
    const reason = started?.error || "could not start";
    say(reason, "error");
    await report("done", { doi, status: "refused", reason });
    await closeSelf();
    return;
  }

  const job = await finished(started.id);
  const steps = job.steps.map(({ key, label, state, detail }) => ({ key, label, state, detail }));
  let file = "";
  if (job.status === "done") {
    const [item] = await chrome.downloads.search({ id: job.downloadId }).catch(() => []);
    file = item?.filename || "";
  }
  await report("done", { doi, status: job.status, provider: job.provider || "", file, steps, candidate });

  if (job.status === "done") {
    say(`Saved through ${job.provider}.`);
    await closeSelf();
    return;
  }
  // Somewhere wants a sign-in: the page stays, with the way there. Any other
  // failure has been told to the command and leaves nothing to do here.
  const signIn = job.steps.find((step) => step.state === "failed" && step.detail === "sign-in required" && /^https:\/\//.test(step.action?.url || ""));
  if (!signIn) {
    await closeSelf();
    return;
  }
  say("Couldn't download: a sign-in is needed. Sign in, then run the command again.", "error");
  showSteps(job);
  offer(signIn.action.label, () => chrome.tabs.create({ url: signIn.action.url }));
}

main().catch((error) => say(`Couldn't start: ${error.message}`, "error"));
