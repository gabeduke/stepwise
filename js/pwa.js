// Installing Stepwise as an app, and keeping its saved game.
//
// - The service worker (sw.js) lets the game load offline once it has been
//   visited, and makes sure a new version shows up as soon as it is deployed.
// - Progress lives in localStorage (main.js). Browsers may clear site data
//   when space runs low unless the site asks for it to be kept: keepSaves()
//   asks once there is something worth keeping.
// - Where the browser offers it, an Install button appears (Chrome and Edge);
//   Safari installs from Share → Add to Dock / Home Screen.

export function registerServiceWorker() {
  // Only the page built for this site has a service worker beside it.
  if (!('serviceWorker' in navigator) || document.documentElement.dataset.assets === 'json') return;
  if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline play is not available.', err));
}

let asked = false;
export async function keepSaves() {
  if (asked || !navigator.storage?.persist) return;
  asked = true;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not offered here: saves still work, the browser may only clear them under pressure.
  }
}

// button: shown while the browser will install the app on request.
export function installButton(button) {
  if (!button) return;
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    button.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    button.hidden = true;
  });
  button.addEventListener('click', async () => {
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice.catch(() => null);
    prompt = null;
    button.hidden = true;
  });
}
