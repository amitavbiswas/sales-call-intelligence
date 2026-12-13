/**
 * SMI Sold Transcripts Fetch (v3, count-checked)
 *
 * Pulls the Kothon call transcripts (last 3 months) of every shop in the Sales_L15D tab (the sold shops)
 * into the tab Sold_L15D_Transcripts every day at about 09:30 (Asia/Dhaka). It runs after the sales pull.
 *
 * Why v3: the old version wrote whatever Metabase sent and logged "OK" without checking that it was everything.
 * Now:
 *   1. Metabase is first asked for the TRUE number of rows for these shops (a count of the same query).
 *   2. The shops are downloaded in batches. A download that is too big (UrlFetchApp stops at 50 MB) or cut in the middle
 *      is detected and split in halves, down to one shop, so nothing is lost silently.
 *   3. The rows downloaded must be at least the database count. A short batch is asked again once. If it is still short,
 *      the run stops with status MISMATCH and the OLD data stays in the sheet.
 *   4. The sheet is cleared and written only after that check, then the rows in the sheet are counted again.
 *   5. A transcript longer than 49,000 characters continues in "Transcript (Part 2)", "(Part 3)" ... columns.
 *      The characters are counted before and after the split and the run stops if they differ.
 *
 * How to use:
 *   1. In Apps Script REPLACE the whole old Sold file with this file (the function names are the same, so do not keep both).
 *   2. Run SOLD15D_diagnose. It shows the shop count and the database call count and does not touch the data tab.
 *   3. Run SOLD15D_fetchNow and read the tab Sold_L15D_Log. The trigger you already have keeps working.
 *      (If you ever need it again: run SOLD15D_setupTrigger once.)
 *
 * Every function name starts with SOLD15D_ so it does not clash with the other scripts.
 */

// ============================================================
// CONFIG
// ============================================================
var SOLD15D_CONFIG = {
  metabaseUrl: 'https://metabase.example.com',
  username: '',
  passwordProperty: 'SOLD15D_MB_PASSWORD',          // optional Script property with this name wins over the password below
  password: '',              // Metabase password

  databaseFromCardId: 1571,                // the Kothon database id is read from this saved question (no SQL of it is used)
  monthsBack: 3,                           // calls not older than this many months

  salesSheetName: 'Sales_L15D',            // where the sold shop ids are read from
  shopIdHeader: 'shop_id',                 // header of the shop id column in that tab (case, spaces and _ are ignored)
  salesLogSheetName: 'Sales_L15D_Log',     // used to warn when the sales list was not refreshed today

  sheetName: 'Sold_L15D_Transcripts',
  logSheetName: 'Sold_L15D_Log',

  timezone: 'Asia/Dhaka',
  triggerHour: 9,
  triggerMinute: 30,

  shopsPerRequest: 100,                    // shop ids asked in one request (a request that is too big is split in halves by itself)

  transcriptHeader: 'Transcript',
  callIdHeader: 'Call ID',
  textHeaders: ['Phone Number', 'Transcript'],   // kept as plain text (keeps leading 0, stops "=" becoming a formula)
  maxCellChars: 49000,                     // Google Sheets allows 50,000 characters per cell
  writeBlockRows: 300,
  writeBlockChars: 1500000,
  maxLogRows: 60,

  responseCapBytes: 52000000,              // UrlFetchApp stops at 50 MB (52,428,800 bytes). A download this big is treated as cut.
  startWriteBeforeSec: 270,                // if the download is still not finished at this time, stop and keep the old data
  hardLimitSec: 340                        // Apps Script kills a run at 360 seconds
};

var SOLD15D_CACHE_KEY = 'METABASE_SESSION_SOLD15D';

// ============================================================
// MAIN
// ============================================================
function SOLD15D_fetchNow() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('Another SOLD15D run is still in progress.');
  }
  var t0 = new Date().getTime();
  var cfg = SOLD15D_CONFIG;
  var ctx = { requests: 0, splits: 0, leaves: [], header: null, shops: 0, warnings: [], note: '' };
  try {
    // 1. shop ids
    var shopIds = SOLD15D_readShopIds_(ctx);
    ctx.shops = shopIds.length;
    if (shopIds.length === 0) {
      SOLD15D_log_('SKIPPED', 0, 0, SOLD15D_secs_(t0), 'No shop ids found in the Sales_L15D tab. Old data kept.');
      return;
    }

    // 2. database id and the TRUE number of rows Metabase will return for these shops
    ctx.db = SOLD15D_databaseId_();
    var expected = SOLD15D_countRows_(ctx, shopIds);
    ctx.expected = expected;
    if (expected === 0) {
      SOLD15D_log_('WARNING', 0, 0, SOLD15D_secs_(t0),
        shopIds.length + ' shops, but the database has 0 calls for them in the last ' + cfg.monthsBack + ' months. Old data kept.');
      return;
    }

    // 3. download, batch by batch (nothing is written to the sheet yet)
    var batches = SOLD15D_chunk_(shopIds, cfg.shopsPerRequest);
    for (var b = 0; b < batches.length; b++) {
      SOLD15D_download_(ctx, batches[b], t0);
    }

    // 4. check against the database count, ask again for a batch that is short
    var got = SOLD15D_rowTotal_(ctx);
    if (got < expected) {
      SOLD15D_repair_(ctx, t0);
      got = SOLD15D_rowTotal_(ctx);
    }
    if (got < expected) {
      var errText = 'Row count mismatch: the database has ' + expected + ' calls for these shops, but only ' + got +
        ' were downloaded. The sheet was NOT changed.';
      var errObj = new Error(errText);
      errObj.pfxLogged = true;
      SOLD15D_log_('MISMATCH', got, 0, SOLD15D_secs_(t0), errText);
      throw errObj;
    }
    var extra = got - expected;

    // 5. only now the sheet is touched
    SOLD15D_hardTime_(t0, 'before writing', cfg.startWriteBeforeSec);
    var all = [];
    for (var i = 0; i < ctx.leaves.length; i++) {
      for (var j = 0; j < ctx.leaves[i].rows.length; j++) all.push(ctx.leaves[i].rows[j]);
    }
    var fetchSecs = SOLD15D_secs_(t0);
    var info = SOLD15D_writeSheet_(ctx, all, t0);

    var secs = SOLD15D_secs_(t0);
    var msg = ctx.shops + ' shops, ' + ctx.requests + ' request(s)' + (ctx.splits ? ' (' + ctx.splits + ' split)' : '') +
      ', count check OK: database ' + expected + ', downloaded ' + got + ', in sheet ' + info.rows +
      (extra > 0 ? ' (' + extra + ' new calls arrived during the run)' : '') +
      ', fetch ' + fetchSecs + 's, write ' + (secs - fetchSecs) + 's, transcript chars ' + info.chars +
      (info.longCalls ? ', ' + info.longCalls + ' long calls in up to ' + info.parts + ' parts' : '');
    if (info.dupIds > 0) ctx.warnings.push(info.dupIds + ' rows repeat a Call ID (the database query itself returns them twice)');
    if (ctx.warnings.length) msg += ' | NOTE: ' + ctx.warnings.join('; ');
    SOLD15D_log_('OK', info.rows, info.cols, secs, msg);
  } catch (e) {
    if (!(e && e.pfxLogged)) {
      if (ctx.cleared) {
        SOLD15D_log_('PARTIAL', 0, 0, SOLD15D_secs_(t0), String(e && e.message ? e.message : e) +
          ' The sheet was being rewritten when this happened. Run SOLD15D_fetchNow again.');
      } else {
        SOLD15D_log_('ERROR', 0, 0, SOLD15D_secs_(t0), String(e && e.message ? e.message : e) + ' The old data was kept.');
      }
    }
    throw e;
  } finally {
    lock.releaseLock();
  }
}

// Run this to test the connection and the shop list. It does not touch the data tab.
function SOLD15D_diagnose() {
  var ctx = { warnings: [], note: '' };
  var ids = SOLD15D_readShopIds_(ctx);
  var db = SOLD15D_databaseId_();
  var n = ids.length ? SOLD15D_countRows_({ db: db }, ids) : 0;
  var text = 'Shop ids: ' + ids.length + '. Database id: ' + db + '. Calls in the last ' + SOLD15D_CONFIG.monthsBack +
    ' months for these shops: ' + n + '.' + (ctx.warnings.length ? ' NOTE: ' + ctx.warnings.join('; ') : '');
  Logger.log(text);
  SOLD15D_log_('DIAGNOSE', n, 0, 0, text);
}

function SOLD15D_secs_(t0) { return Math.round((new Date().getTime() - t0) / 1000); }

function SOLD15D_hardTime_(t0, where, limit) {
  var used = (new Date().getTime() - t0) / 1000;
  if (used > (limit || SOLD15D_CONFIG.hardLimitSec)) {
    throw new Error('TIME LIMIT: stopped ' + where + ' after ' + Math.round(used) + ' seconds. The old data was kept. Run SOLD15D_fetchNow again.');
  }
}

function SOLD15D_chunk_(list, size) {
  var out = [];
  for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ============================================================
// SHOP IDS
// ============================================================
// header text compared without case, spaces and underscores: "Shop ID" = "shop_id"
function SOLD15D_norm_(v) {
  return String(v).toLowerCase().replace(/[\s_]+/g, '');
}

// unique list of shop ids (digits only) of the Sales_L15D tab
function SOLD15D_readShopIds_(ctx) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SOLD15D_CONFIG.salesSheetName);
  if (!sheet) throw new Error('Tab "' + SOLD15D_CONFIG.salesSheetName + '" not found.');
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var idCol = -1;
  for (var c = 0; c < headerRow.length; c++) {
    if (SOLD15D_norm_(headerRow[c]) === SOLD15D_norm_(SOLD15D_CONFIG.shopIdHeader)) { idCol = c; break; }
  }
  if (idCol < 0) throw new Error('Column "' + SOLD15D_CONFIG.shopIdHeader + '" not found in ' + SOLD15D_CONFIG.salesSheetName + '.');

  var values = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
  var seen = {}, ids = [], blank = 0, odd = 0;
  for (var i = 0; i < values.length; i++) {
    var raw = String(values[i][0]).trim();
    if (raw === '') { blank++; continue; }
    var id = raw.replace(/\.0+$/, '');
    if (!/^[0-9]+$/.test(id)) { odd++; continue; }
    if (seen[id]) continue;
    seen[id] = true;
    ids.push(id);
  }
  if (odd > 0) ctx.warnings.push(odd + ' shop id values in ' + SOLD15D_CONFIG.salesSheetName + ' are not plain numbers and were skipped');
  SOLD15D_checkFresh_(ctx);
  return ids;
}

// The sold list comes from Sales_L15D. If that tab was not refreshed today, say so in the log.
function SOLD15D_checkFresh_(ctx) {
  try {
    var log = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SOLD15D_CONFIG.salesLogSheetName);
    if (!log || log.getLastRow() < 2) return;
    var last = log.getRange(log.getLastRow(), 1, 1, 2).getValues()[0];
    var today = Utilities.formatDate(new Date(), SOLD15D_CONFIG.timezone, 'yyyy-MM-dd');
    var when = String(last[0]);
    if (String(last[1]) !== 'OK' || when.substring(0, 10) !== today) {
      ctx.warnings.push('the sales list was last refreshed at ' + when + ' with status ' + last[1] + ', so the shop list may be old');
    }
  } catch (e) {
    // a warning only
  }
}


// ============================================================
// SQL (the same columns and joins as question 1571; only the where part differs)
// ============================================================
// Shop ids are digits only (checked here again), so putting them in the SQL text is safe.
function SOLD15D_baseSql_(ids) {
  var clean = [];
  for (var i = 0; i < ids.length; i++) {
    if (/^[0-9]+$/.test(ids[i])) clean.push("'" + ids[i] + "'");
  }
  if (clean.length === 0) throw new Error('No valid shop ids to ask for.');
  var months = parseInt(SOLD15D_CONFIG.monthsBack, 10);
  if (!(months > 0)) throw new Error('SOLD15D_CONFIG.monthsBack must be a positive number.');
  return [
    'with selected_calls (call_id, shop_id, shop_name, source, phone_number, call_date, agent_reference, call_type, channel, duration, transcription) as (',
    '    select',
    '        call_meta.id,',
    "        json_unquote(json_extract(call_meta.meta, '$.shop_id')),",
    "        json_unquote(json_extract(call_meta.meta, '$.shop_name')),",
    "        json_unquote(json_extract(call_meta.meta, '$.source')),",
    '        call_meta.phone_number,',
    '        call_meta.call_date,',
    '        call_meta.agent_reference,',
    '        call_meta.call_type,',
    '        call_meta.channel,',
    '        call_meta.duration,',
    '        call_meta.transcription',
    '    from call_meta',
    '    where call_meta.deleted_at is null',
    '    and call_meta.call_date >= curdate() - interval ' + months + ' month',
    '    and call_meta.duration > 0',
    "    and json_unquote(json_extract(call_meta.meta, '$.shop_id')) in (" + clean.join(',') + ')',
    ')'
  ].join('\n');
}

function SOLD15D_dataSql_(ids) {
  return SOLD15D_baseSql_(ids) + '\n' + [
    'select /*+ set_var(group_concat_max_len = 4294967295) */',
    '    selected_calls.call_id as `Call ID`,',
    '    selected_calls.shop_id as `Shop ID`,',
    '    selected_calls.shop_name as `Customer/Shop`,',
    '    selected_calls.phone_number as `Phone Number`,',
    '    (',
    '        select facts.fact_value',
    '        from facts',
    '        where facts.call_id = selected_calls.call_id',
    '        and facts.fact_key_id = 1',
    '        and facts.deleted_at is null',
    '        and coalesce(facts.superseded_by_fact_id, 0) = 0',
    '        order by facts.id desc',
    '        limit 1',
    '    ) as `Industry`,',
    '    selected_calls.call_date as `Call Date`,',
    '    (',
    "        select group_concat(topics.title order by topics.id separator ', ')",
    '        from call_topics',
    '        join topics',
    '            on topics.id = call_topics.topic_id',
    '        where call_topics.call_id = selected_calls.call_id',
    '        and call_topics.deleted_at is null',
    '    ) as `Key Topics`,',
    '    selected_calls.agent_reference as `Agent`,',
    '    call_insights.sentiment as `Sentiment`,',
    '    selected_calls.call_type as `Call Type`,',
    '    selected_calls.channel as `Channel`,',
    '    selected_calls.source as `Source`,',
    '    selected_calls.duration as `Duration (sec)`,',
    '    (',
    '        select compliance_results.overall_score',
    '        from compliance_results',
    '        where compliance_results.call_id = selected_calls.call_id',
    '        order by compliance_results.id desc',
    '        limit 1',
    '    ) as `Script Compliance`,',
    '    selected_calls.transcription as `Transcript`',
    'from selected_calls',
    'left join call_insights',
    '    on call_insights.call_id = selected_calls.call_id'
  ].join('\n');
}

// counts exactly the rows the data query returns (same where, same left join), without reading any transcript
function SOLD15D_countSql_(ids) {
  return SOLD15D_baseSql_(ids) + '\n' + [
    'select count(*)',
    'from selected_calls',
    'left join call_insights',
    '    on call_insights.call_id = selected_calls.call_id'
  ].join('\n');
}

function SOLD15D_nativeQuery_(ctxDb, sql) {
  return { database: ctxDb, type: 'native', native: { query: sql, 'template-tags': {} }, parameters: [] };
}

// ============================================================
// METABASE: COUNT, DOWNLOAD
// ============================================================
function SOLD15D_databaseId_() {
  var card = SOLD15D_json_('get', '/api/card/' + SOLD15D_CONFIG.databaseFromCardId, null);
  var id = card && (card.database_id || (card.dataset_query && card.dataset_query.database));
  if (!id) throw new Error('Could not read the database id from question ' + SOLD15D_CONFIG.databaseFromCardId + '.');
  return id;
}

function SOLD15D_countRows_(ctx, ids) {
  var json = SOLD15D_json_('post', '/api/dataset', SOLD15D_nativeQuery_(ctx.db, SOLD15D_countSql_(ids)));
  var rows = json && json.data && json.data.rows;
  if (!rows || !rows.length || rows[0].length < 1 || isNaN(Number(rows[0][0]))) {
    throw new Error('Metabase did not return a row count: ' + JSON.stringify(json).substring(0, 300));
  }
  return Number(rows[0][0]);
}

// downloads the rows of these shops; a download that is too big or cut is split in halves, down to one shop
function SOLD15D_download_(ctx, ids, t0) {
  SOLD15D_hardTime_(t0, 'while downloading', SOLD15D_CONFIG.startWriteBeforeSec);
  var res;
  try {
    res = SOLD15D_fetchCsv_(ctx, ids);
  } catch (e) {
    var m = String(e && e.message ? e.message : e);
    if (/exceed|too large|too big|maximum size|size limit/i.test(m)) {
      res = null;
    } else {
      throw e;
    }
  }
  ctx.requests++;

  var parsed = null;
  if (res && res.bytes < SOLD15D_CONFIG.responseCapBytes && res.quotes % 2 === 0) {
    parsed = SOLD15D_parse_(res.text, ids);
  }
  if (!parsed || !parsed.complete) {
    if (ids.length <= 1) {
      throw new Error('The calls of shop ' + (ids[0] || '?') + ' are too big for one download or the download was cut. The old data was kept.');
    }
    ctx.splits++;
    var half = Math.ceil(ids.length / 2);
    SOLD15D_download_(ctx, ids.slice(0, half), t0);
    SOLD15D_download_(ctx, ids.slice(half), t0);
    return;
  }
  if (parsed.badWidth > 0) ctx.warnings.push(parsed.badWidth + ' rows had a different column count');
  if (parsed.header === null) {
    ctx.leaves.push({ ids: ids, rows: [] });
    return;
  }
  if (ctx.header === null) {
    ctx.header = parsed.header;
    if (parsed.header.indexOf(SOLD15D_CONFIG.transcriptHeader) < 0 || parsed.header.indexOf(SOLD15D_CONFIG.callIdHeader) < 0) {
      throw new Error('The result has no "' + SOLD15D_CONFIG.transcriptHeader + '" or "' + SOLD15D_CONFIG.callIdHeader + '" column. Columns: ' + parsed.header.join(', '));
    }
  } else if (parsed.header.join('\u0001') !== ctx.header.join('\u0001')) {
    throw new Error('The column list changed between requests. Check the query.');
  }
  ctx.leaves.push({ ids: ids, rows: parsed.rows });
}

function SOLD15D_fetchCsv_(ctx, ids) {
  var forceNew = false;
  var label = ids.length + ' shops';
  for (var attempt = 0; attempt < 3; attempt++) {
    var req = {
      method: 'post',
      muteHttpExceptions: true,
      headers: { 'X-Metabase-Session': SOLD15D_getSession_(forceNew) },
      payload: {
        query: JSON.stringify(SOLD15D_nativeQuery_(ctx.db, SOLD15D_dataSql_(ids))),
        format_rows: 'false'
      }
    };
    forceNew = false;
    var res;
    try {
      res = UrlFetchApp.fetch(SOLD15D_CONFIG.metabaseUrl + '/api/dataset/csv', req);
    } catch (e) {
      var msg = String(e && e.message ? e.message : e);
      if (/exceed|maximum size/i.test(msg)) throw e;
      if (attempt < 2) { Utilities.sleep(3000); continue; }
      throw new Error('Metabase fetch failed for ' + label + ': ' + msg);
    }
    var code = res.getResponseCode();
    if (code === 401 && attempt < 2) { forceNew = true; continue; }
    if (code !== 200) {
      throw new Error('Metabase returned ' + code + ' for ' + label + ': ' + res.getContentText().substring(0, 400));
    }
    var text = res.getContentText('UTF-8');
    var sc = SOLD15D_scan_(text);
    return { text: text, bytes: sc.bytes, quotes: sc.quotes };
  }
  throw new Error('Metabase fetch failed after retry for ' + label + '.');
}

// size of the text in UTF-8 bytes and number of double quotes, in one pass.
// An odd number of quotes means a quoted field was never closed: the response ended in the middle of a transcript.
function SOLD15D_scan_(s) {
  var n = 0, q = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) { n += 1; if (c === 34) q++; }
    else if (c < 0x800) n += 2;
    else if (c >= 0xD800 && c <= 0xDFFF) n += 2;
    else n += 3;
  }
  return { bytes: n, quotes: q };
}

function SOLD15D_parse_(text, ids) {
  var table;
  try {
    table = Utilities.parseCsv(text);
  } catch (e) {
    return { complete: false };
  }
  if (!table || table.length === 0 || (table.length === 1 && table[0].length <= 1)) {
    // an empty body is possible only when the shops have no calls, which the count already ruled out for the whole list
    return { complete: true, header: null, rows: [], badWidth: 0, empty: true };
  }
  var header = table[0];
  var li = table.length - 1;
  while (li > 0 && table[li].length === 1 && table[li][0] === '') li--;
  // the response must end cleanly: the last row has the full number of columns
  if (li > 0 && table[li].length !== header.length) return { complete: false };

  var rows = [];
  var bad = 0;
  for (var i = 1; i <= li; i++) {
    var r = table[i];
    if (r.length === 1 && r[0] === '') continue;
    if (r.length !== header.length) {
      bad++;
      if (r.length < header.length) { while (r.length < header.length) r.push(''); }
      else r = r.slice(0, header.length);
    }
    rows.push(r);
  }
  return { complete: true, header: header, rows: rows, badWidth: bad };
}

function SOLD15D_rowTotal_(ctx) {
  var n = 0;
  for (var i = 0; i < ctx.leaves.length; i++) n += ctx.leaves[i].rows.length;
  return n;
}

// Finds the downloads that hold fewer rows than the database says, and asks for them once more.
function SOLD15D_repair_(ctx, t0) {
  for (var i = 0; i < ctx.leaves.length; i++) {
    var leaf = ctx.leaves[i];
    var want = SOLD15D_countRows_(ctx, leaf.ids);
    if (leaf.rows.length >= want) continue;
    SOLD15D_hardTime_(t0, 'while repairing a short download', SOLD15D_CONFIG.startWriteBeforeSec);
    var res = SOLD15D_fetchCsv_(ctx, leaf.ids);
    ctx.requests++;
    if (res.bytes >= SOLD15D_CONFIG.responseCapBytes || res.quotes % 2 !== 0) continue;
    var parsed = SOLD15D_parse_(res.text, leaf.ids);
    if (parsed.complete && parsed.rows.length > leaf.rows.length) {
      leaf.rows = parsed.rows;
      ctx.warnings.push('a download of ' + leaf.ids.length + ' shops was short and was repeated');
    }
  }
}

// ============================================================
// SHEET (written once, after the check)
// ============================================================
function SOLD15D_isTextColumn_(name) {
  var list = SOLD15D_CONFIG.textHeaders;
  for (var i = 0; i < list.length; i++) {
    if (name === list[i] || String(name).indexOf(list[i] + ' (Part') === 0) return true;
  }
  return false;
}

// Cuts one text into pieces of at most max characters.
// A cut never falls inside an emoji (a surrogate pair), because half an emoji cannot be saved in a cell.
function SOLD15D_cutText_(text, max) {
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

function SOLD15D_writeSheet_(ctx, rows, t0) {
  var cfg = SOLD15D_CONFIG;
  var base = ctx.header;
  var tIdx = base.indexOf(cfg.transcriptHeader);
  var idIdx = base.indexOf(cfg.callIdHeader);
  var max = cfg.maxCellChars;

  // split long transcripts and prove that no character is lost
  var parts = 1, cuts = {}, longCalls = 0, charsIn = 0, charsOut = 0, seen = {}, dupIds = 0;
  for (var i = 0; i < rows.length; i++) {
    var raw = String(rows[i][tIdx] || '');
    charsIn += raw.length;
    if (raw.length > max) {
      var pcs = SOLD15D_cutText_(raw, max);
      var sum = 0;
      for (var p = 0; p < pcs.length; p++) sum += pcs[p].length;
      if (sum !== raw.length || pcs.join('') !== raw) {
        throw new Error('A transcript lost characters while it was split (call ' + rows[i][idIdx] + '). The old data was kept.');
      }
      cuts[i] = pcs;
      longCalls++;
      if (pcs.length > parts) parts = pcs.length;
    }
    var key = String(rows[i][idIdx]);
    if (seen[key]) dupIds++; else seen[key] = true;
  }

  var header = base.slice(0, tIdx + 1);
  for (var k = 2; k <= parts; k++) header.push(cfg.transcriptHeader + ' (Part ' + k + ')');
  header = header.concat(base.slice(tIdx + 1));
  var totalCols = header.length;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(cfg.sheetName) || ss.insertSheet(cfg.sheetName);
  var filter = sheet.getFilter();
  if (filter) filter.remove();
  sheet.clear();
  ctx.cleared = true;
  if (sheet.getMaxColumns() < totalCols) sheet.insertColumnsAfter(sheet.getMaxColumns(), totalCols - sheet.getMaxColumns());
  var needRows = rows.length + 1;
  if (sheet.getMaxRows() < needRows) sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());

  sheet.getRange(1, 1, 1, totalCols).setValues([header])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#0B8043');
  sheet.setFrozenRows(1);
  for (var c = 0; c < totalCols; c++) {
    if (SOLD15D_isTextColumn_(header[c])) sheet.getRange(2, c + 1, rows.length, 1).setNumberFormat('@');
  }

  var pos = 0, nextRow = 2;
  while (pos < rows.length) {
    var block = [], chars = 0;
    while (pos < rows.length && block.length < cfg.writeBlockRows && chars < cfg.writeBlockChars) {
      var row = rows[pos];
      var out = row;
      if (parts > 1) {
        var pieces = cuts[pos] || [String(row[tIdx] || '')];
        out = row.slice(0, tIdx);
        for (var q = 0; q < parts; q++) out.push(q < pieces.length ? pieces[q] : '');
        out = out.concat(row.slice(tIdx + 1));
      }
      for (var z = 0; z < out.length; z++) {
        var len = String(out[z]).length;
        chars += len;
        if (z >= tIdx && z < tIdx + parts) charsOut += len;
      }
      block.push(out);
      pos++;
    }
    SOLD15D_hardTime_(t0, 'while writing the sheet');
    sheet.getRange(nextRow, 1, block.length, totalCols).setValues(block);
    nextRow += block.length;
  }
  sheet.getRange(2, 1, rows.length, totalCols).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sheet.getRange(1, 1, Math.max(2, nextRow - 1), totalCols).createFilter();
  SpreadsheetApp.flush();

  if (charsOut !== charsIn) {
    throw new Error('Transcript characters differ after writing: downloaded ' + charsIn + ', in the sheet ' + charsOut + '.');
  }
  var inSheet = Math.max(0, sheet.getLastRow() - 1);
  if (inSheet !== rows.length) {
    var t = 'Row count mismatch after writing: downloaded ' + rows.length + ', in the sheet ' + inSheet + '.';
    var err = new Error(t);
    err.pfxLogged = true;
    SOLD15D_log_('MISMATCH', inSheet, totalCols, SOLD15D_secs_(t0), t);
    throw err;
  }
  return { rows: inSheet, cols: totalCols, chars: charsIn, longCalls: longCalls, parts: parts, dupIds: dupIds };
}

// ============================================================
// METABASE LOGIN AND JSON CALLS
// ============================================================
function SOLD15D_password_() {
  var p = PropertiesService.getScriptProperties().getProperty(SOLD15D_CONFIG.passwordProperty) || SOLD15D_CONFIG.password;
  if (!p) throw new Error('Metabase password is not set.');
  return p;
}

function SOLD15D_login_() {
  var res = UrlFetchApp.fetch(SOLD15D_CONFIG.metabaseUrl + '/api/session', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ username: SOLD15D_CONFIG.username, password: SOLD15D_password_() }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Metabase login failed (' + res.getResponseCode() + '): ' + res.getContentText().substring(0, 200));
  }
  var sessionId = JSON.parse(res.getContentText()).id;
  CacheService.getScriptCache().put(SOLD15D_CACHE_KEY, sessionId, 21000);
  return sessionId;
}

function SOLD15D_getSession_(forceNew) {
  if (!forceNew) {
    var cached = CacheService.getScriptCache().get(SOLD15D_CACHE_KEY);
    if (cached) return cached;
  }
  return SOLD15D_login_();
}

// GET or POST with a JSON body, answer parsed as JSON
function SOLD15D_json_(method, path, body) {
  var forceNew = false;
  for (var attempt = 0; attempt < 3; attempt++) {
    var opt = { method: method, muteHttpExceptions: true, headers: { 'X-Metabase-Session': SOLD15D_getSession_(forceNew) } };
    if (body) {
      opt.contentType = 'application/json';
      opt.payload = JSON.stringify(body);
    }
    forceNew = false;
    var res = UrlFetchApp.fetch(SOLD15D_CONFIG.metabaseUrl + path, opt);
    var code = res.getResponseCode();
    if (code === 401 && attempt < 2) { forceNew = true; continue; }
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

// ============================================================
// LOG
// ============================================================
function SOLD15D_log_(status, rowCount, colCount, seconds, message) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var log = ss.getSheetByName(SOLD15D_CONFIG.logSheetName);
    if (!log) {
      log = ss.insertSheet(SOLD15D_CONFIG.logSheetName);
      log.getRange(1, 1, 1, 6).setValues([['Run time', 'Status', 'Rows', 'Columns', 'Seconds', 'Message']]).setFontWeight('bold');
      log.setFrozenRows(1);
    }
    var stamp = Utilities.formatDate(new Date(), SOLD15D_CONFIG.timezone, 'yyyy-MM-dd HH:mm:ss');
    log.appendRow([stamp, status, rowCount, colCount, seconds, message]);
    var extra = log.getLastRow() - 1 - SOLD15D_CONFIG.maxLogRows;
    if (extra > 0) log.deleteRows(2, extra);
  } catch (e) {
    // logging must never break the run
  }
}

// ============================================================
// DAILY TRIGGER (about 09:30 Dhaka time)
// ============================================================
// Google runs time-based triggers inside a window of +/- 15 minutes around the chosen minute.
function SOLD15D_setupTrigger() {
  SOLD15D_removeTrigger();
  ScriptApp.newTrigger('SOLD15D_fetchNow')
    .timeBased()
    .everyDays(1)
    .atHour(SOLD15D_CONFIG.triggerHour)
    .nearMinute(SOLD15D_CONFIG.triggerMinute)
    .inTimezone(SOLD15D_CONFIG.timezone)
    .create();
  Logger.log('Daily trigger created for SOLD15D_fetchNow at about %s:%s (%s).', SOLD15D_CONFIG.triggerHour, SOLD15D_CONFIG.triggerMinute, SOLD15D_CONFIG.timezone);
}

function SOLD15D_removeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'SOLD15D_fetchNow') ScriptApp.deleteTrigger(triggers[i]);
  }
}