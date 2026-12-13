/**
 * Dash_3_Web.gs   (SMI Sales Dashboard, file 3 of 6)
 *
 * Web app entry, SIGN IN, the small server calls the page uses, menu and the daily trigger.
 *
 * FIRST TIME:
 *   0. Paste the six .gs files (Dash_1_Core, Dash_2_Engine, Dash_3_Web, Dash_4_Build, Dash_5_Mine, Dash_6_Pain)
 *      and Index.html as an HTML file named Index.
 *   1. Run  runDashboardSetup()  once and allow access.  It builds the data (about 3 to 6 minutes)
 *      and installs the daily refresh at 9:30 Dhaka time.
 *   2. Deploy > New deployment > Web app. Execute as: Me. Who has access: your company accounts.
 *   3. Open the web app URL and sign in. The data is only sent to the page AFTER a correct sign in.
 *
 * SIGN IN: the password is never stored in this code, only a salted SHA-256 hash of it.
 *   To change it without touching the code: Project Settings > Script properties, add
 *   DASH_NEW_USER and DASH_NEW_PASSWORD, run dashSetPassword() once. It stores the new hash and deletes the password.
 *   To go back to the built in login: delete the script property DASH_AUTH.
 *   Five wrong tries lock sign in for 15 minutes. A session lasts 6 hours.
 */

var DB_AUTH = {
  SALT: '',
  USER: '',
  HASH: '',
  TOKEN_TTL: 21600,
  MAX_FAILS: 5,
  LOCK_SEC: 900
};

function db_sha256_(s) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return d.map(function (b) { var v = b < 0 ? b + 256 : b; return (v < 16 ? '0' : '') + v.toString(16); }).join('');
}
function db_passHash_(salt, user, pass) { return db_sha256_(salt + ':' + String(user).toLowerCase() + ':' + pass); }

function db_authUsers_() {
  var users = {}; users[DB_AUTH.USER] = { salt: DB_AUTH.SALT, hash: DB_AUTH.HASH, name: 'Admin' };
  var p = PropertiesService.getScriptProperties().getProperty('DASH_AUTH');
  if (p) { try { var o = JSON.parse(p); if (o && o.users) users = o.users; } catch (e) { } }
  return users;
}

/** Sign in. Returns a session token that the page sends with every later call. */
function dashLogin(user, pass) {
  var cache = CacheService.getScriptCache(), failKey = 'dash_fail';
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= DB_AUTH.MAX_FAILS) throw new Error('Too many wrong attempts. Try again in 15 minutes.');
  var u = String(user == null ? '' : user).trim().toLowerCase(), pw = String(pass == null ? '' : pass);
  var rec = db_authUsers_()[u], ok = false;
  if (rec) ok = db_passHash_(rec.salt, u, pw) === rec.hash; else db_passHash_('x', u, pw);
  if (!ok) {
    cache.put(failKey, String(fails + 1), DB_AUTH.LOCK_SEC);
    Utilities.sleep(700);
    throw new Error('Wrong username or password.');
  }
  cache.remove(failKey);
  var tok = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('dash_tok_' + tok, u, DB_AUTH.TOKEN_TTL);
  return { token: tok, user: rec.name || u };
}

/** Every call that returns data checks the token first. A wrong or old token raises AUTH and the page shows the sign in. */
function db_auth_(token) {
  var t = String(token == null ? '' : token);
  var u = t.length >= 40 ? CacheService.getScriptCache().get('dash_tok_' + t) : null;
  if (!u) throw new Error('AUTH');
  return u;
}

/** Editor, menu and trigger entries refuse a signed in viewer who is not the script owner. */
function db_ownerOnly_() {
  var a = '', e = '';
  try { a = Session.getActiveUser().getEmail(); e = Session.getEffectiveUser().getEmail(); } catch (x) { }
  if (a && e && a !== e) throw new Error('Not allowed.');
}

function dashLogout(token) { try { CacheService.getScriptCache().remove('dash_tok_' + String(token)); } catch (e) { } return true; }

/** Run once from the editor after adding DASH_NEW_USER and DASH_NEW_PASSWORD in Script properties. */
function dashSetPassword() {
  db_ownerOnly_();
  var props = PropertiesService.getScriptProperties();
  var user = String(props.getProperty('DASH_NEW_USER') || 'Admin').trim(), pw = String(props.getProperty('DASH_NEW_PASSWORD') || '');
  if (pw.length < 10) throw new Error('Add a script property DASH_NEW_PASSWORD with at least 10 characters, then run this again.');
  var salt = Utilities.getUuid(), users = {};
  users[user.toLowerCase()] = { salt: salt, hash: db_passHash_(salt, user, pw), name: user };
  props.setProperty('DASH_AUTH', JSON.stringify({ users: users }));
  props.deleteProperty('DASH_NEW_PASSWORD');
  Logger.log('Password saved for ' + user + '. The plain password property was deleted. Everyone must sign in again within 6 hours.');
}

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('SMI Sales Dashboard')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** The snapshot, only after sign in (it used to be embedded in the page). */
function getSnapshot(token) {
  db_auth_(token);
  var snap = db_cacheGet_();
  if (!snap) { snap = db_sheetSnapshot_(); if (snap) db_cachePut_(snap, ''); }
  return snap || '';
}

/** Shop detail on demand (the row number comes from the snapshot, so no searching). */
function getShopDetail(token, shopId, row) {
  db_auth_(token);
  var sh = db_ss_().getSheetByName(DB.OUT.DETAIL);
  if (!sh) throw new Error('Detail store not built yet. Run a refresh.');
  var id = String(shopId);
  var r = Number(row) || 0;
  if (r > 1 && r <= sh.getLastRow()) {
    var v = sh.getRange(r, 1, 1, 2).getValues()[0];
    if (String(v[0]) === id) return db_unpack_(String(v[1]));
  }
  var f = sh.getRange(1, 1, sh.getLastRow(), 1).createTextFinder(id).matchEntireCell(true).findNext();
  if (!f) throw new Error('Shop ' + id + ' not found in the detail store.');
  return db_unpack_(String(sh.getRange(f.getRow(), 2).getValue()));
}

/** Audit trail of one agent: every scored call with ids, behaviours and evidence. */
function getAgentDetail(token, idx, row, n) {
  db_auth_(token);
  return db_readBlob_(DB.OUT.AGENT, Number(row), Number(n), 'agent' + Number(idx));
}

/** Address of the deployed web app, used by the page to reload itself. */
function getAppUrl() { return ScriptApp.getService().getUrl() || ''; }

/** Cheap check the page can poll to know whether a newer snapshot exists. */
function getGeneration(token) {
  db_auth_(token);
  var sh = db_ss_().getSheetByName(DB.OUT.SNAP);
  return sh && sh.getLastRow() > 1 ? db_dateText_(sh.getRange(2, 3).getValue()) : '';
}

/** Training date for the before and after view. Written to Dash_Config and patched into the snapshot. */
function setTrainingDate(token, ymd) {
  db_auth_(token);
  var d = ymd ? db_ymd_(ymd) : '';
  if (ymd && !d) throw new Error('Date not understood. Use yyyy-MM-dd.');
  db_setConfigValue_('TRAINING_DATE', d);
  var b64 = db_sheetSnapshot_();
  if (b64) {
    var snap = JSON.parse(db_unpack_(b64));
    snap.train = d;
    var sh = db_ss_().getSheetByName(DB.OUT.SNAP), gen = db_dateText_(sh.getRange(2, 3).getValue());
    var packed = db_pack_(snap);
    sh.getRange(2, 2, Math.max(1, sh.getLastRow() - 1), 1).clearContent();
    db_writeChunks_(sh, packed, 45000);
    sh.getRange(2, 3).setNumberFormat('@').setValue(gen);
    db_cachePut_(packed, gen);
  }
  return d;
}

/** Add or update pain points sent from the Library tab. Counts update after the next refresh. */
function savePainPoints(token, rows) {
  db_auth_(token);
  return db_painSave_(rows);
}

/** Refresh from the page. Allowed at most once every 10 minutes. */
function refreshNow(token) {
  db_auth_(token);
  var props = PropertiesService.getScriptProperties();
  var last = Number(props.getProperty('DASH_LAST_MANUAL') || 0);
  if (Date.now() - last < 600000) throw new Error('A refresh was started less than 10 minutes ago.');
  props.setProperty('DASH_LAST_MANUAL', String(Date.now()));
  var r = dashRefresh_();
  return { ok: true, gen: r.gen };
}

// ---------------------------------------------------------------------------
// SETUP, TRIGGER, MENU
// ---------------------------------------------------------------------------

function runDashboardSetup() {
  db_ownerOnly_();
  db_config_();
  dashInstallTrigger_();
  var res = dashRefresh_();
  Logger.log('Dashboard data built: ' + JSON.stringify(res));
  Logger.log('Next: Deploy > New deployment > Web app. Then open the URL.');
  return res;
}

function dashDaily() {
  db_ownerOnly_();
  var r = dashRefresh_();
  try { db_emailReport_(r.summary, false); } catch (e) { db_writeLog_([[db_stamp_(), 'Email not sent: ' + e.message, '']]); }
}

// run once from the editor to test the email (set REPORT_EMAILS in Dash_Config first)
function sendReportNow() {
  db_ownerOnly_();
  var r = dashRefresh_();
  Logger.log(db_emailReport_(r.summary, true));
}

/** Menu entry (a menu cannot call a function whose name ends with _). */
function dashInstallTrigger() { db_ownerOnly_(); dashInstallTrigger_(); }
function dashInstallTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dashDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dashDaily').timeBased().everyDays(1).atHour(DB.REFRESH_HOUR).nearMinute(DB.REFRESH_MINUTE).inTimezone(DB.TZ).create();
  try { ai_installTrigger_(); } catch (e) { }
}

function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('SMI Dashboard')
      .addItem('Refresh dashboard data now', 'dashRefresh')
      .addItem('Install daily refresh', 'dashInstallTrigger')
      .addItem('Run AI insights now', 'AI_runNow')
      .addItem('Test the AI models', 'AI_test')
      .addToUi();
  } catch (e) { }
}