/**
 * SMI Transcript L15D Fetch (v3)
 *
 * Pulls Metabase question 1571 (transcript-l15d-smi-project, last 15 days, Kothon AI)
 * into a Google Sheet tab every day at about 08:30 (Asia/Dhaka).
 *
 * The SQL of the question is NOT changed. Why v3 exists:
 *   - Apps Script cannot download more than 50 MB in one call. The whole question is about 100 MB of transcripts,
 *     so the old script got only the first part (about 11 thousand of 26 thousand rows) and wrote it as if it was complete.
 *   - v3 asks Metabase for the saved question a few DAYS at a time (Metabase can filter a saved question without editing it),
 *     so every download is small. A download that is still too big is split in two, down to one day, and then split by Call ID.
 *     This is about 5 requests instead of 1, so the database does the work about 6 times, not 15 or 30.
 *   - Metabase is also asked for the TOTAL row count of the question. At the end the sheet must hold exactly that many rows.
 *     If not, the log says MISMATCH and the run fails loudly.
 *   - A run that needs more than the 6 minute Apps Script limit stops itself and continues one minute later (no data lost).
 *   - Calls longer than 49,000 characters continue in "Transcript (Part 2)", "(Part 3)" ... columns. One call stays one row.
 *
 * How to use:
 *   1. Paste this file in Extensions > Apps Script (replace the old file). Project Settings: time zone (GMT+06:00) Dhaka.
 *   2. The Metabase login is at the top of the file (config). A Script property L15D_MB_PASSWORD, if you ever add one, wins over it.
 *   3. Run L15D_diagnose. It checks the Metabase connection and the two column names below, and does NOT touch the sheet.
 *   4. Run L15D_fetchNow. Watch the tab Kothon_L15D_Log. A long run shows CONTINUING and then OK.
 *   5. Run L15D_setupTrigger once.
 *
 * Every function name starts with L15D_ so it does not clash with other scripts in the same project.
 */

// ============================================================
// CONFIG
// ============================================================
var L15D_CONFIG = {
  metabaseUrl: 'https://metabase.example.com',
  username: '',
  passwordProperty: 'L15D_MB_PASSWORD',   // name of the Script property that holds the password
  password: '',             // Metabase password (a Script property with the name above wins over this)

  cardId: 1571,                      // metabase.example.com/question/1571-transcript-l15d-smi-project
  sheetName: 'Kothon_L15D',          // data tab (cleared and rewritten on every full run)
  logSheetName: 'Kothon_L15D_Log',   // one row per run

  timezone: 'Asia/Dhaka',
  triggerHour: 8,
  triggerMinute: 30,

  // columns of the question (the names you see in the Metabase result and in the sheet header)
  dateColumn: 'Call Date',    // used to cut the question into days
  keyColumn: 'Call ID',       // one unique value per call, used for ordering and to split a very big day

  transcriptHeader: 'Transcript',                // column name in the Metabase result
  textHeaders: ['Phone Number', 'Transcript'],   // columns kept as plain text (keeps leading 0, stops "=" becoming a formula)
  maxCellChars: 49000,                           // Google Sheets allows 50,000 characters per cell
  writeBlockRows: 300,                           // most rows per setValues call
  writeBlockChars: 1500000,                      // most characters per setValues call
  maxLogRows: 60,

  // Safety and speed
  responseCapBytes: 52000000,   // UrlFetchApp stops at 50 MB (52,428,800 bytes). A download this big is treated as cut.
  daysPerRequest: 3,            // days asked from Metabase in one request (one request at a time, to keep the database calm)
  runBudgetSec: 240,            // one run stops here, and L15D_continue starts one minute later
  hardLimitSec: 340,            // never go past this (Apps Script kills a run at 360 seconds)
  maxDays: 120
};

var L15D_CACHE_KEY = 'METABASE_SESSION_L15D';
var L15D_STATE_KEY = 'L15D_STATE';

// ============================================================
// RUN
// ============================================================
// Starts a full refresh. When it cannot finish in one run, it schedules L15D_continue.
function L15D_fetchNow() { L15D_run_(true); }

// Continues an unfinished refresh (called by its own one-time trigger, you do not need to run it).
function L15D_continue() { L15D_run_(false); }

function L15D_run_(isNew) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('Another L15D run is still in progress.');
  }

  var t0 = new Date().getTime();
  var cfg = L15D_CONFIG;
  var st = null;
  try {
    L15D_removeContinueTriggers_();
    if (isNew) {
      st = L15D_initState_();
    } else {
      st = L15D_loadState_();
      if (!st) {
        L15D_log_('INFO', 0, 0, 0, 'Nothing to continue.');
        return;
      }
    }
    st.runs = (st.runs || 0) + 1;
    st.sheet = L15D_getSheet_();

    var batches = 0;
    while (st.idx < st.chunks.length) {
      var elapsed = (new Date().getTime() - t0) / 1000;
      if (batches > 0 && elapsed + (st.lastBatchSecs || 60) * 1.3 > cfg.runBudgetSec) break;

      var tb = new Date().getTime();
      L15D_processRange_(st, st.chunks[st.idx].a, st.chunks[st.idx].b, t0);
      st.idx += 1;
      st.lastBatchSecs = Math.max(st.lastBatchSecs || 0, Math.round((new Date().getTime() - tb) / 1000));
      L15D_saveState_(st);
      batches++;
    }

    var secs = Math.round((new Date().getTime() - t0) / 1000);
    if (st.idx < st.chunks.length) {
      ScriptApp.newTrigger('L15D_continue').timeBased().after(60 * 1000).create();
      L15D_log_('CONTINUING', st.rows, st.header ? st.header.length : 0, secs,
        'run ' + st.runs + ': ' + st.idx + ' of ' + st.chunks.length + ' requests done, ' + st.rows + ' of ' + st.total +
        ' rows. The next part starts in about 1 minute.');
      return;
    }

    L15D_finishRun_(st, secs);
  } catch (e) {
    if (!(e && e.l15dLogged)) {
      var s2 = Math.round((new Date().getTime() - t0) / 1000);
      var text = String(e && e.message ? e.message : e);
      var status = (st && st.cleared) ? 'PARTIAL' : 'ERROR';
      if (st && st.cleared) {
        text += ' | The sheet holds ' + st.rows + ' of ' + st.total + ' rows from this refresh (requests done: ' + st.perDay.join(', ') + ').';
      }
      L15D_log_(status, st ? st.rows : 0, st && st.header ? st.header.length : 0, s2, text);
    }
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function L15D_finishRun_(st, secs) {
  L15D_finishSheet_(st);
  var inSheet = Math.max(0, st.sheet.getLastRow() - 1);
  var msg = 'downloaded ' + L15D_mb_(st.bytes) + ' MB in ' + st.runs + ' run(s) | question has ' + st.total +
    ' rows, sheet has ' + inSheet + ' | rows per request: ' + st.perDay.join(', ') +
    (st.parts > 1 ? ' | Transcript split into ' + st.parts + ' parts for long calls' : '') +
    (st.warnings.length ? ' | WARNINGS: ' + st.warnings.join('; ') : '');

  if (st.rows !== st.total || inSheet !== st.rows) {
    L15D_clearState_();
    L15D_log_('MISMATCH', st.rows, st.header ? st.header.length : 0, secs,
      'Metabase counts ' + st.total + ' rows but ' + st.rows + ' were downloaded and the sheet shows ' + inSheet +
      '. Compare the rows per request with Metabase. ' + msg);
    var mm = new Error('Row count mismatch: question has ' + st.total + ' rows, sheet has ' + inSheet + '.');
    mm.l15dLogged = true;
    throw mm;
  }
  L15D_clearState_();
  L15D_log_(st.warnings.length ? 'OK (check warnings)' : 'OK', st.rows, st.header ? st.header.length : 0, secs, msg);
}

// Reads Metabase and reports columns, total rows, size of the newest day and any problem. Does NOT touch the data tab.
function L15D_diagnose() {
  var st = L15D_initState_();
  var lines = [];
  lines.push('Question ' + L15D_CONFIG.cardId + ' has ' + st.total + ' rows, calls dated ' + st.minDay + ' to ' +
    st.maxDay + ' (' + st.nDays + ' days, ' + st.chunks.length + ' requests of up to ' + L15D_CONFIG.daysPerRequest + ' days). Date column "' + st.dateName + '" (' + st.dateType + '), key column "' +
    st.keyName + '" (' + st.keyType + ').');

  var t = new Date().getTime();
  var first = st.chunks[0];
  var csv = L15D_fetchOne_(st, first.a, first.b, null, 0);
  var seconds = Math.round((new Date().getTime() - t) / 1000);
  var p = L15D_parse_(csv, first.a, true);
  var mb = csv.bytes / 1048576;
  var line = 'Newest request ' + L15D_label_(first.a, first.b) + ': ' + L15D_mb_(csv.bytes) + ' MB in ' + seconds + 's, ' + p.rows.length + ' rows, ' +
    p.header.length + ' columns, last row whole: ' + (p.lastWidthOk ? 'yes' : 'NO');
  if (csv.bytes >= L15D_CONFIG.responseCapBytes || !p.lastWidthOk) {
    line += ' | this request is too big for one download, the script will split it into smaller ones automatically.';
  } else if (p.rows.length > 0) {
    var estMb = mb * (st.total / p.rows.length);
    line += ' | about ' + Math.round(estMb) + ' MB for the whole question, in about ' + st.chunks.length + ' downloads.';
  }
  lines.push(line);
  lines.forEach(function (l) { Logger.log(l); });
  L15D_log_('DIAG', 0, 0, 0, lines.join(' || '));
  return lines.join('\n');
}

// Use this if a run broke in the middle and you want to start clean.
function L15D_resetState() {
  L15D_clearState_();
  L15D_removeContinueTriggers_();
}

// ============================================================
// START OF A REFRESH: read the question, count the rows, list the days
// ============================================================
function L15D_initState_() {
  var cfg = L15D_CONFIG;
  var card = L15D_json_('get', '/api/card/' + cfg.cardId, null);
  var db = card.database_id || (card.dataset_query && card.dataset_query.database);
  var cols = card.result_metadata || [];
  if (!db) {
    throw new Error('Could not read the database id of question ' + cfg.cardId + '.');
  }
  if (!cols.length) {
    throw new Error('Metabase has no column list for question ' + cfg.cardId + '. Open the question, run it once and save it.');
  }

  var dateCol = L15D_findCol_(cols, cfg.dateColumn);
  var keyCol = L15D_findCol_(cols, cfg.keyColumn);
  var names = cols.map(function (c) { return c.display_name || c.name; }).join(', ');
  if (!dateCol) {
    throw new Error('Date column "' + cfg.dateColumn + '" not found in the question. Columns are: ' + names + '. Set dateColumn.');
  }
  if (!keyCol) {
    throw new Error('Key column "' + cfg.keyColumn + '" not found in the question. Columns are: ' + names + '. Set keyColumn.');
  }

  var st = {
    db: db,
    dateRef: ['field', dateCol.name, { 'base-type': dateCol.base_type }],
    keyRef: ['field', keyCol.name, { 'base-type': keyCol.base_type }],
    dateName: dateCol.display_name || dateCol.name, dateType: dateCol.base_type,
    keyName: keyCol.display_name || keyCol.name, keyType: keyCol.base_type,
    keyNumeric: /Integer|Float|Decimal|Number/.test(String(keyCol.base_type)),
    chunks: [], minDay: '', maxDay: '', nDays: 0, idx: 0, total: 0,
    header: null, base: null, tIdx: -1, parts: 1, nextRow: 2, rows: 0, bytes: 0,
    perDay: [], warnings: [], cleared: false, runs: 0, lastBatchSecs: 0
  };

  var agg = L15D_json_('post', '/api/dataset', {
    database: db,
    type: 'query',
    query: {
      'source-table': 'card__' + cfg.cardId,
      aggregation: [['count'], ['min', st.dateRef], ['max', st.dateRef]]
    }
  });
  var row = agg.data && agg.data.rows && agg.data.rows[0];
  if (!row) {
    throw new Error('Metabase did not return the row count of the question.');
  }
  st.total = Number(row[0]);
  if (!st.total) {
    throw new Error('Question ' + cfg.cardId + ' returned 0 rows. The old data in the sheet was kept.');
  }
  var minDay = String(row[1] || '').substring(0, 10), maxDay = String(row[2] || '').substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(minDay) || !/^\d{4}-\d{2}-\d{2}$/.test(maxDay)) {
    throw new Error('Could not read the first and last call date (got "' + row[1] + '" and "' + row[2] + '").');
  }
  var days = L15D_dayList_(minDay, maxDay);
  if (days.length > cfg.maxDays) {
    throw new Error('The question spans ' + days.length + ' days (' + minDay + ' to ' + maxDay + '), more than maxDays ' + cfg.maxDays + '.');
  }
  st.minDay = minDay; st.maxDay = maxDay; st.nDays = days.length;
  // newest chunk first; each chunk is a run of days
  var n = Math.max(1, cfg.daysPerRequest);
  for (var i = 0; i < days.length; i += n) {
    var group = days.slice(i, i + n);
    st.chunks.push({ a: group[group.length - 1], b: group[0] });
  }
  return st;
}

function L15D_normName_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

function L15D_findCol_(cols, wanted) {
  var w = L15D_normName_(wanted);
  for (var i = 0; i < cols.length; i++) {
    if (L15D_normName_(cols[i].display_name) === w || L15D_normName_(cols[i].name) === w) return cols[i];
  }
  return null;
}

// newest day first
function L15D_dayList_(minDay, maxDay) {
  var out = [];
  var t = Date.UTC(+maxDay.substring(0, 4), +maxDay.substring(5, 7) - 1, +maxDay.substring(8, 10));
  var end = Date.UTC(+minDay.substring(0, 4), +minDay.substring(5, 7) - 1, +minDay.substring(8, 10));
  while (t >= end && out.length < 1000) {
    out.push(new Date(t).toISOString().substring(0, 10));
    t -= 86400000;
  }
  return out;
}

function L15D_nextDay_(day) {
  var t = Date.UTC(+day.substring(0, 4), +day.substring(5, 7) - 1, +day.substring(8, 10)) + 86400000;
  return new Date(t).toISOString().substring(0, 10);
}

// ============================================================
// STATE (survives between runs)
// ============================================================
function L15D_saveState_(st) {
  var copy = {};
  Object.keys(st).forEach(function (k) { if (k !== 'sheet') copy[k] = st[k]; });
  var json = JSON.stringify(copy);
  if (json.length > 8800) {
    copy.perDay = copy.perDay.slice(-25);
    copy.warnings = copy.warnings.slice(-5);
    json = JSON.stringify(copy);
  }
  PropertiesService.getScriptProperties().setProperty(L15D_STATE_KEY, json);
}

function L15D_loadState_() {
  var json = PropertiesService.getScriptProperties().getProperty(L15D_STATE_KEY);
  return json ? JSON.parse(json) : null;
}

function L15D_clearState_() {
  PropertiesService.getScriptProperties().deleteProperty(L15D_STATE_KEY);
}

function L15D_removeContinueTriggers_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'L15D_continue') ScriptApp.deleteTrigger(triggers[i]);
  }
}

// ============================================================
// DOWNLOAD
// ============================================================
function L15D_label_(a, b) { return a === b ? a : (a + '..' + b); }

// Downloads the calls of the days a..b (inclusive) and writes them. A download that is too big or cut is split in two.
function L15D_processRange_(st, a, b, t0) {
  L15D_hardTime_(t0, 'before ' + L15D_label_(a, b));
  var label = L15D_label_(a, b);
  var csv = L15D_fetchOne_(st, a, b, null, 0);
  if (csv.text.replace(/\s/g, '') === '') {
    st.perDay.push(label + '=0');
    return;
  }
  var parsed = L15D_parse_(csv, label, true);
  var capped = csv.bytes >= L15D_CONFIG.responseCapBytes;
  if (capped || !parsed.lastWidthOk) {
    csv = null; parsed = null;
    if (a !== b) {
      // newer half first, then the older half
      var days = L15D_dayList_(a, b);
      var newer = Math.ceil(days.length / 2);
      L15D_processRange_(st, days[newer - 1], days[0], t0);
      L15D_processRange_(st, days[days.length - 1], days[newer], t0);
    } else {
      L15D_processDayPaged_(st, a, t0);
    }
    return;
  }
  st.bytes += csv.bytes;
  L15D_writeRows_(st, parsed, label, t0);
  st.perDay.push(label + '=' + parsed.rows.length);
}

// asks for the days a..b (or one page of them). Returns {text, bytes, quotes}
function L15D_dayRequest_(st, a, b, afterKey, limit) {
  var filters = [['>=', st.dateRef, a], ['<', st.dateRef, L15D_nextDay_(b)]];
  if (afterKey !== null && afterKey !== undefined) filters.push(['>', st.keyRef, afterKey]);
  var q = {
    'source-table': 'card__' + L15D_CONFIG.cardId,
    filter: ['and'].concat(filters),
    'order-by': [['asc', st.keyRef]]
  };
  if (limit > 0) q.limit = limit;
  return {
    url: L15D_CONFIG.metabaseUrl + '/api/dataset/csv',
    method: 'post',
    muteHttpExceptions: true,
    payload: {
      query: JSON.stringify({ database: st.db, type: 'query', query: q }),
      format_rows: 'false'
    }
  };
}

// sends one request, logs in again once if the session expired
function L15D_fetchOne_(st, a, b, afterKey, limit) {
  var label = L15D_label_(a, b);
  var forceNew = false;
  for (var attempt = 0; attempt < 3; attempt++) {
    var req = L15D_dayRequest_(st, a, b, afterKey, limit);
    req.headers = { 'X-Metabase-Session': L15D_getSession_(forceNew) };
    forceNew = false;

    var res;
    try {
      res = UrlFetchApp.fetch(req.url, req);
    } catch (e) {
      var msg = String(e && e.message ? e.message : e);
      if (attempt < 2) { Utilities.sleep(3000); continue; }
      throw new Error('Metabase fetch failed for ' + label + ': ' + msg);
    }
    var code = res.getResponseCode();
    if (code === 401 && attempt < 2) { forceNew = true; continue; }
    if (code !== 200) {
      throw new Error('Metabase returned ' + code + ' for ' + label + ': ' + res.getContentText().substring(0, 400));
    }
    var text = res.getContentText('UTF-8');
    var sc = L15D_scan_(text);
    return { text: text, bytes: sc.bytes, quotes: sc.quotes };
  }
  throw new Error('Metabase fetch failed after retry for ' + label + '.');
}

// A single day that does not fit in one download: ask for it in pages ordered by the key column.
function L15D_processDayPaged_(st, day, t0) {
  var limit = 1500, after = null, got = 0, pages = 0;
  while (true) {
    L15D_hardTime_(t0, 'while paging day ' + day);
    var csv = L15D_fetchOne_(st, day, day, after, limit);
    if (csv.text.replace(/\s/g, '') === '') break;
    var parsed = L15D_parse_(csv, day + ' page ' + (pages + 1), true);
    if (csv.bytes >= L15D_CONFIG.responseCapBytes || !parsed.lastWidthOk) {
      limit = Math.floor(limit / 2);
      if (limit < 20) {
        throw new Error('Day ' + day + ' is too big even in pages of 20 rows. Check the transcripts of that day.');
      }
      continue;
    }
    st.bytes += csv.bytes;
    L15D_writeRows_(st, parsed, day, t0);
    got += parsed.rows.length;
    pages++;
    if (parsed.rows.length < limit) break;
    var keyIdx = parsed.header.indexOf(st.keyName);
    if (keyIdx < 0) keyIdx = L15D_indexOfNorm_(parsed.header, st.keyName);
    var last = parsed.rows[parsed.rows.length - 1][keyIdx];
    after = st.keyNumeric ? Number(last) : String(last);
  }
  st.perDay.push(day + '=' + got + ' (in ' + pages + ' pages)');
}

function L15D_indexOfNorm_(header, name) {
  var w = L15D_normName_(name);
  for (var i = 0; i < header.length; i++) if (L15D_normName_(header[i]) === w) return i;
  return -1;
}

function L15D_hardTime_(t0, where) {
  var used = (new Date().getTime() - t0) / 1000;
  if (used > L15D_CONFIG.hardLimitSec) {
    throw new Error('TIME LIMIT: stopped ' + where + ' after ' + Math.round(used) + ' seconds. Run L15D_fetchNow again.');
  }
}

// ============================================================
// METABASE LOGIN AND JSON CALLS
// ============================================================
function L15D_password_() {
  var p = PropertiesService.getScriptProperties().getProperty(L15D_CONFIG.passwordProperty) || L15D_CONFIG.password;
  if (!p) {
    throw new Error('Metabase password is not set. Project Settings > Script properties > add ' +
      L15D_CONFIG.passwordProperty + '.');
  }
  return p;
}

function L15D_login_() {
  var res = UrlFetchApp.fetch(L15D_CONFIG.metabaseUrl + '/api/session', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      username: L15D_CONFIG.username,
      password: L15D_password_()
    }),
    muteHttpExceptions: true
  });

  if (res.getResponseCode() !== 200) {
    throw new Error('Metabase login failed (' + res.getResponseCode() + '): ' +
      res.getContentText().substring(0, 200));
  }

  var sessionId = JSON.parse(res.getContentText()).id;
  CacheService.getScriptCache().put(L15D_CACHE_KEY, sessionId, 21000);
  return sessionId;
}

function L15D_getSession_(forceNew) {
  if (!forceNew) {
    var cached = CacheService.getScriptCache().get(L15D_CACHE_KEY);
    if (cached) return cached;
  }
  return L15D_login_();
}

// GET or POST with a JSON body, answer parsed as JSON
function L15D_json_(method, path, body) {
  var forceNew = false;
  for (var attempt = 0; attempt < 3; attempt++) {
    var opt = {
      method: method,
      muteHttpExceptions: true,
      headers: { 'X-Metabase-Session': L15D_getSession_(forceNew) }
    };
    if (body) {
      opt.contentType = 'application/json';
      opt.payload = JSON.stringify(body);
    }
    forceNew = false;
    var res = UrlFetchApp.fetch(L15D_CONFIG.metabaseUrl + path, opt);
    var code = res.getResponseCode();
    if (code === 401 && attempt < 2) { forceNew = true; continue; }
    // Metabase answers 200, or 202 for a finished query
    if (code !== 200 && code !== 202) {
      throw new Error('Metabase returned ' + code + ' for ' + path + ': ' + res.getContentText().substring(0, 400));
    }
    var json = JSON.parse(res.getContentText());
    if (json && (json.error || json.status === 'failed')) {
      throw new Error('Metabase could not run the query for ' + path + ': ' + String(json.error || json.message || '').substring(0, 400));
    }
    return json;
  }
  throw new Error('Metabase authentication failed after retry.');
}

// size of the text in UTF-8 bytes and number of double quotes, in one pass (no byte array is built).
// An odd number of quotes means a quoted field was never closed: the response ended in the middle of a transcript.
function L15D_scan_(s) {
  var n = 0, q = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) { n += 1; if (c === 34) q++; }
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDFFF) n += 2; // each half of an emoji pair, 4 bytes in total
    else n += 3;
  }
  return { bytes: n, quotes: q };
}

function L15D_mb_(bytes) {
  return (Math.round(bytes / 10485.76) / 100).toFixed(2);
}

// ============================================================
// PARSE AND CHECK
// ============================================================
function L15D_parse_(csv, label) {
  // an unclosed quote means the response ended inside a transcript: report it as cut without parsing
  if (csv.quotes !== undefined && csv.quotes % 2 !== 0) {
    return { header: [], rows: [], badWidth: 0, lastWidthOk: false };
  }
  var table;
  try {
    table = Utilities.parseCsv(csv.text);
  } catch (e) {
    return { header: [], rows: [], badWidth: 0, lastWidthOk: false };
  }
  if (!table || table.length === 0) {
    throw new Error('Metabase returned an empty result for ' + label + '.');
  }
  var header = table[0];

  // the response must end cleanly: last row with the full number of columns and no unclosed quote, or it was cut in the middle of a row
  var li = table.length - 1;
  while (li > 0 && table[li].length === 1 && table[li][0] === '') li--;
  var lastWidthOk = (li === 0) || table[li].length === header.length;
  // Transcript is the last column, so a cut inside a transcript still gives a full-width row: also check every quote was closed
  if (csv.quotes !== undefined && csv.quotes % 2 !== 0) lastWidthOk = false;

  var clean = L15D_cleanRows_(table, header.length);
  return { header: header, rows: clean.rows, badWidth: clean.badWidth, lastWidthOk: lastWidthOk };
}

// drop blank lines and make every row exactly as wide as the header
function L15D_cleanRows_(table, width) {
  var rows = [];
  var badWidth = 0;
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    if (r.length === 1 && r[0] === '') continue;
    if (r.length !== width) {
      badWidth++;
      if (r.length < width) {
        while (r.length < width) r.push('');
      } else {
        r = r.slice(0, width);
      }
    }
    rows.push(r);
  }
  return { rows: rows, badWidth: badWidth };
}

// Cuts one text into pieces of at most max characters.
// A cut never falls inside an emoji (a surrogate pair), because half an emoji cannot be saved in a cell.
function L15D_cutText_(text, max) {
  var pieces = [];
  var pos = 0;
  while (text.length - pos > max) {
    var end = pos + max;
    var code = text.charCodeAt(end - 1);
    if (code >= 0xD800 && code <= 0xDBFF) end--;
    pieces.push(text.substring(pos, end));
    pos = end;
  }
  pieces.push(text.substring(pos));
  return pieces;
}

// ============================================================
// SHEET
// ============================================================
function L15D_getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(L15D_CONFIG.sheetName) || ss.insertSheet(L15D_CONFIG.sheetName);
}

// the old data is cleared only when the first day has been downloaded and checked
function L15D_prepareSheet_(st) {
  var sheet = st.sheet;
  var existingFilter = sheet.getFilter();
  if (existingFilter) existingFilter.remove();
  sheet.clear();
  st.cleared = true;
  st.header = null;
  st.nextRow = 2;
}

function L15D_buildHeader_(base, tIdx, parts) {
  if (tIdx < 0 || parts <= 1) return base.slice();
  var h = base.slice(0, tIdx + 1);
  for (var p = 2; p <= parts; p++) {
    h.push(L15D_CONFIG.transcriptHeader + ' (Part ' + p + ')');
  }
  return h.concat(base.slice(tIdx + 1));
}

function L15D_writeRows_(st, parsed, label, t0) {
  if (!st.cleared) L15D_prepareSheet_(st);
  if (parsed.badWidth > 0) {
    st.warnings.push(label + ': ' + parsed.badWidth + ' rows had a different column count');
  }
  L15D_appendRows_(st, parsed.header, parsed.rows, t0);
}

// Writes one day's rows under the rows already in the sheet.
// Transcripts longer than maxCellChars continue in "Transcript (Part 2)", "(Part 3)" ... right after the Transcript column.
// Join the parts to get the exact full transcript. Nothing is cut.
function L15D_appendRows_(st, header, rows, t0) {
  var cfg = L15D_CONFIG;
  var sheet = st.sheet;
  var tIdx = header.indexOf(cfg.transcriptHeader);
  var max = cfg.maxCellChars;

  var need = 1;
  var cuts = {};
  if (tIdx >= 0) {
    for (var i = 0; i < rows.length; i++) {
      var raw = String(rows[i][tIdx] || '');
      if (raw.length > max) {
        cuts[i] = L15D_cutText_(raw, max);
        if (cuts[i].length > need) need = cuts[i].length;
      }
    }
  }

  if (st.header === null) {
    st.base = header.slice();
    st.tIdx = tIdx;
    st.parts = need;
    st.header = L15D_buildHeader_(st.base, tIdx, st.parts);
    if (sheet.getMaxColumns() < st.header.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), st.header.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, 1, 1, st.header.length).setValues([st.header])
      .setFontWeight('bold')
      .setFontColor('#ffffff')
      .setBackground('#0B8043');
    sheet.setFrozenRows(1);
  } else {
    if (header.join('\u0001') !== st.base.join('\u0001')) {
      throw new Error('The column list changed between days. Check the Metabase question.');
    }
    if (tIdx >= 0 && need > st.parts) {
      L15D_growParts_(st, need);
    }
  }
  if (rows.length === 0) return;

  var totalCols = st.header.length;
  var firstRow = st.nextRow;
  var lastNeeded = firstRow + rows.length - 1;
  if (sheet.getMaxRows() < lastNeeded) {
    sheet.insertRowsAfter(sheet.getMaxRows(), lastNeeded - sheet.getMaxRows());
  }

  // plain-text columns (set before writing so Sheets does not convert values)
  for (var c = 0; c < totalCols; c++) {
    if (L15D_isTextColumn_(st.header[c])) {
      sheet.getRange(firstRow, c + 1, rows.length, 1).setNumberFormat('@');
    }
  }

  var pos = 0;
  while (pos < rows.length) {
    var block = [];
    var chars = 0;
    while (pos < rows.length && block.length < cfg.writeBlockRows && chars < cfg.writeBlockChars) {
      var row = rows[pos];
      var out = row;
      if (tIdx >= 0 && st.parts > 1) {
        var pieces = cuts[pos] || [String(row[tIdx] || '')];
        out = row.slice(0, tIdx);
        for (var k = 0; k < st.parts; k++) {
          out.push(k < pieces.length ? pieces[k] : '');
        }
        out = out.concat(row.slice(tIdx + 1));
      }
      for (var q = 0; q < row.length; q++) chars += String(row[q]).length;
      block.push(out);
      pos++;
    }
    L15D_hardTime_(t0, 'while writing the sheet');
    sheet.getRange(st.nextRow, 1, block.length, totalCols).setValues(block);
    st.nextRow += block.length;
    st.rows += block.length;
  }

  // keep rows compact even when a cell holds a very long transcript
  sheet.getRange(firstRow, 1, rows.length, totalCols).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
}

// a later day has a longer transcript than any before: add Part columns right after the last one
function L15D_growParts_(st, need) {
  var sheet = st.sheet;
  var add = need - st.parts;
  var after = st.tIdx + st.parts;   // 1-based column of the last transcript part
  sheet.insertColumnsAfter(after, add);
  var names = [];
  for (var p = st.parts + 1; p <= need; p++) {
    names.push(L15D_CONFIG.transcriptHeader + ' (Part ' + p + ')');
  }
  sheet.getRange(1, after + 1, 1, add).setValues([names])
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#0B8043');
  st.parts = need;
  st.header = L15D_buildHeader_(st.base, st.tIdx, need);
}

function L15D_finishSheet_(st) {
  var sheet = st.sheet;
  if (!st.header) return;
  var lastRow = Math.max(2, st.nextRow - 1);
  sheet.getRange(1, 1, lastRow, st.header.length).createFilter();
  SpreadsheetApp.flush();
}

function L15D_isTextColumn_(name) {
  var list = L15D_CONFIG.textHeaders;
  for (var i = 0; i < list.length; i++) {
    if (name === list[i] || String(name).indexOf(list[i] + ' (Part') === 0) return true;
  }
  return false;
}

function L15D_log_(status, rowCount, colCount, seconds, message) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var log = ss.getSheetByName(L15D_CONFIG.logSheetName);
    if (!log) {
      log = ss.insertSheet(L15D_CONFIG.logSheetName);
      log.getRange(1, 1, 1, 6).setValues([['Run time', 'Status', 'Rows', 'Columns', 'Seconds', 'Message']])
        .setFontWeight('bold');
      log.setFrozenRows(1);
    }
    var stamp = Utilities.formatDate(new Date(), L15D_CONFIG.timezone, 'yyyy-MM-dd HH:mm:ss');
    log.appendRow([stamp, status, rowCount, colCount, seconds, message]);

    var extra = log.getLastRow() - 1 - L15D_CONFIG.maxLogRows;
    if (extra > 0) log.deleteRows(2, extra);
  } catch (e) {
    // logging must never break the run
  }
}

// ============================================================
// DAILY TRIGGER (about 08:30 Dhaka time)
// ============================================================
// Google runs time-based triggers inside a window of +/- 15 minutes around the chosen minute,
// so the run will start between about 08:15 and 08:45.
function L15D_setupTrigger() {
  L15D_removeTrigger();
  ScriptApp.newTrigger('L15D_fetchNow')
    .timeBased()
    .everyDays(1)
    .atHour(L15D_CONFIG.triggerHour)
    .nearMinute(L15D_CONFIG.triggerMinute)
    .inTimezone(L15D_CONFIG.timezone)
    .create();
  Logger.log('Daily trigger created for L15D_fetchNow at about %s:%s (%s).',
    L15D_CONFIG.triggerHour, L15D_CONFIG.triggerMinute, L15D_CONFIG.timezone);
}

function L15D_removeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'L15D_fetchNow') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}