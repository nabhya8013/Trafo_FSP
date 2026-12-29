// Exercise the actual sidebar links, including collapsed sections.
export async function screens(page) {
  const links = await page.locator('#sidebar-nav a.nav-item').evaluateAll(nodes =>
    [...new Set(nodes.map(n => n.getAttribute('href')).filter(h => h?.startsWith('#/')))]);
  if (!links.length) throw Error('No rendered navigation links');
  const results = [];
  for (const href of links) {
    try {
      await page.evaluate(h => {
        window.__phase6Rendered = false;
        window.__phase6Observer?.disconnect();
        const observer = new MutationObserver(() => { window.__phase6Rendered = true; });
        observer.observe(document.getElementById('main-content'), { childList: true, subtree: true });
        window.__phase6Observer = observer;
        if (location.hash === h) Router.dispatch();
        else location.hash = h;
      }, href);
      await page.waitForFunction(h => location.hash === h && Router.getCurrent()?.path === h.slice(1)
        && window.__phase6Rendered && !document.querySelector('#main-content .skeleton')
        && !!document.querySelector('#main-content')?.textContent.trim(), href, { timeout: 8000 });
      const text = await page.locator('#main-content').innerText();
      if (/This page could not be displayed|This module could not be loaded|Access Restricted/.test(text))
        throw Error(text.slice(0, 160));
      results.push({ href, outcome: 'pass' });
    } catch (error) {
      results.push({ href, outcome: 'fail', evidence: String(error.message).slice(0, 200) });
    }
  }
  return results;
}
