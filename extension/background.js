// Family Library Tools for Steam. Opens the library page from the toolbar icon or from the button on Steam pages.
const LIBRARY_URL = chrome.runtime.getURL('library.html');

function openLibrary() {
  chrome.tabs.create({ url: LIBRARY_URL });
}

chrome.action.onClicked.addListener(openLibrary);

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'openLibrary') openLibrary();
});
