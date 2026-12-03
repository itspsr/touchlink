const api = globalThis.browser ?? globalThis.chrome;
document.querySelector('#open').addEventListener('click', async event => {
  try {
    await api.tabs.create({ url: api.runtime.getURL('index.html') });
    window.close();
  } catch {
    event.target.textContent = 'Try opening again';
  }
});
