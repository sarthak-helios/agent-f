/**
 * seed.js — Run once on first setup: node seed.js
 * Creates admin user, demo users, domain configs, and demo work orders.
 * Safe to re-run — uses INSERT OR IGNORE so it won't overwrite existing data.
 */

const bcrypt = require('bcryptjs');
const db = require('./db');

// ─── Domain Configs ──────────────────────────────────────────────────────────

const TELECOM_PROMPT_CONFIG = {
  brief_writer_role: "Brief Writer for telecom field service",
  brief_writer_context: "The technician is a field engineer attending to telecommunications infrastructure. Focus on network layer analysis, signal quality, and equipment fault isolation.",
  nba_planner_role: "Next Best Action Planner for telecom field technician",
  carry_list_hints: {
    "Broadband/WiFi": "test laptop, ethernet cable, WiFi analyzer, spare router (opt)",
    "Fiber": "OTDR, splice kit, fiber cleaner, spare fiber, safety vest",
    "GPON/ONT": "power meter, spare ONT, patch cables",
    "POP/infra": "console cable, laptop, SFP modules, loopback plugs",
    "New install": "ONT/router, mounting hardware, drop cable, ties",
    "Voice/SIP": "test handset, ethernet cable, SIP client laptop",
    "Leased line/Enterprise": "console cable, test laptop, patch cables, loopback plug, SFP module (opt)"
  },
  closure_role: "Closure Extractor for telecom field service system",
  back_office_role: "Back Office Summary Writer for telecom field service system",
  technician_label: "technician",
  asset_label: "network equipment",
  visit_label: "site visit"
};

const TELECOM_FIELD_LABELS = {
  asset_type: "Equipment Type",
  asset_model: "Model",
  plan_name: "Service Plan",
  plan_speed: "Speed",
  monthly_value: "Monthly Value"
};

const MEDICAL_PROMPT_CONFIG = {
  brief_writer_role: "Clinical Engineering Brief Writer for biomedical equipment service",
  brief_writer_context: "The technician is a clinical engineer attending to a medical device in a healthcare facility. Patient safety is the highest priority. All work must comply with biomedical safety standards. Avoid scheduling work that could interrupt active patient care without prior ward coordination.",
  nba_planner_role: "Clinical Engineer Action Planner for medical device maintenance and repair",
  carry_list_hints: {
    "Ventilator/Respiratory": "O2/flow sensor tester, calibration kit, spare valves, leak test equipment, service manual",
    "Patient Monitor/ECG": "ECG simulator, calibration leads, spare electrodes, battery tester, electrical safety analyser",
    "Infusion Pump": "pressure calibrator, flow accuracy tester, spare battery, spare tubing set",
    "Imaging Equipment": "phantom test object, calibration software (on laptop), radiation dosimeter, service manual",
    "General Biomedical": "multimeter, insulation tester, electrical safety analyser, laptop with device service software"
  },
  closure_role: "Clinical Closure Extractor for biomedical equipment service records",
  back_office_role: "Back Office Summary Writer for biomedical field service records",
  technician_label: "clinical engineer",
  asset_label: "medical device",
  visit_label: "ward/department visit"
};

const MEDICAL_FIELD_LABELS = {
  asset_type: "Device Type",
  asset_model: "Device Model",
  plan_name: "Service Contract",
  plan_speed: "N/A",
  monthly_value: "Contract Value"
};

// ─── Demo Work Orders ─────────────────────────────────────────────────────────

const TELECOM_WORK_ORDERS = [
  {
    workorderid: "WO-2026-TEL-0001", jobtype: "Outage Repair", location: "GreenVista Apartments - Tower C, Pune",
    priority: "P1", appointmentwindow: "2026-02-25 09:00-11:00", sitetype: "Multi-dwelling Unit",
    assettype: "OLT - ZTE C320", assetmodel: "ZTE C320", assetserialnumber: "ZTE-C320-PUN-0042",
    reporteddescription: "Complete loss of broadband for entire Tower C (47 units). Residents reporting no connectivity since 06:30. Building manager on site.",
    siteaccessnotes: "Security gate — call Mr. Pawar on 9876543210. Rooftop OLT cabinet key at reception desk.",
    jobnotes: "Third outage this quarter for this OLT. Previous tickets: WO-2026-TEL-0989 (Jan), WO-2026-TEL-1021 (Feb).",
    customerhistory: "Premium SLA customer. Repeat outages flagged by account manager. Escalation risk if not resolved within window.",
    distancekm: 0
  },
  {
    workorderid: "WO-2026-TEL-0002", jobtype: "Customer Broadband Repair", location: "Individual Home - HSR Layout, Bengaluru",
    priority: "P2", appointmentwindow: "2026-02-25 14:00-16:00", sitetype: "Residential - Individual Home",
    assettype: "ONT - Huawei HG8245H", assetmodel: "HG8245H", assetserialnumber: "HW-ONT-BLR-7821",
    reporteddescription: "Intermittent drops every 30-40 minutes. Speed tests showing 12 Mbps vs subscribed 100 Mbps. Customer works from home.",
    siteaccessnotes: "Ring bell at gate. Mrs. Sharma will be home. Dog in backyard — keep gate closed.",
    jobnotes: "Helpdesk ran remote diagnostics — ONT showing high optical attenuation (-29 dBm). Customer called helpdesk 3 times this week.",
    customerhistory: "Customer for 4 years. No previous on-site visits.",
    distancekm: 14
  },
  {
    workorderid: "WO-2026-TEL-0003", jobtype: "Fiber Repair", location: "Ring Road - Near Metro Pillar 214, Hyderabad",
    priority: "P1", appointmentwindow: "2026-02-26 10:00-13:00", sitetype: "Underground Fiber - Road",
    assettype: "Fiber Cable - 48-core SM", assetmodel: "Corning SMF-28", assetserialnumber: "FIB-HYD-RR-214",
    reporteddescription: "OTDR alarm — break at ~2.3 km from splice box near pillar 214. Likely caused by GHMC road excavation. ~340 customers affected.",
    siteaccessnotes: "Coordinate with GHMC site engineer Rajesh (9988776655). JCB required. Night work not permitted.",
    jobnotes: "GHMC permit ref: HYD/GHMC/2026/0341. Police NOC obtained. B2B customers on route include 3 hospitals.",
    customerhistory: "P1 SLA breach already triggered. NOC escalated.",
    distancekm: 22
  },
  {
    workorderid: "WO-2026-TEL-0004", jobtype: "POP Site Visit", location: "ISP POP - Phase 2, Noida",
    priority: "P2", appointmentwindow: "2026-02-26 15:00-17:00", sitetype: "POP / Exchange",
    assettype: "Core Switch - Cisco Catalyst 9300", assetmodel: "Catalyst 9300-48P", assetserialnumber: "FOC2248X0NK",
    reporteddescription: "Planned maintenance: firmware upgrade on core switch, patch panel audit, and UPS battery thermal check.",
    siteaccessnotes: "Biometric access — fingerprint registered. Site manager Amit: 9123456789.",
    jobnotes: "Firmware: IOS-XE 17.9.4a. Window approved 15:00-17:00. Rollback plan documented.",
    customerhistory: "N/A — internal infrastructure.",
    distancekm: 18
  },
  {
    workorderid: "WO-2026-TEL-0005", jobtype: "GPON Capacity Check", location: "OLT Site - Sector 62, Gurugram",
    priority: "P3", appointmentwindow: "2026-02-27 09:00-11:00", sitetype: "OLT Cabinet - Street",
    assettype: "OLT - Nokia 7360 ISAM FX", assetmodel: "7360 ISAM FX-4", assetserialnumber: "NOK-OLT-GGN-062",
    reporteddescription: "PON ports at 88% capacity on 3 of 4 line cards. Port utilization audit required before new subscriber connections approved.",
    siteaccessnotes: "Street cabinet — padlock key tagged GGN-062. Safe for daytime work.",
    jobnotes: "Bring port audit template (Form OPS-47). Estimated 90 mins.",
    customerhistory: "N/A — capacity planning.",
    distancekm: 12
  },
  {
    workorderid: "WO-2026-TEL-0006", jobtype: "CPE Replacement", location: "Small Office - Andheri East, Mumbai",
    priority: "P2", appointmentwindow: "2026-02-27 12:00-14:00", sitetype: "SME Office",
    assettype: "Router - Cisco RV340", assetmodel: "RV340", assetserialnumber: "CSC-RV340-MUM-5512",
    reporteddescription: "Router hardware fault confirmed remotely — rebooting every 4-6 hours. Replacement unit pre-staged at Andheri depot.",
    siteaccessnotes: "3rd floor, no lift. IT manager Priya present. Old router to be returned to depot.",
    jobnotes: "Config backup taken. New unit pre-configured with same IP scheme. Swap ~20 mins.",
    customerhistory: "Business customer. Last visit 8 months ago (initial install).",
    distancekm: 9
  },
  {
    workorderid: "WO-2026-TEL-0007", jobtype: "Signal Level Test", location: "Sunrise Residency - Block A, Chennai",
    priority: "P3", appointmentwindow: "2026-02-28 08:00-10:00", sitetype: "Multi-dwelling Unit",
    assettype: "Splitter + ONT - Multiple units", assetmodel: "1:8 PLC Splitter", assetserialnumber: "SPL-CHN-SR-A",
    reporteddescription: "3 residents in Block A reporting slow speeds 7-9 PM peak. Signal within spec but splitter suspected degraded.",
    siteaccessnotes: "Security grants access. Apts: A-201, A-304, A-412. Residents notified.",
    jobnotes: "Take optical power meter. Compare against commissioning baseline.",
    customerhistory: "Block A commissioned 14 months ago. No previous complaints.",
    distancekm: 15
  },
  {
    workorderid: "WO-2026-TEL-0008", jobtype: "Backhaul Link Repair", location: "Telecom Tower - East Bypass, Kolkata",
    priority: "P1", appointmentwindow: "2026-02-28 15:00-18:00", sitetype: "Telecom Tower",
    assettype: "Microwave Radio - Ericsson MINI-LINK", assetmodel: "MINI-LINK 6352", assetserialnumber: "ERI-ML-KOL-EB07",
    reporteddescription: "Backhaul link down since 14:20. RSL dropped 18 dB — possible antenna misalignment after last night's storm. 1,200 subscribers affected.",
    siteaccessnotes: "Safety harness required (in depot van). Climbing only 15:00-17:30. Site engineer Debashis on site.",
    jobnotes: "Check mounts and waveguide connectors first. Two technicians needed for re-alignment if confirmed.",
    customerhistory: "Critical site — feeds 3 downstream small cells. Escalated to NOC.",
    distancekm: 31
  },
  {
    workorderid: "WO-2026-TEL-0009", jobtype: "Voice Service Issue", location: "CloudKitchen Hub - Sitapura, Jaipur",
    priority: "P2", appointmentwindow: "2026-03-01 11:00-13:00", sitetype: "Commercial - Food Industry",
    assettype: "IP-PBX - Grandstream UCM6304", assetmodel: "UCM6304", assetserialnumber: "GS-UCM-JAI-0089",
    reporteddescription: "Incoming calls dropping after 45 seconds since ISP maintenance 3 days ago. Outgoing fine. 200+ orders/day taken by phone.",
    siteaccessnotes: "Ask for kitchen manager Sunita. Busy 12-1 PM — minimise disruption.",
    jobnotes: "Likely SIP session timer misconfiguration after ISP firmware push. Check UCM SIP trunk settings.",
    customerhistory: "Escalated to account manager. Business-critical — losing revenue per dropped call.",
    distancekm: 27
  },
  {
    workorderid: "WO-2026-TEL-0010", jobtype: "FTTH New Install", location: "New Home - Whitefield, Bengaluru",
    priority: "P4", appointmentwindow: "2026-03-02 09:00-11:00", sitetype: "Residential - New Build",
    assettype: "ONT - Huawei EG8145V5", assetmodel: "EG8145V5", assetserialnumber: "PENDING-ASSIGN",
    reporteddescription: "New FTTH connection, 300 Mbps plan. Building pre-ducted. ONT location agreed as living room.",
    siteaccessnotes: "Mr. Arjun Mehta: 9876501234. Flat 7th floor, lift available.",
    jobnotes: "Standard install kit. Issue Wi-Fi credentials card. Photograph installation.",
    customerhistory: "New customer — referred by existing subscriber.",
    distancekm: 19
  }
];

const MEDICAL_WORK_ORDERS = [
  {
    workorderid: "WO-2026-MED-0001", jobtype: "Preventive Maintenance", location: "ICU - Ward 4B, Apollo Hospital, Mumbai",
    priority: "P1", appointmentwindow: "2026-06-16 07:00-09:00", sitetype: "Intensive Care Unit",
    assettype: "Ventilator", assetmodel: "Draeger Evita V800", assetserialnumber: "DRG-V800-MUM-0041",
    reporteddescription: "Scheduled 6-month PM due. Device has 4,200 hours since last service. Low-pressure alarm triggered twice last week — no clinical event but flagged by nursing staff.",
    siteaccessnotes: "Coordinate with ICU charge nurse before starting. Work window 07:00-09:00 only (pre-rounds). Do not disconnect device if any patient is on ventilatory support — reschedule.",
    jobnotes: "PM checklist ref: PM-VENT-001. Replace O2 sensor (last replaced 12 months ago). Check exhalation valve and flow sensor. Run full self-test after service.",
    customerhistory: "Device is 3 years old. Previous PM 6 months ago — exhalation valve cleaned, no parts replaced.",
    distancekm: 0
  },
  {
    workorderid: "WO-2026-MED-0002", jobtype: "Corrective Maintenance", location: "Cardiology OPD, Fortis Hospital, Bengaluru",
    priority: "P2", appointmentwindow: "2026-06-16 11:00-13:00", sitetype: "OPD Clinic",
    assettype: "ECG Machine", assetmodel: "GE MAC 5500 HD", assetserialnumber: "GE-MAC-BLR-0112",
    reporteddescription: "Lead II showing baseline wander and intermittent signal dropout during 12-lead acquisition. Other leads unaffected. Cardiologist has flagged as affecting diagnostic confidence.",
    siteaccessnotes: "Report to biomedical department (Ground Floor, Room G-04) on arrival. Device is in active clinical use — coordinate with OPD staff for a 30-minute service window.",
    jobnotes: "Suspect faulty Lead II cable or loose internal connector. Bring spare lead set (GE MAC 5500 compatible). Check electrode contact quality as secondary cause.",
    customerhistory: "Device 2 years old. No previous corrective calls. Software updated 8 months ago.",
    distancekm: 18
  },
  {
    workorderid: "WO-2026-MED-0003", jobtype: "Calibration", location: "Neonatal ICU - Block C, Narayana Health, Hyderabad",
    priority: "P1", appointmentwindow: "2026-06-17 06:30-08:30", sitetype: "Neonatal Intensive Care Unit",
    assettype: "Infusion Pump", assetmodel: "BD Alaris PCU 8015", assetserialnumber: "BD-ALR-HYD-0078",
    reporteddescription: "Annual calibration due for 3 infusion pumps in NICU bay. One unit additionally showing KVO (keep vein open) rate deviation flagged during nursing shift — rate appears 0.2 ml/hr off target.",
    siteaccessnotes: "NICU access requires hand hygiene protocol. Gowning required. Coordinate with NICU charge nurse — neonates on drips, work only when RN is present.",
    jobnotes: "Bring pressure calibrator and flow accuracy tester. Annual calibration cert must be issued for all 3 units post-service. Faulty unit (S/N BD-ALR-HYD-0078) to be prioritised.",
    customerhistory: "Last calibration 12 months ago — all 3 units passed. No in-service issues since.",
    distancekm: 22
  },
  {
    workorderid: "WO-2026-MED-0004", jobtype: "Inspection & Safety Test", location: "General Ward - Floor 3, AIIMS, New Delhi",
    priority: "P3", appointmentwindow: "2026-06-18 10:00-12:00", sitetype: "General Ward",
    assettype: "Patient Monitor", assetmodel: "Philips IntelliVue MX450", assetserialnumber: "PHI-MX450-DEL-0234",
    reporteddescription: "Routine annual electrical safety inspection for 5 bedside monitors on Floor 3. No reported faults. Compliance deadline is end of this week per hospital accreditation audit.",
    siteaccessnotes: "Ward sister Ms. Rekha to be informed before work starts. Patient presence likely — minimise noise. Electrical safety analyser required.",
    jobnotes: "Run IEC 62353 earth leakage and insulation resistance tests on all 5 units. Issue pass/fail certificate per unit. Any failure must be tagged out of service immediately.",
    customerhistory: "Last inspection 12 months ago — all 5 units passed. No faults reported in interval.",
    distancekm: 8
  },
  {
    workorderid: "WO-2026-MED-0005", jobtype: "Emergency Repair", location: "Radiology Department, Manipal Hospital, Bengaluru",
    priority: "P1", appointmentwindow: "2026-06-16 14:00-17:00", sitetype: "Radiology / Imaging",
    assettype: "Digital X-Ray System", assetmodel: "Shimadzu RADspeed Pro", assetserialnumber: "SHM-RSP-BLR-0019",
    reporteddescription: "System displaying 'Detector Communication Error' since morning. No X-rays can be acquired. Radiology department processing 60+ patients per day — backup unit at capacity.",
    siteaccessnotes: "Radiation safety — no entry during exposure. Coordinate with radiographer Mohan. Generator room key held by department head.",
    jobnotes: "Error code points to detector interface cable or DR panel. Check HF cable connections at generator and detector. Service laptop with Shimadzu service software required.",
    customerhistory: "System installed 4 years ago. Last corrective call 18 months ago — HF cable replaced. Annual PM done 2 months ago — no issues found.",
    distancekm: 14
  }
];

// ─── Seed Logic ───────────────────────────────────────────────────────────────

function seedDomainConfig(domain, displayName, promptConfig, fieldLabels) {
  db.prepare(`
    INSERT OR IGNORE INTO domain_configs (domain, display_name, prompt_config, field_labels)
    VALUES (?, ?, ?, ?)
  `).run(domain, displayName, JSON.stringify(promptConfig), JSON.stringify(fieldLabels));
  console.log(`  Domain config: ${domain}`);
}

function seedUser(username, password, displayName, domain, isAdmin = 0) {
  const hash = bcrypt.hashSync(password, 10);
  const result = db.prepare(`
    INSERT OR IGNORE INTO users (username, password_hash, display_name, domain, is_admin)
    VALUES (?, ?, ?, ?, ?)
  `).run(username, hash, displayName, domain, isAdmin);
  if (result.changes) console.log(`  User: ${username} (domain: ${domain})`);
  return db.prepare('SELECT id FROM users WHERE username = ?').get(username).id;
}

function seedWorkOrders(userId, domain, orders) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO work_orders (user_id, wo_id, domain, data)
    VALUES (?, ?, ?, ?)
  `);
  let count = 0;
  for (const wo of orders) {
    const result = insert.run(userId, wo.workorderid, domain, JSON.stringify(wo));
    if (result.changes) count++;
  }
  console.log(`  Work orders: ${count} inserted for user_id=${userId}`);
}

console.log('\n=== FieldBrief.ai Database Seed ===\n');

// 1. Domain configs
console.log('Seeding domain configs...');
seedDomainConfig('telecom', 'Telecommunications Field Service', TELECOM_PROMPT_CONFIG, TELECOM_FIELD_LABELS);
seedDomainConfig('medical', 'Biomedical Equipment Service', MEDICAL_PROMPT_CONFIG, MEDICAL_FIELD_LABELS);

// 2. Users
console.log('\nSeeding users...');
const adminId = seedUser('admin', 'admin123', 'Administrator', 'telecom', 1);
const telecomId = seedUser('telecom_demo', 'demo123', 'Telecom Demo User', 'telecom');
const medicalId = seedUser('medical_demo', 'demo123', 'Medical Demo User', 'medical');

// 3. Work orders
console.log('\nSeeding work orders...');
seedWorkOrders(telecomId, 'telecom', TELECOM_WORK_ORDERS);
seedWorkOrders(medicalId, 'medical', MEDICAL_WORK_ORDERS);

console.log('\n=== Seed complete ===');
console.log('\nDemo credentials:');
console.log('  admin        / admin123  (telecom, is_admin=1)');
console.log('  telecom_demo / demo123   (telecom)');
console.log('  medical_demo / demo123   (medical)');
console.log('');
