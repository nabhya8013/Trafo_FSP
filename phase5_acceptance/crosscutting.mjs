// Shared project text controls exercise browser → PostgreSQL → fresh browser.
export async function run({ page, api, assert, record }) {
  const context = page.context();
  const findProject = async title => {
    for (let i = 0; i < 100; i++) {
      const response = await context.request.get(api + '/api/v1/projects');
      if (response.ok()) {
        const project = (await response.json()).items.find(p => p.payload?.title === title);
        if (project) return project;
      }
      await new Promise(done => setTimeout(done, 200));
    }
    throw Error('Project did not reach PostgreSQL: ' + title);
  };
  const title = 'P5  <b>Project</b>';
  await page.getByRole('link', { name: 'Projects', exact: true }).first().click();
  await page.getByRole('button', { name: 'New Project' }).click();
  await page.getByRole('textbox', { name: 'Project Code *' }).fill('P5-TEXT');
  await page.getByRole('textbox', { name: 'Project Title *' }).fill(title);
  await page.getByRole('textbox', { name: 'Client Name *' }).fill('Test  Client');
  await page.getByRole('textbox', { name: 'Substation Name *' }).fill('Test  Site');
  await page.getByRole('textbox', { name: 'Contracted Date *' }).fill('2026-01-01');
  await page.getByRole('textbox', { name: 'Target Date *' }).fill('2026-02-01');
  await page.getByRole('combobox', { name: 'Project Manager *' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Create Project' }).click();
  const project = await findProject(title);
  assert.equal(project.payload.clientName, 'Test  Client');
  assert.equal(project.payload.substationName, 'Test  Site');
  await page.getByRole('button', { name: 'Table view' }).click();
  const row = page.getByRole('row').filter({ hasText: 'P5-TEXT' });
  assert.equal(await row.locator('b').count(), 0);
  await row.locator('button[title="Edit"]').click();
  const edited = 'P5  " onmouseover="window.__xss=1" <b>Edited</b>';
  await page.getByRole('textbox', { name: 'Project Title *' }).fill(edited);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const updated = await findProject(edited);
  assert.equal(updated.id, project.id);
  await page.reload();
  await page.getByText(edited, { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Table view' }).click();
  await page.getByRole('row').filter({ hasText: 'P5-TEXT' }).locator('button[title="Edit"]').click();
  const titleInput = page.getByRole('textbox', { name: 'Project Title *' });
  assert.equal(await titleInput.inputValue(), edited);
  assert.equal(await titleInput.getAttribute('onmouseover'), null);

  const fresh = await context.browser().newContext({ serviceWorkers: 'block' });
  try {
    await fresh.addInitScript(url => localStorage.setItem('tfsp_api_url', url), api);
    const second = await fresh.newPage();
    await second.goto(new URL(page.url()).origin);
    await second.getByRole('textbox', { name: 'Email Address' }).fill('admin@phase5.example');
    await second.getByRole('textbox', { name: 'Password' }).fill('Phase5Browser-123!');
    await second.getByRole('button', { name: 'Sign In', exact: true }).click();
    await second.locator('#app-shell').waitFor();
    await second.getByRole('link', { name: 'Projects', exact: true }).first().click();
    await second.getByText(edited, { exact: true }).first().waitFor();
    assert.equal(await second.getByText(edited, { exact: true }).first().locator('b').count(), 0);
  } finally { await fresh.close(); }
  record({ requirementIds: ['FVS-0007', 'FVS-0009', 'FVS-0010'],
    check: 'Project text round trip and literal rendering',
    outcome: 'Partial', evidence: 'crosscutting.mjs: saved and edited in Chromium, checked PostgreSQL API payload and fresh browser literal text; length and required cases remain unverified' });
}
