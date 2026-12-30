/**
 * screenshot_doc.mjs
 * Launches a local HTTP server, logs in as Admin, screenshots every page,
 * and writes system_overview.html with all screenshots and titles.
 */

import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 7788;

// ── Pages to capture (title, route) grouped by sidebar category ──────────────
const PAGES = [
  // Overview
  { category: 'Overview',                    title: 'Dashboard',                  route: '/dashboard' },
  { category: 'Overview',                    title: 'Projects',                   route: '/projects' },
  { category: 'Overview',                    title: 'Transformers',               route: '/transformers' },
  { category: 'Overview',                    title: 'Work Orders',                route: '/workorders' },

  // Installation & Commissioning
  { category: 'Installation & Commissioning', title: 'Transport Log',             route: '/transportationlog' },
  { category: 'Installation & Commissioning', title: 'Receipt Inspection',        route: '/receiptinspection' },
  { category: 'Installation & Commissioning', title: 'Foundation Checks',         route: '/foundation-checks' },
  { category: 'Installation & Commissioning', title: 'Tank Checks',               route: '/tank-checks' },
  { category: 'Installation & Commissioning', title: 'Erection Log',              route: '/erectionlog' },
  { category: 'Installation & Commissioning', title: 'Device IR Checks',          route: '/erectiondevicechecks' },
  { category: 'Installation & Commissioning', title: 'Vacuum Processing',         route: '/vacuumprocessing' },
  { category: 'Installation & Commissioning', title: 'T&P Checks',               route: '/tpchecks' },
  { category: 'Installation & Commissioning', title: 'Charging Clearance',        route: '/charging-clearances' },
  { category: 'Installation & Commissioning', title: 'Pre-Commissioning Tests',   route: '/precommtests' },
  { category: 'Installation & Commissioning', title: 'Commissioning Checklist',   route: '/commissioningchecklist' },
  { category: 'Installation & Commissioning', title: 'Post-Charging',             route: '/post-charging' },
  { category: 'Installation & Commissioning', title: 'Post-Commissioning Log',    route: '/postcommissioninglog' },

  // Safety & Permits
  { category: 'Safety & Permits',            title: 'Permits (PTW)',              route: '/ptw' },
  { category: 'Safety & Permits',            title: 'Risk Assessment',            route: '/riskassessment' },
  { category: 'Safety & Permits',            title: 'Hot Work',                   route: '/hotwork' },
  { category: 'Safety & Permits',            title: 'LOTO',                       route: '/loto' },
  { category: 'Safety & Permits',            title: 'Incidents',                  route: '/incidents' },
  { category: 'Safety & Permits',            title: 'Toolbox Talk',               route: '/toolboxtalk' },
  { category: 'Safety & Permits',            title: 'Environmental Gates',        route: '/envgates' },

  // Condition Monitoring
  { category: 'Condition Monitoring',        title: 'DGA Analysis',               route: '/dga' },
  { category: 'Condition Monitoring',        title: 'Oil Log',                    route: '/oillog' },
  { category: 'Condition Monitoring',        title: 'Oil Treatment',              route: '/oiltreatment' },
  { category: 'Condition Monitoring',        title: 'Oil Quality',                route: '/oilquality' },
  { category: 'Condition Monitoring',        title: 'Tap Changer',                route: '/tapchanger' },
  { category: 'Condition Monitoring',        title: 'Health Index',               route: '/healthindex' },
  { category: 'Condition Monitoring',        title: 'Insulation Aging',           route: '/insulationaging' },
  { category: 'Condition Monitoring',        title: 'Load Profile',               route: '/loadprofile' },
  { category: 'Condition Monitoring',        title: 'Energy Meter',               route: '/energymeter' },
  { category: 'Condition Monitoring',        title: 'Thermal Imaging',            route: '/thermal' },
  { category: 'Condition Monitoring',        title: 'Sensors',                    route: '/sensors' },
  { category: 'Condition Monitoring',        title: 'Weather Log',                route: '/weatherlog' },

  // Testing & Diagnostics
  { category: 'Testing & Diagnostics',       title: 'Relay Tests',                route: '/relaytest' },
  { category: 'Testing & Diagnostics',       title: 'Cable Tests',                route: '/cabletests' },
  { category: 'Testing & Diagnostics',       title: 'Partial Discharge Test',     route: '/pdtest' },
  { category: 'Testing & Diagnostics',       title: 'Dielectric Tests',           route: '/dielectrictest' },
  { category: 'Testing & Diagnostics',       title: 'Bushing Tests',              route: '/bushingtest' },
  { category: 'Testing & Diagnostics',       title: 'Short Circuit',              route: '/shortcircuit' },
  { category: 'Testing & Diagnostics',       title: 'Noise / Vibration',          route: '/noisevib' },
  { category: 'Testing & Diagnostics',       title: 'Protection Settings',        route: '/protectionsettings' },
  { category: 'Testing & Diagnostics',       title: 'Loading Guide',              route: '/loadingguide' },
  { category: 'Testing & Diagnostics',       title: 'Efficiency Calculator',      route: '/efficiencycalc' },
  { category: 'Testing & Diagnostics',       title: 'Calibration',                route: '/calibration' },

  // Site Operations
  { category: 'Site Operations',             title: 'Signatures',                 route: '/signatures' },
  { category: 'Site Operations',             title: 'Defects',                    route: '/defects' },
  { category: 'Site Operations',             title: 'Punch List',                 route: '/punchlist' },
  { category: 'Site Operations',             title: 'Photo Log',                  route: '/photolog' },
  { category: 'Site Operations',             title: 'Shift Handover',             route: '/shifthandover' },
  { category: 'Site Operations',             title: 'Visitors',                   route: '/visitors' },
  { category: 'Site Operations',             title: 'Attendance',                 route: '/attendance' },
  { category: 'Site Operations',             title: 'Deviations',                 route: '/deviations' },
  { category: 'Site Operations',             title: 'T&P Inventory',              route: '/tandp-inventory' },
  { category: 'Site Operations',             title: 'Alarm Manager',              route: '/alarmmanager' },

  // Assets & Resources
  { category: 'Assets & Resources',          title: 'Spare Parts',                route: '/spareparts' },
  { category: 'Assets & Resources',          title: 'Materials',                  route: '/materials' },
  { category: 'Assets & Resources',          title: 'Procurement',                route: '/procurement' },
  { category: 'Assets & Resources',          title: 'Equipment',                  route: '/equipment' },
  { category: 'Assets & Resources',          title: 'QR Manager',                 route: '/qrmanager' },
  { category: 'Assets & Resources',          title: 'Warranty',                   route: '/warranty' },
  { category: 'Assets & Resources',          title: 'Substation',                 route: '/substation' },

  // Reporting & Analytics
  { category: 'Reporting & Analytics',       title: 'Reports',                    route: '/reports' },
  { category: 'Reporting & Analytics',       title: 'Daily Reports',              route: '/dailyreport' },
  { category: 'Reporting & Analytics',       title: 'Milestones',                 route: '/milestones' },
  { category: 'Reporting & Analytics',       title: 'Handover Report',            route: '/handoverreport' },
  { category: 'Reporting & Analytics',       title: 'Performance Report',         route: '/performancereport' },
  { category: 'Reporting & Analytics',       title: 'Work Completion Certificate',route: '/workcertificate' },
  { category: 'Reporting & Analytics',       title: 'Cost Tracker',               route: '/costtracker' },
  { category: 'Reporting & Analytics',       title: 'Failure Analysis (RCA)',      route: '/failureanalysis' },

  // Administration
  { category: 'Administration',              title: 'Users',                      route: '/users' },
  { category: 'Administration',              title: 'Audit Trail',                route: '/audit' },
  { category: 'Administration',              title: 'Templates',                  route: '/templates' },
  { category: 'Administration',              title: 'Documents',                  route: '/documents' },
  { category: 'Administration',              title: 'Training',                   route: '/training' },
  { category: 'Administration',              title: 'Contacts',                   route: '/contacts' },
  { category: 'Administration',              title: 'Schedule',                   route: '/schedule' },
  { category: 'Administration',              title: 'Notifications',              route: '/notifications' },
  { category: 'Administration',              title: 'Sync Queue',                 route: '/sync' },
  { category: 'Administration',              title: 'Settings',                   route: '/settings' },
];

// ── Minimal static file server ────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let filePath = path.join(__dirname, req.url.split('?')[0]);
      if (filePath.endsWith('/') || !path.extname(filePath)) filePath = path.join(__dirname, 'index.html');
      const ext = path.extname(filePath);
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => { console.log(`Server running on http://localhost:${PORT}`); resolve(server); });
  });
}

// ── Main ──────────────────────────────────────────────────────────────────────
const screenshotsDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const server = await startServer();
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

// ── Login ─────────────────────────────────────────────────────────────────────
console.log('Logging in…');
await page.goto(`http://localhost:${PORT}/`);
await page.waitForLoadState('networkidle');
await page.fill('#login-email', 'admin@tfsp.com');
await page.fill('#login-password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(1500); // let DB seed & dashboard render

// ── Screenshot each page ──────────────────────────────────────────────────────
const results = [];
for (const p of PAGES) {
  const slug = p.route.replace(/\//g, '_').replace(/^_/, '');
  const filename = `${slug}.png`;
  const filepath = path.join(screenshotsDir, filename);

  console.log(`  ${p.category} › ${p.title}`);
  await page.evaluate(r => { location.hash = r; }, p.route);
  await page.waitForTimeout(900); // allow view to render

  await page.screenshot({ path: filepath, fullPage: false });
  results.push({ ...p, filename });
}

await browser.close();
server.close();

// ── Build HTML document ───────────────────────────────────────────────────────
const CATEGORY_COLORS = {
  'Overview':                    '#4f46e5',
  'Installation & Commissioning':'#0369a1',
  'Safety & Permits':            '#b45309',
  'Condition Monitoring':        '#0f766e',
  'Testing & Diagnostics':       '#7c3aed',
  'Site Operations':             '#be185d',
  'Assets & Resources':          '#15803d',
  'Reporting & Analytics':       '#c2410c',
  'Administration':              '#475569',
};

// Group pages by category preserving order
const groups = [];
const seen = new Map();
for (const r of results) {
  if (!seen.has(r.category)) {
    const g = { category: r.category, pages: [] };
    groups.push(g);
    seen.set(r.category, g);
  }
  seen.get(r.category).pages.push(r);
}

const toc = groups.map(g => {
  const color = CATEGORY_COLORS[g.category] || '#334155';
  const items = g.pages.map(p =>
    `<li><a href="#pg-${p.route.replace(/\//g,'-').replace(/^-/,'')}">${p.title}</a></li>`
  ).join('');
  return `<li class="toc-cat"><span style="color:${color}">${g.category}</span><ul>${items}</ul></li>`;
}).join('');

const sections = groups.map(g => {
  const color = CATEGORY_COLORS[g.category] || '#334155';
  const cards = g.pages.map(p => {
    const anchor = `pg-${p.route.replace(/\//g,'-').replace(/^-/,'')}`;
    return `
      <div class="card" id="${anchor}">
        <div class="card-header">
          <span class="badge" style="background:${color}">${g.category}</span>
          <h3>${p.title}</h3>
          <code>${p.route}</code>
        </div>
        <div class="card-img">
          <img src="screenshots/${p.filename}" alt="${p.title}" loading="lazy" />
        </div>
      </div>`;
  }).join('');
  return `
    <section class="category-section">
      <h2 class="cat-heading" style="border-color:${color};color:${color}">${g.category}</h2>
      <div class="cards">${cards}</div>
    </section>`;
}).join('');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Transformer FSP — System Overview</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #1e293b; }

  /* Cover */
  .cover { background: linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4338ca 100%);
           color: #fff; padding: 80px 60px; text-align: center; }
  .cover h1 { font-size: 2.8rem; font-weight: 800; letter-spacing: -.02em; margin-bottom: .5rem; }
  .cover p  { font-size: 1.15rem; opacity: .8; margin-bottom: 2rem; }
  .cover .meta { display: flex; gap: 2rem; justify-content: center; flex-wrap: wrap; }
  .cover .meta span { background: rgba(255,255,255,.12); border-radius: 999px;
                      padding: .35rem 1rem; font-size: .875rem; }

  /* Layout */
  .wrapper { display: flex; gap: 0; max-width: 1600px; margin: 0 auto; }

  /* TOC sidebar */
  .toc { width: 260px; flex-shrink: 0; background: #fff; border-right: 1px solid #e2e8f0;
         position: sticky; top: 0; height: 100vh; overflow-y: auto; padding: 28px 20px; }
  .toc h2 { font-size: .75rem; font-weight: 700; text-transform: uppercase;
             letter-spacing: .08em; color: #64748b; margin-bottom: 12px; }
  .toc ul { list-style: none; }
  .toc > ul > li { margin-bottom: 14px; }
  .toc-cat > span { font-size: .78rem; font-weight: 700; text-transform: uppercase;
                    letter-spacing: .06em; display: block; margin-bottom: 4px; }
  .toc-cat ul { padding-left: 10px; border-left: 2px solid #e2e8f0; }
  .toc-cat ul li { margin: 2px 0; }
  .toc a { text-decoration: none; color: #475569; font-size: .8rem;
           line-height: 1.6; transition: color .15s; }
  .toc a:hover { color: #4f46e5; }

  /* Main content */
  .main { flex: 1; min-width: 0; padding: 40px 36px; }

  /* Category sections */
  .category-section { margin-bottom: 60px; }
  .cat-heading { font-size: 1.4rem; font-weight: 700; padding-bottom: .5rem;
                 border-bottom: 3px solid; margin-bottom: 24px; }

  /* Cards */
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(620px, 1fr)); gap: 28px; }
  .card { background: #fff; border-radius: 12px; overflow: hidden;
          box-shadow: 0 1px 3px rgba(0,0,0,.08), 0 4px 16px rgba(0,0,0,.06);
          break-inside: avoid; }
  .card-header { padding: 14px 18px 12px; border-bottom: 1px solid #f1f5f9;
                 display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .badge { font-size: .68rem; font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
           color: #fff; padding: .2rem .6rem; border-radius: 999px; white-space: nowrap; }
  .card-header h3 { font-size: 1rem; font-weight: 600; flex: 1; }
  .card-header code { font-size: .75rem; color: #94a3b8; background: #f8fafc;
                      padding: .15rem .4rem; border-radius: 4px; }
  .card-img { background: #f8fafc; }
  .card-img img { width: 100%; height: auto; display: block; }

  @media print {
    .toc { display: none; }
    .wrapper { display: block; }
    .card { page-break-inside: avoid; }
  }
</style>
</head>
<body>

<div class="cover">
  <h1>Transformer FSP</h1>
  <p>Field Service Platform — Complete System Overview</p>
  <div class="meta">
    <span>${results.length} screens captured</span>
    <span>${groups.length} categories</span>
    <span>Generated ${new Date().toLocaleDateString('en-GB', {day:'2-digit',month:'long',year:'numeric'})}</span>
  </div>
</div>

<div class="wrapper">
  <nav class="toc">
    <h2>Contents</h2>
    <ul>${toc}</ul>
  </nav>
  <div class="main">
    ${sections}
  </div>
</div>

</body>
</html>`;

const outPath = path.join(__dirname, 'system_overview.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`\nDone! Document written to: ${outPath}`);
console.log(`Screenshots saved to:      ${screenshotsDir}`);
