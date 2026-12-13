/**
 * SMI Sales L15D Fetch
 *
 * Pulls Metabase question 1572 (l15d-sales-for-smi-project, last 15 days of sales)
 * into a Google Sheet tab every day at about 08:50 (Asia/Dhaka).
 *
 * How to use (first time only):
 *   1. Open the Google Sheet > Extensions > Apps Script, paste this file
 *      (it can live in the same project as SMI_Transcript_L15D_Fetch.gs, the function names do not clash).
 *   2. Project Settings > set the time zone to (GMT+06:00) Dhaka.
 *   3. Run L15DS_fetchNow once (authorize when asked). Check the tab Sales_L15D.
 *   4. Run L15DS_setupTrigger once. After that it runs every day by itself.
 *
 * Every function name starts with L15DS_ so it does not clash with the transcript script (L15D_).
 */

// ============================================================
// CONFIG
// ============================================================
var L15DS_CONFIG = {
  metabaseUrl: 'https://metabase.example.com',
  username: '',
  password: '',

  cardId: 1572,                      // metabase.example.com/question/1572-l15d-sales-for-smi-project
  sheetName: 'Sales_L15D',           // data tab (cleared and rewritten on every run)
  logSheetName: 'Sales_L15D_Log',    // one row per run, so you can see what happened while you were away

  timezone: 'Asia/Dhaka',
  triggerHour: 8,
  triggerMinute: 50,

  textHeaderPattern: /phone|mobile/i, // columns whose header matches stay plain text (keeps the leading 0)
  maxCellChars: 49000,                // Google Sheets allows 50,000 characters per cell
  writeChunkRows: 500,                // rows written per setValues call
  maxLogRows: 60
};

var L15DS_CACHE_KEY = 'METABASE_SESSION_L15DS';

// ============================================================
// MAIN
// ============================================================
function L15DS_fetchNow() {
  var startedAt = new Date();
  try {
    // 1. fetch and parse first, so old data stays in the sheet if Metabase fails
    var csvText = L15DS_fetchCsv_();
    var table = Utilities.parseCsv(csvText);
    csvText = null;

    if (!table || table.length === 0) {
      throw new Error('Metabase returned an empty result.');
    }

    var header = table[0];
    var rows = L15DS_cleanRows_(table, header.length);
    table = null;

    // 2. a single cell can never exceed the Sheets limit, so guard it (not expected for sales data)
    var trimmed = L15DS_trimOversizedCells_(rows);

    // 3. write
    L15DS_writeSheet_(header, rows);

    var seconds = Math.round((new Date() - startedAt) / 1000);
    L15DS_log_('OK', rows.length, header.length, seconds,
      trimmed > 0 ? (trimmed + ' cell(s) were longer than ' + L15DS_CONFIG.maxCellChars + ' characters and were cut') : '');
  } catch (e) {
    var secs = Math.round((new Date() - startedAt) / 1000);
    L15DS_log_('ERROR', 0, 0, secs, String(e && e.message ? e.message : e));
    throw e;
  }
}

// ============================================================
// METABASE
// ============================================================
function L15DS_login_() {
  var res = UrlFetchApp.fetch(L15DS_CONFIG.metabaseUrl + '/api/session', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      username: L15DS_CONFIG.username,
      password: L15DS_CONFIG.password
    }),
    muteHttpExceptions: true
  });

  if (res.getResponseCode() !== 200) {
    throw new Error('Metabase login failed (' + res.getResponseCode() + '): ' +
      res.getContentText().substring(0, 200));
  }

  var sessionId = JSON.parse(res.getContentText()).id;
  CacheService.getScriptCache().put(L15DS_CACHE_KEY, sessionId, 21000);
  return sessionId;
}

function L15DS_getSession_(forceNew) {
  if (!forceNew) {
    var cached = CacheService.getScriptCache().get(L15DS_CACHE_KEY);
    if (cached) return cached;
  }
  return L15DS_login_();
}

function L15DS_fetchCsv_() {
  // CSV endpoint: no 2000 row limit
  var url = L15DS_CONFIG.metabaseUrl + '/api/card/' + L15DS_CONFIG.cardId + '/query/csv';

  for (var attempt = 0; attempt < 2; attempt++) {
    var token = L15DS_getSession_(attempt > 0);
    var res;
    try {
      res = UrlFetchApp.fetch(url, {
        method: 'post',
        headers: { 'X-Metabase-Session': token },
        muteHttpExceptions: true
      });
    } catch (e) {
      throw new Error('Metabase fetch failed: ' + String(e && e.message ? e.message : e));
    }

    var code = res.getResponseCode();
    if (code === 401 && attempt === 0) {
      continue; // session expired, log in again and retry once
    }
    if (code !== 200) {
      throw new Error('Metabase returned ' + code + ': ' + res.getContentText().substring(0, 300));
    }
    return res.getContentText('UTF-8');
  }
  throw new Error('Metabase authentication failed after retry.');
}

// ============================================================
// DATA PREP
// ============================================================
// drop blank lines and make every row exactly as wide as the header
function L15DS_cleanRows_(table, width) {
  var rows = [];
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    if (r.length === 1 && r[0] === '') continue;
    if (r.length < width) {
      while (r.length < width) r.push('');
    } else if (r.length > width) {
      r = r.slice(0, width);
    }
    rows.push(r);
  }
  return rows;
}

// returns how many cells had to be cut (normally 0 for sales data)
function L15DS_trimOversizedCells_(rows) {
  var max = L15DS_CONFIG.maxCellChars;
  var count = 0;
  for (var i = 0; i < rows.length; i++) {
    for (var j = 0; j < rows[i].length; j++) {
      var v = rows[i][j];
      if (typeof v === 'string' && v.length > max) {
        rows[i][j] = v.substring(0, max);
        count++;
      }
    }
  }
  return count;
}

// ============================================================
// SHEET
// ============================================================
function L15DS_writeSheet_(header, rows) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(L15DS_CONFIG.sheetName) || ss.insertSheet(L15DS_CONFIG.sheetName);

  var totalRows = rows.length + 1;
  var totalCols = header.length;

  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  sheet.clear();

  // make sure the grid is big enough
  if (sheet.getMaxRows() < totalRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), totalRows - sheet.getMaxRows());
  }
  if (sheet.getMaxColumns() < totalCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), totalCols - sheet.getMaxColumns());
  }

  // phone / mobile columns as plain text (set before writing so Sheets does not drop the leading 0)
  if (rows.length > 0) {
    for (var c = 0; c < header.length; c++) {
      if (L15DS_CONFIG.textHeaderPattern.test(String(header[c]))) {
        sheet.getRange(2, c + 1, rows.length, 1).setNumberFormat('@');
      }
    }
  }

  // header
  sheet.getRange(1, 1, 1, totalCols).setValues([header])
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#0B8043');
  sheet.setFrozenRows(1);

  // rows, in chunks
  var chunk = L15DS_CONFIG.writeChunkRows;
  for (var start = 0; start < rows.length; start += chunk) {
    var part = rows.slice(start, start + chunk);
    sheet.getRange(start + 2, 1, part.length, totalCols).setValues(part);
  }

  sheet.getRange(1, 1, totalRows, totalCols).createFilter();
  SpreadsheetApp.flush();
}

function L15DS_log_(status, rowCount, colCount, seconds, message) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var log = ss.getSheetByName(L15DS_CONFIG.logSheetName);
    if (!log) {
      log = ss.insertSheet(L15DS_CONFIG.logSheetName);
      log.getRange(1, 1, 1, 6).setValues([['Run time', 'Status', 'Rows', 'Columns', 'Seconds', 'Message']])
        .setFontWeight('bold');
      log.setFrozenRows(1);
    }
    var stamp = Utilities.formatDate(new Date(), L15DS_CONFIG.timezone, 'yyyy-MM-dd HH:mm:ss');
    log.appendRow([stamp, status, rowCount, colCount, seconds, message]);

    var extra = log.getLastRow() - 1 - L15DS_CONFIG.maxLogRows;
    if (extra > 0) log.deleteRows(2, extra);
  } catch (e) {
    // logging must never break the run
  }
}

// ============================================================
// DAILY TRIGGER (about 08:50 Dhaka time)
// ============================================================
// Google runs time-based triggers inside a window of +/- 15 minutes around the chosen minute,
// so the run will start between about 08:35 and 09:05.
function L15DS_setupTrigger() {
  L15DS_removeTrigger();
  ScriptApp.newTrigger('L15DS_fetchNow')
    .timeBased()
    .everyDays(1)
    .atHour(L15DS_CONFIG.triggerHour)
    .nearMinute(L15DS_CONFIG.triggerMinute)
    .inTimezone(L15DS_CONFIG.timezone)
    .create();
  Logger.log('Daily trigger created for L15DS_fetchNow at about %s:%s (%s).',
    L15DS_CONFIG.triggerHour, L15DS_CONFIG.triggerMinute, L15DS_CONFIG.timezone);
}

function L15DS_removeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'L15DS_fetchNow') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}