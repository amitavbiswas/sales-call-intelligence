/**
 * ChatImport.gs
 *
 * Reads chat screenshots from a Google Drive folder (one sub folder per day, named DD-MM-YYYY),
 * reads the text from every picture with Google's built in Drive OCR, and writes one row per
 * shop per day into the sheet. No API key and no AI is used.
 *
 * HOW TO USE
 *   1. Paste this file into the Apps Script project of the SMI sheet (new file, any name).
 *   2. Select the function  runChatImport  and press Run. Approve the permissions once.
 *   That is all. It also installs a daily trigger, so tomorrow it only picks up the new folder.
 *
 * TABS IT CREATES
 *   Chat_Transcripts : Shop ID | Date | Transcript | Images | Updated   (the report)
 *   Chat_Files       : one log row per picture (status, OCR text). This is also the memory
 *                      of what is already done, so nothing is read twice.
 *
 * FOLDER RULES
 *   - Picture file names must contain "Shop id 123456" (any capital letters, any spacing).
 *   - Today's folder is skipped (it is still being filled). It is read the next day.
 *   - Late uploads into the last 31 days of folders are picked up automatically.
 *   - If the first run is slow it continues by itself every minute until everything is done.
 */

var CHATIMP = {
  ROOT_FOLDER_ID: 'YOUR_GOOGLE_FILE_ID',   // the November folder. Change it to the parent folder when December starts
  SHEET_ID: 'YOUR_GOOGLE_FILE_ID', // used only if the script is not attached to the sheet
  TZ: 'Asia/Dhaka',
  TAB_VIEW: 'Chat_Transcripts',
  TAB_LOG: 'Chat_Files',
  TEMP_FOLDER_NAME: 'SMI_OCR_TEMP',
  OCR_LANG: 'bn',            // language hint for the OCR. Use 'en' if chats are mostly English
  INCLUDE_TODAY: false,
  SCAN_BACK_DAYS: 31,        // after the first full import, only folders from the last N days are checked
  BATCH: 8,                  // pictures read in parallel
  TIME_BUDGET_MS: 270000,    // stop and continue in a new run after this time
  MAX_ATTEMPTS: 3,
  DAILY_HOUR: 6,
  MAX_CELL: 49000
};

var CHATIMP_LOG_HEADERS = ['File ID', 'Shop ID', 'Date', 'File name', 'Created', 'Status', 'Attempts', 'Chars', 'Processed at', 'Text'];
var CHATIMP_VIEW_HEADERS = ['Shop ID', 'Date', 'Transcript', 'Images', 'Updated'];
var CHATIMP_DOC_MIME = 'application/vnd.google-apps.document';
var CHATIMP_FOLDER_MIME = 'application/vnd.google-apps.folder';
var CHATIMP_API = 'https://www.googleapis.com/drive/v3/files';
var CHATIMP_SEP = ' \u00B6 ';      // separator used inside the log tab (keeps every cell on one line)
var CHATIMP_VIEW_SEP = ' | ';       // separator shown between messages in the Chat_Transcripts tab
var CHATIMP_ROW_HEIGHT = 21;

// ---------------------------------------------------------------------------
// ENTRY POINTS
// ---------------------------------------------------------------------------

/** Run this one function. It sets everything up and starts the import. */
function runChatImport() {
  chatImp_installDailyTrigger_();
  chatImp_run_();
}

/** Called by the daily trigger. */
function chatImpDaily() {
  chatImp_run_();
}

/** Called by the automatic continuation trigger when a run had to stop early. */
function chatImpContinue() {
  chatImp_run_();
}

// ---------------------------------------------------------------------------
// MAIN RUN
// ---------------------------------------------------------------------------

function chatImp_run_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    Logger.log('Chat import: another run is still active, skipping this one.');
    return;
  }
  var started = Date.now();
  var summary = { ok: 0, empty: 0, error: 0, remaining: 0 };
  try {
    chatImp_removeTriggers_('chatImpContinue');

    var ss = chatImp_ss_();
    DriveApp.getFolderById(CHATIMP.ROOT_FOLDER_ID).getName(); // fails early with a clear message if the folder is not reachable

    var logSheet = chatImp_sheet_(ss, CHATIMP.TAB_LOG, CHATIMP_LOG_HEADERS, [1, 2, 3, 4, 5, 6]);
    var viewSheet = chatImp_sheet_(ss, CHATIMP.TAB_VIEW, CHATIMP_VIEW_HEADERS, [1, 2]);
    var state = chatImp_readState_(logSheet);

    var pending = chatImp_collectPending_(state);
    var tempId = pending.length ? chatImp_tempFolderId_() : '';

    var i = 0;
    while (i < pending.length) {
      if (Date.now() - started > CHATIMP.TIME_BUDGET_MS) break;
      var batch = pending.slice(i, i + CHATIMP.BATCH);
      var results = chatImp_ocrBatch_(batch, tempId);
      var rows = [];
      var now = new Date();
      for (var k = 0; k < batch.length; k++) {
        var it = batch[k];
        var r = results[k];
        var prev = state.map[it.id];
        var attempts = (prev ? prev.attempts : 0) + 1;
        var status = r.ok ? (r.text ? 'ok' : 'empty') : 'error';
        if (status === 'ok') summary.ok++;
        else if (status === 'empty') summary.empty++;
        else summary.error++;
        var text = chatImp_oneLine_(r.ok ? r.text : r.err, CHATIMP_SEP);
        if (text.length > CHATIMP.MAX_CELL) text = text.slice(0, CHATIMP.MAX_CELL);
        rows.push([it.id, it.shop, it.date, it.name, it.created, status, attempts, r.ok ? r.text.length : 0, Utilities.formatDate(now, CHATIMP.TZ, 'yyyy-MM-dd HH:mm'), text]);
        state.map[it.id] = { status: status, attempts: attempts };
      }
      chatImp_appendRows_(logSheet, rows);
      i += CHATIMP.BATCH;
      Utilities.sleep(800);
    }
    summary.remaining = Math.max(0, pending.length - i);

    chatImp_rebuildView_(logSheet, viewSheet);

    if (summary.remaining > 0) {
      ScriptApp.newTrigger('chatImpContinue').timeBased().after(60 * 1000).create();
    } else {
      PropertiesService.getScriptProperties().setProperty('CHATIMP_INIT', '1');
    }
    var msg = 'Chat import: ' + summary.ok + ' read, ' + summary.empty + ' empty, ' + summary.error + ' failed, ' + summary.remaining + ' left' +
      (summary.remaining > 0 ? ' (continues automatically in 1 minute).' : '. All done.');
    Logger.log(msg);
    try { ss.toast(msg, 'Chat import', 8); } catch (e) { /* toast is optional */ }
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// FINDING WORK
// ---------------------------------------------------------------------------

function chatImp_collectPending_(state) {
  var today = chatImp_today_();
  // The first full import reads every folder. After it has finished once, only recent folders are checked.
  var initialised = PropertiesService.getScriptProperties().getProperty('CHATIMP_INIT') === '1';
  var cutoff = initialised ? chatImp_dateMinus_(CHATIMP.SCAN_BACK_DAYS) : '0000-00-00';
  var folders = [];
  chatImp_findDateFolders_(chatImp_scanRoot_(), 0, folders); // scans the parent too, so a new month's folder is found by itself
  folders = folders.filter(function (f) {
    if (f.date < cutoff) return false;
    return CHATIMP.INCLUDE_TODAY ? f.date <= today : f.date < today;
  });
  folders.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });

  var pending = [];
  folders.forEach(function (f) {
    var files = chatImp_list_(f.id, "mimeType contains 'image/'");
    files.sort(function (a, b) { return chatImp_natural_(a.name, b.name); });
    files.forEach(function (file) {
      var st = state.map[file.id];
      if (st && (st.status === 'ok' || st.status === 'empty' || st.attempts >= CHATIMP.MAX_ATTEMPTS)) return;
      pending.push({
        id: file.id,
        name: file.name,
        created: file.createdTime || '',
        date: f.date,
        shop: chatImp_shopId_(file.name)
      });
    });
  });
  return pending;
}

/**
 * Where to look for the day folders. ROOT_FOLDER_ID points at one month's folder, so a new month would be missed.
 * This uses its parent folder instead (it holds every month's folder), unless the parent is the top of My Drive.
 * To point it somewhere else, add a script property CHATIMP_PARENT_ID with the folder id.
 */
function chatImp_scanRoot_() {
  var p = PropertiesService.getScriptProperties().getProperty('CHATIMP_PARENT_ID');
  if (p) return p;
  try {
    var it = DriveApp.getFolderById(CHATIMP.ROOT_FOLDER_ID).getParents();
    if (it.hasNext()) {
      var par = it.next();
      if (par.getId() !== DriveApp.getRootFolder().getId()) return par.getId();
    }
  } catch (e) { Logger.log('Chat import: parent folder not reachable, using the month folder only. ' + e); }
  return CHATIMP.ROOT_FOLDER_ID;
}
function chatImp_findDateFolders_(parentId, depth, out) {
  var subs = chatImp_list_(parentId, "mimeType='" + CHATIMP_FOLDER_MIME + "'");
  subs.forEach(function (f) {
    var d = chatImp_parseDate_(f.name);
    if (d) out.push({ id: f.id, name: f.name, date: d });
    else if (depth < 3) chatImp_findDateFolders_(f.id, depth + 1, out);
  });
}

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------

/**
 * Reads one batch of pictures. For each picture Drive makes a temporary Google Doc with OCR,
 * the text is exported, and the temporary Doc is deleted.
 */
function chatImp_ocrBatch_(batch, tempId) {
  var hdr = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  var results = batch.map(function () { return { ok: false, text: '', err: '' }; });
  var docIds = batch.map(function () { return ''; });
  var i;

  // 1. Convert picture to Google Doc with OCR (parallel)
  var reqs = batch.map(function (it) {
    return {
      url: CHATIMP_API + '/' + it.id + '/copy?ocrLanguage=' + CHATIMP.OCR_LANG + '&supportsAllDrives=true&fields=id',
      method: 'post',
      contentType: 'application/json',
      headers: hdr,
      muteHttpExceptions: true,
      payload: JSON.stringify({ name: 'ocr_' + it.id, mimeType: CHATIMP_DOC_MIME, parents: [tempId] })
    };
  });
  var res = UrlFetchApp.fetchAll(reqs);
  for (i = 0; i < batch.length; i++) {
    var code = res[i].getResponseCode();
    if (code === 200) {
      docIds[i] = JSON.parse(res[i].getContentText()).id;
    } else {
      chatImp_failIfAuth_(code, res[i].getContentText());
      results[i].err = 'copy ' + code + ' ' + res[i].getContentText().slice(0, 200);
    }
  }

  // 1b. Fallback for pictures where the copy did not work: upload the picture bytes instead
  for (i = 0; i < batch.length; i++) {
    if (docIds[i]) continue;
    try {
      docIds[i] = chatImp_uploadOcr_(batch[i], tempId, hdr);
      results[i].err = '';
    } catch (e) {
      results[i].err += ' | upload ' + String(e.message).slice(0, 200);
    }
  }

  // 2. Export the text of each temporary Doc (parallel)
  var idx = [];
  var exportReqs = [];
  for (i = 0; i < batch.length; i++) {
    if (!docIds[i]) continue;
    idx.push(i);
    exportReqs.push({
      url: CHATIMP_API + '/' + docIds[i] + '/export?mimeType=' + encodeURIComponent('text/plain'),
      method: 'get', headers: hdr, muteHttpExceptions: true
    });
  }
  var exp = exportReqs.length ? UrlFetchApp.fetchAll(exportReqs) : [];
  for (var e = 0; e < exp.length; e++) {
    var bi = idx[e];
    if (exp[e].getResponseCode() === 200) {
      results[bi].ok = true;
      results[bi].text = chatImp_clean_(exp[e].getContentText('UTF-8'));
      results[bi].err = '';
    } else {
      results[bi].err = 'export ' + exp[e].getResponseCode() + ' ' + exp[e].getContentText().slice(0, 200);
    }
  }

  // 3. Delete the temporary Docs (parallel, permanent)
  var delReqs = [];
  for (i = 0; i < docIds.length; i++) {
    if (docIds[i]) delReqs.push({ url: CHATIMP_API + '/' + docIds[i] + '?supportsAllDrives=true', method: 'delete', headers: hdr, muteHttpExceptions: true });
  }
  if (delReqs.length) UrlFetchApp.fetchAll(delReqs);

  return results;
}

function chatImp_uploadOcr_(it, tempId, hdr) {
  var blob = DriveApp.getFileById(it.id).getBlob();
  var boundary = 'chatimp' + Date.now();
  var meta = JSON.stringify({ name: 'ocr_' + it.id, mimeType: CHATIMP_DOC_MIME, parents: [tempId] });
  var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + boundary + '\r\nContent-Type: ' + blob.getContentType() + '\r\n\r\n';
  var tail = '\r\n--' + boundary + '--';
  var bytes = Utilities.newBlob(head).getBytes().concat(blob.getBytes()).concat(Utilities.newBlob(tail).getBytes());
  var res = UrlFetchApp.fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=' + CHATIMP.OCR_LANG + '&supportsAllDrives=true&fields=id',
    { method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: bytes, headers: hdr, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error(res.getResponseCode() + ' ' + res.getContentText());
  return JSON.parse(res.getContentText()).id;
}

function chatImp_clean_(t) {
  t = String(t || '').replace(/^﻿/, '').replace(/\r/g, '');
  var lines = t.split('\n').map(function (l) { return l.replace(/^\s+|\s+$/g, ''); });
  lines = lines.filter(function (l) { return l.length > 0 && !/^[_\-=\s]{3,}$/.test(l); });
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// REPORT TAB (rebuilt from the log every run)
// ---------------------------------------------------------------------------

function chatImp_rebuildView_(logSheet, viewSheet) {
  var last = logSheet.getLastRow();
  var latest = {};
  if (last > 1) {
    var data = logSheet.getRange(2, 1, last - 1, 10).getValues();
    // One time clean up: older log rows may hold line breaks. Make them one line.
    var changed = false;
    var textCol = data.map(function (r) {
      var t = String(r[9]);
      if (/[\r\n]/.test(t)) { t = chatImp_oneLine_(t, CHATIMP_SEP); changed = true; }
      return [t];
    });
    if (changed) {
      logSheet.getRange(2, 10, textCol.length, 1).setValues(textCol);
      data.forEach(function (r, i) { r[9] = textCol[i][0]; });
      logSheet.setRowHeights(2, textCol.length, CHATIMP_ROW_HEIGHT);
    }
    data.forEach(function (r) { latest[String(r[0])] = r; }); // append only log, last row of a file wins
  }
  var groups = {};
  Object.keys(latest).forEach(function (id) {
    var r = latest[id];
    if (r[5] !== 'ok') return;
    var shop = chatImp_str_(r[1]);
    var date = chatImp_str_(r[2]);
    var key = shop + '|' + date;
    if (!groups[key]) groups[key] = { shop: shop, date: date, items: [], updated: '' };
    groups[key].items.push({ name: String(r[3]), text: String(r[9]) });
    var up = chatImp_str_(r[8]);
    if (up > groups[key].updated) groups[key].updated = up;
  });

  var list = Object.keys(groups).map(function (k) { return groups[k]; });
  list.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return chatImp_natural_(a.shop, b.shop);
  });

  var out = list.map(function (g) {
    g.items.sort(function (a, b) { return chatImp_natural_(a.name, b.name); });
    var text = chatImp_merge_(g.items.map(function (x) { return x.text; }));
    text = text.split('\n').join(CHATIMP_VIEW_SEP);
    if (text.length > CHATIMP.MAX_CELL) text = text.slice(0, CHATIMP.MAX_CELL);
    return [g.shop, g.date, text, g.items.length, g.updated];
  });

  var oldLast = viewSheet.getLastRow();
  if (oldLast > 1) viewSheet.getRange(2, 1, oldLast - 1, CHATIMP_VIEW_HEADERS.length).clearContent();
  if (out.length) {
    viewSheet.getRange(2, 1, out.length, CHATIMP_VIEW_HEADERS.length).setValues(out);
    viewSheet.getRange(2, 3, out.length, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    viewSheet.setRowHeights(2, out.length, CHATIMP_ROW_HEIGHT);
  }
}

/** Joins the text of several pictures of one chat. Removes lines repeated where two screenshots overlap. */
function chatImp_merge_(texts) {
  var out = [];
  texts.forEach(function (t) {
    var lines = String(t).split(/\r?\n| \u00B6 /);
    var maxK = Math.min(lines.length, out.length, 12);
    var k = 0;
    for (var n = maxK; n >= 1; n--) {
      var same = true;
      for (var i = 0; i < n; i++) {
        if (out[out.length - n + i] !== lines[i]) { same = false; break; }
      }
      if (same) { k = n; break; }
    }
    if (k === 1 && lines[0].length < 15) k = 0;
    for (var j = k; j < lines.length; j++) out.push(lines[j]);
  });
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// STATE AND SHEET HELPERS
// ---------------------------------------------------------------------------

function chatImp_readState_(logSheet) {
  var last = logSheet.getLastRow();
  var map = {};
  if (last > 1) {
    var data = logSheet.getRange(2, 1, last - 1, 7).getValues();
    data.forEach(function (r) {
      map[String(r[0])] = { status: String(r[5]), attempts: Number(r[6]) || 0 };
    });
  }
  return { map: map, rows: Math.max(0, last - 1) };
}

function chatImp_ss_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  return ss || SpreadsheetApp.openById(CHATIMP.SHEET_ID);
}

function chatImp_sheet_(ss, name, headers, textCols) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sh.setFrozenRows(1);
    // keep ids and dates as text so Sheets does not change them
    (textCols || []).forEach(function (c) { sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@'); });
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (name === CHATIMP.TAB_VIEW) {
      sh.setColumnWidth(1, 90);
      sh.setColumnWidth(2, 90);
      sh.setColumnWidth(3, 700);
      sh.getRange(1, 3, sh.getMaxRows(), 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    }
  }
  return sh;
}

function chatImp_appendRows_(sh, rows) {
  if (!rows.length) return;
  var start = sh.getLastRow() + 1;
  var need = start + rows.length - 1;
  if (need > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows() + 200);
  sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

// ---------------------------------------------------------------------------
// DRIVE HELPERS
// ---------------------------------------------------------------------------

function chatImp_list_(parentId, extraQuery) {
  var out = [];
  var pageToken = '';
  do {
    var q = "'" + parentId + "' in parents and trashed=false and " + extraQuery;
    var url = CHATIMP_API + '?q=' + encodeURIComponent(q) +
      '&fields=' + encodeURIComponent('nextPageToken,files(id,name,mimeType,createdTime)') +
      '&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true' +
      (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    var code = res.getResponseCode();
    if (code >= 400) {
      chatImp_failIfAuth_(code, res.getContentText());
      throw new Error('Drive list failed (' + code + '): ' + res.getContentText().slice(0, 300));
    }
    var j = JSON.parse(res.getContentText());
    out = out.concat(j.files || []);
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

function chatImp_failIfAuth_(code, body) {
  if (code === 401 || (code === 403 && /insufficient|scope|authentication/i.test(String(body)))) {
    throw new Error('Drive permission problem (' + code + '). Run runChatImport again and approve all permissions. ' +
      'If it still fails, add "https://www.googleapis.com/auth/drive" to oauthScopes in appsscript.json.');
  }
}

function chatImp_tempFolderId_() {
  var it = DriveApp.getFoldersByName(CHATIMP.TEMP_FOLDER_NAME);
  var f = it.hasNext() ? it.next() : DriveApp.createFolder(CHATIMP.TEMP_FOLDER_NAME);
  var left = f.getFiles(); // remove anything left behind by a run that was cut off
  while (left.hasNext()) {
    try { left.next().setTrashed(true); } catch (e) { /* ignore */ }
  }
  return f.getId();
}

// ---------------------------------------------------------------------------
// TRIGGERS
// ---------------------------------------------------------------------------

function chatImp_installDailyTrigger_() {
  chatImp_removeTriggers_('chatImpDaily');
  ScriptApp.newTrigger('chatImpDaily').timeBased().everyDays(1).atHour(CHATIMP.DAILY_HOUR).inTimezone(CHATIMP.TZ).create();
}

function chatImp_removeTriggers_(handler) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === handler) ScriptApp.deleteTrigger(t);
  });
}

// ---------------------------------------------------------------------------
// SMALL PURE HELPERS
// ---------------------------------------------------------------------------

/** "12-11-2026" to "2026-11-12". Returns '' when the name is not a date. */
function chatImp_parseDate_(name) {
  var m = String(name).match(/^\s*(\d{1,2})[-._\/ ](\d{1,2})[-._\/ ](\d{4})\s*$/);
  if (!m) return '';
  var d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
}

/** Finds the shop id in a file name such as "Shop id 123456 image (2).png". */
function chatImp_shopId_(fileName) {
  var s = String(fileName);
  var m = s.match(/shop\s*[-_]?\s*id\s*[:#\-_.]*\s*(\d{3,8})/i);
  if (m) return m[1];
  m = s.match(/^\s*(\d{5,8})\b/);
  return m ? m[1] : 'UNKNOWN';
}

function chatImp_today_() {
  return Utilities.formatDate(new Date(), CHATIMP.TZ, 'yyyy-MM-dd');
}

function chatImp_dateMinus_(days) {
  return Utilities.formatDate(new Date(Date.now() - days * 86400000), CHATIMP.TZ, 'yyyy-MM-dd');
}

function chatImp_str_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CHATIMP.TZ, 'yyyy-MM-dd');
  return String(v == null ? '' : v);
}

/** Puts text on one line. Line breaks become the given separator. */
function chatImp_oneLine_(t, sep) {
  return String(t == null ? '' : t).replace(/\s*[\r\n]+\s*/g, sep);
}

/** Sorts "image (2)" before "image (10)". */
function chatImp_natural_(a, b) {
  var pa = String(a).toLowerCase().match(/\d+|\D+/g) || [];
  var pb = String(b).toLowerCase().match(/\d+|\D+/g) || [];
  var n = Math.min(pa.length, pb.length);
  for (var i = 0; i < n; i++) {
    var x = pa[i], y = pb[i];
    if (x === y) continue;
    var dx = /^\d/.test(x), dy = /^\d/.test(y);
    if (dx && dy) {
      var nx = Number(x), ny = Number(y);
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else {
      return x < y ? -1 : 1;
    }
  }
  return pa.length - pb.length;
}