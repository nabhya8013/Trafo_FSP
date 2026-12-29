import { exercise, verifyCoreRoutes } from './roles.mjs';

export async function verifyRoles({ accounts, makeContext, login, api, origin, check, evidence, assert }) {
  for (const account of accounts) {
    const ctx = await makeContext();
    try {
      let page;
      await check('Login ' + account.role, async () => {
        page = await login(ctx, account.email, account.password);
        const response = await ctx.request.get(api + '/api/v1/auth/me');
        assert(response.ok());
        assert.equal((await response.json()).role, account.role);
      });
      if (!page) continue;
      await exercise({ page, role: account.role, evidence, check });
      await verifyCoreRoutes({ page, role: account.role, origin, check, assert });
      if (account.role !== 'ADMIN') await check('Direct restricted routes ' + account.role, async () => {
        for (const path of ['adminpanel', 'users']) {
          await page.goto(origin + '/#/' + path);
          await page.getByRole('heading', { name: 'Access Restricted' }).waitFor();
        }
      });
      await check('Fresh retrieval and project CSV export ' + account.role, async () => {
        const fresh = await makeContext();
        try {
          const other = await login(fresh, account.email, account.password);
          await other.goto(origin + '/#/projects');
          await other.getByText('Phase 6 Project', { exact: true }).first().waitFor();
          const response = await fresh.request.get(api + '/api/v1/projects');
          assert(response.ok());
          assert((await response.json()).items.some(p => p.payload?.projectCode === 'P6-TEST'));
          await other.goto(origin + '/#/reports');
          if (['PROJECT_MANAGER', 'FIELD_ENGINEER'].includes(account.role)) {
            await other.getByRole('heading', { name: 'Access Restricted' }).waitFor();
            assert.equal(await other.getByRole('button', { name: /Projects CSV/ }).count(), 0);
            return;
          }
          await other.getByRole('heading', { name: 'Reports & Analytics' }).waitFor();
          other.once('dialog', dialog => dialog.accept());
          const downloadPromise = other.waitForEvent('download');
          await other.getByRole('button', { name: /Projects CSV/ }).click();
          const download = await downloadPromise;
          assert.equal(download.suggestedFilename(), 'projects.csv');
          const stream = await download.createReadStream();
          let csv = '';
          for await (const chunk of stream) csv += chunk.toString();
          assert(csv.includes('P6-TEST') && csv.includes('Phase 6 Project'));
        } finally { await fresh.close(); }
      });
    } finally { await ctx.close(); }
  }
}
