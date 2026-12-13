/**
 * Dash_1_Core.gs   (SMI Sales Dashboard, file 1 of 5)
 *
 * Config, small helpers and the rule lexicon (all rule based, no AI, no API key).
 * Files 2 and 3 use everything defined here, so paste all three .gs files plus Index.html
 * into the same Apps Script project of the SMI_Dashboard sheet.
 *
 * ONE ENTRY: run  runDashboardSetup()  once. Everything else is automatic.
 */

var DB = {
  VERSION: '3.5',
  TZ: 'Asia/Dhaka',
  TAB: {
    KOTHON: 'Kothon_L15D',
    SOLD_T: 'Sold_L15D_Transcripts',
    UNSOLD_T: 'Unsold_Transcripts',
    SALES: 'Sales_L15D',
    PIPE: 'pipeline data',
    CHAT: 'Chat_Transcripts'
  },
  OUT: { SNAP: 'Dash_Snapshot', DETAIL: 'Dash_Detail', AGENT: 'Dash_Agent', HISTORY: 'Dash_History', CONFIG: 'Dash_Config', LOG: 'Dash_Log', PAIN: 'Dash_Pain', VOCAB: 'Dash_Vocab', MINE: 'Dash_Mine' },
  REFRESH_HOUR: 10,           // daily refresh, runs after the 9:30 Sold pull and the 10:15 Unsold pull
  REFRESH_MINUTE: 45,
  SHORT_MIN_SEC: 120,         // short call window (can be changed in Dash_Config)
  SHORT_MAX_SEC: 150,
  ELIGIBLE_SEC: 60,           // a call must be at least this long to be scored for agent behaviour
  ELIGIBLE_CHARS: 200,
  MAX_ANALYZE_CHARS: 150000,  // longest transcript text read by the rules (a 40 minute call is about 60 thousand characters)
  MAX_MINE_CHARS: 20000,      // longest text per call read by topic mining
  SALES_ONLY_SEC: 150,        // "no price stated" is only judged on calls at least this long
  AGENT_CALL_LIMIT: 400,      // newest scored calls kept per agent for the audit drawer
  DETAIL_CALL_CHARS: 14000,   // transcript characters kept per call inside the shop detail
  CELL_CHARS: 45000,          // safe size of one sheet cell
  CACHE_CHUNK: 90000,         // CacheService limit is 100 KB per key
  CACHE_TTL: 21600,           // 6 hours is the maximum
  TIME_BUDGET_MS: 330000,     // stop optional work after this many milliseconds
  PRE_SALE_GRACE_DAYS: 0      // calls after the sale date are not counted as "why they bought"
};

// ---------------------------------------------------------------------------
// SMALL HELPERS
// ---------------------------------------------------------------------------

function db_norm_(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function db_shop_(v) { return String(v == null ? '' : v).trim().replace(/\.0+$/, '').replace(/[^\d]/g, ''); }
function db_num_(v) { var n = Number(String(v == null ? '' : v).replace(/,/g, '')); return isNaN(n) ? 0 : n; }
function db_clip_(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; }
function db_pct_(n, d) { return d ? Math.round(n * 1000 / d) / 10 : 0; }
function db_r1_(n) { return Math.round(n * 10) / 10; }
function db_avg_(a) { if (!a.length) return 0; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
function db_median_(a) {
  if (!a.length) return 0;
  var b = a.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(b.length / 2);
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}
function db_pad_(n) { return n < 10 ? '0' + n : String(n); }

/** Any date-like value to yyyy-MM-dd. Understands Date, ISO text, dd/MM/yyyy, dd/MM/yy, "November 9, 2026". */
function db_ymd_(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, DB.TZ, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + db_pad_(+m[2]) + '-' + db_pad_(+m[3]);
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (m) {
    var y = +m[3]; if (y < 100) y += 2000;
    return y + '-' + db_pad_(+m[2]) + '-' + db_pad_(+m[1]);
  }
  var d = new Date(s);
  if (!isNaN(d.getTime())) return Utilities.formatDate(d, DB.TZ, 'yyyy-MM-dd');
  return '';
}
function db_day_(ymd) { var p = ymd.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
function db_diff_(a, b) { return Math.round(db_day_(a) - db_day_(b)); }      // a minus b in days
function db_weekday_(ymd) { return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(db_day_(ymd) * 86400000).getUTCDay()]; }
function db_addDays_(ymd, n) { var d = new Date((db_day_(ymd) + n) * 86400000); return d.getUTCFullYear() + '-' + db_pad_(d.getUTCMonth() + 1) + '-' + db_pad_(d.getUTCDate()); }
function db_today_() { return Utilities.formatDate(new Date(), DB.TZ, 'yyyy-MM-dd'); }
function db_stamp_() { return Utilities.formatDate(new Date(), DB.TZ, 'yyyy-MM-dd HH:mm'); }
/** A sheet turns a text like 2026-11-24 13:16 into a real date. This turns a cell value back into the same text (date only when the time is 00:00). */
function db_dateText_(v) {
  if (v instanceof Date) { var hm = Utilities.formatDate(v, DB.TZ, 'HH:mm'); return Utilities.formatDate(v, DB.TZ, hm === '00:00' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm'); }
  return v == null ? '' : String(v);
}

function db_cleanText_(t) { return String(t == null ? '' : t).replace(/[\u200c\u200d\ufeff]/g, '').replace(/^\s*"+|"+\s*$/g, '').replace(/\s+/g, ' ').trim(); }

/** Verbatim piece of text around a position, cut at spaces. */
function db_snipAt_(text, idx, len, before, after) {
  var s = Math.max(0, idx - before), e = Math.min(text.length, idx + len + after);
  if (s > 0) { var sp = text.indexOf(' ', s); if (sp !== -1 && sp < idx) s = sp + 1; }
  if (e < text.length) { var sp2 = text.lastIndexOf(' ', e); if (sp2 > idx + len) e = sp2; }
  return text.slice(s, e).trim();
}
function db_snip_(text, re, before, after) {
  var m = re.exec(text);
  return m ? db_snipAt_(text, m.index, m[0].length, before || 45, after || 70) : '';
}
function db_count_(text, g) { var m = text.match(g); return m ? m.length : 0; }

function db_idOf_(email) { return String(email || '').trim().toLowerCase(); }
function db_prettyName_(raw) {
  var s = String(raw || '');
  if (s.indexOf('@') > -1) s = s.split('@')[0];
  s = s.replace(/\.?hishabee.*$/i, '').replace(/\.?hisabee.*$/i, '').replace(/[0-9]+/g, '').replace(/[._]+/g, ' ').trim();
  if (!s) s = String(raw || '').split('@')[0];
  return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}

// shared regex: a price or package was actually spoken (the word for plain cash is not a price)
var DB_PRICE_RE = /(হাজার|শ টাকা|শো টাকা|শত টাকা|পাঁচশ|চারশ|তিনশ|দুইশ|[0-9০-৯]{3,}|লাইফটাইম|লাইফস্টাইম|প্যাকেজ)/;
var DB_PRICE_G = new RegExp(DB_PRICE_RE.source, 'g');

// ---------------------------------------------------------------------------
// RULE LEXICON
// rule: code, label, what it means, what to do (coaching tip), Bangla transcript regex,
//       minimum hits in one call, regex for the AI "Key Topics" column (optional)
// ---------------------------------------------------------------------------

function db_rule_(c, l, d, t, re, min, kt) {
  return { c: c, l: l, d: d, t: t, re: re, g: new RegExp(re.source, 'g'), min: min || 1, kt: kt || null };
}

// WHY THE SHOP BOUGHT
var DB_DRIVERS = [
  db_rule_('OFFER_DISCOUNT', 'Discount or special offer', 'A discount, special offer or limited time deal was discussed before the sale.', 'Keep a clear, time limited offer ready and say it once the value is understood.',
    /(ডিসকাউন্ট|স্পেশাল অফার|বিশেষ অফার|আজকের অফার|অফারটা|অফার আছে|অফার দিচ্ছি|ছাড় দি|ছাড় আছে|কম করে দি|কমিয়ে দি|স্পেশাল দাম|বিশেষ দাম)/, 2, /(offer|discount|promo)/),
  db_rule_('PACKAGE_VALUE', 'Lifetime or package value', 'The lifetime or long package was explained (pay once, updates, no yearly renewal).', 'Lead with the lifetime package and compare it with paying every year.',
    /(লাইফটাইম|লাইফস্টাইম|আজীবন|রিনিউ করা লাগ|রিনিউ করতে হবে না|দুই বছর|দুই বছরের|আপডেট ফ্রি|একবার টাকা|এককালীন)/, 1, /(lifetime|package|subscription-plan|plan)/),
  db_rule_('PAYMENT_FLEXIBILITY', 'Installment or easy payment', 'Installment, part payment or an easy payment method (bKash, Nagad, merchant) was offered.', 'Offer the installment or booking money option early for shops that worry about cash.',
   /(কিস্তি|ইনস্টলমেন্ট|দুই ভাগে|দুইভাগে|ফিফটি পার্সেন্ট|অর্ধেক|বুকিং|মার্চেন্ট|পেমেন্ট করে|পেমেন্ট করব|বিকাশে|নগদে পাঠ|বিকাশ করে)/, 1, /(install|booking|payment-plan)/),
  db_rule_('TRUST_BUILT', 'Trust built', 'Worry about fraud or data safety was answered (office, video call, server, references).', 'State company name, office address and data safety early, calmly and once.',
    /(প্রতারণা|ভরসা|বিশ্বাস|নিরাপদ|নিরাপত্তা|সিকিউর|অ্যামাজন|সার্ভার|ভিডিও কল|অফিসে|অফিস|ঠিকানা|রেফারেন্স)/, 2, /(trust|security|credib)/),
  db_rule_('HANDS_ON_DEMO', 'Hands-on demo', 'The agent showed the app or walked the customer through it.', 'Offer a two minute screen share on every serious call.',
   /(ডেমো|ক্রিন ?শেয়ার|শেয়ার করে (দেখ|দিচ্ছি)|দেখাই|দেখিয়ে|দেখাচ্ছি|ক্লিক কর|কিলিক|এন্ট্রি দিন|এড করুন|এড করেন|ট্যাপ|সিলেক্ট কর|নিচে যান|অপশনে)/, 2, /(demo|training|app-usage|app_training)/),
  db_rule_('FEATURE_FIT', 'Needed feature found', 'A specific feature matched a need (stock, baki, reports, backup, multi device).', 'Ask the need first, then show only the one feature that solves it.',
    /(ফিচার|স্টক|ইনভেন্টরি|লাভ ক্ষতি|লাভ-ক্ষতি|রিপোর্ট|বাকির হিসাব|বাকি হিসাব|ব্যাকআপ|একাধিক ডিভাইস)/, 3, /(sales-tracking|business-accounting|inventory|stock|report|data-backup)/),
  db_rule_('ONLINE_STORE_ADDON', 'Online store or website', 'Interest in an online store, website, domain or selling online.', 'Offer the online store add-on to shops that already sell on Facebook.',
    /(ওয়েবসাইট|অনলাইন স্টোর|ডোমেইন|অনলাইন সাপোর্ট|ফেসবুক পেজ|ই-কমার্স|ইকমার্স)/, 2, /(website|online-store|e-commerce|domain)/),
  db_rule_('EXISTING_USER_RENEWAL', 'Existing user renewal', 'An existing user renewed or upgraded.', 'Call before the expiry date and offer the lifetime upgrade.',
    /(রিনিউ|সাবস্ক্রিপশন শেষ|মেয়াদ শেষ|আগে ব্যবহার|আগে নিয়েছিলেন|পুরনো)/, 1, /(renewal|renew)/),
  db_rule_('REFERRAL_COMMISSION', 'Referral or commission', 'A referral or commission benefit was mentioned.', 'Mention the referral benefit after the decision, not before.',
    /(রেফার|কমিশন)/, 1, /(referral|commission)/),
  db_rule_('TRAINING_SUPPORT', 'Training and support promised', 'Free training, guidance or support after purchase was promised.', 'Promise a named onboarding call and keep it.',
    /(ট্রেনিং|শিখিয়ে দেব|শিখিয়ে দিব|বুঝিয়ে দেব|বুঝিয়ে দিব|সাপোর্ট দেব|সাপোর্ট থাকবে|হেল্প করব|সহযোগিতা করব)/, 1, /(training|support)/)
];

// WHAT THE CUSTOMER WANTS SOLVED (customer need)
var DB_PROBLEMS = [
  db_rule_('STOCK_TRACKING', 'Stock tracking', 'Wants to know stock or inventory.', '', /(স্টক|ইনভেন্টরি|মালামাল|মাল কত|পণ্যের হিসাব)/, 3, /(stock|inventory)/),
  db_rule_('CREDIT_BAKI', 'Baki and dues recovery', 'Wants to track credit given (baki) and recover dues.', '', /(বাকি|বকেয়া|বাকী|পাওনা)/, 3, /(baki|credit|dues|receivable)/),
  db_rule_('CASH_EXPENSE', 'Cash, income and expense', 'Wants to track daily cash, income and expense.', '', /(ক্যাশ|ক্যাশবুক|আয় ব্যয়|আয়-ব্যয়|খরচের হিসাব|দৈনিক হিসাব|রোজকার হিসাব)/, 2, /(cash|expense|income|daily-accounting)/),
  db_rule_('PROFIT_LOSS', 'Knowing profit and loss', 'Wants to know profit and loss.', '', /(লাভ ক্ষতি|লাভ-ক্ষতি|লাভ কত|লাভ লোকসান|লোকসান|লস)/, 2, /(profit|loss)/),
  db_rule_('MANUAL_LEDGER', 'Replacing paper ledger', 'Wants to replace the paper ledger or manual accounts.', '', /(খাতা|হাতে হিসাব|খাতায়|হাতে লিখ)/, 2, /(ledger|manual|paper|notebook)/),
  db_rule_('DATA_SAFETY', 'Fear of losing data', 'Afraid of losing data, wants backup.', '', /(ব্যাকআপ|ফোন হারিয়|ডাটা হারা|ডেটা হারা|ডাটা সেফ|ফোন নষ্ট)/, 2, /(backup|data-safety|data-loss)/),
  db_rule_('EMPLOYEE_CONTROL', 'Staff control and theft prevention', 'Wants control over employees or to stop theft and leakage.', '', /(কর্মচারী|স্টাফ|এমপ্লয়ি|চুরি|কর্মী)/, 2, /(employee|staff|theft)/),
  db_rule_('INVOICE_BILLING', 'Invoice and billing', 'Wants invoices, bills or receipts for customers.', '', /(ইনভয়েস|মেমো|রসিদ|বিল করা|বিল দিতে|চালান)/, 2, /(invoice|billing|receipt)/),
  db_rule_('ONLINE_SALES', 'Selling online', 'Wants to sell online.', '', /(ওয়েবসাইট|অনলাইন স্টোর|অনলাইনে বিক্রি|ফেসবুক পেজ|এফ কমার্স|অনলাইন ব্যবসা)/, 2, /(online|website|f-commerce)/),
  db_rule_('MULTI_DEVICE_BUSINESS', 'Multiple devices or branches', 'Needs several devices, branches or businesses managed.', '', /(একাধিক|ব্রাঞ্চ|শাখা|আলাদা ব্যবসা|ডিভাইস|দুইটা দোকান|দুটো দোকান)/, 3, /(multi|branch)/),
  db_rule_('TIME_SAVING', 'Saving time', 'Wants to save time.', '', /(সময় বাঁচ|সময় সাশ্রয়|দ্রুত হিসাব|ঝটপট)/, 1, /(time-saving)/)
];

// WHY A SHOP DOES NOT BUY (also used for "why was the call so short")
// priority order matters for short calls: the first match is the main reason
var DB_OBJECTIONS = [
  db_rule_('WRONG_NUMBER', 'Wrong number or wrong person', 'The person reached is not the shop contact, or the number is wrong.', 'Check the name at the very start. End politely and flag the lead as bad data.',
    /(রং নাম্বার|ভুল নাম্বার|ভুল নম্বর|রং নম্বর|চিনি না|ভুল মানুষ)/, 1, /(wrong-number|wrong-person)/),
  db_rule_('CALL_QUALITY', 'Bad line or could not hear', 'Network problem, cut off, or the customer could not hear the agent.', 'Offer to call back at once from a better line. Do not pitch on a bad line.',
    /(শোনা যাচ্ছে না|শুনতে পাচ্ছি না|নেটওয়ার্ক|কাটছে|ভয়েস আসছে না|হ্যালো হ্যালো|আওয়াজ আসছে না|লাইন ভালো না)/, 1, /(unclear|network|audio)/),
  db_rule_('BUSY_NOT_NOW', 'Busy, call later', 'The customer was busy or at a bad time and asked for a later call.', 'Ask "is this a good time for two minutes?" and fix an exact callback time, then keep it.',
    /(ব্যস্ত|এখন সময় নেই|একটু পরে|রাস্তায়|মিটিংয়ে|কাস্টমার আছে|নামাজ|পরে কল|পরে ফোন|পরে কথা)/, 1, /(busy|call-later|availability)/),
  db_rule_('NOT_DECISION_MAKER', 'Owner or decision maker not on the call', 'The person who answered said the owner or someone else decides.', 'Ask early "are you the owner?". If not, get the owner name and best time and do not pitch.',
    /(মালিক নেই|স্যার নেই|ভাই নেই|উনি নেই|উনি এখন নেই|স্বামী|আব্বু|বাবার সাথে|মালিকের সাথে|স্যারের সাথে কথা|পার্টনার|ভাইয়ের সাথে কথা)/, 1, /(owner|decision-maker)/),
  db_rule_('NOT_INTERESTED', 'Said no interest or no need', 'The customer said they are not interested or do not need it.', 'Do not defend. Ask one curious question about how they keep accounts now, then close politely.',
    /(আগ্রহ নেই|আগ্রহী না|লাগবে না|দরকার নেই|দরকার হবে না|প্রয়োজন নেই|দরকার নাই|লাগবেনা|লাগবে না)/, 1, /(not-interested|declin|refus)/),
  db_rule_('NO_BUSINESS_YET', 'No business or not started', 'The customer has no running business yet, or the business is closed.', 'Tag these leads for a later campaign and keep the call short.',
    /(এখনো শুরু|ব্যবসা নেই|ব্যবসা করি না|ব্যবসা বন্ধ|দোকান নেই|শুরু করিনি|এখনো স্টার্ট|স্টার্ট করিনি|এখনো দোকান)/, 1, /(no-business|not-started|business-closed)/),
  db_rule_('DONT_REMEMBER_APP', 'Does not remember the app', 'The customer does not remember installing the app or who is calling.', 'Open with the exact trigger ("you installed Hishabee on [date]") and one clear benefit in 15 seconds.',
    /(ডাউনলোড করিনি|ইনস্টল করিনি|ইনস্টল দেইনি|মনে নেই|কে বলছেন|কিসের অ্যাপ|কোন অ্যাপ|কিসের কথা|কোন কোম্পানি)/, 1, /(not-remember|no-recollection)/),
  db_rule_('TOO_SMALL', 'Business too small to need it', 'The customer said the business is too small for accounts software.', 'Show one daily benefit that matters even for a tiny shop (baki, daily profit).',
    /(ছোট দোকান|ছোট ব্যবসা|হিসাব লাগে না|হিসাব রাখার দরকার নেই|এত বড় না|ছোট পরিসরে)/, 1, /(small-business|too-small)/),
  db_rule_('ALREADY_HAS_SOLUTION', 'Already uses another way', 'The customer already uses a ledger, another app or another software.', 'Ask what they use and what is missing, then position the one gap the app fills.',
    /(অন্য অ্যাপ|অন্য সফটওয়্যার|অন্য একটা অ্যাপ|খাতায় লিখি|খাতায় রাখি|খাতা ব্যবহার|আগে থেকে ব্যবহার|আগের অ্যাপ|অন্য সফট)/, 1, /(competitor|other-app|already-using)/),
  db_rule_('PRICE_CONCERN', 'Price is too high', 'The customer said the price or cost is too high.', 'Show value before price, then give one clear price with the term and the installment option.',
    /(দাম বেশি|বেশি টাকা|অনেক টাকা|কমান|কমিয়ে দিন|কম হয় না|খরচ বেশি|এত টাকা|টাকা বেশি|দাম কমান|আরও কম|কমে হয় না)/, 1, /(price-concern|expensive|negotiation)/),
  db_rule_('CASHFLOW', 'No cash right now', 'The customer cannot pay now (no cash, waiting for salary, sales are low).', 'Offer booking money or an installment and fix the payment date on the call.',
    /(টাকা নেই|টাকার চাপ|চাপে আছি|পুঁজি নেই|হাতে টাকা নেই|টাকা জমা|টাকা হলে|বেতন পেলে|মাস শেষে|বিক্রি নেই|বিক্রি কম|মন্দা)/, 1, /(financial-concern|cash-issue|no-money)/),
  db_rule_('WAITING_OFFER', 'Waiting for a better offer', 'The customer is waiting for a discount or a better deal.', 'Give a dated offer ("valid till Friday") so waiting costs them something.',
    /(অফার আসলে|ডিসকাউন্ট দিলে|কমালে নিব|ছাড় দিলে|অফার কবে|আরও কমে|অফার কি আছে|অফার দিলে|কমলে নিব)/, 1, /(waiting-offer|negotiation)/),
  db_rule_('TRUST_CONCERN', 'Trust or safety worry', 'The customer worried about fraud, data safety or who the caller is.', 'State company name, app name and where data is kept early and calmly. Offer office visit or video call.',
    /(বিশ্বাস হয় না|প্রতারণা|ফ্রড|স্ক্যাম|ঠকা|ভুয়া|সন্দেহ|ভরসা পাই না|ঠকিয়ে)/, 1, /(trust-issue|fraud|scam)/),
  db_rule_('HASSLE', 'Finds it hard or too much hassle', 'The customer thinks the app is hard, or has no time to learn it.', 'Offer a live screen share and promise the agent will enter the first entries together.',
    /(ঝামেলা|কঠিন|বুঝি না|পারি না|জটিল|শিখতে হবে|সময় নেই শিখ|চালাতে পারি না|বুঝতে পারি না)/, 1, /(difficult|hassle|technical-difficulty|complex)/),
  db_rule_('PAYMENT_TROUBLE', 'Payment method trouble', 'The customer has trouble with bKash, bank or mobile payment.', 'Offer another channel (bKash, Nagad, bank, office) and stay on the line until it is done.',
   /(বিকাশে সমস্যা|পেমেন্ট করতে পারছি না|পেমেন্ট হচ্ছে না|ব্যাংকে যেতে|পিন নাই|পিন ভুল|বিকাশ নেই|নগদ নেই|বিকাশ নাই|নগদ নাই)/, 1, /(payment-issue|payment-problem)/),
  db_rule_('WANTS_TRIAL', 'Wants to try first', 'The customer wants to use it free or try before paying.', 'Offer a guided trial on the call and a dated follow-up.',
    /(ট্রায়াল|ফ্রি ব্যবহার|ব্যবহার করে দেখি|আগে দেখি|দেখে নেই|চালিয়ে দেখি)/, 1, /(trial|free-use)/),
  db_rule_('LATER', 'Said "later" or "will think"', 'The customer postponed the decision without a reason.', 'Ask "what would you need to decide today?" and fix the next call date before ending.',
    /(পরে জানাব|পরে জানাবো|পরে বলব|পরে নিব|ভেবে দেখি|এখন না|পরে দেখি|পরে করব|ভাবছি|চিন্তা করে দেখি|সময় লাগবে|দেখি পরে)/, 1, /(call-later|postpone|will-think)/),
  db_rule_('SEND_INFO', 'Asked to send details instead', 'The customer asked for a message or WhatsApp instead of talking.', 'Treat as a soft no. Send one short message with one benefit and fix a follow-up date.',
    /(হোয়াটসঅ্যাপে পাঠান|মেসেজ দিন|মেসেজ করে দিন|লিংক পাঠান|পাঠিয়ে দিন|নাম্বারে পাঠান|হোয়াটসঅ্যাপ করে দিন|হোয়াটসঅ্যাপে দিন)/, 1, /(send-info|whatsapp)/)
];

// WHAT THE AGENT DID RIGHT
var DB_BEHAVIORS = [
  db_rule_('INTRO_COMPANY', 'Introduces self and company', 'The agent introduced self and the company at the start.', 'Say your name, "Hishabee" and why you are calling in the first 10 seconds.',
    /(হিসাবি|হিসাবী|হিসাব টেকনোলজি|হিসাবই|বিজনেস অ্যাডভাইজার|বিজনেস এডভাইজার|অ্যাডভাইজার)/, 1, null),
  db_rule_('ASKS_ABOUT_BUSINESS', 'Asks about the business', 'The agent asked questions about the customer business.', 'Ask what they sell, how they track it today and what hurts, before pitching.',
   /(কিসের ব্যবসা|কী ব্যবসা|কি ব্যবসা|কোন ব্যবসা|ব্যবসা করেন|দোকান কেমন|ব্যবসা কেমন|কি বিক্রি|কী বিক্রি|কত দিন ধরে|কতদিন ধরে|কয়জন কর্মচারী|কর্মচারী আছে|কী ধরনের|কি ধরনের|খাতা কলমে|নাকি খাতা|কিভাবে রাখেন|কীভাবে রাখেন|কিভাবে হিসাব|কত টাকার|কতজন)/, 1, /(business-inquiry|business-advisory|relationship-building)/),
  db_rule_('TAILORED_PITCH', 'Ties features to their business', 'The agent tied features to the customer own business.', 'Use the customer own product and own problem in every example.',
    /(আপনার ব্যবসার|আপনার দোকানে|আপনার জন্য|আপনার ব্যবসায়|আপনার মালামাল|আপনার বাকি)/, 3, null),
  db_rule_('LIVE_DEMO', 'Live demo or screen share', 'The agent ran a live demo or screen share.', 'Offer a two minute screen share on every serious call.',
   /(ডেমো|ক্রিন ?শেয়ার|শেয়ার করে (দেখ|দিচ্ছি)|দেখাই|দেখিয়ে|দেখাচ্ছি)/, 1, /(demo|screen-share)/),
  db_rule_('STEP_BY_STEP', 'Step by step guidance', 'The agent guided the customer step by step in the app.', 'Walk the customer through the first entry so they see it work.',
   /(ক্লিক কর|কিলিক|ট্যাপ|অপশনে|এন্ট্রি দিন|এড করুন|এড করেন|খুলুন|খোলেন|সিলেক্ট কর|চাপুন|নিচে যান|যাওয়ার পরে|যেতে হবে)/, 3, /(app-usage|app_training|app-training|training)/),
  db_rule_('OBJECTION_HANDLING', 'Handles objections', 'The agent answered a price, trust or usage worry.', 'Acknowledge the worry, answer it with one fact, then ask for the decision again.',
    /(সমস্যা নেই|চিন্তা করবেন না|চিন্তার কিছু নেই|বুঝতে পারছি|ঠিক বলেছেন|আপনার চিন্তা|নিশ্চিন্তে|ভয় নেই|ভয়ের কিছু নেই)/, 1, /(objection-handling|reassur)/),
  db_rule_('URGENCY_OFFER', 'Urgency or deadline offer', 'The agent used a deadline or limited offer to move the decision.', 'Give a reason to decide now: a dated offer or bonus.',
    /(আজকের|আজকেই|সীমিত|শেষ হয়ে যাবে|শুধু আজ|আজ পর্যন্ত|এই সপ্তাহ|আগামীকাল পর্যন্ত|শেষ দিন)/, 2, /(urgency|limited-offer)/),
  db_rule_('CLEAR_PRICING', 'States price and package clearly', 'The agent explained price and packages clearly.', 'State the package price and what it includes in two sentences.',
   /(হাজার|শ টাকা|শো টাকা|শত টাকা|পাঁচশ|চারশ|তিনশ|দুইশ|[0-9০-৯]{3,}|লাইফটাইম|লাইফস্টাইম|প্যাকেজ)/, 1, /(pricing|price)/),
  db_rule_('OFFERS_PAYMENT_OPTIONS', 'Explains payment options', 'The agent explained how to pay (bKash, Nagad, bank, installment).', 'Give the payment number and the steps, and stay on the line.',
   /(বিকাশ করে|বিকাশে|নগদে পাঠ|বিকাশ\/নগদ|মার্চেন্ট|কিস্তি|ব্যাংকে|পেমেন্ট করে|পেমেন্ট করবেন|পেমেন্টটা|পাঠাতে পারবেন)/, 1, /(payment)/),
  db_rule_('ASKS_FOR_DECISION', 'Asks for the decision', 'The agent asked the customer to decide or pay.', 'Ask a closing question: "which package should I activate today?"',
    /(কবে নিচ্ছেন|কখন নিচ্ছেন|নিবেন তো|নিতে চান|কোন প্যাকেজ|কোন প্যাকেজটা|পেমেন্ট করবেন|পেমেন্ট করে দিন|একটিভ করে দি|এখনই নিয়ে|আজকে নিচ্ছেন|সিদ্ধান্ত)/, 1, /(closing|conversion)/),
  db_rule_('NEXT_STEP_SET', 'Sets the next step', 'The agent fixed a clear next step (time, WhatsApp, payment).', 'End every call with a time or an action the customer agreed to.',
   /(হোয়াটস|হোয়াট্স|ওয়াটস|ওয়টস|ওয়ার্ক ?অ্যাপ|ওয়ার্ড ?অ্যাপ|ওঅ্যাপ|ফোন করব|কল করব|কল করছি|পাঠিয়ে দিচ্ছি|পাঠাচ্ছি|লাইনে থাকেন|কাল কল|কালকে কল|আবার কল|ফোন দিব|ফোন দিচ্ছি|নাম্বারটা দেন|নাম্বারটা দিন)/, 1, /(follow-up|follow_up|next-step)/),
  db_rule_('RAPPORT_EMPATHY', 'Warm and empathetic', 'The agent was warm and built rapport.', 'Use their name, ask about the day, and acknowledge their situation.',
    /(ভাইয়া|স্যার|আপু|আলহামদুলিল্লাহ|কেমন আছেন|ধন্যবাদ)/, 6, /(rapport|relationship-building|empathy)/)
];

// the behaviours that make up the Adoption Score of an agent
var DB_KEY_BEHAVIORS = ['INTRO_COMPANY', 'ASKS_ABOUT_BUSINESS', 'CLEAR_PRICING', 'OBJECTION_HANDLING', 'LIVE_DEMO', 'ASKS_FOR_DECISION', 'NEXT_STEP_SET'];

// WHAT THE AGENT GOT WRONG (found by checking what is missing in the call)
var DB_MISTAKES = [
  { c: 'M_NO_PRICE', l: 'Price not stated', d: 'A long sales call with no price or package amount spoken.', t: 'After the value is clear, say the package price and the term in two sentences.' },
  { c: 'M_NO_NEXT_STEP', l: 'No next step fixed', d: 'The call ended with no callback time, message or payment step.', t: 'End every call with a time or an action the customer agreed to.' },
  { c: 'M_OBJECTION_UNANSWERED', l: 'Objection not answered', d: 'The customer raised a worry (price, trust, hassle, later) and no reassurance was found.', t: 'Acknowledge the worry, answer it with one fact, then ask for the decision again.' },
  { c: 'M_GAVE_UP_EARLY', l: 'Gave up after the first no', d: 'A no or "later" came early and the call ended quickly with no answer.', t: 'Ask one question after a first no. Never end on the first objection.' },
  { c: 'M_NO_BUSINESS_QUESTION', l: 'Did not ask about the business', d: 'A call of two minutes or more with no question about the business.', t: 'Ask what they sell and how they track it today before pitching.' },
  { c: 'M_NO_DEMO', l: 'No demo offered', d: 'The customer found the app hard or unclear, or the call was long, and no demo or guided step was found.', t: 'Offer a two minute screen share and enter the first entry together.' },
  { c: 'M_NO_CLOSE', l: 'No closing question', d: 'Price was discussed but the agent never asked for the decision or payment.', t: 'Ask "which package should I activate today?" right after the price.' },
  { c: 'M_NO_URGENCY', l: 'No reason to decide now', d: 'Price was discussed but no deadline, offer or bonus was used.', t: 'Add a dated offer so waiting has a cost.' },
  { c: 'M_NO_INTRO', l: 'Company not introduced', d: 'The agent did not say the company name or role early.', t: 'Say your name, "Hishabee" and why you are calling in the first 10 seconds.' },
  { c: 'M_SLOW_FOLLOW_UP', l: 'Slow follow up', d: 'Days passed between calls to the same shop, or no call for days on an open pipeline shop.', t: 'Follow up within two days and keep the same story.' },
  { c: 'M_LOW_SCRIPT', l: 'Low script compliance', d: 'The system script compliance score of the call is low.', t: 'Review the script steps that were missed in this call.' }
];

// CUSTOMER TOPICS (one word each): what was talked about
var DB_TOPICS = [
  ['Price', /(দাম|প্রাইস|প্রাইজ|মূল্য|হাজার)/g, 2],
  ['Offer', /(অফার|ডিসকাউন্ট|কুপন|ছাড়)/g, 1],
  ['Lifetime', /(লাইফটাইম|লাইফস্টাইম|আজীবন)/g, 1],
  ['Renewal', /(রিনিউ|নবায়ন)/g, 1],
  ['Installment', /(কিস্তি|ইনস্টলমেন্ট|ফিফটি পার্সেন্ট|বুকিং)/g, 1],
  ['Payment', /(পেমেন্ট|বিকাশ|মার্চেন্ট|ব্যাংক)/g, 2],
  ['Trial', /(ট্রায়াল|ফ্রি ভার্সন)/g, 1],
  ['Demo', /(ডেমো|স্ক্রিন শেয়ার|দেখিয়ে|দেখাই)/g, 2],
  ['Training', /(ট্রেনিং|শিখিয়ে|গাইড)/g, 1],
  ['Stock', /(স্টক|ইনভেন্টরি|মালামাল)/g, 3],
  ['Product', /(পণ্য|প্রোডাক্ট)/g, 6],
  ['Baki', /(বাকি|বকেয়া|বাকী)/g, 3],
  ['Report', /(রিপোর্ট|লাভ ক্ষতি|লাভ-ক্ষতি)/g, 2],
  ['Ledger', /(খাতা|খাতায়)/g, 2],
  ['Backup', /(ব্যাকআপ|ফোন হারিয়|ডাটা হারা)/g, 1],
  ['Security', /(নিরাপদ|নিরাপত্তা|সিকিউর|প্রতারণা|বিশ্বাস|ভরসা|অ্যামাজন|সার্ভার)/g, 2],
  ['Website', /(ওয়েবসাইট|ডোমেইন|অনলাইন স্টোর)/g, 2],
  ['Online', /(অনলাইন|ফেসবুক পেজ)/g, 3],
  ['Offline', /(অফলাইন|ইন্টারনেট ছাড়া)/g, 1],
  ['Device', /(ডিভাইস|কম্পিউটার|ল্যাপটপ|একাধিক ফোন)/g, 2],
  ['Staff', /(কর্মচারী|স্টাফ|এমপ্লয়ি)/g, 2],
  ['Support', /(সাপোর্ট|সমস্যা হলে|হেল্প)/g, 2],
  ['Referral', /(রেফার|কমিশন)/g, 1],
  ['Manager', /(ম্যানেজার|সিনিয়র|স্যারের সাথে)/g, 1],
  ['WhatsApp', /(হোয়াটস|হোয়াট্স|ওয়াটস|ওয়টস|ওয়ার্ক ?অ্যাপ|ওয়ার্ড ?অ্যাপ|ওঅ্যাপ)/g, 1],
  ['Download', /(ডাউনলোড|ইনস্টল)/g, 1],
  ['Login', /(লগইন|লগআউট|পাসওয়ার্ড|ওটিপি)/g, 1],
  ['FollowUp', /(ফলো আপ|ফলোআপ|আবার ফোন|কল করব|ফোন করব)/g, 1]
];

// how the agent opened the call (first 260 characters)
var DB_HOOKS = [
  ['OFFER_FIRST', 'Opens with an offer', /(অফার|ডিসকাউন্ট)/],
  ['APP_DOWNLOAD_REFERENCE', 'Opens with the app download', /ডাউনলোড/],
  ['REGISTRATION_REFERENCE', 'Opens with registration or account', /(রেজিস্ট্রেশন|অ্যাকাউন্ট|একাউন্ট|খুলেছিলেন)/],
  ['FOLLOW_UP_REFERENCE', 'Opens with an earlier conversation', /(আগে কথা|কালকে|আগের|কল করেছিলাম|ফোন করেছিলাম|কথা হয়েছিল|কথা হচ্ছিল)/],
  ['SUPPORT_CHECK', 'Opens with how things are going', /(কেমন চলছে|কোনো সমস্যা|সমস্যা হচ্ছে|ফিডব্যাক|সহযোগিতা)/],
  ['STANDARD_INTRO', 'Greeting and intro only', /(বলছি|আসসালামু|হ্যালো|বলছিলাম)/]
];
var DB_HOOK_LABELS = { CUSTOMER_STARTED: 'Customer called in', NO_OPENING_HEARD: 'Opening not understood' };

// steps of a sales conversation, used to learn the typical winning order
var DB_FLOW = [
  ['Greeting and intro', /(আসসালামু|হ্যালো|বলছি|বিজনেস অ্যাডভাইজার)/],
  ['Asks about the business', /(কিসের ব্যবসা|কী ব্যবসা|কি ব্যবসা|ব্যবসা করেন|দোকান কেমন|ব্যবসা কেমন|খাতা কলমে|নাকি খাতা|কী ধরনের|কি ধরনের)/],
  ['Explains features', /(স্টক|বাকি|রিপোর্ট|লাভ ক্ষতি|ব্যাকআপ|ফিচার)/],
  ['Demo or guidance', /(ডেমো|ক্রিন ?শেয়ার|দেখাই|দেখিয়ে|ক্লিক কর|কিলিক)/],
  ['Price and package', DB_PRICE_RE],
  ['Offer or deadline', /(অফার|ডিসকাউন্ট|আজকের|আজকেই|সীমিত)/],
  ['Payment method', /(বিকাশ|মার্চেন্ট|কিস্তি|পেমেন্ট)/],
  ['Next step', /(হোয়াটস|হোয়াট্স|ওয়াটস|ওয়টস|ওয়ার্ক ?অ্যাপ|ওয়ার্ড ?অ্যাপ|ওঅ্যাপ|কল করব|ফোন করব|পাঠিয়ে দিচ্ছি|কাল কল)/]
];

// words in the WhatsApp screenshots of sold customers (text comes from OCR, Bangla and English mixed)
var DB_CHAT = [
  ['Payment number sent', /(মার্চেন্ট|bkash|বিকাশ|nagad|নগদ|merchant|account (no|number)|A\/C|bank name|payment)/i],
  ['Payment done', /(paid|payment (done|complete|received)|পেমেন্ট (করেছি|করা হয়েছে|হয়েছে)|টাকা পাঠিয়েছি|পাঠিয়ে দিয়েছি|trx ?id|transaction)/i],
  ['Price or package talk', /(lifetime|2k|2\.5k|৪৫০০|২০২৬|package|প্যাকেজ|টাকা|taka|bdt|৳)/i],
  ['Offer or discount', /(offer|discount|অফার|ডিসকাউন্ট|ছাড়)/i],
  ['Quotation or invoice', /(quotation|invoice|কোটেশন|ইনভয়েস|pdf)/i],
  ['Login or app help', /(login|otp|password|লগইন|ওটিপি|পাসওয়ার্ড|download|link)/i],
  ['Asks for time', /(time|সময়|পরে|kal|কাল|aktu|একটু)/i],
  ['Missed or voice call', /(missed|voice call|video call|no answer)/i]
];