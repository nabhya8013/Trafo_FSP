import { screens } from './screens.mjs';

export async function exercise({ page, role, evidence, check }) {
  await check('Rendered navigation ' + role, async () => {
    const results = await screens(page);
    evidence.push({ check: 'Screens ' + role, outcome: 'observed', screens: results });
    const failures = results.filter(r => r.outcome === 'fail');
    if (failures.length) throw Error(failures.length + ' screen(s) failed: ' + failures.map(r => r.href).join(', '));
  });
}

// Independent acceptance expectations for representative core routes.
const coreRoutes = [
  { path: 'precommtests', title: 'Pre-Commissioning Tests', roles: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'THIRD_PARTY_INSPECTOR'] },
  { path: 'ptw', title: 'Permits to Work', roles: ['ADMIN', 'SERVICE_MANAGER', 'MANUFACTURER_ENGINEER', 'QA_INSPECTOR', 'SAFETY_OFFICER'] },
  { path: 'adminpanel', title: 'Admin Panel', roles: ['ADMIN'] }
];

export async function verifyCoreRoutes({ page, role, origin, check, assert }) {
  for (const { path, title, roles } of coreRoutes) {
    await check('Core route ' + path + ' ' + role, async () => {
      const allowed = roles.includes(role);
      const links = page.locator('#sidebar-nav a.nav-item[href="#/' + path + '"]');
      assert.equal(await links.count() > 0, allowed, 'Unexpected sidebar visibility');
      await page.goto(origin + '/#/' + path);
      if (allowed) {
        await page.locator('#main-content .page-title, #main-content h1').filter({ hasText: new RegExp('^' + title + '$') }).first().waitFor();
      } else {
        await page.getByRole('heading', { name: 'Access Restricted' }).waitFor();
      }
    });
  }
}
