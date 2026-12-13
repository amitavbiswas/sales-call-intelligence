/**
 * Dash_2_Engine.gs   (SMI Sales Dashboard, file 2 of 5)
 *
 * Reads the six data tabs, tags every call with the rule lexicon, builds the shop table,
 * the agent adoption data and the short call list, then stores a compressed snapshot
 * (what the dashboard loads in one go) and a compressed per shop detail store.
 *
 * Nothing here is AI. Every tag is a keyword rule over the transcript, so every number
 * can be traced back to a quote.
 */

var DB_SHEET_ID = 'YOUR_GOOGLE_FILE_ID';

function db_ss_() {
  try { var a = SpreadsheetApp.getActiveSpreadsheet(); if (a) return a; } catch (e) { }
  return SpreadsheetApp.openById(DB_SHEET_ID);
}

// ---------------------------------------------------------------------------
// CONFIG TAB (Dash_Config): the only place a person edits
// ---------------------------------------------------------------------------

function db_config_() {
  var ss = db_ss_();
  var sh = ss.getSheetByName(DB.OUT.CONFIG);
  var defs = [
    ['TRAINING_DATE', '', 'Date of the agent training (yyyy-MM-dd). Adoption is compared before and after this date.'],
    ['WINDOW_DAYS', 15, 'Days of activity shown (rolling). Sales, projections, agent adoption and short calls use this window.'],
    ['HISTORY_DAYS', 45, 'Older calls of shops that did not buy are dropped after this many days. Sold shops keep their whole call history.'],
    ['SHORT_MIN_SEC', DB.SHORT_MIN_SEC, 'A short call starts at this many seconds.'],
    ['SHORT_MAX_SEC', DB.SHORT_MAX_SEC, 'A short call ends at this many seconds.'],
    ['ELIGIBLE_SEC', DB.ELIGIBLE_SEC, 'A call needs at least this many seconds to be scored for agent behaviour.'],
    ['PRICE_CHECK_SEC', DB.SALES_ONLY_SEC, 'Price not stated is only judged on calls at least this long.'],
    ['REPORT_EMAILS', '', 'Comma separated emails that receive the summary email. Leave empty to send nothing.'],
    ['REPORT_FREQ', 'weekly', 'daily or weekly.'],
    ['REPORT_WEEKDAY', 'Sunday', 'Weekday the weekly email goes out (English name, for example Sunday).'],
    ['MINE_ENABLED', 'yes', 'yes or no. Finds new topics, rising phrases and the words customers use around each need. Set no if a refresh runs out of time.'],
    ['MINE_MIN_SHOPS', 5, 'A phrase must be heard in at least this many shops before it is listed.'],
    ['MINE_RECENT_DAYS', 7, 'Rising phrases compare the last N days with the days before.'],
    ['MINE_BUDGET_SEC', 90, 'Most seconds the topic mining may take. If it needs more, the last result is kept and marked old.']
  ];
  if (!sh) {
    sh = ss.insertSheet(DB.OUT.CONFIG);
    sh.getRange(1, 1, 1, 3).setValues([['Setting', 'Value', 'Meaning']]).setFontWeight('bold');
    sh.getRange(2, 1, defs.length, 3).setValues(defs);
    sh.setColumnWidth(1, 170); sh.setColumnWidth(2, 160); sh.setColumnWidth(3, 560);
    sh.setFrozenRows(1);
  }
  var vals = sh.getDataRange().getValues();
  var have = {};
  for (var i = 1; i < vals.length; i++) have[String(vals[i][0]).trim()] = vals[i][1];
  var missing = [];
  defs.forEach(function (d) { if (!(d[0] in have)) missing.push(d); });
  if (missing.length) { sh.getRange(sh.getLastRow() + 1, 1, missing.length, 3).setValues(missing); missing.forEach(function (d) { have[d[0]] = d[1]; }); }
  function n(k, dflt) { var v = Number(have[k]); return isNaN(v) || have[k] === '' ? dflt : v; }
  return {
    trainingDate: db_ymd_(have['TRAINING_DATE']),
    windowDays: n('WINDOW_DAYS', 15),
    historyDays: n('HISTORY_DAYS', 45),
    shortMin: n('SHORT_MIN_SEC', DB.SHORT_MIN_SEC),
    shortMax: n('SHORT_MAX_SEC', DB.SHORT_MAX_SEC),
    eligibleSec: n('ELIGIBLE_SEC', DB.ELIGIBLE_SEC),
    priceSec: n('PRICE_CHECK_SEC', DB.SALES_ONLY_SEC),
    reportEmails: String(have['REPORT_EMAILS'] || '').trim(),
    reportFreq: String(have['REPORT_FREQ'] || 'weekly').trim().toLowerCase(),
    reportWeekday: String(have['REPORT_WEEKDAY'] || 'Sunday').trim(),
    mineOn: !/^(no|n|false|0|off)$/i.test(String(have['MINE_ENABLED'] == null ? 'yes' : have['MINE_ENABLED']).trim()),
    mineMin: Math.max(3, n('MINE_MIN_SHOPS', 5)),
    mineRecent: Math.max(3, n('MINE_RECENT_DAYS', 7)),
    mineBudget: Math.max(20, n('MINE_BUDGET_SEC', 90)) * 1000
  };
}

function db_setConfigValue_(key, value) {
  var sh = db_ss_().getSheetByName(DB.OUT.CONFIG);
  if (!sh) { db_config_(); sh = db_ss_().getSheetByName(DB.OUT.CONFIG); }
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === key) { sh.getRange(i + 1, 2).setValue(value); return true; }
  }
  sh.appendRow([key, value, '']);
  return true;
}

// ---------------------------------------------------------------------------
// READING THE TABS
// ---------------------------------------------------------------------------

function db_headerMap_(row) {
  var m = {};
  for (var i = 0; i < row.length; i++) { var k = db_norm_(row[i]); if (k && !(k in m)) m[k] = i; }
  return m;
}
function db_col_(m, names) { for (var i = 0; i < names.length; i++) { var k = db_norm_(names[i]); if (k in m) return m[k]; } return -1; }

/** Reads a whole tab in row blocks. Returns {head, rows}. */
function db_readTab_(name) {
  var sh = db_ss_().getSheetByName(name);
  if (!sh) return { head: [], rows: [], missing: true };
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { head: [], rows: [] };
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var rows = [], BLOCK = 2500;
  for (var r = 2; r <= lastRow; r += BLOCK) {
    var n = Math.min(BLOCK, lastRow - r + 1);
    var part = sh.getRange(r, 1, n, lastCol).getValues();
    for (var i = 0; i < part.length; i++) rows.push(part[i]);
  }
  return { head: head, rows: rows };
}

/**
 * Same as db_readTab_, but the rows are handed to onRow in blocks and are not kept.
 * The transcript tabs are about 100 MB of text: keeping the raw rows and a cleaned copy would use twice the memory.
 * setup(head) is called once and returns false to skip the tab.
 */
function db_streamTab_(name, setup, onRow) {
  var sh = db_ss_().getSheetByName(name);
  if (!sh) return { count: 0, missing: true };
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { count: 0 };
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  if (lastRow < 2) return { count: 0 };
  if (setup(head) === false) return { count: lastRow - 1, skipped: true };
  var BLOCK = 1500;
  for (var r = 2; r <= lastRow; r += BLOCK) {
    var n = Math.min(BLOCK, lastRow - r + 1);
    var part = sh.getRange(r, 1, n, lastCol).getValues();
    for (var i = 0; i < part.length; i++) { onRow(part[i]); part[i] = null; }
  }
  return { count: lastRow - 1 };
}

function db_joinParts_(r, txIdx, partCols) {
  var out = String(r[txIdx] == null ? '' : r[txIdx]);
  for (var k = 0; k < partCols.length; k++) { var v = r[partCols[k].i]; if (v !== '' && v != null) out += String(v); }
  return out;
}

/** Calls from the three transcript tabs, de-duplicated on Call ID (the row with more filled fields wins). */
function db_readCalls_(stats) {
  var byId = {}, order = [];
  stats.tabs = stats.tabs || {};
  stats.dupes = 0; stats.noShop = 0; stats.noDay = 0;
  [DB.TAB.KOTHON, DB.TAB.SOLD_T, DB.TAB.UNSOLD_T].forEach(function (tab) {
    var st = stats.tabs[tab] = { rows: 0, min: '', max: '', missing: false };
    var c = null, partCols = [];
    var res = db_streamTab_(tab, function (head) {
      var m = db_headerMap_(head);
      c = {
        id: db_col_(m, ['Call ID', 'CallID', 'id']), shop: db_col_(m, ['Shop ID', 'shop_id']), name: db_col_(m, ['Customer/Shop', 'Customer', 'Shop Name']),
        phone: db_col_(m, ['Phone Number', 'phone']), ind: db_col_(m, ['Industry']), date: db_col_(m, ['Call Date', 'Date']),
        kt: db_col_(m, ['Key Topics']), agent: db_col_(m, ['Agent']), sent: db_col_(m, ['Sentiment']), type: db_col_(m, ['Call Type']),
        chan: db_col_(m, ['Channel']), dur: db_col_(m, ['Duration (sec)', 'Duration']), script: db_col_(m, ['Script Compliance']), tx: db_col_(m, ['Transcript'])
      };
      if (c.id < 0 || c.tx < 0) { st.badHeader = true; return false; }
      // very long calls continue in "Transcript (Part 2)", "(Part 3)" ... (the sheet cell limit is 50,000 characters); join them back
      for (var hp = 0; hp < head.length; hp++) {
        var pm = /^transcript\s*\(part\s*(\d+)\)$/i.exec(String(head[hp]).trim());
        if (pm) partCols.push({ n: parseInt(pm[1], 10), i: hp });
      }
      partCols.sort(function (a, b) { return a.n - b.n; });
      st.partCols = partCols.length;
      return true;
    }, function (r) {
      var id = String(r[c.id] == null ? '' : r[c.id]).trim();
      if (!id) return;
      var rec = {
        id: id, shop: db_shop_(c.shop >= 0 ? r[c.shop] : ''), name: c.name >= 0 ? String(r[c.name] || '').trim() : '',
        phone: c.phone >= 0 ? String(r[c.phone] || '').trim() : '', ind: c.ind >= 0 ? String(r[c.ind] || '').trim() : '',
        day: c.date >= 0 ? db_ymd_(r[c.date]) : '', kt: c.kt >= 0 ? String(r[c.kt] || '').toLowerCase().replace(/_/g, '-') : '',
        agent: c.agent >= 0 ? String(r[c.agent] == null ? '' : r[c.agent]).trim().toLowerCase() : '', sent: c.sent >= 0 ? String(r[c.sent] || '').trim().toLowerCase() : '',
        type: c.type >= 0 ? String(r[c.type] || '').trim().toLowerCase() : '', chan: c.chan >= 0 ? String(r[c.chan] || '').trim().toLowerCase() : '',
        dur: c.dur >= 0 ? db_num_(r[c.dur]) : 0, script: c.script >= 0 && r[c.script] !== '' ? db_num_(r[c.script]) : -1,
        tx: db_cleanText_(partCols.length ? db_joinParts_(r, c.tx, partCols) : r[c.tx])
      };
      if (partCols.length && r[partCols[0].i] !== '' && r[partCols[0].i] != null) st.joined = (st.joined || 0) + 1;
      if (rec.day) { if (!st.min || rec.day < st.min) st.min = rec.day; if (!st.max || rec.day > st.max) st.max = rec.day; }
      var old = byId[id];
      if (!old) { byId[id] = rec; order.push(id); }
      else {
        stats.dupes++;
        ['ind', 'kt', 'sent', 'name', 'phone'].forEach(function (k) { if (!old[k] && rec[k]) old[k] = rec[k]; });
        if (rec.tx.length > old.tx.length) old.tx = rec.tx;
        if (!old.day && rec.day) old.day = rec.day;
        if (!old.agent && rec.agent) old.agent = rec.agent;
        if (!old.dur && rec.dur) old.dur = rec.dur;
        if (old.script < 0 && rec.script >= 0) old.script = rec.script;
      }
    });
    st.missing = !!res.missing;
    st.rows = res.count || 0;
  });
  var out = [];
  order.forEach(function (id) { var c = byId[id]; if (!c.shop) { stats.noShop++; return; } if (!c.day) { stats.noDay++; return; } out.push(c); });
  return out;
}

function db_readSales_() {
  var t = db_readTab_(DB.TAB.SALES);
  var out = {};
  if (!t.rows.length) return out;
  var m = db_headerMap_(t.head);
  var cs = db_col_(m, ['shop_id', 'Shop ID']), ci = db_col_(m, ['agent_id']), cn = db_col_(m, ['agent_name', 'Agent']),
    ce = db_col_(m, ['agent_email', 'Email']), ca = db_col_(m, ['amount', 'Amount']), cd = db_col_(m, ['create_date', 'Sale Date', 'Date']);
  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i], shop = db_shop_(cs >= 0 ? r[cs] : '');
    if (!shop) continue;
    var rec = { day: db_ymd_(cd >= 0 ? r[cd] : ''), amt: db_num_(ca >= 0 ? r[ca] : 0), email: db_idOf_(ce >= 0 ? r[ce] : ''), name: cn >= 0 ? String(r[cn] || '').trim() : '', aid: ci >= 0 ? String(r[ci] || '').trim() : '' };
    (out[shop] = out[shop] || []).push(rec);
  }
  return out;
}

function db_readPipeline_() {
  var t = db_readTab_(DB.TAB.PIPE);
  var out = {};
  if (!t.rows.length) return out;
  var m = db_headerMap_(t.head);
  var cd = db_col_(m, ['Projection Date']), ca = db_col_(m, ['Projection Agent']), cs = db_col_(m, ['Shop ID']), cp = db_col_(m, ['Projected Amount']),
    cst = db_col_(m, ['Status']), cl = db_col_(m, ['Last Sale Date']), cla = db_col_(m, ['Last Sale Agent']), cg = db_col_(m, ['Days Gap']), csa = db_col_(m, ['Same Day Sold Amt']), ctot = db_col_(m, ['Total Sold Amt (Month)']);
  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i], shop = db_shop_(cs >= 0 ? r[cs] : '');
    if (!shop) continue;
    var rec = {
      day: db_ymd_(cd >= 0 ? r[cd] : ''), agent: ca >= 0 ? String(r[ca] || '').trim() : '', proj: db_num_(cp >= 0 ? r[cp] : 0),
      status: cst >= 0 ? String(r[cst] || '').trim() : '', lastSale: db_ymd_(cl >= 0 ? r[cl] : ''), lastAgent: cla >= 0 ? String(r[cla] || '').trim() : '',
      gap: cg >= 0 && r[cg] !== '' ? db_num_(r[cg]) : null, sameAmt: db_num_(csa >= 0 ? r[csa] : 0), tot: db_num_(ctot >= 0 ? r[ctot] : 0)
    };
    (out[shop] = out[shop] || []).push(rec);
  }
  return out;
}

function db_readChat_() {
  var t = db_readTab_(DB.TAB.CHAT);
  var out = {};
  if (!t.rows.length) return out;
  var m = db_headerMap_(t.head);
  var cs = db_col_(m, ['Shop ID']), cd = db_col_(m, ['Date']), ct = db_col_(m, ['Transcript']), ci = db_col_(m, ['Images']);
  for (var i = 0; i < t.rows.length; i++) {
    var r = t.rows[i], shop = db_shop_(cs >= 0 ? r[cs] : '');
    if (!shop) { out.__unknown = (out.__unknown || 0) + 1; continue; }
    (out[shop] = out[shop] || []).push({ day: db_ymd_(cd >= 0 ? r[cd] : ''), tx: String(ct >= 0 ? r[ct] || '' : ''), img: ci >= 0 ? db_num_(r[ci]) : 0 });
  }
  return out;
}

/** Last status of the four data pull logs and the chat OCR file list (for the data health page). */
function db_readLogs_() {
  var out = [];
  ['Kothon_L15D_Log', 'Sales_L15D_Log', 'Unsold_Log', 'Sold_L15D_Log'].forEach(function (name) {
    var sh = db_ss_().getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) { out.push({ n: name, last: '', status: sh ? 'EMPTY' : 'MISSING', rows: 0, msg: '', recentErr: 0, recent: 0 }); return; }
    var n = Math.min(10, sh.getLastRow() - 1), start = sh.getLastRow() - n + 1;
    var vals = sh.getRange(start, 1, n, Math.max(6, sh.getLastColumn())).getValues();
    var last = vals[vals.length - 1], err = 0;
    vals.forEach(function (r) { if (/ERROR|FAIL|MISMATCH|EXCEPTION/i.test(String(r[1]))) err++; }); // CONTINUING, DIAG and OK (check warnings) are not errors
    out.push({ n: name, last: String(last[0]), status: String(last[1]), rows: db_num_(last[2]), msg: String(last[5] || ''), recentErr: err, recent: n });
  });
  return out;
}

function db_readChatFiles_() {
  var sh = db_ss_().getSheetByName('Chat_Files');
  var o = { files: 0, ok: 0, failed: 0, pending: 0 };
  if (!sh || sh.getLastRow() < 2) return o;
  var vals = sh.getRange(2, 6, sh.getLastRow() - 1, 1).getValues();
  vals.forEach(function (r) { var s = String(r[0]).toLowerCase(); if (!s) return; o.files++; if (s === 'ok') o.ok++; else if (s === 'failed' || s === 'error') o.failed++; else o.pending++; });
  return o;
}

// ---------------------------------------------------------------------------
// AGENT IDENTITY (email, numeric id and name all point to one person)
// ---------------------------------------------------------------------------

function db_localKey_(email) { return db_norm_(String(email || '').split('@')[0].replace(/\.?hishabee.*$/i, '').replace(/\.?hisabee.*$/i, '').replace(/[0-9]+/g, '')); }

function db_buildAgents_(calls, sales, pipe, stats) {
  var names = {};             // norm(name) -> email
  var emailName = {};         // email -> display name
  var idToEmail = {};         // numeric agent id -> email (from the Sales tab)
  Object.keys(sales).forEach(function (shop) { sales[shop].forEach(function (x) { if (x.aid && x.email) idToEmail[String(x.aid)] = x.email; }); });
  stats.agentIdMapped = 0; stats.agentIdUnmapped = 0;
  calls.forEach(function (c) {
    if (/^\d+$/.test(c.agent)) { if (idToEmail[c.agent]) { c.agent = idToEmail[c.agent]; stats.agentIdMapped++; } else { c.agent = 'id:' + c.agent; stats.agentIdUnmapped++; } }
  });
  Object.keys(sales).forEach(function (shop) {
    sales[shop].forEach(function (s) { if (s.email) { if (s.name) { emailName[s.email] = s.name; names[db_norm_(s.name)] = s.email; } } });
  });
  var emails = {};
  calls.forEach(function (c) { if (c.agent) emails[c.agent] = 1; });
  Object.keys(emailName).forEach(function (e) { emails[e] = 1; });
  Object.keys(emails).forEach(function (e) { if (e.indexOf('id:') === 0) delete emails[e]; });
  var emailList = Object.keys(emails);
  var locals = {};
  emailList.forEach(function (e) { locals[e] = db_localKey_(e); });

  function resolveName(nm) {
    var k = db_norm_(nm);
    if (!k) return '';
    if (names[k]) return names[k];
    for (var i = 0; i < emailList.length; i++) {
      var l = locals[emailList[i]];
      if (l.length >= 3 && k.indexOf(l) === 0) { names[k] = emailList[i]; if (!emailName[emailList[i]]) emailName[emailList[i]] = nm; return emailList[i]; }
    }
    return 'n:' + k;
  }
  // pipeline agent names
  Object.keys(pipe).forEach(function (shop) {
    pipe[shop].forEach(function (p) {
      if (p.agent) { var key = resolveName(p.agent); if (key.indexOf('n:') === 0) emailName[key] = p.agent; }
    });
  });
  var list = [], index = {};
  function ensure(key) {
    if (!key) return -1;
    if (key in index) return index[key];
    var nm = emailName[key] || (key.indexOf('n:') === 0 ? key.slice(2) : (key.indexOf('id:') === 0 ? 'Agent ' + key.slice(3) : db_prettyName_(key)));
    index[key] = list.length;
    list.push({ k: key, n: nm });
    return index[key];
  }
  emailList.forEach(ensure);
  calls.forEach(function (c) { if (c.agent.indexOf('id:') === 0) ensure(c.agent); });
  return { list: list, ensure: ensure, resolveName: resolveName, index: index };
}

// ---------------------------------------------------------------------------
// INDUSTRY INFERENCE (used only when the sheet has no industry for a shop)
// ---------------------------------------------------------------------------

var DB_INDUSTRY = [
  ['Grocery and general store', /(মুদি|গ্রোসারি|ডিপার্টমেন্টাল|ডিপার্টমেন্ট স্টোর|জেনারেল স্টোর|সুপার শপ|সুপারশপ|ভ্যারাইটি|বাজার|grocery|general store|super ?shop|variety)/i],
  ['Pharmacy', /(ফার্মেসি|ফার্মেসী|ঔষধ|ওষুধ|মেডিসিন|ড্রাগ|pharma|medicine|drug)/i],
  ['Electronics and electric', /(ইলেকট্রনিক্স|ইলেকট্রিক|ইলেক্ট্রিক|মোবাইল শপ|মোবাইল স্টোর|কম্পিউটার|সিসি ক্যামেরা|electronic|electric|mobile)/i],
  ['Clothing and fashion', /(কাপড়|গার্মেন্টস|ফ্যাশন|বুটিক|শাড়ি|থ্রি পিস|পোশাক|টেইলার|ট্রেন্ডস|garments|fashion|boutique|cloth|tailor|trends)/i],
  ['Hardware and construction', /(হার্ডওয়্যার|নির্মাণ|সানিটারি|টাইলস|রড|সিমেন্ট|পেইন্ট|রঙ|কনস্ট্রাকশন|hardware|sanitary|tiles|construction|paint)/i],
  ['Agriculture and agro', /(কৃষি|কীটনাশক|সার |বীজ|এগ্রো|কৃষক|খামার|agro|agri|seed|fertilizer|pesticide)/i],
  ['Poultry, fish and livestock', /(মুরগি|মুরগী|পোল্ট্রি|মাছ|হাঁস|ডিম|গরু|ফিশ|ফিড|poultry|fish|feed|dairy|egg)/i],
  ['Restaurant and food', /(রেস্টুরেন্ট|হোটেল|ফুড|বেকারি|মিষ্টি|চা |কফি|কেক|ক্যাফে|বিরিয়ানি|খাবার|restaurant|hotel|food|bakery|sweets|cafe|biryani)/i],
  ['Beauty and cosmetics', /(কসমেটিক্স|কসমেটিকস|বিউটি|পার্লার|সেলুন|মেকআপ|cosmetic|beauty|parlor|parlour|salon)/i],
  ['Stationery and books', /(স্টেশনারি|স্টেশনারী|বই|লাইব্রেরি|কলম|খাতা|stationery|book|library)/i],
  ['Furniture and home', /(ফার্নিচার|আসবাব|কাঠ|ফার্নিশিং|furniture|wood|home decor)/i],
  ['Jewellery', /(জুয়েলার্স|জুয়েলারি|স্বর্ণ|গহনা|jewel|gold)/i],
  ['Telecom and mobile service', /(টেলিকম|রিচার্জ|ফ্লেক্সি|মোবাইল ব্যাংকিং|সিম|telecom|recharge|flexi)/i],
  ['Auto and workshop', /(গ্যারেজ|মোটর|অটো|পার্টস|টায়ার|ওয়ার্কশপ|বাইক|garage|motor|auto|parts|tyre|tire|workshop|bike)/i],
  ['Dealer and distributor', /(ডিলার|ডিস্ট্রিবিউটর|এজেন্সি|ট্রেডার্স|ট্রেডিং|এন্টারপ্রাইজ|এন্টারপ্রাইজ|সাপ্লাই|dealer|distributor|agency|traders|trading|enterprise|supply)/i],
  ['Printing and press', /(প্রিন্টিং|প্রেস|ডিজাইন|ফটোকপি|printing|press|photocopy)/i],
  ['Service and repair', /(সার্ভিস|সেবা|মেরামত|রিপেয়ার|service|repair)/i]
];

function db_guessIndustry_(name, texts) {
  var nm = String(name || '');
  for (var i = 0; i < DB_INDUSTRY.length; i++) if (DB_INDUSTRY[i][1].test(nm)) return DB_INDUSTRY[i][0];
  var all = texts.join(' ').slice(0, 6000);
  var best = '', bestN = 1;
  for (var j = 0; j < DB_INDUSTRY.length; j++) {
    var g = new RegExp(DB_INDUSTRY[j][1].source, 'gi'), n = (all.match(g) || []).length;
    if (n > bestN) { bestN = n; best = DB_INDUSTRY[j][0]; }
  }
  return best;
}

function db_prettyIndustry_(s) {
  s = String(s || '').trim().replace(/[_\-]+/g, ' ');
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------------------
// ONE CALL, TAGGED
// ---------------------------------------------------------------------------

function db_ruleHits_(text, rules, out, kt) {
  // out: object code-index -> hits (only when the rule minimum is met, the Key Topics column adds one hit)
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i], n = text ? db_count_(text, r.g) : 0;
    if (kt && r.kt && r.kt.test(kt)) n += 1;
    if (n >= r.min) out[i] = n;
  }
}

function db_analyzeCall_(c, cfg) {
  var text = c.tx.length > DB.MAX_ANALYZE_CHARS ? c.tx.slice(0, DB.MAX_ANALYZE_CHARS) : c.tx, len = text.length;
  var a = { dr: {}, pb: {}, pn: {}, ob: {}, bh: {}, tp: {}, bp: {}, hk: -1, fl: [], ms: [], sr: -1 };
  a.len = c.tx.length;
  a.el = c.dur >= cfg.eligibleSec && len >= DB.ELIGIBLE_CHARS;
  if (len < 25) return a;
  db_ruleHits_(text, DB_DRIVERS, a.dr, c.kt);
  db_ruleHits_(text, DB_PROBLEMS, a.pb, c.kt);
  var pr = cfg.pain || [];
  for (var pi = 0; pi < pr.length; pi++) { if (pr[pi].re.test(text) && (!pr[pi].also || pr[pi].also.test(text))) a.pn[pi] = 1; }
  db_ruleHits_(text, DB_OBJECTIONS, a.ob, c.kt);
  db_ruleHits_(text, DB_BEHAVIORS, a.bh, '');
  // introduction is judged on the opening only (ASR often garbles the company name)
  var introIdx = db_bIdx_('INTRO_COMPANY');
  delete a.bh[introIdx];
  if (/(হিসাব|অ্যাডভাইজার|এডভাইজার|হিসাবি)/.test(text.slice(0, 500))) a.bh[introIdx] = 1;
  Object.keys(a.bh).forEach(function (k) {
    var m = DB_BEHAVIORS[k].re.exec(text);
    a.bp[k] = k == introIdx ? 0 : (m ? Math.round(m.index * 100 / len) / 100 : 0);
  });
  for (var i = 0; i < DB_TOPICS.length; i++) {
    var n = db_count_(text, DB_TOPICS[i][1]);
    if (n >= DB_TOPICS[i][2]) a.tp[i] = n;
  }
  var head = text.slice(0, 260), hk = -1;
  for (var h = 0; h < DB_HOOKS.length; h++) if (DB_HOOKS[h][2].test(head)) { hk = h; break; }
  a.hk = hk;
  for (var f = 0; f < DB_FLOW.length; f++) if (DB_FLOW[f][1].test(text)) a.fl.push(f);
  // short call reason (first matching reason in priority order)
  if (c.dur >= cfg.shortMin && c.dur <= cfg.shortMax) {
    var keys = Object.keys(a.ob).map(Number).sort(function (x, y) { return x - y; });
    a.sr = keys.length ? keys[0] : -2;      // -2 means no clear reason found
  }
  // how each worry was answered (technique used in the words right after it)
  a.oh = db_handCall_(text, a.ob);
  return a;
}

var DB_BIDX_ = null;
function db_bIdx_(code) {
  if (!DB_BIDX_) { DB_BIDX_ = {}; DB_BEHAVIORS.forEach(function (b, i) { DB_BIDX_[b.c] = i; }); }
  return DB_BIDX_[code];
}
var DB_OIDX_ = null;
function db_oIdx_(code) {
  if (!DB_OIDX_) { DB_OIDX_ = {}; DB_OBJECTIONS.forEach(function (b, i) { DB_OIDX_[b.c] = i; }); }
  return DB_OIDX_[code];
}
var DB_MIDX_ = null;
function db_mIdx_(code) {
  if (!DB_MIDX_) { DB_MIDX_ = {}; DB_MISTAKES.forEach(function (b, i) { DB_MIDX_[b.c] = i; }); }
  return DB_MIDX_[code];
}

/** Agent mistakes in one call. Only calls that are long enough to judge are scored. */
function db_mistakes_(c, a, cfg) {
  var out = [];
  if (!a.el) return out;
  var b = a.bh, ob = a.ob, text = c.tx;
  var has = function (code) { return db_bIdx_(code) in b; };
  var objHard = ['PRICE_CONCERN', 'TRUST_CONCERN', 'HASSLE', 'CASHFLOW', 'LATER', 'WAITING_OFFER', 'ALREADY_HAS_SOLUTION', 'WANTS_TRIAL'].some(function (k) { return db_oIdx_(k) in ob; });
  var blocked = ['WRONG_NUMBER', 'CALL_QUALITY', 'NOT_DECISION_MAKER'].some(function (k) { return db_oIdx_(k) in ob; });
  var priceWords = db_count_(text, DB_PRICE_G);
  var outbound = c.type !== 'inbound';
  if (blocked) { if (c.script >= 0 && c.script < 40) out.push(db_mIdx_('M_LOW_SCRIPT')); return out; }
  if (outbound && !has('INTRO_COMPANY')) out.push(db_mIdx_('M_NO_INTRO'));
  if (c.dur >= cfg.priceSec && priceWords === 0) out.push(db_mIdx_('M_NO_PRICE'));
  if (!has('NEXT_STEP_SET')) out.push(db_mIdx_('M_NO_NEXT_STEP'));
  if (objHard && !has('OBJECTION_HANDLING')) out.push(db_mIdx_('M_OBJECTION_UNANSWERED'));
  if (objHard && c.dur < 150 && !has('OBJECTION_HANDLING')) out.push(db_mIdx_('M_GAVE_UP_EARLY'));
  if (c.dur >= 120 && !has('ASKS_ABOUT_BUSINESS')) out.push(db_mIdx_('M_NO_BUSINESS_QUESTION'));
  if (((c.dur >= 240) || (db_oIdx_('HASSLE') in ob)) && !has('LIVE_DEMO') && !has('STEP_BY_STEP')) out.push(db_mIdx_('M_NO_DEMO'));
  if (priceWords >= 2 && c.dur >= 150 && !has('ASKS_FOR_DECISION')) out.push(db_mIdx_('M_NO_CLOSE'));
  if (priceWords >= 2 && c.dur >= 150 && !has('URGENCY_OFFER') && !(db_dIdx_('OFFER_DISCOUNT') in a.dr)) out.push(db_mIdx_('M_NO_URGENCY'));
  if (c.script >= 0 && c.script < 50 && c.dur >= cfg.eligibleSec) out.push(db_mIdx_('M_LOW_SCRIPT'));
  return out;
}
var DB_DIDX_ = null;
function db_dIdx_(code) {
  if (!DB_DIDX_) { DB_DIDX_ = {}; DB_DRIVERS.forEach(function (b, i) { DB_DIDX_[b.c] = i; }); }
  return DB_DIDX_[code];
}

// ---------------------------------------------------------------------------
// SMALL CODEC HELPERS
// ---------------------------------------------------------------------------

function db_pack_(obj) {
  var json = JSON.stringify(obj);
  var blob = Utilities.gzip(Utilities.newBlob(json, 'application/json', 'x.json'));
  return Utilities.base64Encode(blob.getBytes());
}
function db_unpack_(b64) {
  var bytes = Utilities.base64Decode(b64);
  var blob = Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip', 'x.gz'));
  return blob.getDataAsString('UTF-8');
}
function db_sortedKeys_(o, desc) {
  return Object.keys(o).map(Number).sort(function (x, y) { return desc ? (o[y] - o[x] || x - y) : x - y; });
}
function db_top_(o, n) { return db_sortedKeys_(o, true).slice(0, n); }
function db_add_(o, k, n) { o[k] = (o[k] || 0) + (n == null ? 1 : n); }

// ---------------------------------------------------------------------------
// WRITING THE RESULT
// ---------------------------------------------------------------------------

function db_ensureSheet_(name, headers, widths) {
  var ss = db_ss_(), sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  if (headers) { sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); sh.setFrozenRows(1); }
  if (widths) widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  return sh;
}

function db_writeChunks_(sh, b64, chunk) {
  var rows = [];
  for (var p = 0, n = 0; p < b64.length; p += chunk, n++) rows.push([n, b64.slice(p, p + chunk)]);
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  sh.getRange(2, 1, rows.length, 2).setNumberFormat('@').setValues(rows);
  return rows.length;
}

function db_storeSnapshot_(snap) {
  var b64 = db_pack_(snap);
  var sh = db_ensureSheet_(DB.OUT.SNAP, ['Part', 'Compressed snapshot (do not edit)', 'Generated'], [60, 400, 140]);
  var n = db_writeChunks_(sh, b64, 45000);
  sh.getRange(2, 3).setNumberFormat('@').setValue(snap.gen);   // text, not a date: the page compares this text with the one inside the snapshot
  // cache copy so the first open is instant
  db_cachePut_(b64, snap.gen);
  return { bytes: b64.length, parts: n };
}

function db_cachePut_(b64, gen) {
  try {
    var cache = CacheService.getScriptCache(), put = {}, n = 0;
    for (var p = 0; p < b64.length; p += DB.CACHE_CHUNK, n++) put['snap_' + n] = b64.slice(p, p + DB.CACHE_CHUNK);
    put['snap_meta'] = JSON.stringify({ n: n, gen: gen });
    cache.putAll(put, DB.CACHE_TTL);
    return true;
  } catch (e) { return false; }
}

function db_cacheGet_() {
  try {
    var cache = CacheService.getScriptCache(), m = cache.get('snap_meta');
    if (!m) return '';
    var meta = JSON.parse(m), keys = [];
    for (var i = 0; i < meta.n; i++) keys.push('snap_' + i);
    var got = cache.getAll(keys), out = '';
    for (var j = 0; j < meta.n; j++) { var part = got['snap_' + j]; if (!part) return ''; out += part; }
    return out;
  } catch (e) { return ''; }
}

function db_sheetSnapshot_() {
  var sh = db_ss_().getSheetByName(DB.OUT.SNAP);
  if (!sh || sh.getLastRow() < 2) return '';
  var vals = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues(), out = '';
  for (var i = 0; i < vals.length; i++) out += vals[i][0];
  return out;
}

function db_storeDetail_(shops, log, t0) {
  var sh = db_ensureSheet_(DB.OUT.DETAIL, ['Shop ID', 'Compressed shop detail (do not edit)'], [90, 400]);
  // sold shops first, then pipeline, then the rest, so the important detail is always stored
  var rank = { S: 0, P: 1, O: 2 };
  var order = shops.slice().sort(function (a, b) { return rank[a.g] - rank[b.g]; });
  var rows = [], overs = 0, skipped = 0;
  for (var i = 0; i < order.length; i++) {
    var s = order[i];
    s.r = 0;
    if (Date.now() - t0 > DB.TIME_BUDGET_MS) { skipped++; continue; }
    var clip = s._clip, b64 = '';
    for (var tries = 0; tries < 4; tries++) {
      b64 = db_pack_(db_detail_(s._ctx, clip));
      if (b64.length <= DB.CELL_CHARS) break;
      clip = Math.floor(clip / 2.5);
      overs++;
    }
    if (b64.length > DB.CELL_CHARS) { skipped++; continue; }
    s.r = rows.length + 2;
    rows.push([s.i, b64]);
  }
  var BLOCK = 400;
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  for (var r = 0; r < rows.length; r += BLOCK) {
    var part = rows.slice(r, r + BLOCK);
    sh.getRange(r + 2, 1, part.length, 2).setNumberFormat('@').setValues(part);
  }
  log.push([db_stamp_(), 'Stored detail for ' + rows.length + ' shops (' + overs + ' shortened to fit a cell, ' + skipped + ' left without detail)', Math.round((Date.now() - t0) / 100) / 10 + 's']);
}

// ---------------------------------------------------------------------------
// THE REFRESH (daily trigger or button)
// ---------------------------------------------------------------------------

/** Editor and menu entry. Returns nothing, so a page call cannot read results from it. */
function dashRefresh() { db_ownerOnly_(); var r = dashRefresh_(); Logger.log('Refreshed ' + r.gen + ' in ' + r.seconds + ' s'); }

/** The refresh, then two small checks: the daily AI trigger exists, and today's AI run has started if it should have. */
function dashRefresh_() {
  var r = dashRefreshCore_();
  try { ai_ensureTrigger_(); ai_autoCheck_(); } catch (e) { }
  return r;
}

function dashRefreshCore_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { throw new Error('A refresh is already running. Try again in a few minutes.'); }
  var log = [];
  try {
    var b = db_build_(log);
    var snap = b.snap;
    // 1 agent audit blobs (newest scored calls per agent)
    var blobs = [];
    snap.agt.forEach(function (a, ix) {
      var calls = (b.agentCalls[ix] || []).slice().sort(function (x, y) { return y.d - x.d || Number(y.i) - Number(x.i); }).slice(0, DB.AGENT_CALL_LIMIT);
      a.nc = (b.agentCalls[ix] || []).length;
      blobs.push({ key: 'agent' + ix, obj: { calls: calls } });
    });
    db_storeHealth_(b.healthRows);
    var refs = db_storeBlobs_(DB.OUT.AGENT, blobs);
    snap.agt.forEach(function (a, ix) { a.r = refs[ix].r; a.rn = refs[ix].n; });
    log.push([db_stamp_(), 'Stored audit trail for ' + snap.agt.length + ' agents', Math.round((Date.now() - b.t0) / 100) / 10 + 's']);
    // 2 shop detail (it gives each shop its row number), then the snapshot that points at those rows
    db_storeDetail_(b.shops, log, b.t0);
    snap.shops = b.shops.map(function (s) { var o = {}; Object.keys(s).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = s[k]; }); return o; });
    var info = db_storeSnapshot_(snap);
    log.push([db_stamp_(), 'Stored snapshot ' + info.bytes + ' chars in ' + info.parts + ' parts, cache primed', Math.round((Date.now() - b.t0) / 100) / 10 + 's']);
    try { db_painWriteBack_(b.cfg.painDefs || [], b.shops); } catch (pe) { log.push([db_stamp_(), 'Pain tab counts not written: ' + pe.message, '']); }
    try { db_aiPoolStore_(b.aiPool || []); } catch (ae) { log.push([db_stamp_(), 'AI snippet pool not stored: ' + ae.message, '']); }
    var summary = db_summary_(snap, b.shops);
    try { db_storeHistory_(summary); } catch (he) { log.push([db_stamp_(), 'History not saved: ' + he.message, '']); }
    db_writeLog_(log);
    return { ok: true, gen: snap.gen, counts: snap.counts, seconds: Math.round((Date.now() - b.t0) / 100) / 10, summary: summary };
  } catch (e) {
    log.push([db_stamp_(), 'ERROR: ' + (e && e.message ? e.message : e), '']);
    db_writeLog_(log);
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function db_writeLog_(log) {
  try {
    var ss = db_ss_(), sh = ss.getSheetByName(DB.OUT.LOG);
    if (!sh) { sh = ss.insertSheet(DB.OUT.LOG); sh.getRange(1, 1, 1, 3).setValues([['Time', 'Step', 'Elapsed']]).setFontWeight('bold'); sh.setFrozenRows(1); sh.setColumnWidth(1, 140); sh.setColumnWidth(2, 520); }
    if (log.length) sh.getRange(sh.getLastRow() + 1, 1, log.length, 3).setValues(log);
    var extra = sh.getLastRow() - 400;
    if (extra > 0) sh.deleteRows(2, extra);
  } catch (e) { }
}


// ---------------------------------------------------------------------------
// EVIDENCE TEXT FOR AN AGENT GAP (so every flag can be checked against the call)
// ---------------------------------------------------------------------------

function db_firstWords_(tx, n) { return tx.length > n ? tx.slice(0, n) + ' ...' : tx; }
function db_lastWords_(tx, n) { return tx.length > n ? '... ' + tx.slice(tx.length - n) : tx; }

function db_mistakeEv_(a, mIdx, cfg) {
  var c = a.c, code = DB_MISTAKES[mIdx].c, tx = c.tx, q = '';
  function objQuote() {
    var best = null;
    Object.keys(a.ob).forEach(function (k) { if (['WRONG_NUMBER', 'CALL_QUALITY', 'NOT_DECISION_MAKER'].indexOf(DB_OBJECTIONS[k].c) < 0 && (!best || a.ob[k] > a.ob[best])) best = k; });
    if (best == null) return '';
    var m = DB_OBJECTIONS[best].re.exec(tx);
    return m ? DB_OBJECTIONS[best].l + ': "' + db_snipAt_(tx, m.index, m[0].length, 50, 80) + '"' : DB_OBJECTIONS[best].l;
  }
  switch (code) {
    case 'M_NO_PRICE': return 'No price, amount or package heard in this ' + c.dur + ' second call. Opening: "' + db_firstWords_(tx, 110) + '"';
    case 'M_NO_NEXT_STEP': return 'No callback time, WhatsApp or payment step heard. Last words: "' + db_lastWords_(tx, 130) + '"';
    case 'M_OBJECTION_UNANSWERED': return 'Customer worry heard. ' + objQuote() + '. No reassurance found after it.';
    case 'M_GAVE_UP_EARLY': return 'Call ended after ' + c.dur + ' seconds right after a worry. ' + objQuote();
    case 'M_NO_BUSINESS_QUESTION': return 'No question about the business in a ' + c.dur + ' second call. Opening: "' + db_firstWords_(tx, 110) + '"';
    case 'M_NO_DEMO': return 'No demo or guided step found in a ' + c.dur + ' second call.' + ((db_oIdx_('HASSLE') in a.ob) ? ' The customer found the app hard.' : '');
    case 'M_NO_CLOSE': { var m = DB_PRICE_RE.exec(tx); q = m ? db_snipAt_(tx, m.index, m[0].length, 40, 70) : ''; return 'Price was spoken ("' + q + '") but no closing question asked afterwards.'; }
    case 'M_NO_URGENCY': { var m2 = DB_PRICE_RE.exec(tx); q = m2 ? db_snipAt_(tx, m2.index, m2[0].length, 40, 70) : ''; return 'Price was spoken ("' + q + '") but no deadline, offer or bonus was used.'; }
    case 'M_NO_INTRO': return 'Company name or role not heard at the start. Opening: "' + db_firstWords_(tx, 140) + '"';
    case 'M_SLOW_FOLLOW_UP': return a.slow ? a.slow.days + ' days since the previous call to this shop (call ' + a.slow.prevId + ' on ' + a.slow.prevDay + ').' : 'Long gap since the previous call.';
    case 'M_LOW_SCRIPT': return 'Script compliance is ' + (Math.round(c.script * 10) / 10) + ' out of 100 in this call.';
  }
  return '';
}

/** Quote for a behaviour or rule inside one call (verbatim, from the transcript). */
function db_ruleQuote_(rule, tx, before, after) {
  var m = rule.re.exec(tx);
  return m ? db_snipAt_(tx, m.index, m[0].length, before || 40, after || 60) : '';
}

// ---------------------------------------------------------------------------
// BLOB STORE (chunked compressed JSON in a sheet, one blob per key)
// ---------------------------------------------------------------------------

function db_storeBlobs_(sheetName, blobs) {
  // blobs: array of {key, obj}. Returns array of {r, n} in the same order.
  var sh = db_ensureSheet_(sheetName, ['Key', 'Part', 'Compressed data (do not edit)'], [60, 50, 400]);
  var rows = [], refs = [];
  blobs.forEach(function (b) {
    var b64 = db_pack_(b.obj), first = rows.length + 2, n = 0;
    for (var p = 0; p < b64.length; p += 45000, n++) rows.push([b.key, n, b64.slice(p, p + 45000)]);
    if (!n) { rows.push([b.key, 0, '']); n = 1; }
    refs.push({ r: first, n: n });
  });
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  for (var r = 0; r < rows.length; r += 80) {
    var part = rows.slice(r, r + 80);
    sh.getRange(r + 2, 1, part.length, 3).setNumberFormat('@').setValues(part);
  }
  return refs;
}

function db_readBlob_(sheetName, row, n, key) {
  var sh = db_ss_().getSheetByName(sheetName);
  if (!sh) throw new Error(sheetName + ' not built yet. Run a refresh.');
  var vals = sh.getRange(row, 1, n, 3).getValues(), out = '';
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) !== String(key)) throw new Error('Stored data does not match. Refresh the dashboard.');
    out += vals[i][2];
  }
  return db_unpack_(out);
}


/** Data checks go to a plain sheet for the builder (not shown in the dashboard). */
function db_storeHealth_(rows) {
  var sh = db_ensureSheet_('Dash_Health', ['Group', 'Check', 'Result', 'Status', 'What it means'], [120, 260, 360, 90, 520]);
  var vals = (rows || []).map(function (r) { return [r.g, r.n, r.v, r.s, r.w]; });
  if (vals.length) {
    if (sh.getMaxRows() < vals.length + 1) sh.insertRowsAfter(sh.getMaxRows(), vals.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, vals.length, 5).setNumberFormat('@').setValues(vals);
  }
}


// ---------------------------------------------------------------------------
// SUMMARY, DAILY HISTORY AND EMAIL (Sales & Marketing Improvement SOP, sections 5 and 8)
// ---------------------------------------------------------------------------

function db_summary_(snap, shops) {
  var cat = [0, 0, 0, 0], dir = [0, 0, 0];
  (snap.callMix || []).forEach(function (r) { cat[r[2]] += r[4]; dir[r[3]] += r[4]; });
  var sold = 0, open = 0, withCall = 0, dr = {}, ob = {}, called = function (s) { return s.c > 0; };
  shops.forEach(function (s) {
    if (s.g === 'S') { sold++; if (called(s)) withCall++; (s.dr || []).forEach(function (k) { db_add_(dr, k, 1); }); }
    else if (s.g === 'P' && !s.pv) { open++; if (called(s)) withCall++; (s.ob || []).forEach(function (k) { db_add_(ob, k, 1); }); }
  });
  var KB = snap.dict.keyBeh.length, nM = snap.dict.mis.length, el = 0, b = [], m = [], i;
  for (i = 0; i < KB; i++) b.push(0); for (i = 0; i < nM; i++) m.push(0);
  snap.agentDay.forEach(function (r) { el += r[3]; for (i = 0; i < KB; i++) b[i] += r[4 + i]; for (i = 0; i < nM; i++) m[i] += r[4 + KB + i]; });
  var score = el ? b.reduce(function (a, x) { return a + x * 100 / el; }, 0) / KB : null;
  function top(map, names, n) { return Object.keys(map).map(Number).sort(function (x, y) { return map[y] - map[x]; }).slice(0, n).map(function (k) { return { n: names[k][1], c: map[k] }; }); }
  var gapMap = {}; m.forEach(function (x, j) { if (x) gapMap[j] = x; });
  var closed = sold + open;
  return {
    gen: snap.gen, from: snap.from, to: snap.to, day: String(snap.gen).slice(0, 10),
    calls: { purchased: cat[0], pipeline: cat[1], short: cat[2], other: cat[3], total: cat[0] + cat[1] + cat[2] + cat[3], outbound: dir[0], inbound: dir[1], unknown: dir[2] },
    sold: sold, open: open, conv: closed ? Math.round(sold * 1000 / closed) / 10 : null, adoption: score == null ? null : Math.round(score * 10) / 10,
    reasons: top(dr, snap.dict.drv, 3), worries: top(ob, snap.dict.obj, 3), gaps: top(gapMap, snap.dict.mis, 3), scored: el
  };
}

// one row per day, so weekly and monthly trends can be read from the sheet
// keeps earlier days: the tab is only created when it is missing, never cleared
function db_storeHistory_(sm) {
  var sh = db_ss_().getSheetByName(DB.OUT.HISTORY) || db_ensureSheet_(DB.OUT.HISTORY, ['Date', 'Window from', 'Window to', 'Calls', 'Purchased calls', 'Pipeline calls', 'Short calls', 'Other calls', 'Outbound calls', 'Inbound calls', 'Shops sold', 'Open pipeline', 'Conversion %', 'Adoption score', 'Scored calls'], [100, 100, 100, 70, 110, 110, 90, 90, 110, 100, 90, 100, 100, 110, 100]);
  var row = [sm.day, sm.from, sm.to, sm.calls.total, sm.calls.purchased, sm.calls.pipeline, sm.calls.short, sm.calls.other, sm.calls.outbound, sm.calls.inbound, sm.sold, sm.open, sm.conv == null ? '' : sm.conv, sm.adoption == null ? '' : sm.adoption, sm.scored];
  var last = sh.getLastRow(), at = last + 1;
  if (last >= 2) { var d = sh.getRange(2, 1, last - 1, 1).getDisplayValues(); for (var i = d.length - 1; i >= 0; i--) { if (String(d[i][0]) === sm.day) { at = i + 2; break; } } }
  sh.getRange(at, 1, 1, 1).setNumberFormat('@');
  sh.getRange(at, 1, 1, row.length).setValues([row]);
}

function db_emailDue_(cfg) {
  if (!cfg.reportEmails) return false;
  if (cfg.reportFreq === 'daily') return true;
  return Utilities.formatDate(new Date(), DB.TZ, 'EEEE').toLowerCase() === String(cfg.reportWeekday).toLowerCase();
}

function db_emailReport_(sm, force) {
  var cfg = db_config_();
  if (!cfg.reportEmails) { return 'No emails set in Dash_Config (REPORT_EMAILS).'; }
  if (!force && !db_emailDue_(cfg)) return 'Not due today.';
  var c = sm.calls;
  function pc(n) { return c.total ? Math.round(n * 1000 / c.total) / 10 + '%' : '-'; }
  function td(x, r) { return '<td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;' + (r ? 'text-align:right' : '') + '">' + x + '</td>'; }
  function list(a) { return a.length ? a.map(function (x) { return x.n + ' (' + x.c + ')'; }).join(', ') : 'none'; }
  var url = ''; try { url = ScriptApp.getService().getUrl(); } catch (e) { }
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:640px">'
    + '<h2 style="margin:0 0 4px">SMI Sales Dashboard summary</h2><div style="color:#666;margin-bottom:12px">Activity ' + sm.from + ' to ' + sm.to + ' &middot; updated ' + sm.gen + '</div>'
    + '<table style="border-collapse:collapse;width:100%"><tr style="background:#f3f3f3"><th style="text-align:left;padding:6px 10px">Call category</th><th style="text-align:right;padding:6px 10px">Calls</th><th style="text-align:right;padding:6px 10px">% of calls</th></tr>'
    + [['Purchased', c.purchased], ['Pipeline Projection', c.pipeline], ['Short Calls', c.short]].concat(c.other ? [['Other', c.other]] : []).map(function (r) { return '<tr>' + td(r[0]) + td(r[1], 1) + td(pc(r[1]), 1) + '</tr>'; }).join('')
    + '<tr style="font-weight:bold">' + td('Total') + td(c.total, 1) + td(c.total ? '100%' : '-', 1) + '</tr></table>'
    + '<p>Outbound calls <b>' + c.outbound + '</b>, inbound calls <b>' + c.inbound + '</b>' + (c.unknown ? ', direction not recorded ' + c.unknown : '') + '.</p>'
    + '<p>Shops sold <b>' + sm.sold + '</b> &middot; open pipeline <b>' + sm.open + '</b> &middot; conversion <b>' + (sm.conv == null ? 'n/a' : sm.conv + '%') + '</b> &middot; agent adoption score <b>' + (sm.adoption == null ? 'n/a' : sm.adoption) + '</b></p>'
    + '<p><b>Top reasons to buy:</b> ' + list(sm.reasons) + '<br><b>Top worries in open shops:</b> ' + list(sm.worries) + '<br><b>Most common agent gaps:</b> ' + list(sm.gaps) + '</p>'
    + (url ? '<p><a href="' + url + '">Open the dashboard</a></p>' : '') + '</div>';
  MailApp.sendEmail({ to: cfg.reportEmails, subject: 'SMI summary ' + sm.day, htmlBody: html, body: 'SMI summary ' + sm.day + '. Open the dashboard for details.' });
  return 'Sent to ' + cfg.reportEmails;
}