// A stand-in for a download manager's browser extension, as one was seen to
// behave in a real browser. It does two things to downloads it did not start:
//
// 1. It answers Chrome's "what should this file be called?" with the name
//    Chrome was going to use anyway, which replaces the name the extension
//    that started the download asked for.
// 2. It takes over downloads from EBSCO's content server: cancels them in the
//    browser and removes them from its list, before a name has been settled.
//    (The real thing then fetches the address itself; that part is left out.)
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  suggest({ filename: item.filename, conflictAction: "uniquify" });
});

chrome.downloads.onCreated.addListener(async (item) => {
  if (!/^https?:\/\/content\.ebscohost\.com\//.test(item.url)) return;
  await chrome.downloads.cancel(item.id).catch(() => {});
  await chrome.downloads.erase({ id: item.id }).catch(() => {});
});
