import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const COLORS = {
  'Overview':'#4f46e5','Installation & Commissioning':'#0369a1',
  'Safety & Permits':'#b45309','Condition Monitoring':'#0f766e',
  'Testing & Diagnostics':'#7c3aed','Site Operations':'#be185d',
  'Assets & Resources':'#15803d','Reporting & Analytics':'#c2410c',
  'Administration':'#475569',
};

const META = {
  'form_projects_new_project':                             {cat:'Overview',                     page:'Projects',           title:'New Project'},
  'form_transformers_add_transformer':                     {cat:'Overview',                     page:'Transformers',       title:'Add Transformer'},
  'form_workorders_new_work_order':                        {cat:'Overview',                     page:'Work Orders',        title:'New Work Order'},
  'form_transportationlog_new_transport_log':              {cat:'Installation & Commissioning', page:'Transport Log',      title:'New Transport Log'},
  'form_receiptinspection_new_receipt_inspection':         {cat:'Installation & Commissioning', page:'Receipt Inspection', title:'New Receipt Inspection'},
  'form_foundation-checks_new_foundation_check':           {cat:'Installation & Commissioning', page:'Foundation Checks',  title:'New Foundation Check'},
  'form_tank-checks_new_tank_check':                       {cat:'Installation & Commissioning', page:'Tank Checks',        title:'New Tank Check'},
  'form_erectionlog_new_erection_log_entry':               {cat:'Installation & Commissioning', page:'Erection Log',       title:'New Erection Log Entry'},
  'form_erectiondevicechecks_new_device_ir_check':         {cat:'Installation & Commissioning', page:'Device IR Checks',   title:'New Device IR Check'},
  'form_vacuumprocessing_new_vacuum_processing_log':       {cat:'Installation & Commissioning', page:'Vacuum Processing',  title:'New Vacuum Processing Log'},
  'form_tpchecks_new_t_p_readiness_check':                 {cat:'Installation & Commissioning', page:'T&P Checks',         title:'New T&P Readiness Check'},
  'form_charging-clearances_new_charging_clearance':       {cat:'Installation & Commissioning', page:'Charging Clearance', title:'New Charging Clearance'},
  'form_precommtests_new_pre_commissioning_test':          {cat:'Installation & Commissioning', page:'Pre-Comm Tests',     title:'New Pre-Commissioning Test'},
  'form_commissioningchecklist_new_commissioning_checklist':{cat:'Installation & Commissioning',page:'Comm Checklist',     title:'New Commissioning Checklist'},
  'form_post-charging_new_post_charging_check':            {cat:'Installation & Commissioning', page:'Post-Charging',      title:'New Post-Charging Check'},
  'form_postcommissioninglog_new_post_commissioning_entry':{cat:'Installation & Commissioning', page:'Post-Comm Log',      title:'New Post-Commissioning Entry'},
  'form_ptw_issue_permit_to_work':                         {cat:'Safety & Permits',             page:'Permits (PTW)',      title:'Issue Permit to Work'},
  'form_riskassessment_new_risk_assessment':               {cat:'Safety & Permits',             page:'Risk Assessment',    title:'New Risk Assessment'},
  'form_hotwork_new_hot_work_permit':                      {cat:'Safety & Permits',             page:'Hot Work',           title:'New Hot Work Permit'},
  'form_loto_new_loto_record':                             {cat:'Safety & Permits',             page:'LOTO',               title:'New LOTO Record'},
  'form_incidents_log_safety_incident':                    {cat:'Safety & Permits',             page:'Incidents',          title:'Log Safety Incident'},
  'form_toolboxtalk_new_toolbox_talk':                     {cat:'Safety & Permits',             page:'Toolbox Talk',       title:'New Toolbox Talk'},
  'form_envgates_new_environment_gate':                    {cat:'Safety & Permits',             page:'Env Gates',          title:'New Environment Gate'},
  'form_dga_record_dga_sample':                            {cat:'Condition Monitoring',         page:'DGA Analysis',       title:'Record DGA Sample'},
  'form_oillog_log_oil_entry':                             {cat:'Condition Monitoring',         page:'Oil Log',            title:'Log Oil Entry'},
  'form_oiltreatment_log_oil_treatment_session':           {cat:'Condition Monitoring',         page:'Oil Treatment',      title:'Log Oil Treatment Session'},
  'form_oilquality_new_oil_quality_report':                {cat:'Condition Monitoring',         page:'Oil Quality',        title:'New Oil Quality Report'},
  'form_tapchanger_log_oltc_entry':                        {cat:'Condition Monitoring',         page:'Tap Changer',        title:'Log OLTC Entry'},
  'form_healthindex_new_health_assessment':                {cat:'Condition Monitoring',         page:'Health Index',       title:'New Health Assessment'},
  'form_insulationaging_new_insulation_assessment':        {cat:'Condition Monitoring',         page:'Insulation Aging',   title:'New Insulation Assessment'},
  'form_loadprofile_add_reading':                          {cat:'Condition Monitoring',         page:'Load Profile',       title:'Add Reading'},
  'form_energymeter_log_meter_reading':                    {cat:'Condition Monitoring',         page:'Energy Meter',       title:'Log Meter Reading'},
  'form_thermal_new_thermal_inspection':                   {cat:'Condition Monitoring',         page:'Thermal Imaging',    title:'New Thermal Inspection'},
  'form_sensors_add_sensor':                               {cat:'Condition Monitoring',         page:'Sensors',            title:'Add Sensor'},
  'form_weatherlog_log_weather_reading':                   {cat:'Condition Monitoring',         page:'Weather Log',        title:'Log Weather Reading'},
  'form_relaytest_new_relay_test':                         {cat:'Testing & Diagnostics',        page:'Relay Tests',        title:'New Relay Test'},
  'form_cabletests_new_cable_test':                        {cat:'Testing & Diagnostics',        page:'Cable Tests',        title:'New Cable Test'},
  'form_pdtest_new_pd_test':                               {cat:'Testing & Diagnostics',        page:'Partial Discharge',  title:'New PD Test'},
  'form_dielectrictest_new_dielectric_hv_test':            {cat:'Testing & Diagnostics',        page:'Dielectric Tests',   title:'New Dielectric / HV Test'},
  'form_bushingtest_new_bushing_assessment':               {cat:'Testing & Diagnostics',        page:'Bushing Tests',      title:'New Bushing Assessment'},
  'form_shortcircuit_new_short_circuit_record':            {cat:'Testing & Diagnostics',        page:'Short Circuit',      title:'New Short Circuit Record'},
  'form_noisevib_new_measurement':                         {cat:'Testing & Diagnostics',        page:'Noise / Vibration',  title:'New Measurement'},
  'form_protectionsettings_new_protection_settings':       {cat:'Testing & Diagnostics',        page:'Protection Settings',title:'New Protection Settings'},
  'form_loadingguide_new_thermal_calculation':             {cat:'Testing & Diagnostics',        page:'Loading Guide',      title:'New Thermal Calculation'},
  'form_efficiencycalc_new_efficiency_calculation':        {cat:'Testing & Diagnostics',        page:'Efficiency Calc',    title:'New Efficiency Calculation'},
  'form_calibration_add_instrument':                       {cat:'Testing & Diagnostics',        page:'Calibration',        title:'Add Instrument'},
  'form_defects_log_new_defect':                           {cat:'Site Operations',              page:'Defects',            title:'Log New Defect'},
  'form_punchlist_new_punch_item':                         {cat:'Site Operations',              page:'Punch List',         title:'New Punch Item'},
  'form_photolog_log_site_photo':                          {cat:'Site Operations',              page:'Photo Log',          title:'Log Site Photo'},
  'form_shifthandover_new_shift_handover':                 {cat:'Site Operations',              page:'Shift Handover',     title:'New Shift Handover'},
  'form_visitors_register_visitor':                        {cat:'Site Operations',              page:'Visitors',           title:'Register Visitor'},
  'form_attendance_site_check_in':                         {cat:'Site Operations',              page:'Attendance',         title:'Site Check-In'},
  'form_deviations_log_deviation':                         {cat:'Site Operations',              page:'Deviations',         title:'Log Deviation'},
  'form_tandp-inventory_add_t_p_item':                     {cat:'Site Operations',              page:'T&P Inventory',      title:'Add T&P Item'},
  'form_alarmmanager_alarm_configuration':                 {cat:'Site Operations',              page:'Alarm Manager',      title:'Alarm Configuration'},
  'form_spareparts_add_spare_part':                        {cat:'Assets & Resources',           page:'Spare Parts',        title:'Add Spare Part'},
  'form_materials_add_catalog_item':                       {cat:'Assets & Resources',           page:'Materials',          title:'Add Catalog Item'},
  'form_procurement_raise_purchase_order':                 {cat:'Assets & Resources',           page:'Procurement',        title:'Raise Purchase Order'},
  'form_equipment_add_equipment':                          {cat:'Assets & Resources',           page:'Equipment',          title:'Add Equipment'},
  'form_warranty_raise_warranty_claim':                    {cat:'Assets & Resources',           page:'Warranty',           title:'Raise Warranty Claim'},
  'form_substation_add_substation_bay':                    {cat:'Assets & Resources',           page:'Substation',         title:'Add Substation Bay'},
  'form_dailyreport_new_daily_report':                     {cat:'Reporting & Analytics',        page:'Daily Reports',      title:'New Daily Report'},
  'form_milestones_add_milestone':                         {cat:'Reporting & Analytics',        page:'Milestones',         title:'Add Milestone'},
  'form_handoverreport_create_handover_report':            {cat:'Reporting & Analytics',        page:'Handover Report',    title:'Create Handover Report'},
  'form_performancereport_record_performance_test':        {cat:'Reporting & Analytics',        page:'Performance Report', title:'Record Performance Test'},
  'form_workcertificate_create_work_certificate':          {cat:'Reporting & Analytics',        page:'Work Certificate',   title:'Create Work Certificate'},
  'form_costtracker_add_budget_line':                      {cat:'Reporting & Analytics',        page:'Cost Tracker',       title:'Add Budget Line'},
  'form_failureanalysis_new_rca_report':                   {cat:'Reporting & Analytics',        page:'Failure Analysis',   title:'New RCA Report'},
  'form_users_add_user':                                   {cat:'Administration',               page:'Users',              title:'Add User'},
  'form_templates_apply_template':                         {cat:'Administration',               page:'Templates',          title:'Apply Template'},
  'form_documents_register_document':                      {cat:'Administration',               page:'Documents',          title:'Register Document'},
  'form_training_add_training_course':                     {cat:'Administration',               page:'Training',           title:'Add Training Course'},
  'form_contacts_add_contact':                             {cat:'Administration',               page:'Contacts',           title:'Add Contact'},
  'form_schedule_add_schedule_event':                      {cat:'Administration',               page:'Schedule',           title:'Add Schedule Event'},
};

// Collect actual captured screenshots
const shots = fs.readdirSync(path.join(dir, 'screenshots'))
  .filter(f => f.startsWith('form_') && f.endsWith('.png'))
  .sort();

console.log(`Found ${shots.length} form screenshots`);

// Group by category in defined order
const catOrder = Object.keys(COLORS);
const groupMap = new Map();
for (const filename of shots) {
  const key = filename.replace('.png', '');
  const meta = META[key] || { cat: 'Other', page: key, title: key };
  if (!groupMap.has(meta.cat)) groupMap.set(meta.cat, []);
  groupMap.get(meta.cat).push({ ...meta, filename });
}
const groups = [
  ...catOrder.filter(c => groupMap.has(c)).map(c => ({ cat: c, forms: groupMap.get(c) })),
  ...[...groupMap.keys()].filter(c => !catOrder.includes(c)).map(c => ({ cat: c, forms: groupMap.get(c) })),
];

// Build HTML sections
const formsSections = groups.map(({ cat, forms }) => {
  const color = COLORS[cat] || '#334155';
  const cards = forms.map(f => {
    const anchor = 'form-' + f.filename.replace('.png', '');
    return `
      <div class="card" id="${anchor}">
        <div class="card-header">
          <span class="badge" style="background:${color}">${cat}</span>
          <h3>${f.page} — ${f.title}</h3>
        </div>
        <div class="card-img">
          <img src="screenshots/${f.filename}" alt="${f.title}" loading="lazy" />
        </div>
      </div>`;
  }).join('');
  return `
    <section class="category-section">
      <h2 class="cat-heading" style="border-color:${color};color:${color}">${cat}</h2>
      <div class="cards">${cards}</div>
    </section>`;
}).join('');

const formsBlock = `
    <div style="margin:60px 0 24px;padding:20px 0 16px;border-top:3px solid #e2e8f0">
      <h1 style="font-size:2rem;font-weight:800;color:#1e293b">Forms &amp; Modals</h1>
      <p style="color:#64748b;margin-top:6px">${shots.length} form modals captured across ${groups.length} categories</p>
    </div>
    ${formsSections}`;

// Read HTML and inject before the closing </div></div> of .main/.wrapper
let html = fs.readFileSync(path.join(dir, 'system_overview.html'), 'utf8');

// The page HTML ends with:  ...cards</div>\n    </section>\n  </div>\n</div>\n\n</body>
// We inject the formsBlock right before the final   </div>\n</div>\n\n</body>
const MARKER = '  </div>\n</div>\n\n</body>';
if (!html.includes(MARKER)) {
  // fallback: inject before </body>
  html = html.replace('</body>', formsBlock + '\n  </div>\n</div>\n\n</body>');
} else {
  html = html.replace(MARKER, formsBlock + '\n  ' + MARKER.replace(/^\s+/, ''));
}

fs.writeFileSync(path.join(dir, 'system_overview.html'), html, 'utf8');
console.log('HTML updated.');

// Regenerate DOCX
console.log('Generating DOCX…');
execSync('pandoc system_overview.html -o system_overview.docx --resource-path=.', { cwd: dir });
console.log('Done. DOCX regenerated.');
