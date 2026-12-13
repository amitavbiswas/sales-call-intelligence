/**
 * Dash_7_Handle.gs   (SMI Sales Dashboard, file 7 of 7)
 *
 * OBJECTION HANDLING. For every worry a customer raises (price, later, no interest, trust ...)
 * this reads the words that come right AFTER it, finds which answer technique the agent used
 * (empathy, question, value, price reframe, installment, demo, proof ...), and decides whether
 * the worry was countered, only acknowledged, or not answered.
 *
 * Limits (be honest in the UI): transcripts have no speaker labels, so "the words after the worry"
 * are treated as the agent's answer. Rule based, so read the quote before trusting a tag.
 */

// worries that are not sales objections (the agent cannot "counter" them)
var DB_OBJ_BLOCKERS = ['WRONG_NUMBER', 'CALL_QUALITY', 'NOT_DECISION_MAKER', 'NO_BUSINESS_YET'];

var DB_HAND = { WINDOW: 360, MIN_WINDOW: 80, MAX_PER_CODE: 3, NEAR: 160, ADV_EXTRA: 200 };

// The answer techniques. soft = a polite move that does not answer the worry by itself.
var DB_TECH = [
  { c: 'ACK', l: 'Acknowledges the worry', soft: 1, d: 'The agent showed they heard the worry ("I understand", "no problem") before answering.', t: 'Start with one short sentence that shows you heard it, then answer. Never stop at this step.',
    re: /(বুঝতে পারছি|বুঝেছি|বুঝলাম|ঠিক বলেছেন|ঠিকই বলেছেন|আপনার কথা ঠিক|আপনার চিন্তা|সমস্যা নেই|কোনো সমস্যা নেই|কোন সমস্যা নেই|চিন্তা করবেন না|চিন্তার কিছু নেই|চিন্তার কারণ নেই)/ },
  { c: 'PROBE', l: 'Asks why or digs deeper', d: 'The agent asked a question to find the real reason behind the worry, or how the shop keeps accounts today.', t: 'Ask one open question: "How do you keep your accounts today?" or "What worries you most?" Listen before you answer.',
    re: /(কেন লাগবে না|কেন দরকার নেই|কেন নয়|কী কারণে|কি কারণে|কারণটা কী|কারণটা কি|কিসের জন্য|কী সমস্যা|কি সমস্যা|কোন সমস্যা হচ্ছে|কিভাবে হিসাব|কীভাবে হিসাব|কিভাবে রাখেন|কীভাবে রাখেন|এখন কিভাবে|এখন কীভাবে|কী ব্যবহার করেন|কি ব্যবহার করেন|কোনটা ব্যবহার করেন|কতজন কর্মচারী|কত জন|কিসের ব্যবসা|কী ব্যবসা|কি ব্যবসা|কী বিক্রি করেন|কি বিক্রি করেন|কেমন চলছে)/ },
  { c: 'COMPARE', l: 'Contrasts with how they work today', d: 'The agent pointed at the weak spot of the current way (paper ledger, memory, mistakes, lost notebook).', t: 'Name the exact pain of the current way: lost pages, wrong totals, forgotten baki.',
    re: /(খাতা হারিয়|খাতা হারা|খাতা নষ্ট|খাতায় ভুল|হাতে লিখলে|হাতে লিখতে|ভুল হয়ে যায়|ভুল হতে পারে|হিসাব মেলে না|মনে রাখতে|মনে থাকে না|ভুলে যান|ভুলে যায়|পুরোনো পদ্ধতি|পুরনো পদ্ধতি|ম্যানুয়াল|ক্যালকুলেটর)/ },
  { c: 'VALUE', l: 'Ties it to a business gain', d: 'The agent explained what the shop gains: profit clarity, time saved, baki collected, no leakage.', t: 'Give one concrete gain in the shop own words: "you will see profit every night".',
    re: /(লাভ কত|লাভ ক্ষতি|লাভ-ক্ষতি|লাভ লোকসান|হিসাব ঠিক|ভুল হবে না|ভুল হয় না|ঝামেলা কমবে|সময় বাঁচ|টাকা বাঁচ|বাকি আদায়|বাকি টাকা|বাকির হিসাব|চুরি|ক্ষতি হবে না|ক্ষতি কম|ম্যানেজ করতে পারবেন|সব হিসাব|এক জায়গায়|মোবাইলে দেখ|ঘরে বসে|যেকোনো জায়গা|যে কোনো জায়গা|কোথায় কত|স্টক কত)/ },
  { c: 'PRICE_FRAME', l: 'Reframes the price', d: 'The agent broke the price down (per day or month), stressed pay once, or compared it with a small daily cost.', t: 'Turn the price into a daily number and stress that it is paid once.',
    re: /(দিনে মাত্র|দিনে [০-৯0-9]+|প্রতিদিন|মাসে মাত্র|মাসে [০-৯0-9]+|প্রতি মাসে|একবার দিলে|একবার দিলেই|একবার পেমেন্ট|একবারই|একবার টাকা|আজীবন|লাইফটাইম|লাইফস্টাইম|রিনিউ করা লাগ|রিনিউ লাগ|চায়ের দাম|এক কাপ চা|মাত্র [০-৯0-9]+ টাকা|বছরে মাত্র)/ },
  { c: 'INSTALL', l: 'Offers installment or booking money', d: 'The agent offered to pay in parts or to book with a small amount first.', t: 'Offer booking money and a dated second payment so cash is not a reason to wait.',
    re: /(কিস্তি|ইনস্টলমেন্ট|দুই ভাগে|দুইভাগে|ভাগে ভাগে|ফিফটি পার্সেন্ট|পঞ্চাশ শতাংশ|অর্ধেক|বুকিং|পরে বাকিটা|বাকিটা পরে|আংশিক|কিছু টাকা দিয়ে)/ },
  { c: 'DISCOUNT', l: 'Offers a discount or deal', d: 'The agent offered a discount, special price or bonus.', t: 'Keep one dated offer ready and give it only after the value is clear.',
    re: /(ডিসকাউন্ট|স্পেশাল অফার|বিশেষ অফার|অফার আছে|অফার দিচ্ছি|অফারটা|ছাড় দি|ছাড় আছে|কমিয়ে দি|কমিয়ে দেব|কমিয়ে দিব|কম করে দি|স্পেশাল প্রাইস|বিশেষ ছাড়|বোনাস|ফ্রি দিয়ে দি)/ },
  { c: 'URGENCY', l: 'Adds a reason to decide now', d: 'The agent gave a deadline, ending offer or price rise to move the decision.', t: 'Add a dated reason: "this price is valid till Friday".',
    re: /(আজকের অফার|আজকেই|আজই|শুধু আজ|আজ পর্যন্ত|শেষ হয়ে যাবে|শেষ হয়ে যাচ্ছে|সীমিত|এই সপ্তাহ|আগামীকাল পর্যন্ত|শেষ দিন|দাম বাড়|দাম বেড়ে|কাল থেকে দাম)/ },
  { c: 'DEMO', l: 'Offers a demo or live walk through', d: 'The agent offered to show the app live, share the screen or open it together.', t: 'Offer a two minute screen share right now and make the first entry together.',
    re: /(ডেমো|ক্রিন ?শেয়ার|স্ক্রিন শেয়ার|দেখাই|দেখিয়ে দিই|দেখিয়ে দিচ্ছি|দেখিয়ে দিব|দেখিয়ে দেব|দেখাচ্ছি|ভিডিও দেখ|লাইভ দেখ|অ্যাপটা খুলুন|অ্যাপ খুলুন|এখনই খুলুন)/ },
  { c: 'SUPPORT', l: 'Promises training and support', d: 'The agent promised training, a helper, or that the team will enter the first data.', t: 'Promise a named helper and a first-week check-in, then keep it.',
    re: /(ট্রেনিং|শিখিয়ে দি|শিখিয়ে দেব|শিখিয়ে দিব|সাপোর্ট|সহায়তা|সাহায্য করব|সাহায্য করবো|হেল্প|পাশে থাক|গাইড করব|গাইড করবো|এন্ট্রি করে দি|এন্ট্রি দিয়ে দি|আমরাই করে দি|ফোন দিলেই|কল দিলেই|হেল্পলাইন|কাস্টমার কেয়ার)/ },
  { c: 'TRIAL', l: 'Offers a trial or money back', d: 'The agent offered a trial or a refund so the shop can try without risk.', t: 'Remove the risk: a guided trial on the call, or a clear refund rule.',
    re: /(ট্রায়াল|ফ্রি ব্যবহার|ফ্রিতে ব্যবহার|ফ্রি ভার্সন|টাকা ফেরত|ফেরত পাবেন|ফেরত দিয়ে|রিফান্ড|গ্যারান্টি|গ্যারান্টী|পছন্দ না হলে|ভালো না লাগলে)/ },
  { c: 'PROOF', l: 'Uses social proof', d: 'The agent said other shops like theirs already use it.', t: 'Name a shop type like theirs and one result: "grocery owners in your area use it for baki".',
    re: /(অনেকেই|অনেকে ব্যবহার|হাজার হাজার|লক্ষ|লাখ ব্যবহারকারী|আপনার মত|আপনার মতো|আপনার মতন|অন্য দোকানদার|অন্য ব্যবসায়ী|অন্যান্য ব্যবসায়ী|ব্যবহারকারী|ব্যবহার করছেন অনেক|ব্যবহার করছে অনেক|রিভিউ|ফিডব্যাক|ফিডব্যাক)/ },
  { c: 'TRUST', l: 'Builds trust and safety', d: 'The agent answered fear of fraud or data loss: office, video call, backup, secure server.', t: 'Say company name, office place and where data is kept, once and calmly.',
    re: /(অফিস|ঠিকানা|ভিডিও কল|সার্ভার|নিরাপদ|নিরাপত্তা|সিকিউর|ব্যাকআপ|ডাটা সেফ|ডেটা সেফ|ট্রেড লাইসেন্স|রেজিস্টার্ড|রেজিস্ট্রেশন|ওয়েবসাইট|পাসওয়ার্ড দিয়ে)/ },
  { c: 'SIMPLE', l: 'Shows it is simple', d: 'The agent stressed that the app is easy, in Bangla, and quick to learn.', t: 'Say "in Bangla, learn in one day" and then show the first entry.',
    re: /(খুব সহজ|সহজ|বাংলায়|বাংলা ভাষায়|কয়েক ক্লিক|মিনিটেই|সবাই পারে|যে কেউ পারে|যে কেউ চালাতে|কোনো ঝামেলা নেই|ঝামেলা নেই|কঠিন কিছু না|কঠিন না)/ },
  { c: 'PAYALT', l: 'Offers another payment way', d: 'The agent offered another way to pay (bKash, Nagad, merchant number, office, bank).', t: 'Offer a second channel and stay on the line until the payment goes through.',
    re: /(বিকাশ করে|নগদ করে|নগদে পাঠ|বিকাশে পাঠ|মার্চেন্ট নাম্বার|মার্চেন্ট নম্বর|মার্চেন্ট|অফিসে এসে|ব্যাংক ট্রান্সফার|ব্যাংকে জমা|অন্য উপায়|অন্য নাম্বার)/ },
  { c: 'SEND', l: 'Sends details on WhatsApp', soft: 1, d: 'The agent offered to send the details or price on WhatsApp.', t: 'Send one short message with one benefit and the price, and fix the follow up day on the call.',
    re: /(হোয়াটসঅ্যাপ|হোয়াটস|হোয়াট্স|ওয়াটস|ওঅ্যাপ|পাঠিয়ে দিচ্ছি|পাঠিয়ে দিব|পাঠিয়ে দেব|মেসেজ দিচ্ছি|মেসেজ দিব|মেসেজ করে দিচ্ছি|লিংক পাঠা)/ },
  { c: 'FOLLOWUP', l: 'Fixes a callback time', soft: 1, d: 'The agent asked for or agreed an exact time to call again.', t: 'Fix day and hour on the call and say it back. Then call at exactly that time.',
    re: /(কাল কল|কালকে কল|আগামীকাল কল|পরশু কল|কখন কল|কয়টায় কল|কয়টার সময়|কখন ফ্রি|কখন সুবিধা|কোন সময় কল|রাতে কল|সন্ধ্যায় কল|সকালে কল|বিকেলে কল|দুপুরে কল|[০-৯0-9]+ টায়)/ },
  { c: 'CLOSE', l: 'Asks for the decision again', d: 'After the worry the agent asked the shop to decide, pick a package or pay.', t: 'After the answer, ask: "which package should I activate today?"',
    re: /(কবে নিচ্ছেন|কখন নিচ্ছেন|নিবেন তো|নিতে চান|নিয়ে নিন|নিয়ে নেন|কোন প্যাকেজ|অ্যাক্টিভ করে দি|এক্টিভ করে দি|পেমেন্ট করে দিন|পেমেন্ট করবেন|আজই নিয়ে|করে ফেলি|শুরু করে দি|শুরু করি)/ },
  { c: 'PERSIST', l: 'Asks for a moment and keeps talking', d: 'The agent asked the customer to listen a little more instead of ending the call.', t: 'Ask for two minutes with a reason ("one thing that will save you money") and then deliver it.',
    re: /(একটু শুনুন|একটু শুনেন|একটা কথা|একটু সময় দিন|একটু বলি|শুধু একটু|এক মিনিট|দুই মিনিট সময়|২ মিনিট সময়|শুনুন না)/ }
];
var DB_TECH_SOFT_MASK = 0;
DB_TECH.forEach(function (t, i) { if (t.soft) DB_TECH_SOFT_MASK |= (1 << i); });

// polite closing words: the agent let go
var DB_GIVEUP_RE = /(ঠিক আছে স্যার|ঠিক আছে ভাই|ঠিক আছে আপু|ঠিক আছে ধন্যবাদ|আচ্ছা ঠিক আছে|আচ্ছা স্যার|ঠিক আছে আচ্ছা|ধন্যবাদ|আল্লাহ হাফেজ|আল্লাহ হাফিজ|খোদা হাফেজ|রাখি তাহলে|রাখছি|বিরক্ত করলাম|ডিস্টার্ব করলাম|সময় দেওয়ার জন্য|আচ্ছা ভাল থাকবেন|ভালো থাকবেন)/;
// the customer moved forward after the reply (weak signal, words mostly said by the customer)
var DB_ADV_RE = /(নিব|নিবো|নেব|নিচ্ছি|নিতে চাই|করতে চাই|ঠিক আছে দেখি|দেখি তাহলে|করে দিব|কত লাগবে|কত টাকা লাগবে|কিভাবে নিব|কীভাবে নিব|কিভাবে করব|কীভাবে করব|বিকাশ করে দিচ্ছি|আজকেই করে|কালকে করে দিব|ঠিক আছে নিচ্ছি|ঠিক আছে করে দিচ্ছি)/;

function db_hIsBlocker_(objIdx) { return DB_OBJ_BLOCKERS.indexOf(DB_OBJECTIONS[objIdx].c) >= 0; }

/**
 * Objection moments in one call. ob = the objection hit map of the call (index -> hits).
 * Returns a list of {k, s, e, ce, we, l, m, gu, adv}: objection index, match start, match end, end of the worry sentence, end of the
 * reply window, level (0 not answered, 1 only acknowledged, 2 countered), technique bit mask,
 * gave-up flag, customer-moved-forward flag.
 */
function db_handCall_(text, ob) {
  var codes = Object.keys(ob);
  if (!codes.length || !text || text.length < 25) return [];
  var occ = [];
  codes.forEach(function (k) {
    var g = DB_OBJECTIONS[k].g, m, last = -9999, n = 0, guard = 0, cur = null;
    g.lastIndex = 0;
    while (guard++ < 80 && (m = g.exec(text))) {
      if (m[0] === '') { g.lastIndex++; continue; }
      if (cur && m.index - last < DB_HAND.NEAR) { cur.x = Math.max(cur.x, m.index + m[0].length); continue; }
      if (n >= DB_HAND.MAX_PER_CODE) break;
      cur = { k: Number(k), s: m.index, e: m.index + m[0].length, x: m.index + m[0].length };
      occ.push(cur); last = m.index; n++;
    }
    g.lastIndex = 0;
  });
  occ.sort(function (x, y) { return x.s - y.s; });
  // worries said back to back belong to one customer sentence: the reply starts after the last of them
  var ci = 0;
  while (ci < occ.length) {
    var cj = ci, ce = occ[ci].x;
    while (cj + 1 < occ.length && occ[cj + 1].s <= ce + 40) { cj++; if (occ[cj].x > ce) ce = occ[cj].x; }
    for (var q = ci; q <= cj; q++) occ[q].ce = ce;
    ci = cj + 1;
  }
  for (var i = 0; i < occ.length; i++) {
    var o = occ[i], next = text.length;
    for (var j = i + 1; j < occ.length; j++) { if (occ[j].s > o.ce + 60) { next = occ[j].s; break; } }
    o.we = Math.min(text.length, o.ce + DB_HAND.WINDOW, Math.max(o.ce + DB_HAND.MIN_WINDOW, next));
    var win = text.slice(o.ce, o.we), mask = 0;
    for (var t = 0; t < DB_TECH.length; t++) { if (DB_TECH[t].re.test(win)) mask |= (1 << t); }
    o.m = mask;
    o.l = (mask & ~DB_TECH_SOFT_MASK) ? 2 : (mask ? 1 : 0);
    o.gu = (o.l < 2 && (win.length < 25 || DB_GIVEUP_RE.test(win.slice(0, 110)))) ? 1 : 0;
    o.adv = DB_ADV_RE.test(text.slice(o.ce, Math.min(text.length, o.we + DB_HAND.ADV_EXTRA))) ? 1 : 0;
  }
  return occ;
}

/** Customer words and agent reply for one occurrence (verbatim, short). */
function db_handQuote_(tx, o) {
  var cust = db_snipAt_(tx, o.s, o.ce - o.s, 70, 10);
  var rep = tx.slice(o.ce, Math.min(o.we, o.ce + 280)).replace(/^\s+/, '');
  if (rep.length < 12) rep = '';
  else if (o.we - o.ce > 280) rep += ' ...';
  return { c: cust, r: rep };
}

/** Per shop summary over the calls that count (before the sale for sold shops). */
function db_handShop_(pre) {
  var hd = {}, callLv = {};
  pre.forEach(function (x) {
    (x.oh || []).forEach(function (o) {
      var h = hd[o.k] || (hd[o.k] = { calls: {}, best: -1, mask: 0, gu: 0, adv: 0, bestOcc: null, dropOcc: null });
      h.calls[x.c.id] = 1; h.mask |= o.m;
      if (o.l > h.best || (o.l === h.best && h.bestOcc && db_bitCount_(o.m) > db_bitCount_(h.bestOcc.o.m))) { h.best = o.l; h.bestOcc = { a: x, o: o }; }
      if (o.l === 0) { h.gu = 1; if (!h.dropOcc) h.dropOcc = { a: x, o: o }; }
      if (o.adv) h.adv = 1;
      var ck = x.c.id + '|' + o.k;
      if (!(ck in callLv) || o.l > callLv[ck]) callLv[ck] = o.l;
    });
  });
  var rows = [];
  Object.keys(hd).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) {
    var h = hd[k], nc = Object.keys(h.calls).length, cc = 0;
    Object.keys(h.calls).forEach(function (cid) { if (callLv[cid + '|' + k] === 2) cc++; });
    rows.push([k, nc, h.best, h.mask, h.gu, h.adv, cc]);
  });
  return { rows: rows, hd: hd };
}
function db_bitCount_(n) { var c = 0; while (n) { c += n & 1; n >>>= 1; } return c; }

/** Keep the best few worked examples per objection and group. */
function db_handCand_(store, type, k, grp, score, row) {
  var t = store[type] || (store[type] = {});
  var c = t[k] || (t[k] = { S: [], P: [] });
  var arr = c[grp];
  arr.push({ n: score, row: row });
  if (arr.length > 30) { arr.sort(function (x, y) { return y.n - x.n; }); arr.length = 10; }
}
function db_handFinish_(store) {
  var out = {};
  Object.keys(store).forEach(function (type) {
    out[type] = {};
    Object.keys(store[type]).forEach(function (k) {
      var o = { S: [], P: [] };
      ['S', 'P'].forEach(function (g) {
        store[type][k][g].sort(function (x, y) { return y.n - x.n; }).slice(0, 5).forEach(function (e) { o[g].push(e.row); });
      });
      out[type][k] = o;
    });
  });
  return out;
}

/** Dictionary pieces for the snapshot. */
function db_handDict_() {
  return {
    tech: DB_TECH.map(function (t) { return [t.c, t.l, t.d, t.t, t.soft ? 1 : 0]; }),
    okind: DB_OBJECTIONS.map(function (r) { return DB_OBJ_BLOCKERS.indexOf(r.c) >= 0 ? 'B' : 'O'; }),
    rxTech: DB_TECH.map(function (t) { return t.re.source; })
  };
}

/** One shop's worry-by-worry record for the shop view (all calls, the ones that count flagged). */
function db_handDetail_(x) {
  var preSet = {}, out = [];
  x.pre.forEach(function (a) { preSet[a.c.id] = 1; });
  x.arr.forEach(function (a) {
    (a.oh || []).forEach(function (o) {
      var q = db_handQuote_(a.c.tx, o);
      out.push([o.k, a.c.id, a.c.day, o.l, o.m, o.gu, o.adv, q.c, q.r, preSet[a.c.id] ? 1 : 0, db_hIsBlocker_(o.k) ? 1 : 0]);
    });
  });
  out.sort(function (p, q) { return p[10] - q[10] || q[9] - p[9] || (p[2] < q[2] ? -1 : p[2] > q[2] ? 1 : 0); });
  return out.slice(0, 14);
}