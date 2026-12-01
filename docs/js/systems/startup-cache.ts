/** Start optional offline caching after the page's load-critical resources settle. */
const scheduled = new WeakSet<object>();

export function scheduleStartupCache(
  host: Pick<Window, 'addEventListener'> = window,
  page: Pick<Document, 'readyState'> = document,
  browser: Pick<Navigator, 'serviceWorker'> = navigator,
): void {
  if (!('serviceWorker' in browser) || scheduled.has(host)) return;
  scheduled.add(host);
  let started = false;
  const register = () => {
    if (started) return;
    started = true;
    browser.serviceWorker.register('/sw.js').catch(() => {});
  };
  if (page.readyState === 'complete') register();
  else host.addEventListener('load', register, { once: true });
}
