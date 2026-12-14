// Adds a "Family Library" button to Steam web pages. Clicking it opens the library page.
(function () {
  if (document.getElementById('ffc-open-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'ffc-open-btn';
  btn.type = 'button';
  btn.title = 'Family Library Tools (unofficial)';
  const img = document.createElement('img');
  img.src = chrome.runtime.getURL('icons/icon32.png');
  img.alt = '';
  btn.append(img, document.createTextNode('Family Library'));
  btn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openLibrary' }));
  document.body.appendChild(btn);
})();
