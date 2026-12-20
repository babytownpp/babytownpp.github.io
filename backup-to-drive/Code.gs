/**
 * Baby Town: automatic backup to Google Drive
 *
 * Runs inside Google Apps Script in the account babytown.pp@gmail.com.
 * Once a week it reads the Firebase (Firestore) data of every app and saves
 * the same JSON file that Home → "Download backup" makes, into the Drive folder
 * "Backup system". The file can be loaded back with Settings → Backup →
 * "Restore from backup", exactly like a downloaded one.
 *
 * Setup: see README.md next to this file. In short:
 *   1. Paste this file and appsscript.json into a new Apps Script project.
 *   2. Run  testBackup  once and allow the access Google asks for.
 *   3. Run  installWeeklyTrigger  once.
 */

/* ---------- settings ---------- */
const CFG = {
  projectId: 'babytown-55b45',                       // Firebase project (same as index.html)
  apiKey: 'AIzaSyCM9xnAS4d32CuMRshOhmjkitPmt4w_g2k',  // only used for the "app user" sign-in, see README
  folderName: 'Backup system',                       // Drive folder the files go into
  weekDay: 'SUNDAY',                                 // day of the weekly run
  hour: 21,                                          // hour of the weekly run (Cambodia time, see appsscript.json)
};
/* Optional Script properties (Project Settings → Script properties):
     FOLDER_ID          use this Drive folder id instead of finding the folder by name
     BACKUP_EMAIL       sign in to Firebase as this app user instead of as the Google account
     BACKUP_PASSWORD    the password of that app user
     KEEP_DAYS          move backups older than this many days to the Drive bin (empty = keep all) */

const BASE = 'https://firestore.googleapis.com/v1/projects/' + CFG.projectId + '/databases/(default)/documents';
const MAIN_COLS = ['ng', 'good', 'suppliers', 'settings', 'users', 'roles'];   // the app's S collections, same order
const ARC_COLS = ['ng', 'good'];                                                 // kept partly in "archive" bundles
const CC_SUBS = ['counts', 'countItems', 'allItems'];

/* ---------- the functions you run ---------- */

/** The weekly job. Also safe to run by hand at any time. */
function runBackup() {
  const auth = authHeaders_();
  const backup = buildBackup_(auth);
  const file = saveToDrive_(backup);
  markBackupTime_(auth);
  cleanOld_(file.getParents().next());
  console.log('Backup saved: ' + file.getName() + ' (' + Math.round(file.getSize() / 1024) + ' KB) ' + file.getUrl());
  return file;
}

/** Run this first: makes one backup now and shows what it contains. */
function testBackup() {
  const file = runBackup();
  const o = JSON.parse(file.getBlob().getDataAsString());
  console.log([
    'Returns: ' + o.ng.length + ' Not Good lines, ' + o.good.length + ' good stock lines, ' + o.suppliers.length + ' suppliers',
    'Users: ' + o.users.length + ', privileges: ' + o.roles.length,
    'Cycle Count branches: ' + (o.cyclecount || []).map(function (b) { return b.id; }).join(', '),
    'Orders: ' + o.order.orders.length + ', order rules: ' + o.order.rules.length,
    'Schemes: ' + o.scheme.schemes.length + ', photos: ' + o.scheme.pics.length,
  ].join('\n'));
}

/** Run once: makes the weekly schedule (removes an older one first). */
function installWeeklyTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('runBackup').timeBased()
    .onWeekDay(ScriptApp.WeekDay[CFG.weekDay]).atHour(CFG.hour).create();
  console.log('Weekly backup scheduled: every ' + CFG.weekDay + ' around ' + CFG.hour + ':00.');
}

/** Stops the automatic backups. */
function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runBackup') ScriptApp.deleteTrigger(t);
  });
}

/* ---------- build the backup (same shape as downloadBackup() in index.html) ---------- */

function buildBackup_(auth) {
  const o = { app: 'baby-town-apps', version: 2, exportedAt: new Date().toISOString(), madeBy: 'auto-backup' };
  const data = {};
  MAIN_COLS.forEach(function (c) { data[c] = listDocs_(auth, c); });

  /* Not Good and good stock: archived bundles first, then live records replace them by id (compose() in index.html) */
  const archive = listDocs_(auth, 'archive');
  MAIN_COLS.forEach(function (c) {
    const m = new Map();
    if (ARC_COLS.indexOf(c) >= 0) archive.forEach(function (b) { (b.data[c] || []).forEach(function (r) { m.set(r.id, r); }); });
    data[c].forEach(function (d) { m.set(d.id, d.data); });
    o[c] = Array.from(m.values());
  });

  const app = data.settings.filter(function (d) { return d.id === 'app'; })[0];
  const cfg = app ? app.data : {};
  o.cyclecount = cycleBackup_(auth, cfg);
  o.order = { orders: listDocs_(auth, 'orders'), rules: listDocs_(auth, 'order') };
  o.scheme = { schemes: listDocs_(auth, 'schemes'), pics: listDocs_(auth, 'schemepics') };
  o._company = cfg.company || 'Baby Town';
  return o;
}

function cycleBackup_(auth, cfg) {
  const docs = new Map(listDocs_(auth, 'cyclecount').map(function (d) { return [d.id, d.data]; }));
  const branches = Array.isArray(cfg.branches) && cfg.branches.length ? cfg.branches : ['BT1-TPR', 'BT2-PS'];
  const ids = new Set(Array.from(docs.keys()).concat(branches, ['Warehouse']));
  const out = [];
  ids.forEach(function (id) {
    const e = { id: id, data: docs.get(id) || null, sub: {} };
    CC_SUBS.forEach(function (sc) { e.sub[sc] = listDocs_(auth, 'cyclecount/' + encodeURIComponent(id) + '/' + sc); });
    if (e.data || CC_SUBS.some(function (sc) { return e.sub[sc].length; })) out.push(e);
  });
  return out;
}

/* ---------- Drive ---------- */

function saveToDrive_(o) {
  const company = o._company; delete o._company;
  const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const name = 'backup-' + company.replace(/\W+/g, '-').toLowerCase() + '-' + day + '.json';
  const folder = folder_();
  const blob = Utilities.newBlob(JSON.stringify(o), 'application/json', name);
  /* a second run on the same day replaces that day's file */
  const same = folder.getFilesByName(name);
  while (same.hasNext()) same.next().setTrashed(true);
  if (blob.getBytes().length > 45 * 1024 * 1024) {        // Apps Script cannot save files over 50 MB: zip it
    return folder.createFile(Utilities.zip([blob], name.replace(/\.json$/, '.zip')));
  }
  return folder.createFile(blob);
}

function folder_() {
  const id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  const it = DriveApp.getFoldersByName(CFG.folderName);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CFG.folderName);
}

function cleanOld_(folder) {
  const days = +PropertiesService.getScriptProperties().getProperty('KEEP_DAYS');
  if (!days) return;
  const limit = Date.now() - days * 864e5, it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/^backup-.*\.(json|zip)$/.test(f.getName()) && f.getDateCreated().getTime() < limit) f.setTrashed(true);
  }
}

/* ---------- Firestore (REST) ---------- */

/** Two ways to read the data:
 *  - default: as the Google account running this script. It must be Owner or Editor of the Firebase project.
 *  - BACKUP_EMAIL + BACKUP_PASSWORD set: as that user of the apps (Firebase sign-in). */
function authHeaders_() {
  const p = PropertiesService.getScriptProperties();
  const email = p.getProperty('BACKUP_EMAIL'), pw = p.getProperty('BACKUP_PASSWORD');
  if (email && pw) {
    const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + CFG.apiKey, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ email: email, password: pw, returnSecureToken: true }),
    });
    const j = JSON.parse(r.getContentText());
    if (r.getResponseCode() !== 200) throw new Error('Firebase sign-in failed for ' + email + ': ' + ((j.error && j.error.message) || r.getResponseCode()));
    return { Authorization: 'Bearer ' + j.idToken };
  }
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': CFG.projectId };
}

function call_(auth, method, url, body) {
  const opt = { method: method, headers: auth, muteHttpExceptions: true };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  for (let i = 0; ; i++) {
    const r = UrlFetchApp.fetch(url, opt), code = r.getResponseCode();
    if (code === 200) return JSON.parse(r.getContentText());
    if ((code === 429 || code >= 500) && i < 4) { Utilities.sleep(1000 * Math.pow(2, i)); continue; }
    let msg = r.getContentText();
    try { msg = JSON.parse(msg).error.message; } catch (e) {}
    throw new Error('Firestore ' + code + ' on ' + url.replace(BASE, '') + ': ' + msg);
  }
}

/** Every document of a collection, as [{ id, data }] like the web app's d.id / d.data(). */
function listDocs_(auth, path) {
  const out = []; let token = '';
  do {
    const j = call_(auth, 'get', BASE + '/' + path + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    (j.documents || []).forEach(function (d) {
      out.push({ id: decodeURIComponent(d.name.split('/').pop()), data: fromFields_(d.fields || {}) });
    });
    token = j.nextPageToken || '';
  } while (token);
  return out;
}

/** Records the backup time, so the Home page stops asking for a download. Never stops the backup. */
function markBackupTime_(auth) {
  try {
    call_(auth, 'patch', BASE + '/settings/app?updateMask.fieldPaths=lastBackupAt&currentDocument.exists=true',
      { fields: { lastBackupAt: { integerValue: String(Date.now()) } } });
  } catch (e) { console.warn('Backup saved, but the backup time was not recorded in the app: ' + e.message); }
}

function fromFields_(f) {
  const o = {};
  Object.keys(f).forEach(function (k) { o[k] = fromValue_(f[k]); });
  return o;
}

function fromValue_(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return typeof v.doubleValue === 'string' ? Number(v.doubleValue) : v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('mapValue' in v) return fromFields_(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue_);
  if ('timestampValue' in v) {   // what JSON.stringify gives for a Firestore Timestamp in the web app
    const ms = Date.parse(v.timestampValue), frac = (v.timestampValue.match(/\.(\d+)/) || [, '0'])[1];
    return { seconds: Math.floor(ms / 1000), nanoseconds: Number((frac + '000000000').slice(0, 9)) };
  }
  if ('geoPointValue' in v) return { latitude: v.geoPointValue.latitude || 0, longitude: v.geoPointValue.longitude || 0 };
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  return null;
}
