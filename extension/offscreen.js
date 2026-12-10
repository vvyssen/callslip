// A page without a window that holds a paper's PDF in memory for a moment, so
// that the background worker can save it from there (see "saving from memory"
// in background.js). A service worker cannot hand the browser a file it holds;
// a page can, as an object URL. This page does nothing else: it fetches the one
// address it is given, says whether what arrives is a PDF, and lets go of it
// when told to.
//
//   blob:open   { id, url }  -> { pdf, mime, finalUrl } | { error }   once the first bytes are in
//   blob:finish { id }       -> { url, size } | { error }             once all of it is
//   blob:save   { id, name } -> { started }                           start saving it as `name`
//   blob:drop   { id }       -> { left }                              stop, and forget it
const STALL = 45000; // how long the server may send nothing
const held = new Map(); // id -> { controller, reader, chunks, url }

// The next piece of the file, or an error when none comes in time.
function next(entry) {
  let timer;
  const stalled = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      entry.controller.abort();
      reject(new Error("timed out"));
    }, STALL);
  });
  return Promise.race([entry.reader.read(), stalled]).finally(() => clearTimeout(timer));
}

function drop(id) {
  const entry = held.get(id);
  if (!entry) return;
  entry.controller.abort();
  if (entry.url) URL.revokeObjectURL(entry.url);
  held.delete(id);
}

const HANDLERS = {
  async "blob:open"({ id, url }) {
    const entry = { controller: new AbortController(), reader: null, chunks: [], url: null };
    held.set(id, entry);
    const response = await fetch(url, { credentials: "include", signal: entry.controller.signal });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    entry.reader = response.body.getReader();
    // A PDF says so within its first kilobyte.
    let size = 0;
    while (size < 1024) {
      const { done, value } = await next(entry);
      if (done) break;
      entry.chunks.push(value);
      size += value.length;
    }
    const start = new TextDecoder("latin1").decode(await new Blob(entry.chunks).slice(0, 1024).arrayBuffer());
    const pdf = start.includes("%PDF-");
    if (!pdf) drop(id);
    return { pdf, mime: (response.headers.get("content-type") || "").toLowerCase(), finalUrl: response.url };
  },

  async "blob:finish"({ id }) {
    const entry = held.get(id);
    if (!entry?.reader) throw new Error("nothing held");
    for (;;) {
      const { done, value } = await next(entry);
      if (done) break;
      entry.chunks.push(value);
    }
    const blob = new Blob(entry.chunks, { type: "application/pdf" });
    entry.chunks = [];
    entry.url = URL.createObjectURL(blob);
    return { url: entry.url, size: blob.size };
  },

  // Saved the way a web page's own Download button does it: a link with the
  // file's name on it. That makes the name the one Chrome starts from, so it
  // survives another extension that answers the naming question with "as it
  // is". (A name asked for through downloads.download() does not.)
  async "blob:save"({ id, name }) {
    const entry = held.get(id);
    if (!entry?.url) throw new Error("nothing held");
    const link = document.createElement("a");
    link.href = entry.url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    return { started: true };
  },

  async "blob:drop"({ id }) {
    drop(id);
    return { left: held.size };
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only what the background worker addresses to this page.
  if (message?.target !== "offscreen" || sender.id !== chrome.runtime.id) return false;
  const handler = HANDLERS[message.type];
  if (!handler) return false;
  handler(message).then(sendResponse, (error) => {
    drop(message.id);
    sendResponse({ error: error?.message || String(error) });
  });
  return true;
});
