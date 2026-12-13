/**
 * Dash_8_AI.gs   (SMI Sales Dashboard, file 8)
 *
 * THE AI INSIGHT LAYER. Everything runs inside Apps Script. The key is read from the Script property
 * GROQ_API_KEY and never leaves the server (it is not sent to the page and not written to any sheet).
 *
 * How it works
 *  1  The rules do all the counting. The refresh (Dash_4_Build) now also builds a week on week trend
 *     (this week and the week before, ending on the last full day of data) and a small pool of call
 *     snippets for the AI (Dash_AI_Pool).
 *  2  Once a day (11:15) aiRunDaily reads the snapshot and does two jobs:
 *       a  PATTERN DISCOVERY. A few dozen snippets from calls where the rules found no pain point and
 *          no need are labelled by the AI: what the customer worries about, whether the agent answered,
 *          which pain point it is (or a new theme) and the customer's own words. Results are kept in
 *          Dash_AI_Labels, summed in Dash_AI_Themes, and useful words become proposals in
 *          Dash_AI_Proposals that a person approves or rejects on the Content plan page.
 *       b  PAGE INSIGHTS. One request per page. The AI gets a small evidence pack of numbers that the
 *          rules computed and writes what changed, what to do and what the rules may have missed.
 *          Any sentence that contains a number that is not in the evidence pack is dropped.
 *  3  The page only reads the stored result (Dash_AI_Insights). Opening the dashboard never calls the AI.
 *
 * Privacy: only transcript text goes out, and only short snippets. Before saving a snippet, phone-like
 * numbers (6 digits or more), emails, the shop name and the agent name are replaced by tags. A name that
 * is spoken inside the call cannot be found by a program, so a small risk remains. Agents are sent as
 * AG01, AG02 ... and are turned back into names after the answer returns. No money amounts are sent.
 *
 * Failure rule: if the AI is down, over its limit or answers badly, the old insight stays on the page
 * (marked old) and the rule based dashboard is not affected at all.
 */

var AI = {
  KEY_PROP: 'GROQ_API_KEY',
  URL: 'https://api.groq.com/openai/v1/chat/completions',
  MODEL: 'openai/gpt-oss-120b',
  MODEL_FALLBACK: 'openai/gpt-oss-20b',
  TEST_MODELS: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  TAB: { POOL: 'Dash_AI_Pool', SEEN: 'Dash_AI_Seen', LABELS: 'Dash_AI_Labels', THEMES: 'Dash_AI_Themes', PROPS: 'Dash_AI_Proposals', INS: 'Dash_AI_Insights', LOG: 'Dash_AI_Log', TEST: 'Dash_AI_Test' },
  RUN_HOUR: 11, RUN_MINUTE: 15,          // daily run, after the 10:45 refresh
  RUN_BUDGET_MS: 270000,                 // one run stops after this and continues in a new run one minute later
  SNIP_CHARS: 420,                       // characters of one snippet
  DISC_BATCH: 8,                         // snippets per request
  DISC_PLAN: { unkNew: 16, unkOld: 8, sold: 8, buy: 8, lost: 16, short: 8 },   // snippets per day: 64 in 8 requests (a batch holds one kind)
  POOL_QUOTA: { unk: 120, sold: 40, short: 40, buy: 60, lost: 80 },              // candidates kept per kind (and per week for unk)
  LABEL_KEEP: 1500,                      // newest labelled snippets kept
  SEEN_KEEP: 4000,
  MANUAL_PER_DAY: 3,
  STALE_HOURS: 36,
  PAGES: ['content', 'sold', 'pipe', 'handle', 'patterns', 'short', 'agents', 'insights', 'queue', 'overview'],  // overview last: it also reads the other headlines
  SIG_MIN_BASE: 15                       // fewer shops than this in a week: no trend call
};

// ---------------------------------------------------------------------------
// SMALL HELPERS
// ---------------------------------------------------------------------------

function ai_hash_(s) { var h = 2166136261; s = String(s); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
function ai_r1_(n) { return n == null ? null : Math.round(n * 10) / 10; }
function ai_pct_(a, b) { return b > 0 ? Math.round(a * 1000 / b) / 10 : null; }
function ai_digits_(s) { return String(s).replace(/[০-৯]/g, function (d) { return String(d.charCodeAt(0) - 2534); }); }
function ai_dayLab_(ymd) { if (!ymd) return ''; var p = String(ymd).split('-'), m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return Number(p[2]) + ' ' + m[Number(p[1]) - 1]; }
function ai_cell_(s) { s = String(s == null ? '' : s); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function ai_agLabel_(ix) { return 'AG' + db_pad_(ix + 1); }

function ai_sheet_(name, headers, widths) {
  var ss = db_ss_(), sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (headers) { sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); sh.setFrozenRows(1); }
    if (widths) widths.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  }
  return sh;
}
/** A sheet turns a text like 2026-11-24 13:16 into a real date. Reading gives the same text back. */
function ai_fmt_(v) { return v instanceof Date ? db_dateText_(v) : v; }
function ai_txt_(range) { return range.setNumberFormat('@'); }
function ai_rows_(name, ncol) {
  var sh = db_ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ncol || sh.getLastColumn()).getValues().map(function (r) { return r.map(ai_fmt_); });
}
function ai_log_(event, detail) {
  try {
    var sh = ai_sheet_(AI.TAB.LOG, ['Time', 'Event', 'Detail'], [140, 200, 700]);
    ai_txt_(sh.getRange(sh.getLastRow() + 1, 1, 1, 3)).setValues([[db_stamp_(), String(event), db_clip_(String(detail == null ? '' : detail), 900)]]);
    var extra = sh.getLastRow() - 700;
    if (extra > 0) sh.deleteRows(2, extra);
  } catch (e) { }
}

// ---------------------------------------------------------------------------
// PRIVACY SCRUB (runs when the pool is built and again before anything is sent)
// ---------------------------------------------------------------------------

var AI_NAME_SKIP = { 'স্টোর': 1, 'ফার্মেসী': 1, 'ফার্মেসি': 1, 'এন্টারপ্রাইজ': 1, 'ট্রেডার্স': 1, 'ইলেকট্রনিক্স': 1, 'ইলেকট্রিক': 1, 'টেলিকম': 1, 'মোবাইল': 1, 'ভাই': 1, 'আপু': 1, 'আপা': 1, 'স্যার': 1, 'ভাইয়া': 1, 'ম্যাডাম': 1, 'দোকান': 1, 'ব্যবসা': 1, 'সেন্টার': 1, 'হাউজ': 1, 'হাউস': 1, 'এন্ড': 1, 'অ্যান্ড': 1, 'store': 1, 'traders': 1, 'enterprise': 1, 'telecom': 1, 'mobile': 1, 'center': 1, 'centre': 1, 'house': 1, 'shop': 1, 'and': 1, 'ltd': 1 };

/** tags: array of [text, tag]. Longest texts are replaced first. */
function ai_scrub_(text, tags) {
  var t = String(text == null ? '' : text).replace(/[\u200b\u200c\u200d\ufeff]/g, '');
  t = t.replace(/[০-৯0-9](?:[ \-]?[০-৯0-9]){5,}/g, '[নম্বর]');
  t = t.replace(/\S*@\S*/g, '[email]');
  (tags || []).slice().sort(function (a, b) { return b[0].length - a[0].length; }).forEach(function (p) {
    if (!p[0] || p[0].length < 3) return;
    t = t.replace(new RegExp(db_painEsc_(p[0]), 'gi'), p[1]);
  });
  return t.replace(/\s+/g, ' ').trim();
}
/** Name parts to hide: the whole name plus each word of 3 or more characters that is not a common shop word. */
function ai_nameTags_(name, tag, out) {
  name = String(name || '').trim();
  if (name.length < 3) return out;
  out.push([name, tag]);
  name.split(/[\s,.\-_()\/]+/).forEach(function (w) { if (w.length >= 3 && !AI_NAME_SKIP[w.toLowerCase()] && !/^[0-9০-৯]+$/.test(w)) out.push([w, tag]); });
  return out;
}

/** The part of a call that is most likely to hold the customer's own words about the business. */
var AI_TALK_RE = /(সমস্যা|ঝামেলা|কষ্ট|চিন্তা|ভয়|পারি না|পারছি না|পারব না|বুঝি না|লাগে না|লাগবে না|হয় না|হচ্ছে না|দরকার|অসুবিধা|টাকা|বাকি|হিসাব|খাতা|স্টক|মাল|লাভ|লোকসান|কাস্টমার|দোকান|ব্যবসা|কর্মচারী|স্টাফ|ক্যাশ|পাওনা|দেনা)/g;
function ai_pickSnippet_(tx, n) {
  tx = String(tx || '');
  if (tx.length <= n) return tx;
  var best = -1, bestAt = Math.min(150, tx.length - n);
  for (var at = 120; at + n <= tx.length && at < 6000; at += 120) {
    var m = tx.slice(at, at + n).match(AI_TALK_RE), c = m ? m.length : 0;
    if (c > best) { best = c; bestAt = at; }
  }
  return tx.slice(bestAt, bestAt + n);
}

// ---------------------------------------------------------------------------
// BUILD SIDE 1: WEEK ON WEEK TREND (rules only, no AI)
// ---------------------------------------------------------------------------

/**
 * This week = the 7 days ending on the last full day of data. Previous week = the 7 days before that.
 * If the newest day has far fewer calls than usual (data still arriving), the last full day is the day before.
 * Counts are calls and distinct shops that raised a pain point (pn), a need (pb), a worry (ob) or a reason (dr).
 * Each entry is [calls this, shops this, sold shops this, calls prev, shops prev, sold shops prev].
 */
function db_trendBuild_(A, info, maxDay) {
  var per = {};
  A.forEach(function (a) { if (a.len >= 200) { var d = db_diff_(maxDay, a.c.day); if (d >= 0 && d < 14) per[d] = (per[d] || 0) + 1; } });
  var rest = []; for (var i = 1; i < 7; i++) rest.push(per[i] || 0);
  rest.sort(function (x, y) { return x - y; });
  var med = (rest[2] + rest[3]) / 2, shift = (med >= 20 && (per[0] || 0) < 0.4 * med) ? 1 : 0;
  var end = db_addDays_(maxDay, -shift);
  var dims = ['pn', 'pb', 'ob', 'dr'], sets = {}, daily = { pn: {}, pb: {} };
  var base = [{ c: 0, s: {} }, { c: 0, s: {} }], hasPn = [{}, {}], hasPb = [{}, {}];
  A.forEach(function (a) {
    if (a.len < 200) return;
    var d = db_diff_(end, a.c.day); if (d < 0 || d > 13) return;
    var w = d < 7 ? 0 : 1, shop = a.c.shop, inf = info[shop], sold = inf && inf.g === 'S' ? 2 : 1;
    base[w].c++; base[w].s[shop] = 1;
    if (Object.keys(a.pn).length) hasPn[w][shop] = 1;
    if (Object.keys(a.pb).length) hasPb[w][shop] = 1;
    dims.forEach(function (dim) {
      Object.keys(a[dim]).forEach(function (k) {
        var key = dim + '|' + k, o = sets[key] || (sets[key] = { dim: dim, k: k, c: [0, 0], s: [{}, {}] });
        o.c[w]++; o.s[w][shop] = sold;
        if (dim === 'pn' || dim === 'pb') { var dd = daily[dim][k] || (daily[dim][k] = []); if (!dd.length) for (var z = 0; z < 14; z++) dd.push(0); dd[13 - d]++; }
      });
    });
  });
  var out = { end: end, shift: shift, w: [[db_addDays_(end, -6), end], [db_addDays_(end, -13), db_addDays_(end, -7)]],
    base: { c: [base[0].c, base[1].c], s: [Object.keys(base[0].s).length, Object.keys(base[1].s).length] },
    unc: { pn: [0, 0], pb: [0, 0] }, pn: {}, pb: {}, ob: {}, dr: {}, d: { pn: {}, pb: {} } };
  [0, 1].forEach(function (w) {
    out.unc.pn[w] = out.base.s[w] - Object.keys(hasPn[w]).length;
    out.unc.pb[w] = out.base.s[w] - Object.keys(hasPb[w]).length;
  });
  Object.keys(sets).forEach(function (key) {
    var o = sets[key], r = [o.c[0], 0, 0, o.c[1], 0, 0];
    [0, 1].forEach(function (w) { Object.keys(o.s[w]).forEach(function (sid) { r[w * 3 + 1]++; if (o.s[w][sid] === 2) r[w * 3 + 2]++; }); });
    out[o.dim][o.k] = r;
  });
  ['pn', 'pb'].forEach(function (dim) {
    Object.keys(daily[dim]).forEach(function (k) { var r = out[dim][k]; if (r && r[0] + r[3] >= 3) out.d[dim][k] = daily[dim][k]; });
  });
  return out;
}

// ---------------------------------------------------------------------------
// BUILD SIDE 2: SCRUBBED SNIPPET POOL FOR THE AI
// ---------------------------------------------------------------------------

/**
 * Candidates (last 14 days up to the trend end date), chosen in a fixed pseudo random order so each call
 * has the same chance:
 *   unk    a call with a usable transcript where the rules found no pain point and no need
 *   short  a short call where the rules found no reason
 *   sold   a call of a shop that bought in these 14 days, where the rules found no reason to buy in any call
 * Row: Call ID, Day, Week (0 this, 1 previous), Kind, Group, Snippet (scrubbed).
 */
function db_aiPoolBuild_(A, info, ag, end, cfg) {
  var shopHasDr = {};
  A.forEach(function (a) { var inf = info[a.c.shop]; if (inf && inf.g === 'S' && inf.saleDay && a.c.day <= inf.saleDay && Object.keys(a.dr).length) shopHasDr[a.c.shop] = 1; });
  var cand = { short: [], sold: [], unk0: [], unk1: [], buy: [], lost: [] };
  A.forEach(function (a) {
    var c = a.c, d = db_diff_(end, c.day); if (d < 0 || d > 13) return;
    var w = d < 7 ? 0 : 1, inf = info[c.shop], g = inf ? inf.g : 'O', before = g === 'S' && inf.saleDay && c.day <= inf.saleDay;
    if (a.sr === -2 && a.len >= 150) { cand.short.push([a, w, 'short', g]); return; }
    if (before && !shopHasDr[c.shop] && a.len >= 400 && c.dur >= 90) cand.sold.push([a, w, 'sold', g]);
    else if (before && !inf.prev && a.len >= 400 && c.dur >= 90) cand.buy.push([a, w, 'buy', g]);
    if (a.len >= 500 && c.dur >= 90 && !Object.keys(a.pn).length && !Object.keys(a.pb).length) cand['unk' + w].push([a, w, 'unk', g]);
    if (g === 'P' && inf && !inf.prev && a.len >= 400 && c.dur >= 120) cand.lost.push([a, w, 'lost', g]);
  });
  var rows = [], used = {};
  function take(list, n) {
    list.sort(function (x, y) { return x[1] - y[1] || ai_hash_(x[0].c.id + '|' + x[2]) - ai_hash_(y[0].c.id + '|' + y[2]); });
    var got = 0;
    for (var i = 0; i < list.length && got < n; i++) {
      var x = list[i], a = x[0], c = a.c, tags = []; if (used[c.id]) continue;
      ai_nameTags_(c.name, '[shop]', tags);
      var an = ag && ag.list && ag.list[a.ag] ? ag.list[a.ag] : null;
      if (an) { ai_nameTags_(an.n, '[agent]', tags); if (an.k) ai_nameTags_(String(an.k).split('@')[0], '[agent]', tags); }
      var sn = ai_scrub_(ai_pickSnippet_(c.tx, AI.SNIP_CHARS), tags);
      if (sn.length < 60) continue;
      used[c.id] = 1; got++;
      rows.push([c.id, c.day, x[1], x[2], x[3], sn, c.shop, a.ag, Math.round((c.dur || 0) / 60)]);
    }
  }
  take(cand.short, AI.POOL_QUOTA.short); take(cand.sold, AI.POOL_QUOTA.sold);
  take(cand.unk0, AI.POOL_QUOTA.unk); take(cand.unk1, AI.POOL_QUOTA.unk);
  take(cand.buy, AI.POOL_QUOTA.buy); take(cand.lost, AI.POOL_QUOTA.lost);
  return rows;
}

var AI_POOL_HEAD = ['Call ID', 'Day', 'Week (0 this, 1 previous)', 'Kind', 'Group', 'Snippet (scrubbed)', 'Shop ID', 'Agent index', 'Minutes'];
function db_aiPoolStore_(rows) {
  var sh = ai_sheet_(AI.TAB.POOL, AI_POOL_HEAD, [90, 90, 90, 70, 60, 700, 80, 70, 70]);
  sh.getRange(1, 1, 1, AI_POOL_HEAD.length).setValues([AI_POOL_HEAD]).setFontWeight('bold');
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, AI_POOL_HEAD.length).clearContent();
  if (rows && rows.length) {
    var out = rows.map(function (r) { return [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), ai_cell_(r[5]), String(r[6]), String(r[7]), String(r[8])]; });
    ai_txt_(sh.getRange(2, 1, out.length, AI_POOL_HEAD.length)).setValues(out);
  }
}


// ---------------------------------------------------------------------------
// EVIDENCE PACKS (small JSON per page, every number is computed by the rules)
// ---------------------------------------------------------------------------

function ai_ctx_(snap) {
  var tr = snap.trend || null, end = tr ? tr.end : snap.to;
  var c = { snap: snap, tr: tr, end: end };
  c.wk = function (ymd) { if (!ymd) return -1; var d = db_diff_(end, ymd); return d < 0 ? -1 : d < 7 ? 0 : d < 14 ? 1 : -1; };
  c.weeks = { this: ai_dayLab_(db_addDays_(end, -6)) + ' to ' + ai_dayLab_(end), prev: ai_dayLab_(db_addDays_(end, -13)) + ' to ' + ai_dayLab_(db_addDays_(end, -7)) };
  return c;
}

/** Two proportions: this week a of na shops, previous week b of nb shops. */
function ai_sig_(a, na, b, nb) {
  if (na < AI.SIG_MIN_BASE || nb < AI.SIG_MIN_BASE) return 'low_sample';
  if (a + b < 5) return 'low_volume';
  if (b === 0 && a >= 4) return 'new';
  if (a === 0 && b >= 4) return 'gone';
  var p1 = a / na, p2 = b / nb, p = (a + b) / (na + nb), se = Math.sqrt(p * (1 - p) * (1 / na + 1 / nb)), z = se ? (p1 - p2) / se : 0;
  return z >= 1.64 ? 'rising' : z <= -1.64 ? 'falling' : 'steady';
}
var AI_SIG_RANK = { 'new': 0, rising: 1, falling: 2, gone: 3, steady: 4, low_volume: 5, low_sample: 6 };

function ai_needName_(snap, nd) { return nd >= 0 && snap.dict.prb[nd] ? snap.dict.prb[nd][1] : 'Other'; }
function ai_inc_(m, k, n) { m[k] = (m[k] || 0) + (n == null ? 1 : n); }
function ai_med_(a) { return a.length ? ai_r1_(db_median_(a)) : null; }

/** [{label, this, prev}] for the n biggest keys. m0, m1 are key to count maps, names maps a key to its label. */
function ai_cmp_(m0, m1, names, n) {
  var keys = {}; Object.keys(m0).forEach(function (k) { keys[k] = 1; }); Object.keys(m1).forEach(function (k) { keys[k] = 1; });
  return Object.keys(keys).map(function (k) { return { label: names(k), this: m0[k] || 0, prev: m1[k] || 0 }; })
    .sort(function (x, y) { return (y.this + y.prev) - (x.this + x.prev); }).slice(0, n);
}

/** Labelled snippets (AI discovery) summed by theme, split by the weeks of the trend. */
function ai_themeStats_(c) {
  var rows = ai_rows_(AI.TAB.LABELS, 13), by = {}, s = [0, 0];
  rows.forEach(function (r) {
    var w = c.wk(String(r[1]).slice(0, 10)); if (w >= 0) s[w]++;
    var key = String(r[4] || ''); if (!key || key === 'none') return;
    var o = by[key] || (by[key] = { key: key, en: String(r[5] || key), bn: String(r[6] || ''), n0: 0, n1: 0, total: 0, first: '', known: {}, words: {}, grp: {}, kind: {}, inl: 0, outl: 0 });
    if (w === 0) o.n0++; else if (w === 1) o.n1++;
    o.total++;
    var day = String(r[1]).slice(0, 10); if (!o.first || day < o.first) o.first = day;
    if (r[7]) ai_inc_(o.known, String(r[7]));
    String(r[8] || '').split('|').forEach(function (x) { if (x) ai_inc_(o.words, x); });
    ai_inc_(o.grp, String(r[3] || '')); ai_inc_(o.kind, String(r[2] || ''));
    if (r[12] === 'yes') o.inl++; else if (r[12] === 'no') o.outl++;
  });
  var list = Object.keys(by).map(function (k) {
    var o = by[k], top = function (m) { return Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }); };
    return { key: o.key, en: o.en, bn: o.bn, this: o.n0, prev: o.n1, total: o.total, first_seen: o.first, known_pain: top(o.known)[0] || '', words: top(o.words).slice(0, 3), groups: o.grp, kinds: o.kind, in_list: o.inl, out_list: o.outl };
  }).sort(function (x, y) { return (y.this + y.prev) - (x.this + x.prev) || y.total - x.total; });
  return { list: list, sample: s };
}
function ai_themesOut_(ts, filter, n) {
  return ts.list.filter(filter || function () { return true; }).filter(function (t) { return t.total >= 2; }).slice(0, n || 6).map(function (t) {
    return { theme: t.en, in_bangla: t.bn, snippets_this_week: t.this, snippets_prev_week: t.prev, snippets_total: t.total, first_seen: ai_dayLab_(t.first_seen), matches_existing_pain: t.known_pain || 'none', already_in_the_dashboard_list: t.in_list > t.out_list ? 'yes' : (t.out_list ? 'no' : 'not checked'), example_words: t.words };
  });
}

function ai_packContent_(c, ts) {
  var snap = c.snap, tr = c.tr; if (!tr) return null;
  var n0 = tr.base.s[0], n1 = tr.base.s[1];
  function rows(dim, list, nameOf, idOf) {
    var out = [];
    list.forEach(function (it, i) {
      var r = tr[dim][i]; if (!r) return;
      var a = r[1], b = r[4]; if (a + b < 3) return;
      var s0 = ai_pct_(a, n0), s1 = ai_pct_(b, n1);
      out.push({ id: idOf(it, i), name: nameOf(it), need: dim === 'pn' ? ai_needName_(snap, it.nd) : undefined, shops_this: a, shops_prev: b, share_this_pct: s0, share_prev_pct: s1, change_pts: s0 == null || s1 == null ? null : ai_r1_(s0 - s1), signal: ai_sig_(a, n0, b, n1), sold_group_shops_this: r[2], sold_group_shops_prev: r[5] });
    });
    out.sort(function (x, y) { return AI_SIG_RANK[x.signal] - AI_SIG_RANK[y.signal] || (y.shops_this + y.shops_prev) - (x.shops_this + x.shops_prev); });
    var moving = out.filter(function (x) { return x.signal !== 'steady' && x.signal !== 'low_volume' && x.signal !== 'low_sample'; }).slice(0, 12);
    var rest = out.filter(function (x) { return moving.indexOf(x) < 0; }).sort(function (x, y) { return (y.shops_this + y.shops_prev) - (x.shops_this + x.shops_prev); }).slice(0, moving.length ? 4 : 10);
    return moving.concat(rest);
  }
  var pains = rows('pn', snap.pain || [], function (p) { return p.t; }, function (p) { return p.id; });
  var needs = rows('pb', snap.dict.prb.map(function (r) { return { t: r[1], nd: -1 }; }), function (p) { return p.t; }, function (p, i) { return snap.dict.prb[i][0]; }).slice(0, 8);
  needs.forEach(function (x) { delete x.need; });
  var m = snap.mine || {}, rise = [], fresh = [];
  (m.rise || []).forEach(function (x) { if (!x[4] && rise.length < 6) rise.push({ phrase: x[0], shops_recent: x[1], shops_before: x[2] }); });
  (m.fresh || []).forEach(function (x) { if (!x[4] && fresh.length < 5) fresh.push({ phrase: x[0], shops: x[1], first_seen: ai_dayLab_(x[2]) }); });
  return {
    weeks: c.weeks, shops_with_call_text: { this: n0, prev: n1 },
    shops_where_no_pain_point_was_found: { this: tr.unc.pn[0], prev: tr.unc.pn[1], pct_this: ai_pct_(tr.unc.pn[0], n0), pct_prev: ai_pct_(tr.unc.pn[1], n1) },
    shops_where_no_need_was_found: { this: tr.unc.pb[0], prev: tr.unc.pb[1] },
    pain_points: pains, needs: needs,
    phrases_rising_that_no_list_covers: rise, new_phrases_that_no_list_covers: fresh,
    ai_found_themes: ai_themesOut_(ts, null, 8), ai_snippets_read: { this_week: ts.sample[0], prev_week: ts.sample[1] },
    note: tr.shift ? 'The newest day of data was left out because it was incomplete.' : undefined
  };
}

function ai_packOverview_(c, heads) {
  var snap = c.snap, tr = c.tr, d = snap.dict, n0 = tr ? tr.base.s[0] : 0, n1 = tr ? tr.base.s[1] : 0;
  var sold = [0, 0], shortN = [0, 0], proj = [0, 0], cohort = [{ n: 0, s: 0 }, { n: 0, s: 0 }];
  snap.shops.forEach(function (s) {
    if (s.g === 'S' && !s.pv) { var w = c.wk(s.sd); if (w >= 0) sold[w]++; }
    if (s.pd && !s.pv && s.g !== 'O') { var w2 = c.wk(s.pd); if (w2 >= 0) { cohort[w2].n++; if (s.g === 'S') cohort[w2].s++; } }
  });
  (snap.short || []).forEach(function (r) { var w = c.wk(snap.days[r[3]]); if (w >= 0) shortN[w]++; });
  (snap.agentProj || []).forEach(function (r) { var w = c.wk(snap.days[r[1]]); if (w >= 0) proj[w] += r[2]; });
  var aw = ai_agentWeek_(c), team = [aw.team[0], aw.team[1]];
  function topRows(dim, nameOf, n, skip) {
    var out = [];
    if (!tr) return out;
    Object.keys(tr[dim]).forEach(function (k) { if (skip && skip(k)) return; var r = tr[dim][k]; out.push({ name: nameOf(k), shops_this: r[1], shops_prev: r[4], signal: ai_sig_(r[1], n0, r[4], n1) }); });
    return out.sort(function (x, y) { return (y.shops_this + y.shops_prev) - (x.shops_this + x.shops_prev); }).slice(0, n);
  }
  var worries = topRows('ob', function (k) { return d.obj[k][1]; }, 5, function (k) { return d.okind[k] === 'B'; });
  var painTop = ai_packContent_(c, { list: [], sample: [0, 0] });
  var movers = painTop ? painTop.pain_points.filter(function (x) { return x.signal === 'rising' || x.signal === 'new' || x.signal === 'falling'; }).slice(0, 4).map(function (x) { return { pain_point: x.name, signal: x.signal, shops_this: x.shops_this, shops_prev: x.shops_prev }; }) : [];
  var bad = (snap.health || []).filter(function (h) { return h.s && h.s !== 'ok'; }).slice(0, 4).map(function (h) { return h.n + ': ' + h.v; });
  return {
    weeks: c.weeks, shops_with_call_text: { this: n0, prev: n1 }, calls_with_call_text: { this: tr ? tr.base.c[0] : 0, prev: tr ? tr.base.c[1] : 0 },
    shops_that_bought: { this: sold[0], prev: sold[1] }, shops_projected: { this: proj[0], prev: proj[1] },
    projection_cohort_sold: { this_week_cohort: cohort[0], prev_week_cohort: cohort[1] },
    short_calls: { this: shortN[0], prev: shortN[1] },
    agent_adoption_score: { this: team[0].score, prev: team[1].score, eligible_calls_this: team[0].el, eligible_calls_prev: team[1].el },
    reasons_to_buy: topRows('dr', function (k) { return d.drv[k][1]; }, 5),
    worries: worries, needs: topRows('pb', function (k) { return d.prb[k][1]; }, 4),
    pain_point_movers: movers,
    other_page_headlines: heads || {},
    data_notes: bad
  };
}

function ai_packQueue_(c) {
  var snap = c.snap, d = snap.dict, ref = snap.to, age = { '0 to 1 days': 0, '2 to 3 days': 0, '4 to 7 days': 0, '8 or more days': 0 };
  var open = [], stale = [];
  snap.shops.forEach(function (s) { if (s.g === 'P' && !s.pv && s.c > 0) { open.push(s); var a = db_diff_(ref, s.ld); if (a >= 4) stale.push(s); if (a <= 1) age['0 to 1 days']++; else if (a <= 3) age['2 to 3 days']++; else if (a <= 7) age['4 to 7 days']++; else age['8 or more days']++; } });
  function topOf(list, field, nameOf, n, skipB) {
    var m = {}; list.forEach(function (s) { (s[field] || []).forEach(function (k) { if (skipB && d.okind[k] === 'B') return; ai_inc_(m, k); }); });
    return Object.keys(m).sort(function (x, y) { return m[y] - m[x]; }).slice(0, n).map(function (k) { return { name: nameOf(k), shops: m[k] }; });
  }
  var agentStale = {}; stale.forEach(function (s) { if (s.a >= 0) ai_inc_(agentStale, s.a); });
  var many = open.filter(function (s) { return s.c >= 3; });
  var warm = stale.filter(function (s) { return s.se === 0; });
  return {
    data_up_to: ai_dayLab_(ref), open_pipeline_shops_with_a_call: open.length, days_since_last_call: age,
    shops_not_called_for_4_or_more_days: stale.length, of_them_with_a_projection: stale.filter(function (s) { return s.pj > 0; }).length,
    of_them_with_positive_customer_mood: warm.length,
    worries_among_stale_shops: topOf(stale, 'ob', function (k) { return d.obj[k][1]; }, 4, true),
    needs_among_stale_shops: topOf(stale, 'pb', function (k) { return d.prb[k][1]; }, 4),
    pain_points_among_stale_shops: topOf(stale, 'pn', function (k) { return snap.pain[k] ? snap.pain[k].t : 'Other'; }, 4),
    shops_called_3_or_more_times_and_still_open: many.length,
    worries_among_those: topOf(many, 'ob', function (k) { return d.obj[k][1]; }, 3, true),
    agents_with_most_stale_shops: Object.keys(agentStale).sort(function (x, y) { return agentStale[y] - agentStale[x]; }).slice(0, 3).map(function (k) { return { agent: ai_agLabel_(Number(k)), stale_shops: agentStale[k] }; })
  };
}

function ai_packSold_(c, ts) {
  var snap = c.snap, d = snap.dict, g = [[], []];
  snap.shops.forEach(function (s) { if (s.g === 'S') { var w = c.wk(s.sd); if (w >= 0) g[w].push(s); } });
  function cnt(list, field) { var m = {}; list.forEach(function (s) { (s[field] || []).forEach(function (k) { ai_inc_(m, k); }); }); return m; }
  var noReason = g.map(function (l) { return l.filter(function (s) { return s.c > 0 && !(s.dr || []).length; }).length; });
  return {
    weeks: c.weeks, shops_that_bought: { this: g[0].length, prev: g[1].length },
    reasons_to_buy: ai_cmp_(cnt(g[0], 'dr'), cnt(g[1], 'dr'), function (k) { return d.drv[k][1]; }, 7),
    needs_raised_before_buying: ai_cmp_(cnt(g[0], 'pb'), cnt(g[1], 'pb'), function (k) { return d.prb[k][1]; }, 5),
    pain_points_before_buying: ai_cmp_(cnt(g[0], 'pn'), cnt(g[1], 'pn'), function (k) { return snap.pain[k] ? snap.pain[k].t : 'Other'; }, 5),
    bought_but_no_reason_found_by_rules: { this: noReason[0], prev: noReason[1] },
    calls_before_the_sale_median: { this: ai_med_(g[0].map(function (s) { return s.pc; })), prev: ai_med_(g[1].map(function (s) { return s.pc; })) },
    days_from_first_call_to_sale_median: { this: ai_med_(g[0].filter(function (s) { return s.ttf != null; }).map(function (s) { return s.ttf; })), prev: ai_med_(g[1].filter(function (s) { return s.ttf != null; }).map(function (s) { return s.ttf; })) },
    reasons_in_the_dashboard_list: ai_knownLists_(snap).buy,
    reasons_to_buy_the_ai_found_in_calls_of_shops_that_bought: ai_themesOut_(ts, function (t) { return ((t.kinds.sold || 0) + (t.kinds.buy || 0)) > 0 && t.out_list >= t.in_list; }, 5)
  };
}

function ai_packPipe_(c, ts) {
  var snap = c.snap, d = snap.dict, g = [[], []];
  snap.shops.forEach(function (s) { if (s.g === 'P' && !s.pv && s.c > 0) { var w = c.wk(s.ld); if (w >= 0) g[w].push(s); } });
  function cnt(list, field, skipB) { var m = {}; list.forEach(function (s) { (s[field] || []).forEach(function (k) { if (skipB && d.okind[k] === 'B') return; ai_inc_(m, k); }); }); return m; }
  var blocked = g.map(function (l) { return l.filter(function (s) { return (s.ob || []).some(function (k) { return d.okind[k] === 'B'; }); }).length; });
  var noWorry = g.map(function (l) { return l.filter(function (s) { return !(s.ob || []).length; }).length; });
  return {
    weeks: c.weeks, note: 'Open pipeline shops grouped by the week of their last call.', open_shops_last_called: { this: g[0].length, prev: g[1].length },
    worries_heard: ai_cmp_(cnt(g[0], 'ob', 1), cnt(g[1], 'ob', 1), function (k) { return d.obj[k][1]; }, 7),
    shops_blocked_by_wrong_number_bad_line_or_not_owner: { this: blocked[0], prev: blocked[1] },
    shops_where_no_worry_was_found: { this: noWorry[0], prev: noWorry[1] },
    needs_raised: ai_cmp_(cnt(g[0], 'pb'), cnt(g[1], 'pb'), function (k) { return d.prb[k][1]; }, 4),
    agent_gaps_seen_in_calls: ai_cmp_(cnt(g[0], 'ms'), cnt(g[1], 'ms'), function (k) { return d.mis[k][1]; }, 5),
    worries_in_the_dashboard_list: ai_knownLists_(snap).lost,
    worries_the_ai_found_in_calls_of_open_shops: ai_themesOut_(ts, function (t) { return ((t.kinds.lost || 0) + (t.kinds.unk || 0)) > 0 && (t.groups.P || 0) > 0 && t.out_list >= t.in_list; }, 5)
  };
}

function ai_packHandle_(c) {
  var snap = c.snap, d = snap.dict, per = {};
  snap.shops.forEach(function (s) {
    if (s.pv || (s.g !== 'S' && s.g !== 'P') || !(s.oh || []).length) return;
    var w = c.wk(s.g === 'S' ? s.sd : s.ld);
    s.oh.forEach(function (e) {
      if (d.okind[e[0]] !== 'O') return;
      var o = per[e[0]] || (per[e[0]] = { all: 0, soldAll: 0, wellAll: 0, wellSold: 0, w: [{ n: 0, well: 0, gave: 0 }, { n: 0, well: 0, gave: 0 }], tech: {} });
      o.all++; if (s.g === 'S') o.soldAll++;
      if (e[2] === 2) { o.wellAll++; if (s.g === 'S') { o.wellSold++; d.tech.forEach(function (t, i) { if ((e[3] >> i) & 1 && !t[4]) ai_inc_(o.tech, t[1]); }); } }
      if (w >= 0) { o.w[w].n++; if (e[2] === 2) o.w[w].well++; if (e[4]) o.w[w].gave++; }
    });
  });
  var list = Object.keys(per).sort(function (x, y) { return per[y].all - per[x].all; }).slice(0, 7).map(function (k) {
    var o = per[k], notWell = o.all - o.wellAll, notWellSold = o.soldAll - o.wellSold;
    return {
      worry: d.obj[k][1], shops_in_window: o.all, shops_this_week: o.w[0].n, shops_prev_week: o.w[1].n,
      well_answered_pct: { this: ai_pct_(o.w[0].well, o.w[0].n), prev: ai_pct_(o.w[1].well, o.w[1].n) },
      gave_up_pct: { this: ai_pct_(o.w[0].gave, o.w[0].n), prev: ai_pct_(o.w[1].gave, o.w[1].n) },
      bought_pct_when_well_answered: ai_pct_(o.wellSold, o.wellAll), bought_pct_when_not_well_answered: ai_pct_(notWellSold, notWell),
      techniques_used_by_sold_shops_when_well_answered: Object.keys(o.tech).sort(function (x, y) { return o.tech[y] - o.tech[x]; }).slice(0, 3)
    };
  });
  return { weeks: c.weeks, note: 'Well answered means the agent used a real technique (not only "I understand") in the words right after the worry. This week and previous week group a shop by its sale day (sold) or last call (open).', worries: list };
}

function ai_agentWeek_(c) {
  var snap = c.snap, KB = snap.dict.keyBeh.length, nM = snap.dict.mis.length, by = {};
  function blank() { var o = { calls: 0, el: 0, kb: [], ms: [] }, i; for (i = 0; i < KB; i++) o.kb.push(0); for (i = 0; i < nM; i++) o.ms.push(0); return o; }
  var team = [blank(), blank()];
  snap.agentDay.forEach(function (r) {
    var w = c.wk(snap.days[r[1]]); if (w < 0) return;
    var o = by[r[0]] || (by[r[0]] = [blank(), blank()]);
    [o[w], team[w]].forEach(function (x) { x.calls += r[2]; x.el += r[3]; var q; for (q = 0; q < KB; q++) x.kb[q] += r[4 + q]; for (q = 0; q < nM; q++) x.ms[q] += r[4 + KB + q]; });
  });
  function fin(x) { x.score = x.el ? ai_r1_(x.kb.reduce(function (a, v) { return a + v * 100 / x.el; }, 0) / KB) : null; return x; }
  team.forEach(fin); Object.keys(by).forEach(function (k) { by[k].forEach(fin); });
  return { by: by, team: team, KB: KB, nM: nM };
}

function ai_packAgents_(c) {
  var snap = c.snap, d = snap.dict, aw = ai_agentWeek_(c), rows = [];
  Object.keys(aw.by).forEach(function (k) {
    var o = aw.by[k], a = o[0], b = o[1];
    if (a.el < 6 || b.el < 6) return;
    var gaps = [], q; for (q = 0; q < aw.nM; q++) if (a.ms[q] > 0) gaps.push({ gap: d.mis[q][1], this: a.ms[q], prev: b.ms[q] });
    gaps.sort(function (x, y) { return y.this - x.this; });
    var weak = -1, wv = 101; for (q = 0; q < aw.KB; q++) { var v = a.kb[q] * 100 / a.el; if (v < wv) { wv = v; weak = q; } }
    rows.push({ agent: ai_agLabel_(Number(k)), eligible_calls_this: a.el, eligible_calls_prev: b.el, score_this: a.score, score_prev: b.score, change: ai_r1_(a.score - b.score), top_gaps: gaps.slice(0, 2), weakest_behaviour: weak >= 0 ? { name: d.beh[d.keyBeh[weak]][1], pct_of_calls: ai_r1_(wv) } : null });
  });
  rows.sort(function (x, y) { return y.change - x.change; });
  var up = rows.slice(0, 4), down = rows.slice(-4).reverse().filter(function (x) { return up.indexOf(x) < 0; });
  var lowest = rows.slice().sort(function (x, y) { return x.score_this - y.score_this; }).slice(0, 3).filter(function (x) { return up.indexOf(x) < 0 && down.indexOf(x) < 0; });
  return { weeks: c.weeks, team: { score_this: aw.team[0].score, score_prev: aw.team[1].score, eligible_calls_this: aw.team[0].el, eligible_calls_prev: aw.team[1].el }, agents_with_enough_calls: rows.length, biggest_improvers: up, biggest_decliners: down, lowest_scores_this_week: lowest };
}

function ai_packPatterns_(c) {
  var snap = c.snap, d = snap.dict, aw = ai_agentWeek_(c), S = { n: 0 }, P = { n: 0 }, out = [];
  var cs = d.keyBeh.map(function () { return [0, 0]; });
  snap.shops.forEach(function (s) {
    if (s.pv || s.ec <= 0 || (s.g !== 'S' && s.g !== 'P')) return;
    var w = s.g === 'S' ? S : P; w.n++;
    d.keyBeh.forEach(function (bi, q) { if ((s.bh || []).indexOf(bi) >= 0) cs[q][s.g === 'S' ? 0 : 1]++; });
  });
  d.keyBeh.forEach(function (bi, q) {
    var a = aw.team[0], b = aw.team[1], sp = ai_pct_(cs[q][0], S.n), pp = ai_pct_(cs[q][1], P.n);
    out.push({ behaviour: d.beh[bi][1], seen_in_pct_of_sold_shops: sp, seen_in_pct_of_open_shops: pp, difference_pts: sp == null || pp == null ? null : ai_r1_(sp - pp), pct_of_eligible_calls_this_week: ai_pct_(a.kb[q], a.el), pct_of_eligible_calls_prev_week: ai_pct_(b.kb[q], b.el) });
  });
  out.sort(function (x, y) { return (y.difference_pts || 0) - (x.difference_pts || 0); });
  return { weeks: c.weeks, note: 'Shops counted are sold or open shops with at least one scored call. A difference shows what goes together with a sale, not what caused it.', sold_shops_counted: S.n, open_shops_counted: P.n, eligible_calls: { this: aw.team[0].el, prev: aw.team[1].el }, behaviours: out };
}

function ai_packShort_(c, ts) {
  var snap = c.snap, d = snap.dict, w = [{}, {}], tot = [0, 0], grp = {}, agents = {}, all = (snap.short || []).length;
  (snap.short || []).forEach(function (r) {
    ai_inc_(grp, r[7]); if (r[2] >= 0) ai_inc_(agents, r[2]);
    var x = c.wk(snap.days[r[3]]); if (x < 0) return;
    tot[x]++; ai_inc_(w[x], r[5] === -2 ? 'No clear reason' : d.obj[r[5]][1]);
  });
  var hs = snap.hookShort || {}, hd = snap.hookSold || {}, sc = snap.shortCalls || 0, dc = snap.soldCalls || 0;
  var hooks = Object.keys(hs).filter(function (k) { return Number(k) >= 0; }).sort(function (a, b) { return hs[b] - hs[a]; }).slice(0, 4).map(function (k) { return { opening: d.hook[k][1], pct_of_short_calls: ai_pct_(hs[k], sc), pct_of_sold_shop_calls: ai_pct_(hd[k] || 0, dc) }; });
  return {
    weeks: c.weeks, short_calls: { this: tot[0], prev: tot[1], whole_window: all }, call_length_limits_sec: [snap.shortMin, snap.shortMax],
    reasons: ai_cmp_(w[0], w[1], function (k) { return k; }, 7), by_shop_group: grp,
    top_openings_of_short_calls: hooks,
    agents_with_most_short_calls: Object.keys(agents).sort(function (a, b) { return agents[b] - agents[a]; }).slice(0, 3).map(function (k) { return { agent: ai_agLabel_(Number(k)), short_calls: agents[k] }; }),
    ai_found_reasons_where_rules_found_none: ai_themesOut_(ts, function (t) { return (t.kinds.short || 0) > 0; }, 5)
  };
}

function ai_packInsights_(c) {
  var snap = c.snap, base = snap.shops.filter(function (s) { return !s.pv && (s.g === 'S' || s.g === 'P') && s.c > 0; });
  function rate(list) { var s = list.filter(function (x) { return x.g === 'S'; }).length; return { shops: list.length, sold: s, sold_rate_pct: list.length >= 10 ? ai_pct_(s, list.length) : null }; }
  function cut(defs, fn) { return defs.map(function (df) { var r = rate(base.filter(function (s) { return df[1](fn(s)); })); r.group = df[0]; return r; }); }
  var tl = function (s) { return s.g === 'S' ? s.pt : s.t; };
  var sentName = snap.dict.sent || [];
  return {
    note: 'Whole window. Sold rate is shown only for groups of 10 or more shops. Differences show what goes together with a sale, not what caused it.',
    overall: rate(base),
    by_number_of_calls: cut([['1 call', function (v) { return v === 1; }], ['2 calls', function (v) { return v === 2; }], ['3 to 4 calls', function (v) { return v >= 3 && v <= 4; }], ['5 or more calls', function (v) { return v >= 5; }]], function (s) { return s.g === 'S' ? s.pc : s.c; }),
    by_talk_minutes: cut([['under 2 min', function (v) { return v < 120; }], ['2 to 5 min', function (v) { return v >= 120 && v < 300; }], ['5 to 10 min', function (v) { return v >= 300 && v < 600; }], ['10 min or more', function (v) { return v >= 600; }]], tl),
    by_customer_mood: cut(sentName.map(function (n, i) { return [n, function (v) { return v === i; }]; }), function (s) { return s.se; }),
    by_script_score: cut([['under 40', function (v) { return v >= 0 && v < 40; }], ['40 to 59', function (v) { return v >= 40 && v < 60; }], ['60 to 79', function (v) { return v >= 60 && v < 80; }], ['80 and above', function (v) { return v >= 80; }]], function (s) { return s.sa; }),
    by_who_called_first: cut([['customer called in (inbound call seen)', function (v) { return v > 0; }], ['agent calls only', function (v) { return v === 0; }]], function (s) { return s.ib || 0; }),
    days_from_first_call_to_sale_median: ai_med_(snap.shops.filter(function (s) { return s.g === 'S' && s.ttf != null; }).map(function (s) { return s.ttf; }))
  };
}

/** All packs. themes come from the labelled snippets. heads are the other pages' headlines (overview only). */
function ai_packs_(snap, heads) {
  var c = ai_ctx_(snap), ts = ai_themeStats_(c);
  var out = {
    content: ai_packContent_(c, ts), sold: ai_packSold_(c, ts), pipe: ai_packPipe_(c, ts), handle: ai_packHandle_(c), patterns: ai_packPatterns_(c),
    short: ai_packShort_(c, ts), agents: ai_packAgents_(c), insights: ai_packInsights_(c), queue: ai_packQueue_(c), overview: ai_packOverview_(c, heads)
  };
  Object.keys(out).forEach(function (k) { out[k] = ai_human_(out[k]); });   // keys with spaces, so the model does not copy a field name
  return out;
}

// ---------------------------------------------------------------------------
// GROQ CLIENT (OpenAI compatible chat endpoint, with pacing, retries and a fallback model)
// ---------------------------------------------------------------------------

var AI_RTK = {};       // pacing state per key and model (Groq limits are per account and per model)
var AI_DEADLINE = 0;
var AI_BAD = {};       // keys Groq refused during this run
var AI_ROT = 0;

/**
 * Every Script property whose name starts with GROQ_API_KEY is one key (GROQ_API_KEY, GROQ_API_KEY_M, GROQ_API_KEY_2 ...).
 * A key from a different Groq account brings its own free daily limit; two keys of one account share one limit.
 * The key values are read here and used only inside ai_chat_. They are never logged, stored or sent to the page.
 */
function ai_keys_() {
  var p = PropertiesService.getScriptProperties().getProperties(), out = [];
  Object.keys(p).sort().forEach(function (k) { var v = String(p[k] || '').trim(); if (/^GROQ_API_KEY/.test(k) && v.length > 20 && !AI_BAD[k]) out.push({ name: k, key: v }); });
  return out;
}
function ai_hasKey_() { return ai_keys_().length > 0; }

function ai_caps_() {
  var d = { json: true, effort: true };
  try { var v = JSON.parse(PropertiesService.getScriptProperties().getProperty('AI_CAPS') || '{}'); if (v.json === false) d.json = false; if (v.effort === false) d.effort = false; } catch (e) { }
  return d;
}
function ai_capsSave_(c) { PropertiesService.getScriptProperties().setProperty('AI_CAPS', JSON.stringify(c)); ai_log_('capability', 'json_mode=' + c.json + ' reasoning_effort=' + c.effort); }

/** Which key and model pairs reached their daily limit today. */
function ai_dayState_() {
  var s = {}; try { s = JSON.parse(PropertiesService.getScriptProperties().getProperty('AI_KEYDAY') || '{}'); } catch (e) { }
  if (s.day !== db_today_() || !s.ex) s = { day: db_today_(), ex: {} };
  return s;
}
function ai_markDay_(name, model) {
  var s = ai_dayState_(); s.ex[name + '|' + model] = 1;
  PropertiesService.getScriptProperties().setProperty('AI_KEYDAY', JSON.stringify(s));
  ai_log_('daily limit', name + ' on ' + model);
}

/** Tokens a request will use: Bangla costs about 1 token per 1.4 characters, English about 1 per 3.8. */
function ai_est_(messages, maxTok) {
  var bn = 0, all = 0;
  messages.forEach(function (m) { var t = String(m.content); all += t.length; var x = t.match(/[ঀ-৿]/g); bn += x ? x.length : 0; });
  return Math.round(bn / 1.4 + (all - bn) / 3.8 + maxTok * 0.6);
}
function ai_dur_(s) {
  s = String(s || ''); var ms = 0, m;
  if ((m = /([\d.]+)h/.exec(s))) ms += Number(m[1]) * 3600000;
  if ((m = /([\d.]+)m(?!s)/.exec(s))) ms += Number(m[1]) * 60000;
  if ((m = /([\d.]+)s/.exec(s))) ms += Number(m[1]) * 1000;
  if ((m = /([\d.]+)ms/.exec(s))) ms += Number(m[1]);
  return Math.round(ms);
}
function ai_rt_(name, model) { var k = name + '|' + model; return AI_RTK[k] || (AI_RTK[k] = { remTok: null, resetAt: 0, lastAt: 0, lastTok: 0 }); }
/** Milliseconds to wait before the next request fits in the token budget of this minute. */
function ai_waitMs_(rt, est) {
  var now = Date.now(), wait = 0;
  if (rt.remTok != null && rt.resetAt > now && rt.remTok < est + 250) wait = rt.resetAt - now + 300;
  else if (rt.remTok == null && rt.lastAt) wait = rt.lastAt + Math.round(rt.lastTok / 7000 * 60000) - now;
  return Math.min(Math.max(wait, 0), 65000);
}
/** The key that can send now (or soonest) for this model. Keys at their daily limit are skipped. */
function ai_pickKey_(model, est) {
  var keys = ai_keys_(), day = ai_dayState_(), best = null;
  keys.forEach(function (k, i) {
    if (day.ex[k.name + '|' + model]) return;
    var w = ai_waitMs_(ai_rt_(k.name, model), est) + ((i + AI_ROT) % keys.length);
    if (!best || w < best.wait) best = { k: k, wait: w };
  });
  if (best) AI_ROT++;
  return best;
}
function ai_rate_(rt, h, used) {
  var rem = h['x-ratelimit-remaining-tokens'], rs = h['x-ratelimit-reset-tokens'];
  rt.lastAt = Date.now(); rt.lastTok = used || 0;
  if (rem != null && rem !== '') { rt.remTok = Number(rem); rt.resetAt = Date.now() + (ai_dur_(rs) || 60000); } else { rt.remTok = null; }
}
function ai_errMsg_(body) { try { var j = JSON.parse(body); return String((j.error && (j.error.message || j.error.code)) || j.message || body).slice(0, 400); } catch (e) { return String(body).slice(0, 400); } }

/**
 * One chat request. Returns { ok, text, usage, model, finish, key } or { ok:false, err, quota, noModel, fatal, timeout, tooLarge }.
 * o: { model, messages, effort (low|medium|high, gpt-oss only), maxTokens }
 * It picks the key that is free now. A key that is over its daily limit is skipped, so a second key carries on.
 */
function ai_chat_(o) {
  if (!ai_keys_().length) return { ok: false, fatal: true, err: 'No Groq key. Add GROQ_API_KEY (and optionally GROQ_API_KEY_M) in the Script properties.' };
  var caps = ai_caps_(), tries = 0, maxTries = 6 + 3 * ai_keys_().length;
  while (tries++ < maxTries) {
    var payload = { model: o.model, messages: o.messages, temperature: 0.2, max_completion_tokens: o.maxTokens || 2000 };
    if (caps.json && o.json !== false) payload.response_format = { type: 'json_object' };
    if (caps.effort && /gpt-oss/.test(o.model)) payload.reasoning_effort = o.effort || 'medium';
    if (/qwen/.test(o.model)) payload.reasoning_format = 'hidden';
    var est = ai_est_(o.messages, payload.max_completion_tokens);
    var pick = ai_pickKey_(o.model, est);
    if (!pick) return ai_keys_().length ? { ok: false, quota: 'day', err: 'Every key reached the daily limit for ' + o.model } : { ok: false, fatal: true, err: 'Groq refused every key.' };
    if (AI_DEADLINE && Date.now() + pick.wait + 40000 > AI_DEADLINE) return { ok: false, timeout: true, err: 'No time left in this run, it continues in the next one.' };
    if (pick.wait > 0) Utilities.sleep(pick.wait);
    var rt = ai_rt_(pick.k.name, o.model), resp;
    try {
      resp = UrlFetchApp.fetch(AI.URL, { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + pick.k.key }, payload: JSON.stringify(payload), muteHttpExceptions: true });
    } catch (e) {
      if (tries < 3) { Utilities.sleep(4000 * tries); continue; }
      return { ok: false, err: 'network: ' + e.message };
    }
    var code = resp.getResponseCode(), body = resp.getContentText(), h = {}, raw = resp.getHeaders() || {};
    Object.keys(raw).forEach(function (k) { h[k.toLowerCase()] = raw[k]; });
    if (code === 200) {
      var j; try { j = JSON.parse(body); } catch (pe) { return { ok: false, err: 'answer was not JSON' }; }
      var ch = j.choices && j.choices[0] || {}, u = j.usage || {};
      ai_rate_(rt, h, u.total_tokens || est);
      return { ok: true, text: String(ch.message && ch.message.content || ''), finish: ch.finish_reason || '', usage: u, model: j.model || o.model, key: pick.k.name };
    }
    ai_rate_(rt, h, 0);
    var msg = ai_errMsg_(body);
    if (code === 400) {
      if (caps.json && /response_format|json_object|json mode/i.test(msg) && !/json_validate_failed/i.test(body)) { caps.json = false; ai_capsSave_(caps); continue; }
      if (caps.effort && /reasoning_effort/i.test(msg)) { caps.effort = false; ai_capsSave_(caps); continue; }
      if (/json_validate_failed/i.test(body)) {
        try { var fg = JSON.parse(body).error.failed_generation; if (fg) return { ok: true, text: String(fg), finish: 'repaired', usage: {}, model: o.model, key: pick.k.name }; } catch (fe) { }
        if (caps.json && tries < 2) { caps.json = false; continue; }
      }
      return { ok: false, err: '400: ' + msg };
    }
    if (code === 401 || code === 403) {
      AI_BAD[pick.k.name] = 1; ai_log_('key refused', pick.k.name + ' (' + code + ')');
      if (!ai_keys_().length) return { ok: false, fatal: true, err: 'Groq refused every key (' + code + '): ' + msg };
      continue;
    }
    if (code === 404) return { ok: false, noModel: true, err: 'Model not available: ' + o.model };
    if (code === 413) return { ok: false, tooLarge: true, err: 'Request too large: ' + msg };
    if (code === 429) {
      if (/per day|tokens per day|requests per day|\bTPD\b|\bRPD\b/i.test(msg)) { ai_markDay_(pick.k.name, o.model); continue; }
      var ra = Number(h['retry-after']) || 20;
      if (ra > 70) { ai_markDay_(pick.k.name, o.model); continue; }
      rt.remTok = 0; rt.resetAt = Date.now() + ra * 1000;
      continue;
    }
    if (code >= 500) { if (AI_DEADLINE && Date.now() + 5000 * tries + 40000 > AI_DEADLINE) return { ok: false, timeout: true, err: 'Server busy, no time left in this run.' }; Utilities.sleep(5000 * tries); continue; }
    return { ok: false, err: code + ': ' + msg };
  }
  return { ok: false, err: 'Gave up after several tries.' };
}

function ai_json_(text) {
  var t = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  var a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

/** Main model first, then the fallback (its limits are separate). Two tries per model, the second with less thinking. */
function ai_ask_(messages, o) {
  var models = [AI.MODEL, AI.MODEL_FALLBACK], last = '', dayHit = 0, usedTok = 0;
  for (var mi = 0; mi < models.length; mi++) {
    var stop = false;
    for (var at = 0; at < 2 && !stop; at++) {
      var r = ai_chat_({ model: models[mi], messages: messages, effort: at === 0 ? (o.effort || 'medium') : 'low', maxTokens: o.maxTokens || 2000 });
      if (r.ok) {
        usedTok += (r.usage && r.usage.total_tokens) || 0;
        var obj = ai_json_(r.text);
        if (obj) return { ok: true, obj: obj, model: r.model || models[mi], tokens: usedTok, fellBack: mi > 0, key: r.key };
        last = 'The answer was not valid JSON' + (r.finish === 'length' ? ' (cut off, too long)' : '');
        continue;
      }
      last = r.err;
      if (r.fatal) return { ok: false, fatal: true, err: last };
      if (r.timeout) return { ok: false, timeout: true, err: last };
      if (r.tooLarge) return { ok: false, tooLarge: true, err: last };
      if (r.quota === 'day') { dayHit++; stop = true; }
      else if (r.noModel || r.quota) stop = true;
    }
  }
  return { ok: false, err: last, quota: dayHit >= models.length };
}

// ---------------------------------------------------------------------------
// PROMPTS
// ---------------------------------------------------------------------------

var AI_SYSTEM = [
  'You are a careful analyst for the sales and marketing team of Hishabee, a Bangladeshi company that sells a bookkeeping app (hishab, baki, stock, profit) to small shop owners. Sales agents phone the shop owners.',
  'You receive EVIDENCE (counts that the dashboard rules computed from call transcripts) and PROOF SNIPPETS (short pieces of real calls, speech to text, noisy, no speaker labels, no names). You explain what changed, and you read the snippets to find what the rule lists do not cover. You never count anything yourself.',
  'RULES',
  '1. Numbers: use only numbers that are in EVIDENCE. Copy them exactly with English digits 0 to 9. Never calculate, round, estimate or invent a number. Do not write a number about the snippets (how many snippets, how many shops).',
  '2. Never mention money, revenue, prices or sales value.',
  '3. Write in natural Bangla for a busy manager. Short sentences, one idea each, at most 220 characters per item. Say what to do, not theory.',
  '4. Keep commonly used English words in English but write them in Bangla script (for example অ্যাপ, ফলো-আপ, কনভার্সন, কন্টেন্ট, অবজেকশন). Dashboard labels (pain point titles, worry names, behaviour names, agent labels like AG03) stay exactly as written, in English. Do not use an em dash.',
  '5. Never write a field name or anything with an underscore. Say it in plain words ("short calls", "shops that bought").',
  '6. Only call something rising or falling when its signal field says so. When the signal is low sample or low volume, say the sample is small. A difference shows what goes together, not what caused it.',
  '7. PROOF: every snippet has an id like P3. When a line is about what shop owners or agents said, put the ids of the snippets that clearly show it in "p". Cite only a snippet that really shows the point. Never cite a snippet for a count. A "found" item needs at least 2 snippets from different shops (different ids that show the same thing). If the snippets do not clearly show something new, return an empty "found" list. Do not invent.',
  '8. Do not name or guess any person, shop or phone number. Agent labels like AG03 are allowed when a snippet line shows them.',
  '9. Answer with one JSON object and nothing else.'
].join('\n');

var AI_GENERAL_SHAPE = '{"headline":"string","changes":[{"t":"string","p":["P1"]}],"actions":[{"t":"string","p":["P2"]}],"found":[{"k":"kind","title":"short English title","t":"string","p":["P3","P4"],"a":"agent label or empty"}]}';
var AI_FOUND_KINDS = {
  content: ['worry', 'need', 'other'], queue: ['lost_reason', 'worry', 'other'], sold: ['buy_reason', 'need', 'other'], pipe: ['lost_reason', 'worry', 'objection', 'other'],
  handle: ['objection', 'agent_adopt', 'agent_gap', 'other'], patterns: ['agent_adopt', 'agent_gap', 'other'], short: ['lost_reason', 'opening', 'other'],
  agents: ['agent_adopt', 'agent_gap', 'other'], insights: ['buy_reason', 'lost_reason', 'other'], overview: []
};

var AI_TASK = {
  content: {
    what: 'Content plan, pain point trend. The marketing team plans content and ads from this page.',
    task: 'findings: compare this week with the previous week for the pain points in EVIDENCE. Say which are rising, falling, new or gone (use the signal field) and what shop owners struggle with more now. Use the ai found themes and the phrase lists to say what the pain point library does not cover yet. Use shops where no pain point was found to say how big the uncovered part is. actions: content or ad steps for marketing. found: worries or needs that you see in at least 2 PROOF SNIPPETS and that the pain point library does not list (use the exact "kind" worry or need).',
    shape: '{"headline":"string","findings":[{"kind":"rising|falling|new|gone|steady|gap","pain":"pain point id, title or theme exactly as in EVIDENCE","text":"string","p":["P1"]}],"actions":[{"t":"string","p":["P2"]}],"found":[{"k":"worry|need|other","title":"short English title","t":"string","p":["P3","P4"],"a":""}]}',
    limits: 'findings at most 6, most important first. actions at most 3. found at most 4.'
  },
  overview: {
    what: 'Overview, the weekly brief for the COO.',
    task: 'headline: the one thing that matters most this week. changes: the three biggest moves against the previous week across buying, calls, worries, reasons and agent adoption. Use the other page headlines only if they add something. actions: three steps for this week. found: always empty on this page.',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found empty. No proof ids on this page.'
  },
  queue: {
    what: 'Pipeline (Hot): open pipeline shops ranked by chance of closing, the calls to make next.',
    task: 'Page name rule: in Bangla call this page "সাম্প্রতিক পাইপলাইনের কল" or "পাইপলাইনের কল" and in English "Pipeline (Hot)". Never call it "আজকের ফলো-আপ", "ফলো-আপ তালিকা", "follow up today" or "the queue". The word ফলো-আপ may still be used for the action of calling again. There is no week comparison on this page. changes: what the open pipeline calls look like now (which groups of stale shops, which worries and pain points among them). actions: concrete calling steps for today, with the angle to use. found: what holds back the owners in the PROOF SNIPPETS (not bought yet) that the worry list in EVIDENCE does not name (use kind lost_reason or worry).',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 3.'
  },
  sold: {
    what: 'Why shops bought, from what was said before the sale.',
    task: 'changes: compare this week with the previous week, which reasons and needs grew or shrank among shops that bought. actions: what the sales team should repeat. found: reasons to buy that you see in at least 2 PROOF SNIPPETS (shops that bought) and that are NOT in the list of reasons in the dashboard (kind buy_reason). Also, when a reason that IS in the list is clearly confirmed by snippets, say so in changes with the snippet ids.',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 4.'
  },
  pipe: {
    what: 'Why shops with a projection did not buy.',
    task: 'changes: compare this week with the previous week, which worries and agent gaps grew or shrank among open shops. actions: what to fix first. found: reasons why owners did not buy that you see in at least 2 PROOF SNIPPETS (not bought yet) and that are NOT in the list of worries in the dashboard (kind lost_reason, worry or objection).',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 4.'
  },
  handle: {
    what: 'Objection handling: how agents answered each worry.',
    task: 'changes: which worries are answered well and which are not, and whether that moved from the previous week (use the bought percentages). actions: coaching steps for the worries that are answered badly. found: from the PROOF SNIPPETS, a new objection not in the list (kind objection), what an agent said in a call that ended in a purchase that other agents should copy (kind agent_adopt), or what an agent missed or answered badly in a call without a purchase (kind agent_gap). Name the agent label when the snippet line shows it.',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 4.'
  },
  patterns: {
    what: 'Winning patterns: agent behaviours that go together with a sale.',
    task: 'changes: which behaviours go with sold shops most strongly and which moved from the previous week (this is association, not cause). actions: which behaviour to coach first. found: from the PROOF SNIPPETS, what agents did or said in calls that ended in a purchase that is not already a listed behaviour (kind agent_adopt), and what agents did not do in calls without a purchase (kind agent_gap).',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 4.'
  },
  short: {
    what: 'Short calls (a few minutes or less) and why they ended.',
    task: 'changes: compare this week with the previous week, the number of short calls and the reasons. Mention openings and agents only if the numbers show a clear skew. actions: what to change in opening or call handling. found: from the PROOF SNIPPETS (short calls), reasons for ending or opening lines that the rules did not name (kind lost_reason or opening).',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 3.'
  },
  agents: {
    what: 'Agent adoption: how consistently each agent shows the key behaviours.',
    task: 'changes: compare this week with the previous week for the team and the agents listed; name the biggest improvers and decliners by their AG label. actions: who to coach on what. found: read the PROOF SNIPPETS. For calls that ended in a purchase, say what the agent did that others should adopt (kind agent_adopt). For calls without a purchase, say what the agent missed (kind agent_gap). Put the agent label from the snippet line in "a". Judge the call, not the person.',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 5.'
  },
  insights: {
    what: 'Conversion cuts: sold rate by number of calls, talk time, customer mood, script score and who called first.',
    task: 'changes: which cuts show the clearest difference in sold rate and how large the groups are. Do not claim a cause. actions: process rules the team could test. found: from the PROOF SNIPPETS, one or two things that bought and not bought calls differ in (kind buy_reason or lost_reason), only if clearly visible.',
    shape: 'general', limits: 'changes at most 3, actions at most 3, found at most 2.'
  }
};
/** The prompts name evidence fields with spaces, never underscores. */
function ai_humanText_(s) { return String(s).replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, function (m) { return m.replace(/_/g, ' '); }); }
/** The same for the evidence: keys written with spaces so the model does not copy a field name into the text. */
function ai_human_(o) {
  if (Array.isArray(o)) return o.map(ai_human_);
  if (o && typeof o === 'object') { var out = {}; Object.keys(o).forEach(function (k) { out[k.replace(/_/g, ' ')] = ai_human_(o[k]); }); return out; }
  return o;
}

var AI_KIND_WORD = { unk: 'no pain point found by the rules', sold: 'bought', buy: 'bought', lost: 'not bought yet', short: 'short call' };
var AI_PAGE_KINDS = { content: ['unk'], queue: ['lost'], sold: ['sold', 'buy'], pipe: ['lost'], handle: ['lost', 'buy'], patterns: ['buy', 'lost'], short: ['short'], agents: ['buy', 'lost'], insights: ['buy', 'lost'], overview: [] };
var AI_PROOF_N = 8, AI_PROOF_CHARS = 340;

function ai_pageMessages_(page, pack, proofs) {
  var t = AI_TASK[page], has = proofs && proofs.length, agentPage = page === 'agents' || page === 'handle' || page === 'patterns';
  var user = 'PAGE: ' + ai_humanText_(t.what) + '\nTASK: ' + ai_humanText_(t.task) + '\nOUTPUT JSON SHAPE: ' + (t.shape === 'general' ? AI_GENERAL_SHAPE : t.shape) +
    '\nLIMITS: ' + t.limits + ' Each string is Bangla (with the allowed English labels), at most 220 characters. headline is one sentence. Allowed kinds for found: ' + (AI_FOUND_KINDS[page] || []).join(', ') + '.' +
    '\nEVIDENCE (counts from the rules):\n' + JSON.stringify(pack);
  if (has) {
    user += '\nPROOF SNIPPETS (real call pieces, ' + proofs.length + ' of them; the id is what you cite in p):\n' + proofs.map(function (p) {
      return p.ref + ' [' + (AI_KIND_WORD[p.kind] || p.kind) + (agentPage && p.agLabel ? ', ' + p.agLabel : '') + ', ' + p.mins + ' min] ' + db_clip_(p.text, AI_PROOF_CHARS);
    }).join('\n');
  } else user += '\nPROOF SNIPPETS: none today. Return found as an empty list and do not cite ids.';
  return [{ role: 'system', content: AI_SYSTEM }, { role: 'user', content: user }];
}

// ---------------------------------------------------------------------------
// PROOF SNIPPETS (real calls from the pool; the model sees only P1, P2 ...; the call id, shop id and agent name stay on the server)
// ---------------------------------------------------------------------------

function ai_poolAll_() {
  return ai_rows_(AI.TAB.POOL, 9).map(function (r) {
    return { id: String(r[0]), day: String(r[1]).slice(0, 10), w: Number(r[2]) || 0, kind: String(r[3]), grp: String(r[4]), text: String(r[5]), shop: String(r[6] || ''), ag: r[7] === '' || r[7] == null ? -1 : Number(r[7]), mins: Number(r[8]) || 0 };
  });
}
/** Picks up to n snippets for a page: this week first, one per shop, kinds taking turns, agents spread out on the agent pages. */
function ai_selectProofs_(page, snap, n) {
  var kinds = AI_PAGE_KINDS[page] || []; if (!kinds.length) return [];
  var today = db_today_(), rows = ai_poolAll_().filter(function (r) { return kinds.indexOf(r.kind) >= 0 && r.shop && r.text.length >= 60; });
  rows.sort(function (a, b) { return a.w - b.w || ai_hash_(a.id + today + page) - ai_hash_(b.id + today + page); });
  var out = [], shops = {}, perAg = {}, agentPage = page === 'agents', cap = agentPage ? 2 : 99;
  var by = {}; kinds.forEach(function (k) { by[k] = rows.filter(function (r) { return r.kind === k; }); });
  var guard = 0;
  while (out.length < n && guard++ < 400) {
    var added = false;
    for (var ki = 0; ki < kinds.length && out.length < n; ki++) {
      var list = by[kinds[ki]];
      while (list.length) {
        var r = list.shift();
        if (shops[r.shop] || (agentPage && (perAg[r.ag] || 0) >= cap)) continue;
        shops[r.shop] = 1; perAg[r.ag] = (perAg[r.ag] || 0) + 1; out.push(r); added = true; break;
      }
    }
    if (!added) break;
  }
  return out.map(function (r, i) {
    var a = r.ag >= 0 && snap.agt[r.ag] ? snap.agt[r.ag] : null;
    return { ref: 'P' + (i + 1), id: r.id, day: r.day, kind: r.kind, grp: r.grp, text: r.text, shop: r.shop, mins: r.mins, agLabel: r.ag >= 0 ? ai_agLabel_(r.ag) : '', agName: a && a.n ? a.n : '' };
  });
}

// ---------------------------------------------------------------------------
// ANSWER CHECKS: numbers must come from the evidence, text is cleaned, proofs must exist
// ---------------------------------------------------------------------------

function ai_nums_(s) {
  s = ai_digits_(String(s)).replace(/\b[A-Za-z]{1,3}\d+\b/g, ' ');
  var m = s.match(/\d+(?:[.,]\d+)*/g) || [];
  return m.map(function (x) { var n = Number(x.replace(/,/g, '')); return isNaN(n) ? x : String(n); });
}
function ai_numSet_(evidenceText) { var set = {}; ai_nums_(evidenceText).forEach(function (n) { set[n] = 1; }); return set; }
function ai_cleanText_(s) {
  return String(s == null ? '' : s).replace(/[\u2014\u2015]/g, ', ').replace(/আজকের ফলো-আপ(\s*তালিকা)?(?![\u0980-\u09FF])/g, 'সাম্প্রতিক পাইপলাইনের কল').replace(/Follow up today/gi, 'Pipeline (Hot)').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').replace(/\s+([,।.])/g, '$1').trim().slice(0, 320);
}
/** Returns the cleaned text, or '' when it holds a number that is not in the evidence or a field name with an underscore. */
function ai_okLine_(s, set) {
  var t = ai_cleanText_(s);
  if (!t) return '';
  if (/[A-Za-z]_[A-Za-z]/.test(t)) return '';
  var nums = ai_nums_(t);
  for (var i = 0; i < nums.length; i++) if (!set[nums[i]]) return '';
  return t;
}
function ai_agentNames_(t, snap) {
  return String(t).replace(/\bAG(\d{2,3})\b/g, function (m, d) { var a = snap.agt[Number(d) - 1]; return a && a.n ? a.n : m; });
}
/** Names that a finding may point at: pain point ids and titles, needs, themes and phrases of the content pack. */
function ai_nameSet_(pack) {
  var set = {};
  (function walk(o) {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { var v = o[k]; if (typeof v === 'string' && /^(name|id|theme|phrase)$/.test(k)) set[v.toLowerCase()] = 1; else walk(v); });
  })(pack);
  return set;
}

/**
 * Turns the model's JSON into the stored record. prf maps P1.. to the proof snippets that were sent.
 * Returns { rec, kept, dropped }. rec.pf lists only the calls that a line really cites.
 */
function ai_shape_(obj, page, evText, snap, prf, names) {
  var set = ai_numSet_(evText), kept = 0, dropped = 0, pf = [], pfIx = {};
  function one(s) { var t = ai_okLine_(s, set); if (t) { kept++; return ai_agentNames_(t, snap); } if (String(s || '').trim()) dropped++; return ''; }
  function refs(a) {
    var out = [];
    (Array.isArray(a) ? a : []).forEach(function (r) {
      var k = String(r).toUpperCase().replace(/[^P0-9]/g, ''); var p = prf[k]; if (!p) return;
      if (pfIx[k] == null) { pfIx[k] = pf.length; pf.push({ c: p.id, s: p.shop, d: p.day, a: p.agName, m: p.mins, g: p.grp, k: p.kind, t: p.text }); }
      if (out.indexOf(pfIx[k]) < 0) out.push(pfIx[k]);
    });
    return out.slice(0, 4);
  }
  function list(a, n) {
    var out = [];
    (Array.isArray(a) ? a : []).slice(0, n + 2).forEach(function (x) {
      var t = one(typeof x === 'string' ? x : (x && (x.t || x.text)) || ''); if (!t || out.length >= n) return;
      out.push({ t: t, pr: typeof x === 'object' ? refs(x.p) : [] });
    });
    return out;
  }
  var rec = { h: one(obj.headline), ch: list(obj.changes, 3), ac: list(obj.actions, 3), fi: [], fo: [] };
  if (page === 'content') {
    var kinds = { rising: 1, falling: 1, 'new': 1, gone: 1, steady: 1, gap: 1 };
    (Array.isArray(obj.findings) ? obj.findings : []).slice(0, 8).forEach(function (f) {
      if (!f || rec.fi.length >= 6) return;
      var pain = ai_cleanText_(f.pain).slice(0, 80), text = one(f.text);
      if (!text) return;
      if (!pain || /_/.test(pain) || !names[pain.toLowerCase()]) { dropped++; kept--; return; }
      rec.fi.push({ k: kinds[f.kind] ? f.kind : 'steady', p: pain, t: text, pr: refs(f.p) });
    });
  }
  var okKinds = AI_FOUND_KINDS[page] || [], maxFound = { content: 4, queue: 3, sold: 4, pipe: 4, handle: 4, patterns: 4, short: 3, agents: 5, insights: 2 }[page] || 0;
  (Array.isArray(obj.found) ? obj.found : []).slice(0, maxFound + 3).forEach(function (f) {
    if (!f || rec.fo.length >= maxFound) return;
    var k = String(f.k || '').toLowerCase(), t = one(f.t), pr = refs(f.p);
    if (!t) return;
    if (okKinds.indexOf(k) < 0) k = okKinds.indexOf('other') >= 0 ? 'other' : '';
    if (!k || pr.length < 2) { dropped++; kept--; return; }
    var a = /^AG\d{2,3}$/i.test(String(f.a || '')) ? ai_agentNames_(String(f.a).toUpperCase(), snap) : '';
    rec.fo.push({ k: k, ti: ai_cleanText_(f.title).replace(/_/g, ' ').slice(0, 70), t: t, pr: pr, a: a });
  });
  rec.pf = pf;
  return { rec: rec, kept: kept, dropped: dropped };
}

// ---------------------------------------------------------------------------
// PATTERN DISCOVERY (labels snippets that the rules left untagged)
// ---------------------------------------------------------------------------

var AI_LABEL_HEAD = ['Call ID', 'Call day', 'Kind', 'Group', 'Theme key', 'Theme (English)', 'Theme (Bangla)', 'Matches pain ID', 'Customer words', 'Concern', 'Agent answered', 'Labelled at', 'Already in the dashboard list'];

function ai_normTx_(s) { return String(s || '').replace(/[​‌‍﻿]/g, '').replace(/\s+/g, ' ').trim(); }
function ai_slug_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40); }

/** What the dashboard lists already know, so the model can say whether a snippet shows something new. */
function ai_knownLists_(snap) {
  var d = snap.dict, uniq = function (a) { var s = {}; return a.filter(function (x) { if (!x || s[x]) return false; s[x] = 1; return true; }); };
  return {
    buy: uniq((d.drv || []).map(function (r) { return r[1]; })),
    lost: uniq((d.obj || []).filter(function (r, i) { return d.okind[i] === 'O'; }).map(function (r) { return r[1]; }))
  };
}

var AI_DISC_ASK = {
  unk: 'For each snippet decide what the shop owner is worried about or struggling with in running the shop. Use theme "none" if it is small talk, a wrong number, noise or no business concern.',
  short: 'These calls were short. For each snippet decide why the call ended fast (what the owner said or the agent did). Use theme "none" if there is no clear reason.',
  sold: 'These shops later BOUGHT the app. For each snippet decide what made the owner interested or ready to buy (a reason, a need, trust, a feature, a price or payment point, a worry that was solved). Put it in "concern". KNOWN REASONS TO BUY in the dashboard: {KNOWN}. Set in_list to "yes" only if it is clearly one of them, otherwise "no" and name the new reason as the theme.',
  buy: 'These shops later BOUGHT the app. For each snippet decide what made the owner interested or ready to buy (a reason, a need, trust, a feature, a price or payment point, a worry that was solved). Put it in "concern". KNOWN REASONS TO BUY in the dashboard: {KNOWN}. Set in_list to "yes" only if it is clearly one of them, otherwise "no" and name the new reason as the theme.',
  lost: 'These shops have NOT bought yet. For each snippet decide what holds the owner back (a worry, doubt, objection, situation or timing). Put it in "concern". KNOWN WORRIES in the dashboard: {KNOWN}. Set in_list to "yes" only if it is clearly one of them, otherwise "no" and name the new blocker as the theme. Use theme "none" if the snippet shows no business concern.'
};

function ai_discMessages_(items, painDefs, themeKeys, kind, known) {
  kind = AI_DISC_ASK[kind] ? kind : 'unk';
  var pains = painDefs.map(function (p) { return p.id + ': ' + p.title; }).join('\n');
  var sn = items.map(function (it, i) { return 'S' + (i + 1) + ': ' + ai_scrub_(it.text, []); }).join('\n');
  var list = (kind === 'sold' || kind === 'buy') ? (known && known.buy || []) : (known && known.lost || []);
  var sys = 'You read short snippets of Bengali phone calls between a Hishabee sales agent and a small shop owner. Hishabee sells a bookkeeping app (hishab, baki, stock, profit). The text is speech to text: noisy, with no speaker labels. Personal data is already removed. You never invent what is not in the snippet. Answer with one JSON object and nothing else. Do not use an em dash.';
  var user = 'KNOWN PAIN POINTS (id: title):\n' + pains + '\n\nTHEMES ALREADY SEEN (reuse a key if it fits): ' + (themeKeys.join(', ') || 'none yet') +
    '\n\n' + AI_DISC_ASK[kind].replace('{KNOWN}', list.join('; ') || 'none') +
    '\nOUTPUT: {"items":[{"id":"S1","concern":"in Bangla, at most 120 characters, or empty","answered":"yes|partly|no|unclear","theme":"existing theme key or a new snake_case English key of at most 4 words, or none","theme_en":"short English title","theme_bn":"short Bangla title","known":"a KNOWN PAIN POINT id if it clearly is the same problem, else empty","in_list":"yes|no","words":["3 to 6 words or short phrases copied exactly from the snippet, in Bangla script, that show it"]}]}' +
    '\nThere are ' + items.length + ' snippets. Return one item for each.\n\nSNIPPETS:\n' + sn;
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/** Words that really are in the snippet, long enough, and not only filler. */
function ai_goodWords_(words, snippet) {
  var tx = ai_normTx_(snippet), out = [], seen = {};
  (Array.isArray(words) ? words : []).forEach(function (w) {
    w = ai_normTx_(w).replace(/^["'‘’“”]+|["'‘’“”.,।]+$/g, '');
    if (w.length < 3 || w.length > 40 || seen[w] || /^[0-9০-৯\s]+$/.test(w)) return;
    if (tx.indexOf(w) < 0) return;
    if (!db_mineTok_(w).length) return;
    seen[w] = 1; out.push(w);
  });
  return out.slice(0, 6);
}

/** Parses one answer into label rows. items are the snippets that were sent. */
function ai_discRows_(obj, items, painIds) {
  var rows = [], byId = {};
  (Array.isArray(obj.items) ? obj.items : []).forEach(function (x) { if (x && x.id) byId[String(x.id).toUpperCase()] = x; });
  items.forEach(function (it, i) {
    var x = byId['S' + (i + 1)]; if (!x) return;
    var key = ai_slug_(x.theme); if (!key || key === 'none') key = 'none';
    var known = painIds[String(x.known || '').trim()] ? String(x.known).trim() : '';
    var words = key === 'none' && !known ? [] : ai_goodWords_(x.words, it.text);
    var inList = /^(yes|true)$/i.test(String(x.in_list)) ? 'yes' : /^(no|false)$/i.test(String(x.in_list)) ? 'no' : '';
    rows.push([String(it.id), it.day, it.kind, it.grp, key, db_clip_(ai_cleanText_(x.theme_en || key), 60), db_clip_(ai_cleanText_(x.theme_bn || ''), 60), known, words.join('|'), ai_cell_(db_clip_(ai_cleanText_(x.concern || ''), 160)), /^(yes|partly|no|unclear)$/.test(String(x.answered)) ? x.answered : 'unclear', db_stamp_(), inList]);
  });
  return rows;
}

function ai_appendLabels_(rows) {
  if (!rows.length) return;
  var sh = ai_sheet_(AI.TAB.LABELS, AI_LABEL_HEAD, [90, 90, 60, 50, 150, 160, 160, 80, 300, 300, 70, 130, 90]);
  sh.getRange(1, 1, 1, AI_LABEL_HEAD.length).setValues([AI_LABEL_HEAD]).setFontWeight('bold');
  ai_txt_(sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length)).setValues(rows);
  var extra = sh.getLastRow() - 1 - AI.LABEL_KEEP;
  if (extra > 0) sh.deleteRows(2, extra);
}
function ai_seenSet_() { var m = {}; ai_rows_(AI.TAB.SEEN, 2).forEach(function (r) { m[String(r[0])] = 1; }); return m; }
function ai_markSeen_(ids) {
  if (!ids.length) return;
  var sh = ai_sheet_(AI.TAB.SEEN, ['Call ID', 'Read by AI on'], [100, 140]), at = db_stamp_();
  var rows = ids.map(function (id) { return [String(id), at]; });
  ai_txt_(sh.getRange(sh.getLastRow() + 1, 1, rows.length, 2)).setValues(rows);
  var extra = sh.getLastRow() - 1 - AI.SEEN_KEEP;
  if (extra > 0) sh.deleteRows(2, extra);
}

/** Picks the snippets for today: not read before, newest week first. Returns batches { kind, ids }; a batch holds one kind only. */
function ai_planDisc_() {
  var pool = ai_poolAll_(), seen = ai_seenSet_(), pick = { unk0: [], unk1: [], sold: [], buy: [], lost: [], short: [] };
  pool.forEach(function (r) {
    if (seen[r.id]) return;
    var k = r.kind === 'unk' ? 'unk' + (r.w === 0 ? 0 : 1) : r.kind;
    if (pick[k]) pick[k].push(r.id);
  });
  var P = AI.DISC_PLAN, groups = [['unk', pick.unk0.slice(0, P.unkNew).concat(pick.unk1.slice(0, P.unkOld))], ['sold', pick.sold.slice(0, P.sold)], ['buy', pick.buy.slice(0, P.buy)], ['lost', pick.lost.slice(0, P.lost)], ['short', pick.short.slice(0, P.short)]];
  var batches = [];
  groups.forEach(function (g) { for (var i = 0; i < g[1].length; i += AI.DISC_BATCH) batches.push({ kind: g[0], ids: g[1].slice(i, i + AI.DISC_BATCH) }); });
  return batches;
}

function ai_taskDisc_(task, st, snap) {
  var pool = {}; ai_poolAll_().forEach(function (r) { pool[r.id] = r; });
  var items = (task.ids || []).map(function (id) { return pool[id]; }).filter(function (x) { return x; });
  if (!items.length) return { ok: true, note: 'no snippets' };
  var pl = db_painLoad_(), painIds = {}; pl.defs.forEach(function (p) { painIds[p.id] = 1; });
  var themeKeys = [], seenK = {};
  ai_rows_(AI.TAB.LABELS, 13).slice(-400).forEach(function (r) { var k = String(r[4]); if (k && k !== 'none' && !seenK[k]) { seenK[k] = 1; themeKeys.push(k); } });
  var r = ai_ask_(ai_discMessages_(items, pl.defs, themeKeys.slice(-30), task.kind || 'unk', ai_knownLists_(snap)), { effort: 'medium', maxTokens: 2600 });
  if (!r.ok) return r;
  var rows = ai_discRows_(r.obj, items, painIds);
  ai_appendLabels_(rows);
  ai_markSeen_(items.map(function (x) { return x.id; }));
  st.tokens += r.tokens || 0;
  return { ok: true, model: r.model, labelled: rows.length, of: items.length };
}

// ---------------------------------------------------------------------------
// THEMES AND PROPOSALS (derived from the labels, no AI call)
// ---------------------------------------------------------------------------

var AI_PROP_HEAD = ['ID', 'Created', 'Type', 'Pain ID', 'Title', 'Customer words', 'Snippets', 'What the customers say (AI)', 'Status', 'Decided'];

function ai_taskThemes_(snap) {
  var c = ai_ctx_(snap), ts = ai_themeStats_(c), labels = ai_rows_(AI.TAB.LABELS, 13), last = {};
  labels.forEach(function (r) { var k = String(r[4]); var d = String(r[1]).slice(0, 10); if (k && (!last[k] || d > last[k])) last[k] = d; });
  var sh = ai_sheet_(AI.TAB.THEMES, ['Theme key', 'Theme (English)', 'Theme (Bangla)', 'Snippets (all)', 'This week', 'Previous week', 'First seen', 'Last seen', 'Matches pain ID', 'Example words', 'Flag'], [150, 170, 170, 90, 80, 90, 90, 90, 90, 300, 140]);
  var lastRow = sh.getLastRow(); if (lastRow > 1) sh.getRange(2, 1, lastRow - 1, 11).clearContent();
  var today = db_today_(), out = ts.list.map(function (t) {
    var flag = !t.known_pain && t.total >= 3 && db_diff_(today, t.first_seen) <= 7 ? 'New pattern' : (t.this > t.prev && t.this >= 3 ? 'Growing' : '');
    return [t.key, t.en, t.bn, t.total, t.this, t.prev, t.first_seen, last[t.key] || '', t.known_pain, t.words.join(' | '), flag];
  });
  if (out.length) ai_txt_(sh.getRange(2, 1, out.length, 11)).setValues(out);
  var added = ai_buildProposals_(labels);
  return { ok: true, themes: out.length, proposals: added };
}

function ai_buildProposals_(labels) {
  var pl = db_painLoad_(), byId = {}, sup = {}, info = {};
  pl.defs.forEach(function (p) { byId[p.id] = p; });
  labels.forEach(function (r) {
    var key = String(r[4]), known = String(r[7] || ''), target = known ? 'K:' + known : (key && key !== 'none' ? 'T:' + key : '');
    if (!target) return;
    var o = info[target] || (info[target] = { n: {}, en: String(r[5] || key), bn: String(r[6] || ''), concern: '' });
    o.n[String(r[0])] = 1; if (!o.concern && r[9]) o.concern = String(r[9]);
    String(r[8] || '').split('|').forEach(function (w) { if (!w) return; var s = sup[target] || (sup[target] = {}); (s[w] = s[w] || {})[String(r[0])] = 1; });
  });
  var sh = ai_sheet_(AI.TAB.PROPS, AI_PROP_HEAD, [60, 130, 90, 80, 200, 340, 70, 340, 90, 130]);
  var cur = ai_rows_(AI.TAB.PROPS, AI_PROP_HEAD.length), index = {}, maxId = 0;
  cur.forEach(function (r, i) { var m = /^AP(\d+)$/.exec(String(r[0])); if (m) maxId = Math.max(maxId, Number(m[1])); (index[String(r[2]) + '|' + String(r[3]) + '|' + String(r[4]).toLowerCase()] = index[String(r[2]) + '|' + String(r[3]) + '|' + String(r[4]).toLowerCase()] || []).push({ row: i + 2, r: r }); });
  var allExisting = {}; pl.defs.forEach(function (p) { p.words.forEach(function (w) { allExisting[w] = 1; }); });
  var added = 0, updated = 0;
  Object.keys(sup).forEach(function (target) {
    var isKnown = target.charAt(0) === 'K', id = target.slice(2), inf = info[target];
    var words = Object.keys(sup[target]).map(function (w) { return { w: w, n: Object.keys(sup[target][w]).length }; }).filter(function (x) { return x.n >= 2; }).sort(function (a, b) { return b.n - a.n; });
    var have = isKnown && byId[id] ? byId[id].words.join('|') : '';
    words = words.filter(function (x) { return !allExisting[x.w] && have.indexOf(x.w) < 0; }).slice(0, 6);
    if (!words.length) return;
    var snippets = Object.keys(inf.n).length;
    if (!isKnown && snippets < 3) return;
    if (isKnown && !byId[id]) return;
    var type = isKnown ? 'add_words' : 'new_pain', title = isKnown ? byId[id].title : inf.en;
    var k = type + '|' + (isKnown ? id : '') + '|' + title.toLowerCase(), prior = index[k] || [];
    var pend = prior.filter(function (x) { return String(x.r[8]) === 'Pending'; })[0];
    var wordText = words.map(function (x) { return x.w; }).join(' | ');
    if (pend) {
      ai_txt_(sh.getRange(pend.row, 6, 1, 3)).setValues([[wordText, snippets, ai_cell_(inf.concern)]]); updated++;
    } else {
      var oldWords = ''; prior.forEach(function (x) { oldWords += '|' + String(x.r[5]); });
      var fresh = words.filter(function (x) { return oldWords.indexOf(x.w) < 0; });
      if (prior.length && fresh.length < 2) return;
      maxId++;
      var row = ['AP' + maxId, db_stamp_(), type, isKnown ? id : '', title, (prior.length ? fresh : words).map(function (x) { return x.w; }).join(' | '), snippets, ai_cell_(inf.concern), 'Pending', ''];
      var at = sh.getLastRow() + 1; ai_txt_(sh.getRange(at, 1, 1, row.length)).setValues([row]); added++;
    }
  });
  return { added: added, updated: updated };
}

// ---------------------------------------------------------------------------
// PAGE INSIGHTS
// ---------------------------------------------------------------------------

var AI_INS_HEAD = ['Page', 'Data of (snapshot)', 'Written at', 'Model', 'Status', 'Evidence hash', 'Tokens', 'Result (JSON)', 'Evidence given to the AI (JSON)', 'Error'];

function ai_insRows_() {
  var map = {};
  ai_rows_(AI.TAB.INS, AI_INS_HEAD.length).forEach(function (r, i) { map[String(r[0])] = { row: i + 2, gen: String(r[1]), at: String(r[2]), model: String(r[3]), status: String(r[4]), hash: String(r[5]), tokens: Number(r[6]) || 0, res: String(r[7]), ev: String(r[8]), err: String(r[9]) }; });
  return map;
}
function ai_insPut_(page, rec) {
  var sh = ai_sheet_(AI.TAB.INS, AI_INS_HEAD, [80, 130, 130, 160, 80, 90, 70, 600, 600, 300]);
  var cur = ai_insRows_()[page], row = [page, rec.gen, rec.at, rec.model, rec.status, rec.hash, rec.tokens, db_clip_(rec.res, 45000), db_clip_(rec.ev, 45000), db_clip_(rec.err || '', 500)];
  var at = cur ? cur.row : sh.getLastRow() + 1;
  ai_txt_(sh.getRange(at, 1, 1, row.length)).setValues([row]);
}
function ai_insSetError_(page, msg) {
  var cur = ai_insRows_()[page]; if (!cur) { ai_insPut_(page, { gen: '', at: db_stamp_(), model: '', status: 'error', hash: '', tokens: 0, res: '', ev: '', err: msg }); return; }
  var sh = ai_sheet_(AI.TAB.INS, AI_INS_HEAD);
  sh.getRange(cur.row, 10).setValue(db_clip_(msg, 500));
  if (cur.status === 'ok' || cur.status === 'partial') sh.getRange(cur.row, 5).setValue('old');
}
function ai_heads_() {
  var out = {}, ins = ai_insRows_();
  Object.keys(ins).forEach(function (p) { if (p === 'overview') return; try { var r = JSON.parse(ins[p].res); if (r.h) out[p] = r.h; } catch (e) { } });
  return out;
}

var AI_PAGE_NAME = { content: 'Content plan pain point trend', sold: 'Why shops bought', pipe: 'Why shops did not buy', handle: 'Objection handling', patterns: 'Winning patterns', short: 'Short calls', agents: 'Agents', insights: 'Insights', queue: 'Pipeline (Hot)', overview: 'Overview' };
/* Bump a page here after changing its prompt, so only that page is written again on the next run (the hash below includes it). */
var AI_PAGE_REV = { queue: 'name2' };

function ai_taskPage_(task, snap, st) {
  var page = task.page, packs = ai_packs_(snap, page === 'overview' ? ai_heads_() : null), pack = packs[page];
  if (!pack) return { ok: false, err: 'No weekly trend in the snapshot yet. Run a dashboard refresh with the new version first.' };
  var proofs = ai_selectProofs_(page, snap, AI_PROOF_N);
  var ev = JSON.stringify(pack), hash = String(ai_hash_(ev + '|' + proofs.map(function (p) { return p.id; }).join(',') + '|' + (AI_PAGE_REV[page] || '')));
  var cur = ai_insRows_()[page];
  if (!st.force && cur && cur.hash === hash && (cur.status === 'ok' || cur.status === 'partial') && ai_hoursSince_(cur.at) < 20) {
    ai_insPut_(page, { gen: snap.gen, at: cur.at, model: cur.model, status: cur.status, hash: hash, tokens: cur.tokens, res: cur.res, ev: cur.ev, err: '' });
    return { ok: true, note: 'unchanged evidence, kept' };
  }
  var use = proofs, maxTok = page === 'content' ? 3200 : 2600, r, shrink = 0;
  while (true) {
    r = ai_ask_(ai_pageMessages_(page, pack, use), { effort: page === 'content' ? 'high' : 'medium', maxTokens: maxTok });
    if (r.ok || !r.tooLarge || shrink++ >= 2) break;
    use = use.slice(0, Math.ceil(use.length / 2)); maxTok = Math.max(1600, maxTok - 600);     // too large for the minute budget: fewer snippets, shorter answer
  }
  if (!r.ok) return r;
  var prf = {}; use.forEach(function (p) { prf[p.ref] = p; });
  var sh = ai_shape_(r.obj, page, ev, snap, prf, ai_nameSet_(pack));
  var rec = sh.rec, any = rec.h || rec.ch.length || rec.ac.length || rec.fo.length || rec.fi.length;
  if (!any) return { ok: false, err: 'Every line of the answer was dropped because it held numbers that are not in the evidence or had no proof (' + sh.dropped + ' lines).' };
  rec.dropped = sh.dropped;
  ai_insPut_(page, { gen: snap.gen, at: db_stamp_(), model: r.model, status: sh.dropped ? 'partial' : 'ok', hash: hash, tokens: r.tokens || 0, res: JSON.stringify(rec), ev: ev + '\n' + use.length + ' proof snippets', err: sh.dropped ? sh.dropped + ' line(s) dropped: number not in the evidence, or no proof' : '' });
  st.tokens += r.tokens || 0;
  return { ok: true, model: r.model, dropped: sh.dropped, proofs: use.length, key: r.key };
}
function ai_hoursSince_(stamp) {
  var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(db_dateText_(stamp)); if (!m) return 9999;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 6, +m[5]);
  return (Date.now() - t) / 3600000;
}

// ---------------------------------------------------------------------------
// THE DAILY RUN (a small state machine, so a slow day continues in a new run)
// ---------------------------------------------------------------------------

function ai_loadSnap_() {
  var b64 = db_cacheGet_(); if (!b64) b64 = db_sheetSnapshot_();
  if (!b64) throw new Error('There is no dashboard snapshot yet. Run a dashboard refresh first.');
  return JSON.parse(db_unpack_(b64));
}
function ai_state_() { try { var s = PropertiesService.getScriptProperties().getProperty('AI_STATE'); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function ai_saveState_(st) { PropertiesService.getScriptProperties().setProperty('AI_STATE', JSON.stringify(st)); }

function ai_scheduleContinue_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'aiContinue') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('aiContinue').timeBased().after(60000).create();
}
function ai_clearContinue_() { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'aiContinue') ScriptApp.deleteTrigger(t); }); }

function ai_start_(force) {
  var snap = ai_loadSnap_(), st = ai_state_(), today = db_today_();
  if (!snap.trend) throw new Error('The snapshot has no weekly trend. Run a dashboard refresh with version 3.4 first.');
  if (!force && st && st.day === today && st.gen === snap.gen && st.finished) return { skipped: true };
  st = { day: today, gen: snap.gen, force: !!force, started: db_stamp_(), tasks: [], done: {}, err: {}, att: {}, tokens: 0, passes: 0, finished: false, quota: false };
  ai_planDisc_().forEach(function (b, i) { st.tasks.push({ id: 'disc' + i, t: 'disc', kind: b.kind, ids: b.ids }); });
  st.tasks.push({ id: 'themes', t: 'themes' });
  AI.PAGES.forEach(function (p) { st.tasks.push({ id: 'page_' + p, t: 'page', page: p }); });
  ai_saveState_(st);
  ai_log_('run started', (force ? 'manual' : 'daily') + ', ' + st.tasks.length + ' steps, data of ' + snap.gen);
  return { started: true, steps: st.tasks.length };
}

function ai_finish_(st, why) {
  st.finished = true; st.ended = db_stamp_(); st.why = why || '';
  ai_saveState_(st); ai_clearContinue_();
  var errs = Object.keys(st.err);
  ai_log_('run finished', (why || 'done') + '. tokens ' + st.tokens + ', steps done ' + Object.keys(st.done).length + ' of ' + st.tasks.length + (errs.length ? ', problems: ' + errs.map(function (k) { return k + ' (' + st.err[k] + ')'; }).join('; ') : ''));
}

function ai_continue_() {
  var props = PropertiesService.getScriptProperties();
  if (Date.now() - (Number(props.getProperty('AI_RUNNING')) || 0) < 335000) return { busy: true };
  var st = ai_state_();
  if (!st || st.finished) return { idle: true };
  props.setProperty('AI_RUNNING', String(Date.now()));
  var t0 = Date.now(); AI_DEADLINE = t0 + 335000; AI_RTK = {}; AI_BAD = {};
  try {
    var snap = ai_loadSnap_();
    st.passes++;
    if (st.passes > 8) { ai_finish_(st, 'stopped after 8 runs'); return { finished: true }; }
    for (var i = 0; i < st.tasks.length; i++) {
      var task = st.tasks[i];
      if (st.done[task.id]) continue;
      if (Date.now() - t0 > AI.RUN_BUDGET_MS) { ai_saveState_(st); ai_scheduleContinue_(); return { more: true }; }
      if (st.quota && task.t !== 'themes') { st.done[task.id] = 1; st.err[task.id] = 'daily limit'; if (task.t === 'page') ai_insSetError_(task.page, 'Groq daily limit reached. The old insight stays; it is tried again tomorrow.'); continue; }
      var r;
      try { r = task.t === 'disc' ? ai_taskDisc_(task, st, snap) : task.t === 'themes' ? ai_taskThemes_(snap) : ai_taskPage_(task, snap, st); }
      catch (e) { r = { ok: false, err: 'Error: ' + (e && e.message ? e.message : e) }; }
      if (r.ok) { st.done[task.id] = 1; ai_log_(task.id, JSON.stringify({ model: r.model, note: r.note, labelled: r.labelled, of: r.of, dropped: r.dropped, themes: r.themes, proposals: r.proposals })); }
      else if (r.timeout || r.quota === 'wait') { ai_saveState_(st); ai_scheduleContinue_(); return { more: true }; }
      else if (r.fatal) { st.err[task.id] = r.err; ai_log_(task.id, r.err); ai_finish_(st, 'stopped: ' + r.err); return { finished: true }; }
      else if (r.quota) { st.quota = true; st.err[task.id] = 'daily limit'; ai_log_(task.id, 'daily limit: ' + r.err); i--; continue; }
      else {
        st.att[task.id] = (st.att[task.id] || 0) + 1;
        ai_log_(task.id, 'failed (' + st.att[task.id] + '): ' + r.err);
        if (st.att[task.id] >= 2) { st.done[task.id] = 1; st.err[task.id] = db_clip_(r.err, 160); if (task.t === 'page') ai_insSetError_(task.page, r.err); }
      }
      ai_saveState_(st);
    }
    var pending = st.tasks.filter(function (t) { return !st.done[t.id]; }).length;
    if (pending) { ai_saveState_(st); ai_scheduleContinue_(); return { more: true }; }
    ai_finish_(st, st.quota ? 'finished, but the Groq daily limit was reached' : 'finished');
    return { finished: true };
  } finally { props.deleteProperty('AI_RUNNING'); }
}

/** Trigger entry: the same run, a minute later. */
function aiContinue() { db_ownerOnly_(); try { ai_continue_(); } catch (e) { ai_log_('continue failed', e.message); } }

function ai_installTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'aiRunDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('aiRunDaily').timeBased().everyDays(1).atHour(AI.RUN_HOUR).nearMinute(AI.RUN_MINUTE).inTimezone(DB.TZ).create();
}

// ---------------------------------------------------------------------------
// EDITOR ENTRIES (run from the Apps Script editor or the sheet menu)
// ---------------------------------------------------------------------------

/** Writes the insight of one page again: one request, about a minute. Use after a wording change for that page. */
function ai_redoPage_(page) {
  var snap = ai_loadSnap_();
  var st = { day: db_today_(), gen: snap.gen, force: true, started: db_stamp_(), tasks: [{ id: 'page_' + page, t: 'page', page: page }], done: {}, err: {}, att: {}, tokens: 0, passes: 0, finished: false, quota: false };
  ai_saveState_(st); ai_log_('single page run started', page);
  return ai_continue_();
}
/** Editor entry: writes only the Pipeline (Hot) insight again, with the new page name. */
function AI_redoPipelinePage() { db_ownerOnly_(); Logger.log(JSON.stringify(ai_redoPage_('queue'))); }

/** Step 0. Reads 16 real scrubbed snippets with each model so you can compare the Bangla quality in Dash_AI_Test. */
function AI_test() {
  db_ownerOnly_();
  var pool = ai_rows_(AI.TAB.POOL, 9);
  if (pool.length < 8) throw new Error('Dash_AI_Pool is empty. Run a dashboard refresh (version 3.4) first.');
  var by = { unk: [], sold: [], short: [] };
  pool.forEach(function (r) { if (by[r[3]]) by[r[3]].push({ id: String(r[0]), day: String(r[1]).slice(0, 10), kind: String(r[3]), grp: String(r[4]), text: String(r[5]) }); });
  var items = by.unk.slice(0, 10).concat(by.sold.slice(0, 3), by.short.slice(0, 3));
  var pl = db_painLoad_(), painIds = {}; pl.defs.forEach(function (p) { painIds[p.id] = 1; });
  var sh = ai_sheet_(AI.TAB.TEST, ['Model', 'Call ID', 'Snippet (scrubbed)', 'Concern (AI)', 'Theme', 'Pain ID', 'Customer words (valid of given)', 'Agent answered', 'Seconds for the batch', 'Tokens for the batch', 'Note'], [150, 80, 520, 260, 160, 70, 260, 80, 80, 80, 200]);
  var last = sh.getLastRow(); if (last > 1) sh.getRange(2, 1, last - 1, 11).clearContent();
  AI_DEADLINE = 0; AI_RTK = {}; AI_BAD = {};
  var out = [], summary = [];
  AI.TEST_MODELS.forEach(function (model) {
    var ok = 0, words = 0, goodW = 0, secs = 0, toks = 0, errs = '';
    for (var b = 0; b < items.length; b += AI.DISC_BATCH) {
      var batch = items.slice(b, b + AI.DISC_BATCH), t0 = Date.now();
      var r = ai_chat_({ model: model, messages: ai_discMessages_(batch, pl.defs, [], batch[0] && batch[0].kind || 'unk', ai_knownLists_(ai_loadSnap_())), effort: 'medium', maxTokens: 2600 });
      var s = Math.round((Date.now() - t0) / 100) / 10;
      if (!r.ok) { errs = r.err; out.push([model, '', '', '', '', '', '', '', s, '', 'FAILED: ' + r.err]); continue; }
      var obj = ai_json_(r.text);
      if (!obj) { out.push([model, '', '', '', '', '', '', '', s, (r.usage || {}).total_tokens || '', 'Answer was not valid JSON']); continue; }
      ok++; secs += s; toks += (r.usage || {}).total_tokens || 0;
      var byId = {}; (obj.items || []).forEach(function (x) { if (x && x.id) byId[String(x.id).toUpperCase()] = x; });
      batch.forEach(function (it, i) {
        var x = byId['S' + (i + 1)] || {}, given = Array.isArray(x.words) ? x.words.length : 0, good = ai_goodWords_(x.words, it.text).length;
        words += given; goodW += good;
        out.push([model, it.id, ai_cell_(it.text), ai_cell_(x.concern || ''), x.theme || '', painIds[String(x.known || '')] ? x.known : '', good + ' of ' + given, x.answered || '', s, (r.usage || {}).total_tokens || '', x.id ? '' : 'missing in answer']);
      });
    }
    summary.push(model + ': valid answers ' + ok + ' of ' + Math.ceil(items.length / AI.DISC_BATCH) + ', copied words that really are in the snippet ' + goodW + ' of ' + words + ', seconds per batch ' + (ok ? Math.round(secs * 10 / ok) / 10 : '-') + ', tokens per batch ' + (ok ? Math.round(toks / ok) : '-') + (errs ? ', error: ' + errs : ''));
  });
  if (out.length) sh.getRange(2, 1, out.length, 11).setValues(out);
  summary.forEach(function (s) { Logger.log(s); ai_log_('AI_test', s); });
  Logger.log('Read the Bangla in the tab ' + AI.TAB.TEST + ' and keep the model whose concerns and words look right to you. JSON mode ' + (ai_caps_().json ? 'works' : 'is not supported (answers are parsed from text)') + '; reasoning_effort ' + (ai_caps_().effort ? 'works' : 'is not supported') + '.');
  return summary;
}

/** Runs the whole AI job now (the same as the daily run). It may continue in a new run a minute later. */
function AI_runNow() {
  db_ownerOnly_();
  var s = ai_start_(true); Logger.log(JSON.stringify(s));
  var r = ai_continue_(); Logger.log(JSON.stringify(r));
  Logger.log('See the tab ' + AI.TAB.LOG + ' and the dashboard pages.');
}
function AI_installTrigger() { db_ownerOnly_(); ai_installTrigger_(); Logger.log('The AI runs every day at ' + AI.RUN_HOUR + ':' + db_pad_(AI.RUN_MINUTE) + ' Dhaka time.'); }
function AI_status() { var st = ai_state_(); Logger.log(st ? JSON.stringify({ day: st.day, gen: st.gen, finished: st.finished, why: st.why, done: Object.keys(st.done).length, of: st.tasks.length, tokens: st.tokens, errors: st.err }) : 'No run yet.'); }

// ---------------------------------------------------------------------------
// WEB API (the page asks with its session token; the key never leaves the server)
// ---------------------------------------------------------------------------

/** The generation text of the stored dashboard snapshot (the same text the page shows after "Updated"). */
function ai_genText_() {
  var sh = db_ss_().getSheetByName(DB.OUT.SNAP);
  return sh && sh.getLastRow() > 1 ? db_dateText_(sh.getRange(2, 3).getValue()) : '';
}

/**
 * Safety net for the daily run. If nobody installed the trigger, or it did not fire, the first dashboard visit
 * after the run time (and every refresh) starts today's run. It does nothing when today's run already started.
 */
function ai_autoCheck_() {
  try {
    if (!ai_hasKey_()) return;
    var props = PropertiesService.getScriptProperties(), hhmm = Number(Utilities.formatDate(new Date(), DB.TZ, 'HHmm')), today = db_today_();
    if (hhmm < AI.RUN_HOUR * 100 + AI.RUN_MINUTE + 10) return;
    var st = ai_state_(); if (st && st.day === today) return;
    if (Date.now() - (Number(props.getProperty('AI_AUTOTRY')) || 0) < 30 * 60000) return;
    var lock = LockService.getScriptLock(); if (!lock.tryLock(300)) return;      // a refresh is running
    lock.releaseLock();
    if (ai_genText_().slice(0, 10) !== today && hhmm < 1300) return;               // wait for today's refresh until 13:00
    props.setProperty('AI_AUTOTRY', String(Date.now()));
    ai_start_(false); ai_scheduleContinue_(); ai_log_('auto start', 'today\'s run had not started, so it was started from a dashboard visit or refresh');
  } catch (e) { }
}
function ai_ensureTrigger_() {
  try {
    var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'aiRunDaily'; });
    if (!has) { ai_installTrigger_(); ai_log_('trigger', 'the daily AI trigger was missing and was installed'); }
  } catch (e) { }
}

/** Trigger entry: every day after the dashboard refresh. If the refresh is not finished yet it waits and tries again (up to 6 times, 20 minutes apart). */
function aiRunDaily() {
  db_ownerOnly_();
  try {
    var props = PropertiesService.getScriptProperties(), today = db_today_(), hh = Number(Utilities.formatDate(new Date(), DB.TZ, 'HH'));
    var lock = LockService.getScriptLock(), refreshing = !lock.tryLock(300); if (!refreshing) lock.releaseLock();
    if ((refreshing || ai_genText_().slice(0, 10) !== today) && hh < 13) {
      var n = Number(props.getProperty('AI_WAITN')) || 0;
      if (n < 6) {
        props.setProperty('AI_WAITN', String(n + 1));
        ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'aiRunRetry') ScriptApp.deleteTrigger(t); });
        ScriptApp.newTrigger('aiRunRetry').timeBased().after(20 * 60000).create();
        ai_log_('daily run', 'today\'s dashboard refresh is not finished, waiting 20 minutes (try ' + (n + 1) + ')');
        return;
      }
    }
    props.deleteProperty('AI_WAITN');
    var s = ai_start_(false); if (s.skipped) { ai_log_('daily run', 'skipped: already done for this data'); return; }
    ai_continue_();
  } catch (e) { ai_log_('daily run failed', e.message); }
}
function aiRunRetry() { aiRunDaily(); }

function getAiInsights(token) {
  db_auth_(token);
  ai_autoCheck_();
  var ins = ai_insRows_(), pages = {};
  Object.keys(ins).forEach(function (p) {
    var r = ins[p], o = {}; try { o = JSON.parse(r.res || '{}'); } catch (e) { }
    pages[p] = { h: o.h || '', ch: o.ch || [], ac: o.ac || [], fi: o.fi || [], fo: o.fo || [], pf: o.pf || [], gen: r.gen, at: r.at, status: r.status, err: r.err, hrs: Math.round(ai_hoursSince_(r.at)) };
  });
  var themes = ai_rows_(AI.TAB.THEMES, 11).slice(0, 15).map(function (r) { return { key: r[0], en: r[1], bn: r[2], total: Number(r[3]) || 0, w0: Number(r[4]) || 0, w1: Number(r[5]) || 0, first: String(r[6]).slice(0, 10), last: String(r[7]).slice(0, 10), known: r[8], words: r[9], flag: r[10] }; });
  var props = ai_rows_(AI.TAB.PROPS, AI_PROP_HEAD.length).filter(function (r) { return String(r[8]) === 'Pending'; }).slice(-25).map(function (r) { return { id: r[0], at: String(r[1]), type: r[2], pain: r[3], title: r[4], words: r[5], n: Number(r[6]) || 0, say: r[7] }; });
  var st = ai_state_(), run = null;
  if (st) run = { day: st.day, finished: !!st.finished, why: st.why || '', done: Object.keys(st.done).length, total: st.tasks.length, quota: !!st.quota, errors: Object.keys(st.err).length, started: st.started, ended: st.ended || '' };
  return { pages: pages, themes: themes, proposals: props, run: run, hasKey: ai_hasKey_(), snapGen: ai_genText_(), now: db_stamp_(), staleHours: AI.STALE_HOURS };
}

/** Start the AI job from the page. At most 3 times a day. It runs in a trigger, so the page does not wait. */
function aiRunNow(token) {
  db_auth_(token);
  var props = PropertiesService.getScriptProperties(), today = db_today_(), m = String(props.getProperty('AI_MANUAL') || '').split(':');
  var n = m[0] === today ? Number(m[1]) || 0 : 0;
  var st0 = ai_state_();
  if (st0 && !st0.finished && Date.now() - (Number(props.getProperty('AI_RUNNING')) || 0) < 335000) throw new Error('The AI job is already running.');
  if (n >= AI.MANUAL_PER_DAY) throw new Error('The AI job was already started ' + n + ' times today. Try again tomorrow.');
  if (!ai_hasKey_()) throw new Error('No Groq key. Add GROQ_API_KEY in the Script properties.');
  props.setProperty('AI_MANUAL', today + ':' + (n + 1));
  ai_start_(true); ai_scheduleContinue_();
  return { ok: true, startsInSeconds: 60 };
}

/** Approve or reject a proposal from the Content plan page. Approved words are used by the rules from the next refresh. */
function aiProposalAction(token, id, action) {
  db_auth_(token);
  if (action !== 'approve' && action !== 'reject') throw new Error('Unknown action.');
  var sh = db_ss_().getSheetByName(AI.TAB.PROPS); if (!sh || sh.getLastRow() < 2) throw new Error('No proposals.');
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, AI_PROP_HEAD.length).getValues(), at = -1;
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(id)) { at = i; break; }
  if (at < 0) throw new Error('Proposal not found.');
  var r = vals[at], row = at + 2;
  if (String(r[8]) !== 'Pending') throw new Error('This proposal was already ' + String(r[8]).toLowerCase() + '.');
  if (action === 'approve') {
    var words = db_painSplit_(String(r[5]).replace(/\s*\|\s*/g, '|'));
    if (String(r[2]) === 'add_words') {
      var ps = db_ss_().getSheetByName(DB.OUT.PAIN); if (!ps) throw new Error('Dash_Pain not found.');
      var pv = ps.getRange(2, 1, Math.max(1, ps.getLastRow() - 1), 5).getValues(), pr = -1;
      for (var j = 0; j < pv.length; j++) if (String(pv[j][0]).trim() === String(r[3]).trim()) { pr = j + 2; break; }
      if (pr < 0) throw new Error('Pain point ' + r[3] + ' no longer exists.');
      var cur = db_painSplit_(pv[pr - 2][4]), have = {}; cur.forEach(function (w) { have[w] = 1; });
      var merged = cur.concat(words.filter(function (w) { return !have[w]; }));
      ps.getRange(pr, 5).setNumberFormat('@').setValue(merged.join(' | '));
    } else {
      db_painSave_([{ title: String(r[4]), words: words.join(' | '), active: 'Yes', issue: 'Found by the AI in call snippets. ' + String(r[7] || '') }]);
      var ps2 = db_ss_().getSheetByName(DB.OUT.PAIN), pv2 = ps2.getRange(2, 1, ps2.getLastRow() - 1, 4).getValues();
      for (var k = 0; k < pv2.length; k++) if (String(pv2[k][3]).trim().toLowerCase() === String(r[4]).trim().toLowerCase()) { ps2.getRange(k + 2, 16).setValue('AI proposal, approved'); break; }
    }
  }
  sh.getRange(row, 9, 1, 2).setValues([[action === 'approve' ? 'Approved' : 'Rejected', db_stamp_()]]);
  return { ok: true, status: action === 'approve' ? 'Approved' : 'Rejected' };
}