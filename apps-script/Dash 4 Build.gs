/**
 * Dash_4_Build.gs   (SMI Sales Dashboard, file 3 of 5)
 *
 * The build: classify shops, tag every call, aggregate per shop and per agent, collect proof
 * (verbatim quotes with shop id and call id), measure data quality, and return one snapshot object.
 */

var DB_SENT = ['positive', 'neutral', 'negative'];

// ---------------------------------------------------------------------------
// WHO IS SOLD, PIPELINE OR OTHER
// ---------------------------------------------------------------------------

function db_classify_(sales, pipe) {
  var info = {}, ids = {};
  Object.keys(sales).forEach(function (s) { ids[s] = 1; });
  Object.keys(pipe).forEach(function (s) { ids[s] = 1; });
  Object.keys(ids).forEach(function (sid) {
    var sl = sales[sid] || [], pp = pipe[sid] || [];
    var o = { g: 'P', saleDay: '', amt: 0, proj: 0, projDay: '', projAgent: '', pstat: '', np: pp.length, prev: 0, sales: sl, pipe: pp, saleAgent: '' };
    pp.forEach(function (p) {
      if (p.proj > o.proj) o.proj = p.proj;
      if (!o.projDay || (p.day && p.day < o.projDay)) { o.projDay = p.day; o.projAgent = p.agent || o.projAgent; }
    });
    var soldFromPipe = false, prevOnly = false;
    pp.forEach(function (p) {
      if (/^sold/i.test(p.status)) {
        if (p.gap != null && p.gap < 0) prevOnly = true;
        else { soldFromPipe = true; o.pstat = p.status; if (p.lastSale && (!o.saleDay || p.lastSale < o.saleDay)) o.saleDay = p.lastSale; o.amt = Math.max(o.amt, p.sameAmt || p.tot || 0); }
      } else if (!o.pstat) o.pstat = p.status;
    });
    if (sl.length) {
      o.g = 'S'; o.amt = 0; o.saleDay = '';
      sl.forEach(function (x) { o.amt += x.amt; if (x.day && (!o.saleDay || x.day < o.saleDay)) { o.saleDay = x.day; o.saleAgent = x.email || x.name; } });
    } else if (soldFromPipe) { o.g = 'S'; }
    else if (prevOnly) { o.prev = 1; o.pstat = o.pstat || 'Bought before projection'; }
    info[sid] = o;
  });
  return info;
}

// ---------------------------------------------------------------------------
// COLLECTING PROOF
// ---------------------------------------------------------------------------

function db_cand_(store, type, code, grp, cand) {
  var t = store[type] || (store[type] = {});
  var c = t[code] || (t[code] = { S: [], P: [] });
  var arr = c[grp === 'S' ? 'S' : 'P'];
  arr.push(cand);
  if (arr.length > 40) { arr.sort(function (x, y) { return y.n - x.n || y.a.c.dur - x.a.c.dur; }); arr.length = 12; }
}

function db_materialize_(store, ag, cfg) {
  var rules = { pain: cfg.pain || [], drv: DB_DRIVERS, prb: DB_PROBLEMS, obj: DB_OBJECTIONS, bh: DB_BEHAVIORS, saved: DB_OBJECTIONS };
  var out = {};
  Object.keys(store).forEach(function (type) {
    out[type] = {};
    Object.keys(store[type]).forEach(function (code) {
      var o = { S: [], P: [] };
      ['S', 'P'].forEach(function (g) {
        var arr = store[type][code][g].slice().sort(function (x, y) { return y.n - x.n || y.a.c.dur - x.a.c.dur; }).slice(0, 6);
        arr.forEach(function (cd) {
          var a = cd.a, c = a.c, q = '', r = '';
          if (type === 'mis') q = db_mistakeEv_(a, Number(code), cfg);
          else {
            var rule = rules[type][code];
            if (type === 'bh' && rules.bh[code].c === 'INTRO_COMPANY') q = db_firstWords_(c.tx, 140);
            else q = db_ruleQuote_(rule, c.tx, 50, 80);
            if (type === 'saved') r = db_ruleQuote_(DB_BEHAVIORS[db_bIdx_('OBJECTION_HANDLING')], c.tx, 40, 90);
          }
          o[g].push([c.shop, c.id, c.day, a.ag, q, c.dur, r]);
        });
      });
      out[type][code] = o;
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// THE BUILD
// ---------------------------------------------------------------------------

function db_build_(log) {
  var t0 = Date.now();
  var cfg = db_config_();
  cfg.pain = []; cfg.painDefs = [];
  function step(msg) { log.push([db_stamp_(), msg, Math.round((Date.now() - t0) / 100) / 10 + 's']); }
  var stats = {};
  try {
    var seeded = db_painSeed_(), pl = db_painLoad_();
    cfg.pain = pl.rules; cfg.painDefs = pl.defs;
    step('Pain point library: ' + pl.defs.length + ' active' + (seeded.added ? ', ' + seeded.added + ' built in rows added' : ''));
  } catch (pe) { step('Pain point library not loaded: ' + pe.message); }

  var allCalls = db_readCalls_(stats);
  step('Read ' + allCalls.length + ' unique calls (' + stats.dupes + ' duplicates removed)');
  var sales = db_readSales_(), pipe = db_readPipeline_(), chat = db_readChat_(), logs = db_readLogs_(), chatFiles = db_readChatFiles_();
  var info = db_classify_(sales, pipe);
  step('Read sales ' + Object.keys(sales).length + ' shops, pipeline ' + Object.keys(pipe).length + ' shops, chat ' + Object.keys(chat).length + ' shops');

  // the window ends at the newest call date
  var maxDay = '';
  allCalls.forEach(function (c) { if (c.day > maxDay) maxDay = c.day; });
  if (!maxDay) maxDay = db_today_();
  var minDay = db_addDays_(maxDay, -(cfg.windowDays - 1));
  var histMin = db_addDays_(maxDay, -(cfg.historyDays - 1));
  var days = [], dayIdx = {};
  for (var d = 0; d < cfg.windowDays; d++) { var dd = db_addDays_(minDay, d); days.push(dd); dayIdx[dd] = d; }

  // keep recent calls, and the full history of every sold shop (the journey that led to the sale)
  var calls = allCalls.filter(function (c) { return c.day <= maxDay && (c.day >= histMin || (info[c.shop] && info[c.shop].g === 'S')); });
  stats.droppedHistory = allCalls.length - calls.length;
  var ag = db_buildAgents_(calls, sales, pipe, stats);

  // tag every call
  var A = [];
  for (var i = 0; i < calls.length; i++) {
    var c = calls[i], a = db_analyzeCall_(c, cfg);
    a.c = c; a.ag = ag.ensure(c.agent); a.inWin = c.day in dayIdx;
    a.ms = db_mistakes_(c, a, cfg);
    A.push(a);
  }
  step('Tagged ' + A.length + ' calls');

  var shopCalls = {};
  A.forEach(function (a) { (shopCalls[a.c.shop] = shopCalls[a.c.shop] || []).push(a); });
  var slowIdx = db_mIdx_('M_SLOW_FOLLOW_UP');
  Object.keys(shopCalls).forEach(function (s) {
    var arr = shopCalls[s];
    arr.sort(function (x, y) { return x.c.day < y.c.day ? -1 : x.c.day > y.c.day ? 1 : (Number(x.c.id) - Number(y.c.id)); });
    for (var k = 1; k < arr.length; k++) {
      var gap = db_diff_(arr[k].c.day, arr[k - 1].c.day);
      if (gap >= 4 && arr[k].inWin && arr[k].el) { arr[k].ms.push(slowIdx); arr[k].slow = { days: gap, prevId: arr[k - 1].c.id, prevDay: arr[k - 1].c.day }; }
    }
  });

  var shopIds = {};
  Object.keys(shopCalls).forEach(function (s) { shopIds[s] = 1; });
  Object.keys(info).forEach(function (s) { shopIds[s] = 1; });
  var ids = Object.keys(shopIds);

  var dict = {
    drv: DB_DRIVERS.map(function (r) { return [r.c, r.l, r.d, r.t]; }),
    prb: DB_PROBLEMS.map(function (r) { return [r.c, r.l, r.d]; }),
    obj: DB_OBJECTIONS.map(function (r) { return [r.c, r.l, r.d, r.t]; }),
    beh: DB_BEHAVIORS.map(function (r) { return [r.c, r.l, r.d, r.t]; }),
    mis: DB_MISTAKES.map(function (r) { return [r.c, r.l, r.d, r.t]; }),
    top: DB_TOPICS.map(function (r) { return r[0]; }),
    hook: DB_HOOKS.map(function (r) { return [r[0], r[1]]; }),
    flow: DB_FLOW.map(function (r) { return r[0]; }),
    chat: DB_CHAT.map(function (r) { return r[0]; }),
    sent: DB_SENT,
    tech: db_handDict_().tech, okind: db_handDict_().okind,
    keyBeh: DB_KEY_BEHAVIORS.map(db_bIdx_),
    rx: {
      drv: DB_DRIVERS.map(function (r) { return r.re.source; }), prb: DB_PROBLEMS.map(function (r) { return r.re.source; }),
      obj: DB_OBJECTIONS.map(function (r) { return r.re.source; }), beh: DB_BEHAVIORS.map(function (r) { return r.re.source; }),
      pain: (cfg.pain || []).map(function (r) { return r.re.source; }),
      tech: db_handDict_().rxTech
    }
  };

  var indexOfInd = {}, indList = [];
  function indIdx(name) { var n = name || 'Unknown'; if (!(n in indexOfInd)) { indexOfInd[n] = indList.length; indList.push(n); } return indexOfInd[n]; }
  indIdx('Unknown');

  var shops = [], hookSold = {}, hookShort = {}, soldCalls = 0, shortCalls = 0, shortList = [];
  var proofStore = {}, handStore = {}, posHist = {}, posSum = {}, posN = {}, tagShops = {};
  var agentCalls = {}, adMap = {}, mixMap = {};
  var kbList = dict.keyBeh, nM = DB_MISTAKES.length, KB = kbList.length;
  var health = { soldNoCalls: 0, soldNoPre: 0, pipeNoCalls: 0, soldNoReason: 0, indSheet: 0, indGuess: 0, indUnknown: 0, soldWithChat: 0 };

  for (var si = 0; si < ids.length; si++) {
    var sid = ids[si], arr = shopCalls[sid] || [], inf = info[sid] || null, ch = chat[sid] || [];
    var g = inf ? inf.g : 'O';
    var saleDay = inf ? inf.saleDay : '';
    var pre = arr, fallback = false;
    if (g === 'S' && saleDay) {
      pre = arr.filter(function (x) { return x.c.day <= saleDay; });
      if (!pre.length) { pre = arr; fallback = arr.length > 0; }
    }
    if (g === 'S' && !arr.length) health.soldNoCalls++;
    if (g === 'S' && arr.length && fallback) health.soldNoPre++;
    if (g === 'P' && inf && !arr.length) health.pipeNoCalls++;

    // customer facts
    var name = '', phone = '', indCount = {};
    arr.forEach(function (x) { if (!name && x.c.name) name = x.c.name; if (!phone && x.c.phone) phone = x.c.phone; if (x.c.ind) db_add_(indCount, db_prettyIndustry_(x.c.ind), 1); });
    var indName = '', indSrc = '';
    var topInd = Object.keys(indCount).sort(function (p, q) { return indCount[q] - indCount[p]; })[0];
    if (topInd) { indName = topInd; indSrc = 'sheet'; health.indSheet++; }
    else {
      indName = db_guessIndustry_(name, pre.map(function (x) { return x.c.tx; }));
      if (indName) { indSrc = 'inferred'; health.indGuess++; } else { indName = 'Unknown'; health.indUnknown++; }
    }

    // primary agent
    var agentKey = '';
    if (inf && inf.sales.length && inf.sales[0].email) agentKey = inf.sales[0].email;
    else if (inf && inf.projAgent) agentKey = ag.resolveName(inf.projAgent);
    if (!agentKey && arr.length) { var cnt = {}; arr.forEach(function (x) { db_add_(cnt, x.ag, 1); }); var best = db_top_(cnt, 1)[0]; agentKey = ag.list[best] ? ag.list[best].k : ''; }
    var agentIx = agentKey ? ag.ensure(agentKey) : -1;

    // evidence from the calls before the sale (all calls for unsold shops)
    var drCalls = {}, prCalls = {}, pnCalls = {}, pnBest = {}, obCalls = {}, bhCalls = {}, tpHits = {}, msCount = {}, flSet = {}, drBest = {}, prBest = {}, obBest = {}, bhBest = {}, msBest = {};
    var talk = 0, preTalk = 0, ec = 0, scSum = 0, scN = 0, sentCnt = {}, ktCnt = {}, wa = 0, inb = 0;
    arr.forEach(function (x) { talk += x.c.dur; if (x.c.chan.indexOf('whatsapp') >= 0) wa = 1; if (x.c.type === 'inbound') inb++; });
    pre.forEach(function (x) {
      preTalk += x.c.dur;
      if (x.el) { ec++; if (x.c.script >= 0) { scSum += x.c.script; scN++; } }
      var sIx = DB_SENT.indexOf(x.c.sent); if (sIx >= 0) db_add_(sentCnt, sIx, 1);
      if (x.c.kt) x.c.kt.split(',').forEach(function (t) { t = t.trim(); if (t) db_add_(ktCnt, t, 1); });
      Object.keys(x.dr).forEach(function (k) { db_add_(drCalls, k, 1); if (!drBest[k] || x.dr[k] > drBest[k].n) drBest[k] = { a: x, n: x.dr[k] }; });
      Object.keys(x.pb).forEach(function (k) { db_add_(prCalls, k, 1); if (!prBest[k] || x.pb[k] > prBest[k].n) prBest[k] = { a: x, n: x.pb[k] }; });
      Object.keys(x.pn).forEach(function (k) { db_add_(pnCalls, k, 1); if (!pnBest[k] || x.c.dur > pnBest[k].a.c.dur) pnBest[k] = { a: x, n: 1 }; });
      Object.keys(x.ob).forEach(function (k) { db_add_(obCalls, k, 1); if (!obBest[k] || x.ob[k] > obBest[k].n) obBest[k] = { a: x, n: x.ob[k] }; });
      Object.keys(x.bh).forEach(function (k) { db_add_(bhCalls, k, 1); if (!bhBest[k] || x.bh[k] > bhBest[k].n) bhBest[k] = { a: x, n: x.bh[k] }; });
      Object.keys(x.tp).forEach(function (k) { db_add_(tpHits, k, x.tp[k]); });
      x.ms.forEach(function (m) { db_add_(msCount, m, 1); if (!msBest[m] || x.c.dur > msBest[m].a.c.dur) msBest[m] = { a: x, n: 1 }; });
      x.fl.forEach(function (f) { flSet[f] = 1; });
      if (g === 'S' && x.inWin !== undefined) {
        Object.keys(x.bp).forEach(function (k) {
          var pos = x.bp[k], b = Math.min(3, Math.floor(pos * 4));
          (posHist[k] = posHist[k] || [0, 0, 0, 0])[b]++; posSum[k] = (posSum[k] || 0) + pos; posN[k] = (posN[k] || 0) + 1;
        });
      }
    });

    // proof candidates for the evidence pages
    var grp = g === 'S' ? 'S' : 'P';
    if (g !== 'O') {
      Object.keys(drBest).forEach(function (k) { db_cand_(proofStore, 'drv', k, grp, drBest[k]); });
      Object.keys(prBest).forEach(function (k) { db_cand_(proofStore, 'prb', k, grp, prBest[k]); });
      Object.keys(pnBest).forEach(function (k) { db_cand_(proofStore, 'pain', k, grp, pnBest[k]); });
      Object.keys(obBest).forEach(function (k) {
        db_cand_(proofStore, 'obj', k, grp, obBest[k]);
        if (g === 'S' && db_bIdx_('OBJECTION_HANDLING') in obBest[k].a.bh) db_cand_(proofStore, 'saved', k, 'S', obBest[k]);
      });
      Object.keys(bhBest).forEach(function (k) { db_cand_(proofStore, 'bh', k, grp, bhBest[k]); });
      Object.keys(msBest).forEach(function (k) { db_cand_(proofStore, 'mis', k, grp, msBest[k]); });
    }

    // how each worry was answered: summary per worry, and the best worked examples
    var hs = db_handShop_(pre);
    if (g !== 'O' && !(inf && inf.prev)) {
      Object.keys(hs.hd).forEach(function (k) {
        if (db_hIsBlocker_(k)) return;
        var h = hs.hd[k], pick = function (bo, type, grp2) {
          if (!bo) return;
          var o = bo.o, x = bo.a, q = db_handQuote_(x.c.tx, o);
          var score = o.l * 10 + db_bitCount_(o.m) * 3 + (o.adv ? 2 : 0) + Math.min(x.c.dur, 300) / 100;
          db_handCand_(handStore, type, k, grp2, score, [x.c.shop, x.c.id, x.c.day, x.ag, q.c, x.c.dur, q.r, o.m, o.l, o.adv]);
        };
        if (g === 'S') { if (h.best >= 1) pick(h.bestOcc, 'hand', 'S'); }
        else if (h.best === 2) pick(h.bestOcc, 'hand', 'P');
        else if (h.best === 0) pick(h.dropOcc || h.bestOcc, 'drop', 'P');
      });
    }

    // chat evidence
    var chatTags = {};
    ch.forEach(function (e) { DB_CHAT.forEach(function (r, ci) { if (r[1].test(e.tx)) chatTags[ci] = (chatTags[ci] || 0) + 1; }); });
    if (g === 'S' && ch.length) health.soldWithChat++;

    var sentIx = -1; Object.keys(sentCnt).forEach(function (k) { if (sentIx < 0 || sentCnt[k] > sentCnt[sentIx]) sentIx = Number(k); });
    var fd = arr.length ? arr[0].c.day : '', ld = arr.length ? arr[arr.length - 1].c.day : '';
    var driverList = db_top_(drCalls, 99), problemList = db_top_(prCalls, 99), objList = db_top_(obCalls, 99);
    var behList = db_sortedKeys_(bhCalls, false), topList = db_top_(tpHits, 5), misList = db_top_(msCount, 99), flowList = db_sortedKeys_(flSet, false);
    if (g === 'S' && arr.length && !driverList.length) health.soldNoReason++;
    Object.keys(ktCnt).forEach(function (t) { tagShops[t] = tagShops[t] || { n: 0 }; tagShops[t].n++; });
    var ttf = (g === 'S' && saleDay && fd && !fallback) ? Math.max(0, db_diff_(saleDay, fd)) : null;
    var pq = '';
    if (g === 'P' && objList.length) {
      var ob0 = obBest[objList[0]]; pq = ob0 ? db_ruleQuote_(DB_OBJECTIONS[objList[0]], ob0.a.c.tx, 50, 80) : '';
    }

    var row = {
      i: sid, n: name, p: phone, ind: indIdx(indName), isrc: indSrc, g: g, a: agentIx, c: arr.length, ci: arr.map(function (x) { return x.c.id; }), pc: pre.length, ec: ec,
      t: Math.round(talk), pt: Math.round(preTalk), fd: fd, ld: ld, sd: saleDay, am: inf ? inf.amt : 0, pj: inf ? inf.proj : 0, ps: inf ? inf.pstat : '',
      ip: inf && inf.pipe.length ? 1 : 0, np: inf ? inf.np : 0, pd: inf ? inf.projDay : '', pv: inf ? inf.prev : 0, ttf: ttf,
      dr: driverList, pb: problemList, pn: db_top_(pnCalls, 99), ob: objList, oh: hs.rows, bh: behList, ms: misList, tp: topList, fl: flowList, ch: db_sortedKeys_(chatTags, false),
      kts: Object.keys(ktCnt), se: sentIx, sa: scN ? Math.round(scSum / scN) : -1, wa: wa, ib: inb, q: pq, fb: fallback ? 1 : 0, r: 0
    };
    row._ctx = {
      sid: sid, name: name, phone: phone, indName: indName, indSrc: indSrc, g: g, agentName: ag.list[agentIx] ? ag.list[agentIx].n : '',
      saleDay: saleDay, amt: row.am, proj: row.pj, projDay: row.pd, pstat: row.ps, fallback: fallback, arr: arr, pre: pre, ch: ch,
      drCalls: drCalls, prCalls: prCalls, obCalls: obCalls, drBest: drBest, prBest: prBest, obBest: obBest,
      behList: behList, tpHits: tpHits, msCount: msCount, flowList: flowList, pipeRows: inf ? inf.pipe : [], saleRows: inf ? inf.sales : [], prev: row.pv
    };
    row._clip = g === 'S' ? DB.DETAIL_CALL_CHARS : (g === 'P' ? 6000 : 1500);
    shops.push(row);

    // call level tallies (window only)
    arr.forEach(function (x) {
      if (!x.inWin) return;
      var dix = dayIdx[x.c.day];
      if (g === 'S') { soldCalls++; db_add_(hookSold, x.hk, 1); }
      if (x.sr !== -1) {
        shortCalls++; db_add_(hookShort, x.hk, 1);
        var quote = '';
        if (x.sr >= 0) quote = db_ruleQuote_(DB_OBJECTIONS[x.sr], x.c.tx, 50, 80);
        if (!quote) quote = x.c.tx.slice(0, 140);
        shortList.push([x.c.id, sid, x.ag, dix, x.c.dur, x.sr, x.hk, g, quote, x.c.type]);
      }
      // call breakdown for the SOP: Short Calls first, otherwise the shop group; direction from Call Type
      var mcat = x.sr !== -1 ? 2 : (g === 'S' ? 0 : (g === 'P' && !row.pv ? 1 : 3)), mdir = x.c.type === 'outbound' ? 0 : (x.c.type === 'inbound' ? 1 : 2);
      var mk = x.ag + '|' + dix + '|' + mcat + '|' + mdir;
      if (mixMap[mk]) mixMap[mk][4]++; else mixMap[mk] = [x.ag, dix, mcat, mdir, 1];
      if (x.ag < 0) return;
      var key = x.ag + '|' + dix, rw = adMap[key];
      if (!rw) { rw = adMap[key] = [x.ag, dix, 0, 0]; for (var q = 0; q < KB + nM + 2; q++) rw.push(0); }
      rw[2]++;
      if (x.el) {
        rw[3]++;
        for (var q2 = 0; q2 < KB; q2++) if (kbList[q2] in x.bh) rw[4 + q2]++;
        x.ms.forEach(function (m) { rw[4 + KB + m]++; });
        if (x.c.script >= 0) { rw[4 + KB + nM] += x.c.script; rw[4 + KB + nM + 1]++; }
        // the per call record an agent can be audited on
        var mask = 0; Object.keys(x.bh).forEach(function (k) { mask |= (1 << Number(k)); });
        var rec = { i: x.c.id, s: sid, d: dix, du: x.c.dur, ty: x.c.type, ch: x.c.chan, sc: x.c.script, se: DB_SENT.indexOf(x.c.sent), g: g,
          o: db_firstWords_(x.c.tx, 120), z: db_lastWords_(x.c.tx, 120), b: mask, m: x.ms, e: {}, k: {} };
        x.ms.forEach(function (m) { rec.e[m] = db_mistakeEv_(x, m, cfg); });
        kbList.forEach(function (bi) {
          if (bi in x.bh) rec.k[bi] = DB_BEHAVIORS[bi].c === 'INTRO_COMPANY' ? db_firstWords_(x.c.tx, 90) : db_ruleQuote_(DB_BEHAVIORS[bi], x.c.tx, 25, 55);
        });
        (agentCalls[x.ag] = agentCalls[x.ag] || []).push(rec);
      }
    });
  }
  step('Built ' + shops.length + ' shops, ' + shortList.length + ' short calls, ' + Object.keys(agentCalls).length + ' agents with scored calls');

  // AI tag dictionary: the most common tags (by shops) become filters and conversion features
  var tagList = Object.keys(tagShops).filter(function (t) { return tagShops[t].n >= 5; }).sort(function (x, y) { return tagShops[y].n - tagShops[x].n; }).slice(0, 80);
  var tagIx = {}; tagList.forEach(function (t, i) { tagIx[t] = i; });
  shops.forEach(function (s) { s.kt = s.kts.filter(function (t) { return t in tagIx; }).map(function (t) { return tagIx[t]; }).sort(function (x, y) { return x - y; }); delete s.kts; });
  dict.kt = tagList;

  var agentDay = Object.keys(adMap).map(function (k) { return adMap[k]; });
  var agentSales = [];
  Object.keys(sales).forEach(function (sid) {
    sales[sid].forEach(function (s) { var key = s.email || ag.resolveName(s.name); var ix = ag.ensure(key); if (s.day in dayIdx) agentSales.push([ix, dayIdx[s.day], s.amt]); });
  });
  // projections by agent and day (the pipeline sheet), with how they ended
  var apMap = {};
  Object.keys(pipe).forEach(function (sid) {
    pipe[sid].forEach(function (p) {
      if (!(p.day in dayIdx)) return;
      var ix = ag.ensure(ag.resolveName(p.agent)); if (ix < 0) return;
      var k = ix + '|' + dayIdx[p.day], r = apMap[k] || (apMap[k] = [ix, dayIdx[p.day], 0, 0, 0, 0, 0]);
      r[2]++; r[6] += p.proj;
      if (/same day/i.test(p.status)) r[3]++; else if (/^sold/i.test(p.status)) { if (p.gap != null && p.gap < 0) r[5]++; else r[4]++; }
    });
  });
  var agentProj = Object.keys(apMap).map(function (k) { return apMap[k]; });

  shortList.sort(function (x, y) { return y[3] - x[3] || x[0] - y[0]; });
  var ex = db_materialize_(proofStore, ag, cfg);
  var hx = db_handFinish_(handStore);
  Object.keys(hx).forEach(function (t) { ex[t] = hx[t]; });
  var pos = {};
  Object.keys(posN).forEach(function (k) { pos[k] = { n: posN[k], avg: Math.round(posSum[k] * 100 / posN[k]) / 100, h: posHist[k] }; });
  step('Collected proof and timing');

  // week on week trend (rules only) and the scrubbed snippet pool for the AI layer (Dash_8_AI.gs)
  var trend = null, aiPool = [];
  try { trend = db_trendBuild_(A, info, maxDay); step('Week on week trend built: this week ' + trend.w[0][0] + ' to ' + trend.w[0][1] + (trend.shift ? ' (newest day left out, still incomplete)' : '') + ', ' + trend.base.s[0] + ' and ' + trend.base.s[1] + ' shops with call text'); }
  catch (te) { step('Week on week trend not built: ' + te.message); }
  try { aiPool = db_aiPoolBuild_(A, info, ag, trend ? trend.end : maxDay, cfg); step('AI snippet pool: ' + aiPool.length + ' scrubbed snippets'); }
  catch (pe2) { step('AI snippet pool not built: ' + pe2.message); }

  var counts = { calls: A.length, callsInWindow: A.filter(function (x) { return x.inWin; }).length, shops: shops.length, sold: 0, pipeline: 0, other: 0, short: shortList.length };
  shops.forEach(function (s) { if (s.g === 'S') counts.sold++; else if (s.g === 'P') counts.pipeline++; else counts.other++; });

  var mine = null;
  try { mine = db_mineRun_(shops, cfg, maxDay, indList, t0, step); } catch (me) { step('Topic mining failed: ' + me.message); mine = db_mineFallback_('failed: ' + me.message); }
  var snap = {
    v: DB.VERSION, gen: db_stamp_(), from: minDay, to: maxDay, days: days, train: cfg.trainingDate,
    shortMin: cfg.shortMin, shortMax: cfg.shortMax, eligibleSec: cfg.eligibleSec,
    dict: dict, ind: indList, agt: ag.list, counts: counts,
    shops: [], agentDay: agentDay, agentSales: agentSales, agentProj: agentProj, short: shortList, callMix: Object.keys(mixMap).map(function (k) { return mixMap[k]; }),
    hookSold: hookSold, hookShort: hookShort, soldCalls: soldCalls, shortCalls: shortCalls, ex: ex, pos: pos, health: [], histMin: histMin,
    pain: db_painDefsForSnap_(cfg.painDefs || []), nb: DB_NEED_BRIEF, mine: mine, trend: trend
  };
  var healthRows = db_health_(stats, health, A, shops, logs, chatFiles, chat, sales, pipe, info, ag, cfg, snap, t0);
  return { healthRows: healthRows, snap: snap, shops: shops, agentCalls: agentCalls, ag: ag, cfg: cfg, t0: t0, step: step, aiPool: aiPool };
}

// ---------------------------------------------------------------------------
// DATA HEALTH: what a data scientist would check before trusting the numbers
// ---------------------------------------------------------------------------

/** hours since a log time such as "2026-11-24 09:26:02" (Dhaka time), or null when it cannot be read */
function db_hoursSince_(text) {
  var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(text || ''));
  if (!m) return null;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 6 * 3600000;
  return (Date.now() - t) / 3600000;
}

function db_health_(stats, h, A, shops, logs, chatFiles, chat, sales, pipe, info, ag, cfg, snap, t0) {
  var out = [];
  function add(group, name, value, st, why) { out.push({ g: group, n: name, v: String(value), s: st, w: why }); }
  var nCalls = A.length, withTx = A.filter(function (a) { return a.len >= 25; }).length, elig = A.filter(function (a) { return a.el; }).length;

  // 1 data pulls
  logs.forEach(function (l) {
    var bad = l.status !== 'OK';
    add('Data pulls', l.n, bad ? (l.status + ': ' + (l.msg || 'no message')) : ('OK, ' + l.rows + ' rows at ' + l.last),
      bad ? 'bad' : (l.recentErr ? 'warn' : 'ok'),
      bad ? 'The last run of this pull failed, so the tab behind it may not refresh. Fix the pull script.' : (l.recentErr ? l.recentErr + ' of the last ' + l.recent + ' runs failed.' : 'The last runs were clean.'));
  });
  // 1b completeness: the rows in each transcript tab must be the rows its pull script wrote, and the pull must be fresh
  var pullTab = { 'Kothon_L15D_Log': DB.TAB.KOTHON, 'Sold_L15D_Log': DB.TAB.SOLD_T, 'Unsold_Log': DB.TAB.UNSOLD_T };
  logs.forEach(function (l) {
    var tab = pullTab[l.n];
    if (!tab || !stats.tabs[tab] || stats.tabs[tab].missing) return;
    var inTab = stats.tabs[tab].rows;
    var same = l.status === 'OK' && l.rows === inTab;
    var dbm = /database (\d+)/.exec(l.msg || '');
    var shown = same ? (inTab + ' rows in the tab = ' + l.rows + ' written by the last run' + (dbm ? ' (database count ' + dbm[1] + ')' : '')) :
      (inTab + ' rows in the tab, the last run wrote ' + l.rows + (l.status === 'OK' ? '' : ' (' + l.status + ')'));
    add('Data pulls', 'Complete: ' + tab, shown, same ? 'ok' : 'bad',
      same ? 'The tab holds exactly the rows the pull checked against the database.' : 'The tab and the last pull do not agree. The tab may be half written or edited by hand. Run the pull again.');
    var age = db_hoursSince_(l.last);
    if (age !== null) add('Data pulls', 'Fresh: ' + tab, age < 1 ? 'less than 1 hour old' : (Math.round(age) + ' hours old'), age > 36 ? 'bad' : (age > 26 ? 'warn' : 'ok'),
      age > 26 ? 'The daily pull did not run on time, so the dashboard shows older calls.' : 'The pull ran in the last day.');
  });
  // 2 tabs
  Object.keys(stats.tabs).forEach(function (t) {
    var s = stats.tabs[t];
    add('Source tabs', t, s.missing ? 'tab missing' : (s.rows + ' rows, calls ' + (s.min || 'n/a') + ' to ' + (s.max || 'n/a')), s.missing || s.badHeader ? 'bad' : 'ok',
      s.badHeader ? 'Columns Call ID or Transcript not found.' : 'Rows read from the tab.');
    if (s.joined) add('Source tabs', t + ': very long calls joined', s.joined + ' calls', 'ok', 'These transcripts were longer than one sheet cell (50,000 characters) and continue in the Transcript (Part 2) columns. They are joined back and read in full.');
  });
  add('Source tabs', 'Sales_L15D', Object.keys(sales).length + ' shops, ' + Object.keys(sales).reduce(function (a, k) { return a + sales[k].length; }, 0) + ' sale rows', 'ok', 'A shop can have more than one sale row (renewals or two payments). Amounts are added together.');
  var multi = Object.keys(sales).filter(function (k) { return sales[k].length > 1; }).length;
  add('Source tabs', 'Shops with more than one sale row', multi, multi ? 'warn' : 'ok', 'Check these are real second payments and not double entries.');
  add('Source tabs', 'pipeline data', Object.keys(pipe).length + ' shops', 'ok', 'Projections made by agents. A shop can be projected more than once.');
  var reproj = Object.keys(pipe).filter(function (k) { return pipe[k].length > 1; }).length;
  add('Source tabs', 'Shops projected more than once', reproj, 'ok', 'Agents kept the shop in their projection on several days.');
  // 3 cleaning
  add('Cleaning', 'Duplicate calls removed', stats.dupes, 'ok', 'The same Call ID appears in more than one tab. One copy is kept.');
  add('Cleaning', 'Calls without shop ID or date', stats.noShop + stats.noDay, (stats.noShop + stats.noDay) ? 'warn' : 'ok', 'These cannot be linked to a shop, so they are left out.');
  add('Cleaning', 'Old calls left out', stats.droppedHistory, 'ok', 'Calls older than ' + cfg.historyDays + ' days from shops that did not buy. Change HISTORY_DAYS in Dash_Config.');
  // 4 transcripts
  add('Transcripts', 'Calls with a usable transcript', db_pct_(withTx, nCalls) + '% (' + withTx + ' of ' + nCalls + ')', db_pct_(withTx, nCalls) < 70 ? 'warn' : 'ok', 'Very short or empty transcripts cannot be tagged.');
  add('Transcripts', 'Calls long enough to score agents', db_pct_(elig, nCalls) + '% (' + elig + ')', 'ok', cfg.eligibleSec + ' seconds and 200 characters or more.');
  var avg = elig ? Math.round(A.filter(function (a) { return a.el; }).reduce(function (s, a) { return s + a.len; }, 0) / elig) : 0;
  add('Transcripts', 'Average length of a scored call', avg + ' characters', avg < 500 ? 'warn' : 'ok', 'Speech to text has no speaker labels and is noisy. Keyword rules miss garbled words.');
  var kt = A.filter(function (a) { return a.c.kt; }).length, se = A.filter(function (a) { return a.c.sent; }).length;
  add('Transcripts', 'Calls with AI key topics', db_pct_(kt, nCalls) + '%', db_pct_(kt, nCalls) < 30 ? 'warn' : 'ok', 'Key Topics help the rules when filled. Mostly empty in Kothon_L15D.');
  add('Transcripts', 'Calls with sentiment', db_pct_(se, nCalls) + '%', db_pct_(se, nCalls) < 30 ? 'warn' : 'ok', 'Used for the sentiment filter.');
  // 5 shops
  var nShops = shops.length;
  add('Shops', 'Industry from the sheet', db_pct_(h.indSheet, nShops) + '% (' + h.indSheet + ' shops)', db_pct_(h.indSheet, nShops) < 40 ? 'warn' : 'ok', 'Industry is only filled by AI on some calls.');
  add('Shops', 'Industry guessed from name and call', db_pct_(h.indGuess, nShops) + '% (' + h.indGuess + ')', 'warn', 'Marked with ~ in the tables. Treat as a hint.');
  add('Shops', 'Industry still unknown', db_pct_(h.indUnknown, nShops) + '% (' + h.indUnknown + ')', db_pct_(h.indUnknown, nShops) > 40 ? 'warn' : 'ok', 'Add words to the industry list in Dash_2_Engine.gs to reduce this.');
  var soldN = shops.filter(function (s) { return s.g === 'S'; }).length;
  add('Shops', 'Sold shops with no call in the transcripts', h.soldNoCalls + ' of ' + soldN, h.soldNoCalls ? 'warn' : 'ok', 'We cannot explain why these bought. They may have bought without a recorded call, or on WhatsApp.');
  add('Shops', 'Sold shops with no call before the sale date', h.soldNoPre + ' of ' + soldN, h.soldNoPre ? 'warn' : 'ok', 'All their calls are after the sale, so the reason shown uses those calls.');
  add('Shops', 'Sold shops where no reason to buy was found', h.soldNoReason + ' of ' + soldN, db_pct_(h.soldNoReason, soldN) > 40 ? 'warn' : 'ok', 'The keyword rules found nothing. Read the calls, then add the words you see.');
  var pn = shops.filter(function (s) { return s.g === 'P'; }).length;
  add('Shops', 'Pipeline shops with no call', h.pipeNoCalls + ' of ' + pn, db_pct_(h.pipeNoCalls, pn) > 20 ? 'warn' : 'ok', 'Projected shops that were never called in the data we have.');
  var prev = shops.filter(function (s) { return s.pv; }).length;
  add('Shops', 'Pipeline shops that bought before the projection', prev, prev ? 'warn' : 'ok', 'Existing customers. They are in the pipeline, not counted as a sale caused by it.');
  // 6 agents
  add('Agents', 'Agent ids mapped to an email', stats.agentIdMapped + ' calls', 'ok', 'Some calls store a numeric agent id. It is matched to the email using the Sales tab.');
  add('Agents', 'Agent ids that could not be mapped', stats.agentIdUnmapped + ' calls', stats.agentIdUnmapped ? 'warn' : 'ok', 'These show as "Agent <id>". Add the agent to a sale or fix the id.');
  // 7 chat
  add('WhatsApp chat', 'Screenshots read', chatFiles.ok + ' ok, ' + chatFiles.failed + ' failed, ' + chatFiles.pending + ' waiting', chatFiles.failed ? 'warn' : 'ok', 'From the Chat_Files tab.');
  add('WhatsApp chat', 'Sold shops with chat evidence', db_pct_(h.soldWithChat, soldN) + '% (' + h.soldWithChat + ')', 'ok', 'Chat text is shown in the shop view.');
  add('WhatsApp chat', 'Chat rows without a shop ID', chat.__unknown || 0, (chat.__unknown || 0) ? 'warn' : 'ok', 'The screenshot did not show a readable "Shop ID". Rename the file with the shop ID.');
  // 8 rules
  var tagged = A.filter(function (a) { return a.el && (Object.keys(a.dr).length || Object.keys(a.ob).length || Object.keys(a.pb).length); }).length;
  add('Keyword rules', 'Scored calls with at least one tag', db_pct_(tagged, elig) + '%', db_pct_(tagged, elig) < 60 ? 'warn' : 'ok', 'Low means the Bangla word lists miss how agents and customers really talk.');
  var shortUnclear = snap.short.filter(function (r) { return r[5] === -2; }).length;
  add('Keyword rules', 'Short calls with no clear reason', db_pct_(shortUnclear, snap.short.length) + '%', db_pct_(shortUnclear, snap.short.length) > 50 ? 'warn' : 'ok', 'Listen to a few of these and add the missing words.');
  // 9 AI layer (Dash_8_AI.gs)
  try {
    var nKeys = ai_keys_().length, hasKey = nKeys > 0;
    var insSh = db_ss_().getSheetByName('Dash_AI_Insights'), lastAt = '', okN = 0;
    if (insSh && insSh.getLastRow() > 1) insSh.getRange(2, 3, insSh.getLastRow() - 1, 3).getValues().forEach(function (r) { var at = db_dateText_(r[0]); if (at > lastAt) lastAt = at; if (/^(ok|partial)$/.test(String(r[2]))) okN++; });
    var hrs = lastAt ? db_hoursSince_(lastAt) : null;
    add('AI insights', 'Groq key', hasKey ? nKeys + ' key' + (nKeys > 1 ? 's' : '') + ' in Script properties' : 'not set', hasKey ? 'ok' : 'warn', 'Keys are read from the Script properties that start with GROQ_API_KEY. A key from a second Groq account adds its own free limit. They are never shown on the page.');
    add('AI insights', 'Last written', lastAt ? lastAt + ' (' + okN + ' of 10 pages current)' : 'never', !lastAt ? 'warn' : (hrs > 36 ? 'bad' : (hrs > 26 || okN < 10 ? 'warn' : 'ok')), 'Runs every day after the refresh (Dash_8_AI.gs). Old insights stay on the page, marked old, if a run fails. See the Dash_AI_Log tab.');
  } catch (ae) { }
  add('Run', 'Window shown', snap.from + ' to ' + snap.to + ' (' + cfg.windowDays + ' days)', 'ok', 'Ends at the newest call date.');
  add('Run', 'Built at', snap.gen, 'ok', 'Refreshes daily at ' + DB.REFRESH_HOUR + ':' + db_pad_(DB.REFRESH_MINUTE) + ' Dhaka time.');
  return out;
}

// ---------------------------------------------------------------------------
// ONE SHOP DETAIL RECORD (shown when a shop is opened)
// ---------------------------------------------------------------------------

function db_proofs_(map, best, rules, n) {
  return db_top_(map, n).map(function (k) {
    var b = best[k], q = '';
    if (b) q = db_ruleQuote_(rules[k], b.a.c.tx, 60, 90);
    return { k: Number(k), n: map[k], id: b ? b.a.c.id : '', d: b ? b.a.c.day : '', q: q };
  });
}

function db_detail_(x, clipLen) {
  var det = { i: x.sid, n: x.name, p: x.phone, ind: x.indName, isrc: x.indSrc, g: x.g, agent: x.agentName, sd: x.saleDay, am: x.amt, pj: x.proj, ps: x.pstat, pd: x.projDay, fb: x.fallback ? 1 : 0, pv: x.prev ? 1 : 0 };
  det.dr = db_proofs_(x.drCalls, x.drBest, DB_DRIVERS, 9);
  det.pb = db_proofs_(x.prCalls, x.prBest, DB_PROBLEMS, 6);
  det.ob = db_proofs_(x.obCalls, x.obBest, DB_OBJECTIONS, 9);
  det.bh = x.behList;
  det.tp = db_top_(x.tpHits, 8).map(function (k) { return [Number(k), x.tpHits[k]]; });
  det.ms = db_top_(x.msCount, 11).map(function (k) { return [Number(k), x.msCount[k]]; });
  det.fl = x.flowList;
  det.hd = db_handDetail_(x);
  var preSet = {};
  x.pre.forEach(function (a) { preSet[a.c.id] = 1; });
  det.calls = x.arr.map(function (a) {
    var tx = a.c.tx;
    return {
      id: a.c.id, d: a.c.day, a: a.ag, du: a.c.dur, ty: a.c.type, ch: a.c.chan, sc: a.c.script, se: a.c.sent, kt: db_clip_(a.c.kt, 160),
      pre: preSet[a.c.id] ? 1 : 0, hk: a.hk, sr: a.sr, ms: a.ms, ev: a.ms.map(function (m) { return [m, db_mistakeEv_(a, m, { eligibleSec: 60 })]; }),
      dr: db_sortedKeys_(a.dr, false), pb: db_sortedKeys_(a.pb, false), ob: db_sortedKeys_(a.ob, false), bh: db_sortedKeys_(a.bh, false),
      tx: tx.length > clipLen ? tx.slice(0, clipLen) + ' ...' : tx
    };
  });
  det.pr = (x.pipeRows || []).map(function (p) { return { d: p.day, a: p.agent, pj: p.proj, st: p.status, ls: p.lastSale, gp: p.gap }; });
  det.sl = (x.saleRows || []).map(function (s) { return { d: s.day, am: s.amt, a: s.name || s.email }; });
  det.ch = x.ch.map(function (e) {
    var tags = [];
    DB_CHAT.forEach(function (r, ci) { if (r[1].test(e.tx)) tags.push(ci); });
    return { d: e.day, im: e.img, tg: tags, tx: e.tx.length > 6000 ? e.tx.slice(0, 6000) + ' ...' : e.tx };
  });
  return det;
}