/**
 * screenshot_forms.mjs
 * Opens every form modal in the system, screenshots it, and appends
 * a "Forms" section to system_overview.html + regenerates system_overview.docx.
 */

import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 7789;

// ── Static file server ────────────────────────────────────────────────────────
const MIME = {
  '.html':'text/html','.css':'text/css','.js':'application/javascript',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.png':'image/png','.ico':'image/x-icon','.svg':'image/svg+xml',
};
function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let fp = path.join(__dirname, req.url.split('?')[0]);
      if (!path.extname(fp)) fp = path.join(__dirname, 'index.html');
      const ext = path.extname(fp);
      fs.readFile(fp, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => { console.log(`Server on http://localhost:${PORT}`); resolve(server); });
  });
}

// ── Form definitions ──────────────────────────────────────────────────────────
// buttonSelector: CSS selector for the button that opens the form.
// needsEntity: if true, pick the first transformer/project from a <select> before clicking.
// route: hash route to navigate to (plain string, no leading #).

const FORMS = [
  // ── Overview ──────────────────────────────────────────────────────────────
  { category:'Overview', page:'Projects',        formTitle:'New Project',                route:'projects',              buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Overview', page:'Transformers',    formTitle:'Add Transformer',            route:'transformers',          buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Overview', page:'Work Orders',     formTitle:'New Work Order',             route:'workorders',            buttonSelector:'button[onclick*="openCreate"]' },

  // ── Installation & Commissioning ──────────────────────────────────────────
  { category:'Installation & Commissioning', page:'Transport Log',         formTitle:'New Transport Log',           route:'transportationlog',       buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Receipt Inspection',    formTitle:'New Receipt Inspection',      route:'receiptinspection',       buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Foundation Checks',     formTitle:'New Foundation Check',        route:'foundation-checks',       buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Tank Checks',           formTitle:'New Tank Check',              route:'tank-checks',             buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Erection Log',          formTitle:'New Erection Log Entry',      route:'erectionlog',             buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Device IR Checks',      formTitle:'New Device IR Check',         route:'erectiondevicechecks',    buttonSelector:'button[onclick*="openForm"]',    needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Vacuum Processing',     formTitle:'New Vacuum Processing Log',   route:'vacuumprocessing',        buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'T&P Checks',            formTitle:'New T&P Readiness Check',     route:'tpchecks',                buttonSelector:'button[onclick*="openForm"]',    needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Charging Clearance',    formTitle:'New Charging Clearance',      route:'charging-clearances',     buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Pre-Commissioning Tests',formTitle:'New Pre-Commissioning Test', route:'precommtests',            buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Commissioning Checklist',formTitle:'New Commissioning Checklist',route:'commissioningchecklist',  buttonSelector:'button[onclick*="openChecklist"]',needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Post-Charging',         formTitle:'New Post-Charging Check',     route:'post-charging',           buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },
  { category:'Installation & Commissioning', page:'Post-Commissioning Log',formTitle:'New Post-Commissioning Entry',route:'postcommissioninglog',    buttonSelector:'button[onclick*="openAdd"]',     needsEntity:'transformer' },

  // ── Safety & Permits ──────────────────────────────────────────────────────
  { category:'Safety & Permits', page:'Permits (PTW)',    formTitle:'Issue Permit to Work',     route:'ptw',           buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Safety & Permits', page:'Risk Assessment', formTitle:'New Risk Assessment',       route:'riskassessment',buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Safety & Permits', page:'Hot Work',        formTitle:'New Hot Work Permit',       route:'hotwork',       buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'project' },
  { category:'Safety & Permits', page:'LOTO',            formTitle:'New LOTO Record',           route:'loto',          buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'project' },
  { category:'Safety & Permits', page:'Incidents',       formTitle:'Log Safety Incident',       route:'incidents',     buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Safety & Permits', page:'Toolbox Talk',    formTitle:'New Toolbox Talk',          route:'toolboxtalk',   buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'project' },
  { category:'Safety & Permits', page:'Environmental Gates', formTitle:'New Environment Gate',  route:'envgates',      buttonSelector:'button[onclick*="openAdd"]' },

  // ── Condition Monitoring ──────────────────────────────────────────────────
  { category:'Condition Monitoring', page:'DGA Analysis',    formTitle:'Record DGA Sample',          route:'dga',          buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Oil Log',         formTitle:'Log Oil Entry',              route:'oillog',       buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Oil Treatment',   formTitle:'Log Oil Treatment Session',  route:'oiltreatment', buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Oil Quality',     formTitle:'New Oil Quality Report',     route:'oilquality',   buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Tap Changer',     formTitle:'Log OLTC Entry',             route:'tapchanger',   buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Health Index',    formTitle:'New Health Assessment',      route:'healthindex',  buttonSelector:'button[onclick*="showAssessment"],button[onclick*="openAdd"]', needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Insulation Aging',formTitle:'New Insulation Assessment',  route:'insulationaging',buttonSelector:'button[onclick*="openAdd"]', needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Load Profile',    formTitle:'Add Reading',                route:'loadprofile',  buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Energy Meter',    formTitle:'Log Meter Reading',          route:'energymeter',  buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Thermal Imaging', formTitle:'New Thermal Inspection',     route:'thermal',      buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Sensors',         formTitle:'Add Sensor',                 route:'sensors',      buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },
  { category:'Condition Monitoring', page:'Weather Log',     formTitle:'Log Weather Reading',        route:'weatherlog',   buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'project' },

  // ── Testing & Diagnostics ─────────────────────────────────────────────────
  { category:'Testing & Diagnostics', page:'Relay Tests',         formTitle:'New Relay Test',              route:'relaytest',         buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Cable Tests',         formTitle:'New Cable Test',              route:'cabletests',        buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Partial Discharge',   formTitle:'New PD Test',                 route:'pdtest',            buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Dielectric Tests',    formTitle:'New Dielectric / HV Test',    route:'dielectrictest',    buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Bushing Tests',       formTitle:'New Bushing Assessment',      route:'bushingtest',       buttonSelector:'button[onclick*="openNew"],button[onclick*="openAdd"]', needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Short Circuit',       formTitle:'New Short Circuit Record',    route:'shortcircuit',      buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Testing & Diagnostics', page:'Noise / Vibration',   formTitle:'New Measurement',             route:'noisevib',          buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Protection Settings', formTitle:'New Protection Settings',     route:'protectionsettings',buttonSelector:'button[onclick*="openNew"]',     needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Loading Guide',       formTitle:'New Thermal Calculation',     route:'loadingguide',      buttonSelector:'button[onclick*="openAdd"]',    needsEntity:'transformer' },
  { category:'Testing & Diagnostics', page:'Efficiency Calc',     formTitle:'New Efficiency Calculation',  route:'efficiencycalc',    buttonSelector:'button[onclick*="openCalc"],button[onclick*="openAdd"]' },
  { category:'Testing & Diagnostics', page:'Calibration',         formTitle:'Add Instrument',              route:'calibration',       buttonSelector:'button[onclick*="openAdd"]' },

  // ── Site Operations ───────────────────────────────────────────────────────
  { category:'Site Operations', page:'Defects',       formTitle:'Log New Defect',     route:'defects',      buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Site Operations', page:'Punch List',    formTitle:'New Punch Item',      route:'punchlist',    buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Site Operations', page:'Photo Log',     formTitle:'Log Site Photo',      route:'photolog',     buttonSelector:'button[onclick*="openAdd"]',  needsEntity:'project' },
  { category:'Site Operations', page:'Shift Handover',formTitle:'New Shift Handover',  route:'shifthandover',buttonSelector:'button[onclick*="openAdd"]',  needsEntity:'project' },
  { category:'Site Operations', page:'Visitors',      formTitle:'Register Visitor',    route:'visitors',     buttonSelector:'button[onclick*="openAdd"]',  needsEntity:'project' },
  { category:'Site Operations', page:'Attendance',    formTitle:'Site Check-In',        route:'attendance',   buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Site Operations', page:'Deviations',    formTitle:'Log Deviation',        route:'deviations',   buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Site Operations', page:'T&P Inventory', formTitle:'Add T&P Item',         route:'tandp-inventory',buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Site Operations', page:'Alarm Manager', formTitle:'Alarm Configuration',  route:'alarmmanager', buttonSelector:'button[onclick*="openConfig"],button[onclick*="openAdd"]', needsEntity:'transformer' },
  { category:'Site Operations', page:'Incidents',     formTitle:'Log Safety Incident',  route:'incidents',    buttonSelector:'button[onclick*="openAdd"]' },

  // ── Assets & Resources ────────────────────────────────────────────────────
  { category:'Assets & Resources', page:'Spare Parts',  formTitle:'Add Spare Part',           route:'spareparts',   buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Assets & Resources', page:'Materials',    formTitle:'Add Catalog Item',          route:'materials',    buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Assets & Resources', page:'Procurement',  formTitle:'Raise Purchase Order',      route:'procurement',  buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Assets & Resources', page:'Equipment',    formTitle:'Add Equipment',             route:'equipment',    buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Assets & Resources', page:'Warranty',     formTitle:'Raise Warranty Claim',      route:'warranty',     buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Assets & Resources', page:'Substation',   formTitle:'Add Substation Bay',        route:'substation',   buttonSelector:'button[onclick*="openAdd"]',  needsEntity:'project' },

  // ── Reporting & Analytics ─────────────────────────────────────────────────
  { category:'Reporting & Analytics', page:'Daily Reports',    formTitle:'New Daily Report',     route:'dailyreport',     buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'project' },
  { category:'Reporting & Analytics', page:'Milestones',       formTitle:'Add Milestone',         route:'milestones',      buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'project' },
  { category:'Reporting & Analytics', page:'Handover Report',  formTitle:'Create Handover Report',route:'handoverreport',  buttonSelector:'button[onclick*="openCreate"],button[onclick*="openAdd"]', needsEntity:'project' },
  { category:'Reporting & Analytics', page:'Performance Report',formTitle:'Record Performance Test',route:'performancereport',buttonSelector:'button[onclick*="openAdd"]',needsEntity:'transformer' },
  { category:'Reporting & Analytics', page:'Work Certificate', formTitle:'Create Work Certificate',route:'workcertificate', buttonSelector:'button[onclick*="openCreate"],button[onclick*="openAdd"]' },
  { category:'Reporting & Analytics', page:'Cost Tracker',     formTitle:'Add Budget Line',       route:'costtracker',     buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'project' },
  { category:'Reporting & Analytics', page:'Failure Analysis', formTitle:'New RCA Report',         route:'failureanalysis', buttonSelector:'button[onclick*="openAdd"]',   needsEntity:'transformer' },

  // ── Administration ────────────────────────────────────────────────────────
  { category:'Administration', page:'Users',     formTitle:'Add User',           route:'users',     buttonSelector:'button[onclick*="openCreate"]' },
  { category:'Administration', page:'Templates', formTitle:'Apply Template',     route:'templates', buttonSelector:'button[onclick*="openApply"]' },
  { category:'Administration', page:'Documents', formTitle:'Register Document',  route:'documents', buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Administration', page:'Training',  formTitle:'Add Training Course', route:'training',  buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Administration', page:'Contacts',  formTitle:'Add Contact',         route:'contacts',  buttonSelector:'button[onclick*="openAdd"]' },
  { category:'Administration', page:'Schedule',  formTitle:'Add Schedule Event',  route:'schedule',  buttonSelector:'button[onclick*="openAdd"]' },
];

// ── Main ──────────────────────────────────────────────────────────────────────
const screenshotsDir = path.join(__dirname, 'screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const server = await startServer();
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

// Login
console.log('Logging in…');
await page.goto(`http://localhost:${PORT}/`);
await page.waitForLoadState('networkidle');
await page.fill('#login-email', 'admin@tfsp.com');
await page.fill('#login-password', 'admin123');
await page.click('button[type="submit"]');
await page.waitForTimeout(2000);

// Grab real entity IDs from the seeded DB
const { transformerId, projectId } = await page.evaluate(() => {
  const transformers = DB.all('transformers');
  const projects     = DB.all('projects');
  return {
    transformerId: transformers[0]?.id ?? null,
    projectId:     projects[0]?.id ?? null,
  };
});
console.log(`Using transformer: ${transformerId}, project: ${projectId}`);

// ── Screenshot each form ──────────────────────────────────────────────────────
const results = [];

for (const f of FORMS) {
  const slug = `form_${f.route.replace(/\//g,'_').replace(/^_/,'')}_${f.formTitle.replace(/[^a-z0-9]+/gi,'_').toLowerCase()}`;
  const filename = `${slug}.png`;
  const filepath = path.join(screenshotsDir, filename);

  console.log(`  ${f.category} › ${f.page} › ${f.formTitle}`);

  try {
    // Navigate to the base route
    let route = f.route;
    await page.evaluate(r => { location.hash = '/' + r; }, route);
    await page.waitForTimeout(800);

    // If the page needs an entity context, set the first available selector option
    if (f.needsEntity) {
      const selectSel = f.needsEntity === 'transformer'
        ? 'select[id*="transformer"],select[id*="Transformer"],select[name*="transformer"]'
        : 'select[id*="project"],select[id*="Project"],select[name*="project"]';

      const selectEl = await page.$(selectSel);
      if (selectEl) {
        const entityId = f.needsEntity === 'transformer' ? transformerId : projectId;
        if (entityId) {
          await selectEl.selectOption({ value: entityId }).catch(async () => {
            // fallback: pick first non-empty option
            const opts = await selectEl.$$('option:not([value=""])');
            if (opts.length) {
              const val = await opts[0].getAttribute('value');
              await selectEl.selectOption({ value: val }).catch(() => {});
            }
          });
          await page.waitForTimeout(600);
        }
      }
    }

    // Try each selector (comma-separated list)
    const selectors = f.buttonSelector.split(',').map(s => s.trim());
    let clicked = false;
    for (const sel of selectors) {
      const btn = await page.$(sel);
      if (btn && await btn.isVisible()) {
        await btn.click();
        clicked = true;
        break;
      }
    }

    if (!clicked) {
      // Fallback: look for any visible button containing + / New / Add / Log / Create / Record
      const fallbackBtn = await page.$(
        'button:not([disabled]):not(.btn-icon)'
      );
      const allBtns = await page.$$('button:not([disabled])');
      for (const btn of allBtns) {
        const txt = (await btn.textContent() || '').trim();
        if (/^\+|new|add|log|create|record|issue|raise|register/i.test(txt) && await btn.isVisible()) {
          await btn.click();
          clicked = true;
          break;
        }
      }
    }

    if (!clicked) {
      console.log(`    ⚠ no button found — skipping`);
      continue;
    }

    // Wait for modal to appear
    await page.waitForSelector('#modal-overlay:not(.hidden)', { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);

    // Check if modal is actually visible
    const modalVisible = await page.isVisible('#modal-overlay');
    if (!modalVisible) {
      console.log(`    ⚠ modal did not open — skipping`);
      // Close anything that might have changed
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      continue;
    }

    // Screenshot
    await page.screenshot({ path: filepath });
    results.push({ ...f, filename });

    // Dismiss modal
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

  } catch (err) {
    console.log(`    ✗ error: ${err.message}`);
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(200);
  }
}

await browser.close();
server.close();

console.log(`\nCaptured ${results.length} form screenshots.`);

// ── Append forms section to system_overview.html ──────────────────────────────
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

// Group by category
const groups = [];
const seen = new Map();
for (const r of results) {
  if (!seen.has(r.category)) {
    const g = { category: r.category, forms: [] };
    groups.push(g);
    seen.set(r.category, g);
  }
  seen.get(r.category).forms.push(r);
}

const formsTocItems = groups.map(g => {
  const color = CATEGORY_COLORS[g.category] || '#334155';
  const items = g.forms.map(f => {
    const anchor = `form-${f.filename.replace('.png','')}`;
    return `<li><a href="#${anchor}">${f.page} — ${f.formTitle}</a></li>`;
  }).join('');
  return `<li class="toc-cat"><span style="color:${color}">${g.category}</span><ul>${items}</ul></li>`;
}).join('');

const formsSections = groups.map(g => {
  const color = CATEGORY_COLORS[g.category] || '#334155';
  const cards = g.forms.map(f => {
    const anchor = `form-${f.filename.replace('.png','')}`;
    return `
      <div class="card" id="${anchor}">
        <div class="card-header">
          <span class="badge" style="background:${color}">${g.category}</span>
          <h3>${f.page} — ${f.formTitle}</h3>
          <code>/${f.route}</code>
        </div>
        <div class="card-img">
          <img src="screenshots/${f.filename}" alt="${f.formTitle}" loading="lazy" />
        </div>
      </div>`;
  }).join('');
  return `
    <section class="category-section">
      <h2 class="cat-heading" style="border-color:${color};color:${color}">${g.category}</h2>
      <div class="cards">${cards}</div>
    </section>`;
}).join('');

// Read existing HTML and inject the forms section before </body>
let html = fs.readFileSync(path.join(__dirname, 'system_overview.html'), 'utf8');

// Add forms TOC entries after existing TOC
const formsTocBlock = `
    <li style="margin-top:18px;padding-top:14px;border-top:1px solid #e2e8f0">
      <span style="font-size:.72rem;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:#334155">
        — Forms &amp; Modals —
      </span>
      <ul style="margin-top:8px">${formsTocItems}</ul>
    </li>`;
html = html.replace('</ul>\n  </nav>', formsTocBlock + '\n  </ul>\n  </nav>');

// Add a divider + forms sections heading + all form sections before </div></div>
const formsBlock = `
    <div style="margin:60px 0 24px;padding:20px 0 16px;border-top:3px solid #e2e8f0">
      <h1 style="font-size:2rem;font-weight:800;color:#1e293b">Forms &amp; Modals</h1>
      <p style="color:#64748b;margin-top:6px">${results.length} form modals captured across ${groups.length} categories</p>
    </div>
    ${formsSections}
  </div><!-- end .main -->
</div><!-- end .wrapper -->`;

html = html.replace('  </div><!-- end .main -->\n</div><!-- end .wrapper -->', formsBlock);

fs.writeFileSync(path.join(__dirname, 'system_overview.html'), html, 'utf8');
console.log('Updated system_overview.html');

// Regenerate DOCX
console.log('Regenerating system_overview.docx…');
execSync('pandoc system_overview.html -o system_overview.docx --resource-path=.', { cwd: __dirname });
console.log('Done! system_overview.docx updated.');
