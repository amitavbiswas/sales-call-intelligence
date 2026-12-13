/**
 * Dash_5_Mine.gs   (SMI Sales Dashboard, file 5 of 6)
 *
 * TOPIC MINING: the part that finds what customers talk about WITHOUT being told the words first.
 * Plain counting and statistics, no AI and no API. Four jobs:
 *
 *  1 "Words around each need": for every need and every pain point, the phrases that appear within about
 *    100 characters of the matched word, ranked by how much more often they appear there than everywhere
 *    else (lift). This is how the dashboard explains what a need REALLY means in customer words.
 *  2 "Goes with a sale": phrases that appear in more sold shops (before the sale) than in shops that did not
 *    buy. Ranked by a weighted log odds z score, the same family as Fightin Words (Monroe, Colaresi and Quinn 2008).
 *  3 "Rising": phrases heard in more shops in the last N days than before. A new feature, a new offer or a
 *    new worry shows up here first. It is a simple version of burst detection.
 *  4 "By industry": phrases that stand out in one industry compared with all others.
 *
 * A phrase is "covered" when it already matches a need, reason, worry or pain point. Phrases that are NOT
 * covered are the topics the fixed lists miss, and the page offers to add them as new pain points.
 *
 * Limits, said plainly: the transcripts have no speaker labels, so a phrase can be the agent talking. Bangla
 * words are not stemmed, so "বাকি" and "বাকির" count separately. A phrase proves a link, not a cause.
 * Existing customers are left out. Sold shops use only calls on or before the sale day.
 */

var DB_MINE_STOP_TXT = 'আমি আমার আমরা আমাদের আমাকে আপনি আপনার আপনাকে আপনারা তুমি তোমার সে তার তাকে তারা তাদের এই এটা এটি এগুলো এখানে ওই ওটা ওগুলো সেই সেটা সেখানে ওখানে ' +
  'যে যা যেটা যেগুলো যদি তাহলে তবে কিন্তু এবং ও বা আর না নাই নেই হ্যাঁ জি জী ঠিক আছে আছি আছেন আছো আসলে মানে তো কি কী কেন কোন কোনো কত কবে কোথায় কখন কিভাবে কিছু কিছুই ' +
  'হবে হয় হয়ে হচ্ছে হয়েছে হলে হলো হোক হইছে হইসে হইলে হতে হব হবেন হন করে করা করি করেন করতে করব করবেন করছি করছেন করেছি করেছেন করলাম করলে করুন করো কর ' +
  'দিয়ে দিন দেন দিতে দেব দিব দিচ্ছি দিলাম দিলে নিয়ে নিন নেন নিতে নিব নিচ্ছি নিলাম নিলে বলে বলেন বলি বলুন বলছি বলছেন বললাম বললে বলব বলবেন বলতে ' +
  'আপা ভাই ভাইয়া স্যার ম্যাডাম আপু হ্যালো হ্যালো আসসালামু আলাইকুম ওয়ালাইকুম সালাম ধন্যবাদ আচ্ছা ওকে ঠিকাছে অকে ' +
  'একটু একটা একটি একজন দুইটা দুটো তিনটা কিছু সব সবার সবকিছু অনেক খুব আরো আরও এখন তখন তারপর এরপর পরে আগে থেকে পর্যন্ত জন্য সাথে সঙ্গে মধ্যে ভিতরে উপর নিচে দিকে ' +
  'তাই কারণ যেহেতু যখন তখনই এমন এরকম ওরকম মতো মত পারে পারি পারেন পারব পারবেন পারবো পারছি পারছেন চান চাই চাইছেন চাইলে চাচ্ছি যাবে যায় যাই যান যাচ্ছি যাচ্ছে গেছে গিয়ে ' +
  'আছেনা নাকি নাহ হুম হুমম জ্বি ওহ আহ বলছিলাম বলেছিলাম দেখেন দেখি দেখুন দেখে দেখব শুনেন শুনুন শুনছেন বুঝছেন বুঝেছেন বুঝতে বুঝি ' +
  'হিসাবি হিসাবী হিসাবীর হিসাবির হিসাবে হিসাব';
var DB_MINE_STOP = null;

function db_mineStop_() {
  if (!DB_MINE_STOP) { DB_MINE_STOP = {}; DB_MINE_STOP_TXT.split(/\s+/).forEach(function (w) { if (w) DB_MINE_STOP[w] = 1; }); }
  return DB_MINE_STOP;
}

/** Bangla word tokens without stop words, tiny words and numbers. */
function db_mineTok_(text) {
  var stop = db_mineStop_();
  var raw = text.replace(/[^ঀ-৿]+/g, ' ').split(' '), out = [];
  for (var i = 0; i < raw.length; i++) {
    var w = raw[i];
    if (w.length < 2 || stop[w] || /^[০-৯]+$/.test(w)) continue;
    out.push(w);
  }
  return out;
}
function db_mineSeq_(text, keep) {
  var t = db_mineTok_(text), out = [];
  for (var i = 0; i < t.length; i++) if (keep[t[i]]) out.push(t[i]);
  return out;
}

/** log odds ratio with add one smoothing, divided by its standard error (about a z score) */
function db_mineZ_(y1, n1, y2, n2) {
  var p1 = (y1 + 1) / (n1 + 2), p2 = (y2 + 1) / (n2 + 2);
  var d = Math.log(p1 / (1 - p1)) - Math.log(p2 / (1 - p2));
  var se = Math.sqrt(1 / (y1 + 1) + 1 / Math.max(1, n1 - y1 + 1) + 1 / (y2 + 1) + 1 / Math.max(1, n2 - y2 + 1));
  return d / se;
}

/** drops a phrase that sits inside a higher ranked phrase (or contains one) */
function db_mineDedupe_(items, limit) {
  var out = [];
  // equal scores: the longer phrase first, so a three word phrase wins over its own words
  items = items.slice().sort(function (a, b) { return (b[3] - a[3]) || (b[0].split(' ').length - a[0].split(' ').length); });
  for (var i = 0; i < items.length && out.length < limit; i++) {
    var ph = ' ' + items[i][0] + ' ', drop = false;
    for (var j = 0; j < out.length; j++) {
      var o = ' ' + out[j][0] + ' ';
      if (o.indexOf(ph) >= 0 || ph.indexOf(o) >= 0) { drop = true; break; }
    }
    if (!drop) out.push(items[i]);
  }
  return out;
}

function db_blobPut_(name, obj) {
  var b64 = db_pack_(obj);
  var sh = db_ensureSheet_(name, ['Part', 'Data (do not edit)', 'Saved'], [60, 400, 140]);
  db_writeChunks_(sh, b64, DB.CELL_CHARS);
  sh.getRange(2, 3).setValue(db_stamp_());
}
function db_blobGet_(name) {
  var sh = db_ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return null;
  var vals = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues(), s = '';
  for (var i = 0; i < vals.length; i++) s += vals[i][0];
  return s ? JSON.parse(db_unpack_(s)) : null;
}

function db_mineFallback_(why) {
  var prev = null;
  try { prev = db_blobGet_(DB.OUT.MINE); } catch (e) { }
  if (prev) { prev.stale = why; return prev; }
  return { stale: why, empty: true, n: {} };
}

/** Called by the build. Keeps the refresh inside its time limit: if mining cannot finish, the last result is kept. */
function db_mineRun_(shops, cfg, maxDay, indList, t0, step) {
  if (!cfg.mineOn) { step('Topic mining is switched off (MINE_ENABLED in Dash_Config)'); return db_mineFallback_('switched off in Dash_Config'); }
  var left = DB.TIME_BUDGET_MS - (Date.now() - t0);
  if (left < 70000) { step('Topic mining skipped: not enough time left in this refresh. Last result kept.'); return db_mineFallback_('skipped, this refresh was short of time'); }
  var budget = Math.min(cfg.mineBudget, left - 45000), res = null;
  try { res = db_mine_(shops, cfg, maxDay, indList, budget); } catch (e) { step('Topic mining failed: ' + e.message); return db_mineFallback_('failed: ' + e.message); }
  if (res.aborted) { step('Topic mining stopped after ' + Math.round(budget / 1000) + ' s. Last result kept. Raise MINE_BUDGET_SEC or lower MINE_MIN_SHOPS effects by switching it off.'); return db_mineFallback_('needed more than ' + Math.round(budget / 1000) + ' seconds'); }
  try { db_blobPut_(DB.OUT.MINE, res.mine); } catch (e2) { step('Mining result not saved: ' + e2.message); }
  step('Topic mining done: ' + res.mine.n.vocab + ' phrases checked in ' + res.mine.n.shops + ' shops, ' + res.mine.swc.length + ' go with a sale, ' + res.mine.rise.length + ' rising, ' + res.mine.fresh.length + ' new');
  return res.mine;
}

function db_mine_(shops, cfg, maxDay, indList, budget) {
  var tStart = Date.now();
  function over() { return Date.now() - tStart > budget; }
  var minS = cfg.mineMin, recentDays = cfg.mineRecent, aborted = false;

  // shops to study
  var list = [];
  shops.forEach(function (s) { if (!s.pv && s._ctx && s._ctx.pre && s._ctx.pre.length) list.push(s); });
  var bucketCache = {};
  function bucketOf(day) {
    var b = bucketCache[day];
    if (b === undefined) { b = (maxDay && day && db_diff_(maxDay, day) < recentDays) ? 1 : 2; bucketCache[day] = b; }
    return b;
  }
  function callText(x) { var tx = x.c.tx; if (!tx || tx.length < 60) return ''; return tx.length > DB.MAX_MINE_CHARS ? tx.slice(0, DB.MAX_MINE_CHARS) : tx; }

  // group sizes
  var nTot = 0, nS = 0, nRecent = 0, nPrior = 0, indCount = {};
  list.forEach(function (s) {
    var hasText = false, rec = false, pri = false;
    s._ctx.pre.forEach(function (x) { if (callText(x)) { hasText = true; if (bucketOf(x.c.day) === 1) rec = true; else pri = true; } });
    s._hasText = hasText; s._rec = rec; s._pri = pri;
    if (!hasText) return;
    nTot++; if (s.g === 'S') nS++; if (rec) nRecent++; if (pri) nPrior++;
    indCount[s.ind] = (indCount[s.ind] || 0) + 1;
  });
  var nN = nTot - nS;
  var topInds = Object.keys(indCount).map(Number).filter(function (i) { return indCount[i] >= 25 && indList[i] !== 'Unknown'; }).sort(function (a, b) { return indCount[b] - indCount[a]; }).slice(0, 8);
  var indSlot = {}; topInds.forEach(function (i, k) { indSlot[i] = k; });
  if (nTot < 30) {
    return { aborted: false, mine: { gen: maxDay, minShops: minS, recentDays: recentDays, n: { shops: nTot, sold: nS, vocab: 0, secs: 0 }, ctxNeed: {}, ctxPain: {}, swc: [], rise: [], ind: {}, indN: {}, fresh: [], q: {}, note: 'Too few shops with call text to study (' + nTot + ').' } };
  }

  // pass 0: how many shops use each word
  var uni = {};
  list.forEach(function (s) {
    if (!s._hasText || aborted) return;
    if (over()) { aborted = true; return; }
    var seen = {};
    s._ctx.pre.forEach(function (x) { var tx = callText(x); if (!tx) return; var tk = db_mineTok_(tx); for (var i = 0; i < tk.length; i++) seen[tk[i]] = 1; });
    for (var w in seen) uni[w] = (uni[w] || 0) + 1;
  });
  if (aborted) return { aborted: true };
  var keep = {}, nKeep = 0;
  for (var w0 in uni) if (uni[w0] >= minS) { keep[w0] = 1; nKeep++; }

  // pass 1: shops per phrase (1 to 3 words), split by group, period and industry
  var K = topInds.length, df = {}, keys = 0, MAXK = 600000;
  list.forEach(function (s) {
    if (!s._hasText || aborted) return;
    if (over()) { aborted = true; return; }
    var seen = {};
    s._ctx.pre.forEach(function (x) {
      var tx = callText(x); if (!tx) return;
      var b = bucketOf(x.c.day), seq = db_mineSeq_(tx, keep), n = seq.length;
      for (var i = 0; i < n; i++) {
        var w1 = seq[i];
        if (w1.length >= 3) seen[w1] = (seen[w1] || 0) | b;
        if (i + 1 < n) {
          var g2 = w1 + ' ' + seq[i + 1]; seen[g2] = (seen[g2] || 0) | b;
          if (i + 2 < n) { var g3 = g2 + ' ' + seq[i + 2]; seen[g3] = (seen[g3] || 0) | b; }
        }
      }
    });
    var gi = s.g === 'S' ? 1 : (s.g === 'P' ? 2 : 3), sl = indSlot[s.ind];
    for (var g in seen) {
      var r = df[g];
      if (!r) { if (keys >= MAXK) continue; r = df[g] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; keys++; }
      var bits = seen[g]; r[0]++; r[gi]++; if (bits & 1) r[4]++; if (bits & 2) r[5]++;
      if (sl !== undefined) r[6 + sl]++;
    }
  });
  if (aborted) return { aborted: true };

  // which existing rule already covers a phrase
  var cover = [];
  DB_PROBLEMS.forEach(function (r) { cover.push(['Need: ' + r.l, r.re]); });
  DB_DRIVERS.forEach(function (r) { cover.push(['Reason to buy: ' + r.l, r.re]); });
  DB_OBJECTIONS.forEach(function (r) { cover.push(['Worry: ' + r.l, r.re]); });
  (cfg.pain || []).forEach(function (r) { cover.push(['Pain point: ' + r.l, r.re]); });
  function cov(ph) { for (var i = 0; i < cover.length; i++) if (cover[i][1].test(ph)) return cover[i][0]; return ''; }
  function r1(x) { return Math.round(x * 10) / 10; }

  // 2 goes with a sale
  var swc = [];
  for (var g in df) {
    var r = df[g];
    if (r[0] < minS || r[1] < Math.max(3, Math.ceil(minS * 0.6))) continue;
    var y2 = r[2] + r[3], z = db_mineZ_(r[1], nS, y2, nN);
    if (z < 2 || (r[1] / nS) < 1.3 * (y2 / Math.max(1, nN))) continue;
    swc.push([g, r[1], y2, z]);
  }
  swc.sort(function (a, b) { return b[3] - a[3]; });
  swc = db_mineDedupe_(swc.slice(0, 150), 40).map(function (x) { return [x[0], x[1], x[2], r1(x[3]), cov(x[0])]; });

  // 3 rising
  var rise = [];
  if (nRecent >= 15 && nPrior >= 15) {
    var minR = Math.max(3, minS - 1);
    for (var g2 in df) {
      var q = df[g2];
      if (q[4] < minR) continue;
      var zr = db_mineZ_(q[4], nRecent, q[5], nPrior);
      if (zr < 2 || (q[4] / nRecent) < 1.5 * ((q[5] + 0.5) / nPrior)) continue;
      rise.push([g2, q[4], q[5], zr]);
    }
    rise.sort(function (a, b) { return b[3] - a[3]; });
    rise = db_mineDedupe_(rise.slice(0, 150), 40).map(function (x) { return [x[0], x[1], x[2], r1(x[3]), cov(x[0])]; });
  }

  // 4 by industry
  var indOut = {}, indN = {};
  topInds.forEach(function (ix, k) {
    var n1 = indCount[ix], n2 = nTot - n1, arr = [];
    indN[ix] = n1;
    for (var g3 in df) {
      var d = df[g3], y1 = d[6 + k];
      if (y1 < Math.max(4, minS - 1)) continue;
      var yy = d[0] - y1, zi = db_mineZ_(y1, n1, yy, n2);
      if (zi < 2.5 || (y1 / n1) < 1.5 * (yy / Math.max(1, n2))) continue;
      arr.push([g3, y1, yy, zi]);
    }
    arr.sort(function (a, b) { return b[3] - a[3]; });
    indOut[ix] = db_mineDedupe_(arr.slice(0, 60), 10).map(function (x) { return [x[0], x[1], x[2], r1(x[3]), cov(x[0])]; });
  });

  // new phrases against the saved vocabulary
  var old = null;
  try { old = db_blobGet_(DB.OUT.VOCAB); } catch (e) { old = null; }
  var vocab = {}, base = old && old.base ? old.base : maxDay;
  var ranked = [];
  for (var g4 in df) if (df[g4][0] >= 3) ranked.push([g4, df[g4][0]]);
  ranked.sort(function (a, b) { return b[1] - a[1]; });
  ranked.slice(0, 5000).forEach(function (x) { vocab[x[0]] = (old && old.v && old.v[x[0]]) || maxDay; });
  if (old && old.v) { var kept = Object.keys(vocab).length; for (var o in old.v) { if (!(o in vocab) && kept < 7000) { vocab[o] = old.v[o]; kept++; } } }
  var fresh = [];
  if (old) {
    for (var g5 in df) {
      var f = df[g5];
      if (f[0] < minS || !(g5 in vocab)) continue;
      var first = vocab[g5];
      if (first > base && db_diff_(maxDay, first) < recentDays) fresh.push([g5, f[0], first, f[0]]);
    }
    fresh.sort(function (a, b) { return b[3] - a[3]; });
    fresh = db_mineDedupe_(fresh.slice(0, 100), 20).map(function (x) { return [x[0], x[1], x[2], 0, cov(x[0])]; });
  }

  // 1 words around each need and pain point
  var ctxN = {}, ctxP = {}, ruleN = {}, ruleP = {};
  function collect(rule, k, seen, tx) {
    var set = seen[k] || (seen[k] = {}), m, guard = 0;
    rule.g.lastIndex = 0;
    while ((m = rule.g.exec(tx)) && guard++ < 3) {
      var seg = tx.slice(Math.max(0, m.index - 100), Math.min(tx.length, m.index + m[0].length + 100)), seq = db_mineSeq_(seg, keep), n = seq.length;
      for (var i = 0; i < n; i++) {
        var w1 = seq[i];
        if (w1.length >= 3) set[w1] = 1;
        if (i + 1 < n) { var a2 = w1 + ' ' + seq[i + 1]; set[a2] = 1; if (i + 2 < n) set[a2 + ' ' + seq[i + 2]] = 1; }
      }
      if (m[0] === '') rule.g.lastIndex++;
    }
    rule.g.lastIndex = 0;
  }
  function merge(target, rt, seen, isSold) {
    for (var k in seen) {
      var t = target[k] || (target[k] = {}), rc = rt[k] || (rt[k] = [0, 0]);
      rc[0]++; if (isSold) rc[1]++;
      for (var ph in seen[k]) { var c = t[ph] || (t[ph] = [0, 0]); c[0]++; if (isSold) c[1]++; }
    }
  }
  list.forEach(function (s) {
    if (!s._hasText || aborted) return;
    if (over()) { aborted = true; return; }
    var sn = {}, sp = {};
    s._ctx.pre.forEach(function (x) {
      var pbk = Object.keys(x.pb), pnk = Object.keys(x.pn);
      if (!pbk.length && !pnk.length) return;
      var tx = callText(x); if (!tx) return;
      pbk.forEach(function (k) { collect(DB_PROBLEMS[k], k, sn, tx); });
      pnk.forEach(function (k) { if (cfg.pain[k]) collect(cfg.pain[k], k, sp, tx); });
    });
    merge(ctxN, ruleN, sn, s.g === 'S'); merge(ctxP, ruleP, sp, s.g === 'S');
  });
  if (aborted) return { aborted: true };
  function pickCtx(ctx, rt, rules) {
    var out = {};
    Object.keys(ctx).forEach(function (k) {
      var nr = rt[k][0], arr = [], minC = Math.max(3, minS - 2);
      if (nr < 4) return;
      for (var ph in ctx[k]) {
        var c = ctx[k][ph];
        if (c[0] < minC) continue;
        var d = df[ph]; if (!d || d[0] < c[0]) continue;
        var lift = (c[0] / nr) / (d[0] / nTot);
        if (lift < 1.8) continue;
        if (rules[k] && rules[k].re.test(ph)) continue;
        arr.push([ph, c[0], c[1], c[0] * Math.log(lift + 1)]);
      }
      arr.sort(function (a, b) { return b[3] - a[3]; });
      var top = db_mineDedupe_(arr.slice(0, 60), 12).map(function (x) { return [x[0], x[1], x[2]]; });
      if (top.length) out[k] = top;
    });
    return out;
  }
  var ctxNeed = pickCtx(ctxN, ruleN, DB_PROBLEMS), ctxPain = pickCtx(ctxP, ruleP, cfg.pain || []);

  // pass 2: one real quote for each phrase shown (sold shops first)
  var want = {}, remaining = 0;
  function wantAll(arr) { arr.forEach(function (x) { if (!(x[0] in want)) { want[x[0]] = null; remaining++; } }); }
  wantAll(swc); wantAll(rise); wantAll(fresh);
  Object.keys(indOut).forEach(function (k) { wantAll(indOut[k]); });
  Object.keys(ctxNeed).forEach(function (k) { wantAll(ctxNeed[k]); });
  Object.keys(ctxPain).forEach(function (k) { wantAll(ctxPain[k]); });
  var order = list.filter(function (s) { return s._hasText && s.g === 'S'; }).concat(list.filter(function (s) { return s._hasText && s.g !== 'S'; }));
  for (var oi = 0; oi < order.length && remaining > 0; oi++) {
    if (over()) break;
    var sh = order[oi], calls = sh._ctx.pre;
    for (var ci = 0; ci < calls.length && remaining > 0; ci++) {
      var tx = callText(calls[ci]); if (!tx) continue;
      var seq = db_mineSeq_(tx, keep), n = seq.length;
      for (var i = 0; i < n; i++) {
        var cands = [seq[i]];
        if (i + 1 < n) { cands.push(seq[i] + ' ' + seq[i + 1]); if (i + 2 < n) cands.push(seq[i] + ' ' + seq[i + 1] + ' ' + seq[i + 2]); }
        for (var cj = 0; cj < cands.length; cj++) {
          var cg = cands[cj];
          if (cg in want && want[cg] === null) {
            var first = cg.split(' ')[0], at = tx.indexOf(first);
            if (at < 0) continue;
            want[cg] = [sh.i, calls[ci].c.id, calls[ci].c.day, db_snipAt_(tx, at, first.length, 50, 110)];
            remaining--;
          }
        }
      }
    }
  }
  var quotes = {};
  Object.keys(want).forEach(function (g) { if (want[g]) quotes[g] = want[g]; });

  // save the vocabulary for the next run
  try { db_blobPut_(DB.OUT.VOCAB, { base: base, gen: maxDay, v: vocab }); } catch (ve) { }

  list.forEach(function (s) { delete s._hasText; delete s._rec; delete s._pri; });
  return {
    aborted: false,
    mine: {
      gen: maxDay, minShops: minS, recentDays: recentDays,
      n: { shops: nTot, sold: nS, notSold: nN, recent: nRecent, prior: nPrior, vocab: keys, words: nKeep, secs: Math.round((Date.now() - tStart) / 100) / 10 },
      ctxNeed: ctxNeed, ctxPain: ctxPain, swc: swc, rise: rise, ind: indOut, indN: indN, fresh: fresh, q: quotes,
      freshNote: old ? '' : 'First run. The phrase list is saved as the baseline, so new phrases show from the next refresh.'
    }
  };
}