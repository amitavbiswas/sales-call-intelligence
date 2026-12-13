/**
 * Dash_6_Pain.gs   (SMI Sales Dashboard, file 6 of 6)
 *
 * The PAIN POINT LIBRARY used by the Content plan page.
 *
 *  - A built in library of customer pain points (what the shop owner struggles with, what they want to
 *    achieve, how Hishabee solves it, the worry to answer, a Bangla hook, content formats, proof to show).
 *  - The library lives in the Dash_Pain tab. The marketing team can edit rows, add rows or upload a CSV
 *    from the dashboard. Built in rows are only added when their ID is missing, so edits are never overwritten.
 *  - Every pain point has "customer words": phrases looked for in the call transcripts. A call matches when
 *    one of the words is heard (and one of the optional "also needs" words, if given).
 *  - After each refresh the tab shows how many shops raised each pain point, how many bought and the revenue.
 *
 * Nothing here calls an AI or an API. It is plain phrase matching, so a result is only as good as the words.
 */

var DB_PAIN_HEAD = ['ID', 'Active', 'Need', 'Pain point', 'Customer words', 'Also needs', 'The customer issue', 'What they want to achieve',
  'How Hishabee solves it', 'Fit', 'Fear to answer', 'Hook line (Bangla)', 'Content formats', 'Proof to show', 'Industries', 'Source',
  'Shops raised (auto)', 'Sold (auto)', 'Sold revenue Tk (auto)'];
var DB_PAIN_KEYS = ['id', 'active', 'need', 'title', 'words', 'also', 'issue', 'want', 'how', 'fit', 'fear', 'hook', 'fmt', 'proof', 'ind', 'src'];

// need level summary (one per need code in DB_PROBLEMS)
var DB_NEED_BRIEF = {
  STOCK_TRACKING: ['Owners cannot see what is on the shelf without a hand count, so buying, pricing and theft checks are guesswork and items run out unnoticed.',
    'A live stock number for every product and a warning before an item runs out.',
    'Products carry quantity and value. Sales and purchases update stock by themselves, stock alerts warn early and stock history shows every change.'],
  CREDIT_BAKI: ['Credit is given to keep customers, then payment drifts. Amounts are kept in memory or on paper, asking is awkward and cash gets stuck with customers.',
    'Know exactly who owes what, ask without a quarrel and get the money back faster.',
    'A due ledger per customer and supplier, a dated record of each entry, an SMS to the customer on dues and payments, and due reports.'],
  CASH_EXPENSE: ['Sales look fine but cash is always short. Expenses are not written down, personal and shop money mix, and the closing cash never matches.',
    'See where the money goes every day and close the day with cash that matches.',
    'Cash box logs every cash in and out, the expense book groups costs under heads, and the home screen shows balance, sales and expense.'],
  PROFIT_LOSS: ['The owner sees cash coming in and assumes profit, but purchase cost, expenses and baki are never netted off, so real profit and loss are unknown.',
    'A true profit figure per day, month and product, and a clear view of what to push or drop.',
    'Profit and loss report (by transaction and by product), best selling products, sales and expense reports, all downloadable as PDF.'],
  MANUAL_LEDGER: ['Paper khata is slow, error prone and fragile. Pages get lost, torn or wet, old entries are hard to find and only the owner can read it.',
    'Replace the paper khata with something that cannot be lost, is quick to write and can be shared with staff.',
    'Entries by phone with cloud backup, search by customer and date, and access for staff or partners with their own login.'],
  DATA_SAFETY: ['A phone can be lost, broken or changed and the owner fears that all records go with it. Some also fear that others can see their numbers.',
    'Records that survive a lost phone and stay private.',
    'Data backup to the server with last backup time on screen, PIN lock, per person login with permissions, and use on a new phone after login.'],
  EMPLOYEE_CONTROL: ['The owner cannot watch the shop all day. Cash and stock can leak through staff and there is no record to prove it, so trust and control both suffer.',
    'Know who sold what and what the drawer should hold, without standing in the shop.',
    'Staff login with limited permissions, sales recorded per employee, stock history showing the device behind every change, and reports on the owner phone.'],
  INVOICE_BILLING: ['Billing is slow or looks unprofessional. Customers ask for memos, warranty proof or tax papers and the owner works from a calculator and loose slips.',
    'A fast bill at the counter and a receipt the customer can keep.',
    'Quick Sell with calculator, product list billing with barcode, printed or shared receipt, warranty at sale time and SMS to the customer.'],
  ONLINE_SALES: ['Orders arrive through Facebook inbox and phone calls and get lost. The owner wants a proper online shop, delivery tracking and fewer fake orders.',
    'One place for online orders, with a shop link customers trust.',
    'A free shop website at registration, order screen with status and invoice, delivery charge by location, fraud check by phone number and live chat links.'],
  MULTI_DEVICE_BUSINESS: ['The owner runs more than one shop, or shares the business with family or a partner, and needs the same numbers on several phones without mixing accounts.',
    'One view across shops and people, with each person seeing only what they should.',
    'Multiple shops under one login, separate account per shop, access for partners and staff, data synced across devices and a web app.'],
  TIME_SAVING: ['Hisab eats the evening. The owner sits late with a calculator and notebook after a full day in the shop.',
    'Finish the day close in minutes and get the evening back.',
    'Automatic totals, balances and reports instead of manual adding up.']
};

// ID, need, title, customer words, also needs, issue, want, how, fit, fear, Bangla hook, formats, proof, industries
var DB_PAIN_LIB = [
 ['S01', 'STOCK_TRACKING', 'Does not know how much stock is left', 'স্টক কত আছে|মাল কত আছে|কত মাল আছে|স্টক জানি না|স্টকের হিসাব|মালের হিসাব|কতটা মাল|মাল গুনতে|গুনে দেখ', '',
  'The owner cannot say what is on the shelf without counting by hand. Counting takes hours, so it is rare and the number is always out of date.',
  'Replace the occasional hand count with a live stock number for every product, checked from the phone.',
  'Add products with the opening quantity. Every sale and purchase then updates stock by itself. The stock screen shows quantity and value, with a stock report PDF.',
  'Strong', 'Entering hundreds of products will take too long.', 'আপনার দোকানে কোন পণ্য কত আছে, এখনই বলতে পারবেন?',
  'Reel (hand count vs phone), Static question hook, Tutorial (add products fast)', 'Screen recording of the stock screen updating after one sale', 'Grocery, Pharmacy, Hardware, Stationery'],
 ['S02', 'STOCK_TRACKING', 'Stock runs out before the owner knows', 'মাল শেষ হয়ে|স্টক শেষ|স্টক আউট|মাল ফুরিয়ে|মাল থাকে না|মাল নাই|সময়মতো মাল|অর্ডার দিতে দেরি', '',
  'A fast moving item finishes and the owner finds out when a customer asks. The sale is lost and the customer may not return.',
  'An early warning before the item finishes, so the reorder goes out in time.',
  'Set a stock alert quantity per product. The app notifies when stock falls to that level.',
  'Strong', 'Will the alert be right if some sales are not entered?', 'মাল শেষ হওয়ার আগেই জেনে যান, বিক্রি হারাবেন না',
  'Reel (customer leaves empty handed), Static, Short tutorial on stock alert', 'Screenshot of a low stock notification', 'Grocery, Pharmacy, Cosmetics'],
 ['S03', 'STOCK_TRACKING', 'Counted stock does not match the book', 'স্টক মিলে না|মাল মিলে না|মাল কম পড়ে|গরমিল|মাল কমে যায়|মাল কম হয়ে|হিসাব মিলে না', '',
  'Physical stock and the notebook disagree. The owner suspects theft, wrong billing or forgotten entries but cannot find where the gap starts.',
  'A trail of every stock movement, so a gap can be traced to a day and an action.',
  'Stock history logs each buy, sell, edit and delete, including which device did it, filterable by day, week and month.',
  'Strong', 'Staff may not enter every sale.', 'মালের হিসাব মেলে না? কোথায় গরমিল, এবার খুঁজে পাবেন',
  'Reel (month end mismatch story), Carousel (3 places stock leaks)', 'Stock history screen showing the device name', 'Hardware, Grocery, Auto parts'],
 ['S04', 'STOCK_TRACKING', 'Expired or dead stock sits unsold', 'মেয়াদ উত্তীর্ণ|মেয়াদ চলে যায়|মেয়াদ শেষ হয়ে যায়|এক্সপায়ার হয়ে|এক্সপায়ারি|পচে যায়|অচল মাল|ডেড স্টক|মাল পড়ে থাকে|বিক্রি হয় না', '',
  'Items pass their expiry or sit for months. The money is already gone and the owner finds out only when the shelf is cleaned.',
  'See what is close to expiry and what is not moving, and act before the loss.',
  'Expiry date is added at purchase time. The expiry screen lists products expiring soon and already expired. Stock and product reports show slow movers.',
  'Strong', 'Entering expiry on every purchase is extra work.', 'মেয়াদ শেষ হওয়ার আগেই জানুন কোন ওষুধ বা মাল ঝুঁকিতে',
  'Reel (expired batch on the shelf), Static, Tutorial (add expiry date)', 'Expiry list screenshot', 'Pharmacy, Grocery, Cosmetics, Bakery'],
 ['S05', 'STOCK_TRACKING', 'Does not know which products sell best', 'কোন মাল বেশি|কোনটা বেশি বিক্রি|কোন পণ্য চলে|বেশি চলে|বেস্ট সেলিং|কোনটা চলে না|কোন জিনিস বেশি|কোন ডিজাইন', '',
  'Money goes into stock but the owner cannot tell fast movers from slow ones, so buying follows habit and gut feeling.',
  'A ranking of best and worst sellers so the next purchase is the right size.',
  'Product and sales reports show best selling products and profit by product.',
  'Strong', 'Reports need correct entries to be trusted.', 'কোন পণ্যে টাকা ঘুরছে আর কোনটায় আটকে আছে, একনজরে দেখুন',
  'Static (best seller list), Reel, Carousel', 'Product report screenshot', 'Fashion, Cosmetics, Grocery'],
 ['S06', 'STOCK_TRACKING', 'Wholesale and retail price confusion', 'পাইকারি দাম|খুচরা দাম|পাইকারি আর খুচরা|হোলসেল|রিটেইল|দুই রকম দাম|দাম বদলায়|দাম বাড়ে', '',
  'The same item is sold at wholesale and retail rates and supplier prices keep changing, so staff quote the wrong price.',
  'The right price shown at sale time, and a record of what the item cost.',
  'Products carry sale price, purchase price and a wholesale option. Price and quantity can be edited in the cart.',
  'Partial', 'Supplier price changes still need an update.', 'পাইকারি আর খুচরা, দুই দামই থাকুক এক জায়গায়',
  'Static, Carousel', 'Product screen with wholesale option', 'Grocery, Hardware, Cosmetics'],
 ['S07', 'STOCK_TRACKING', 'Hard to find items among many small products', 'অনেক আইটেম|হাজার আইটেম|খুঁজে পেতে|বারকোড|স্ক্যান করে|ছোট ছোট জিনিস|অনেক রকম মাল|অনেক রকমের', '',
  'Thousands of small items make billing and counting slow, and the right item is hard to find in a rush.',
  'Find any item in seconds and bill without typing.',
  'Product list search, categories and barcode scan on products.',
  'Strong', 'Setting up barcodes for old stock takes time.', 'হাজারো আইটেমের মধ্যেও সেকেন্ডে পণ্য খুঁজে পান',
  'Reel (counter rush), Tutorial (barcode scan)', 'Screen recording of search and scan', 'Pharmacy, Hardware, Auto parts, Stationery'],
 ['S08', 'STOCK_TRACKING', 'Size and colour variants are hard to track', 'সাইজ|কালার|ভ্যারিয়েন্ট|রঙ|ডিজাইনের স্টক|সাইজ ধরে', '',
  'The same design comes in many sizes and colours and the book cannot say which size is left.',
  'Stock by variant so reorders match what sells.',
  'Variation products with their own quantities, plus stock reports.',
  'Partial', 'Setting up every variant is slow at first.', 'কোন সাইজ আর কোন রঙ শেষ, জানুন আগে থেকেই',
  'Reel (fashion counter), Static', 'Product with variants screenshot', 'Fashion, Cosmetics'],

 ['B01', 'CREDIT_BAKI', 'Customers do not pay baki on time', 'বাকি আদায়|বাকি টাকা পাই না|বাকি তুলতে|টাকা তুলতে পারি না|টাকা পাই না|বাকি পড়ে আছে|বাকি আটকে|টাকা আটকে|বাকি দিয়ে ফেলি', '',
  'Credit is given to keep customers, then payment drifts for weeks. The owner is short of cash for the next purchase while the money sits with customers.',
  'A system that tracks every due and prompts customers so collection happens without a fight.',
  'The baki khata keeps a ledger per customer. A due sale or payment sends an SMS to the customer, and collection is updated from the same screen.',
  'Strong', 'Customers may take an SMS badly.', 'বাকি চাইতে লজ্জা? অ্যাপ নিজেই মনে করিয়ে দেবে',
  'Reel (customer avoids the shop), Testimonial (collection improved), Static', 'Due SMS screenshot and a customer ledger screen', 'Grocery, Hardware, Construction, Furniture'],
 ['B02', 'CREDIT_BAKI', 'Forgets who owes how much', 'কে কত বাকি|কার কত বাকি|বাকির হিসাব মনে|মনে থাকে না|ভুলে যাই|ভুলে যায়|কত পাব|কত পাবো', 'বাকি|পাওনা|টাকা',
  'Dues live in memory and on scraps of paper. Amounts and dates are forgotten, so money is lost quietly.',
  'One list of every customer balance, always at hand.',
  'Per customer due ledger with history by day, week, month and year, searchable by name, plus a due report.',
  'Strong', 'Entering old dues takes a day.', 'কার কাছে কত পাবেন, এক ক্লিকে দেখুন',
  'Static, Reel, Carousel (3 signs you are losing baki)', 'Customer list with balances', 'Grocery, Mobile, Hardware'],
 ['B03', 'CREDIT_BAKI', 'Awkward to ask customers for money', 'চাইতে লজ্জা|চাইতে পারি না|তাগাদা|তাগাদা দিতে|রিমাইন্ডার|মনে করিয়ে|সম্পর্ক নষ্ট|চক্ষুলজ্জা', '',
  'The owner knows who owes but asking face to face hurts the relationship, so asking is delayed again and again.',
  'A polite, impersonal reminder that does not feel like begging.',
  'An SMS goes to the customer after each due entry and payment update. The message comes from the app, not from the owner.',
  'Strong', 'Will customers read the SMS?', 'মুখে বলতে লজ্জা লাগে? এসএমএসই বলে দেবে',
  'Reel (awkward talk at the counter), Testimonial', 'Sample customer SMS', 'Grocery, Furniture, Garments'],
 ['B04', 'CREDIT_BAKI', 'Supplier dues pile up', 'মহাজনের বাকি|মহাজন|পাইকারের বাকি|সাপ্লায়ার|দেনা|দিতে হবে|কোম্পানির বাকি|ডিলার', '',
  'What the owner owes suppliers is not tracked by date, so payments clash and trust with suppliers suffers.',
  'A clear list of who to pay, how much and by when.',
  'Due purchases are recorded against the supplier. Pay by tapping the supplier and entering the amount.',
  'Strong', 'Suppliers may not use the app.', 'কাকে কত দিতে হবে, কবে দিতে হবে, সব এক জায়গায়',
  'Static, Carousel', 'Supplier ledger screen', 'Construction, Hardware, Wholesale'],
 ['B05', 'CREDIT_BAKI', 'Customer disputes the baki amount', 'অস্বীকার|বলে দেয়নি|নেয়নি বলে|হিসাব নিয়ে ঝামেলা|ঝগড়া|বিবাদ|প্রমাণ নাই|লেখা নেই', '',
  'A customer says he never took the goods or has already paid. With a paper note the owner cannot prove otherwise.',
  'A dated record both sides can check.',
  'Every due entry has a date and amount, and the customer receives an SMS for it.',
  'Strong', 'Customers may ignore the SMS.', 'বাকির হিসাব নিয়ে আর ঝগড়া নয়, সব লেখা আছে তারিখ সহ',
  'Reel (dispute at the counter), Static', 'Ledger entry with date and amount', 'Grocery, Hardware, Furniture'],
 ['B06', 'CREDIT_BAKI', 'Cash is stuck in baki, no money to restock', 'পুঁজি আটকে|পুঁজি নাই|পুঁজির অভাব|টাকা ঘুরে না|ক্যাশ ফ্লো|মূলধন|টাকার অভাব|টাকা নাই', '',
  'Too much money sits in baki so the shop cannot buy fresh stock, which cuts sales further.',
  'See how much is stuck and collect the biggest dues first.',
  'The due report shows total receivable and who owes the most.',
  'Strong', 'Chasing big customers can cost sales.', 'আপনার টাকা কার কাছে আটকে আছে, এখনই জানুন',
  'Static, Reel, Carousel', 'Due report screenshot', 'Wholesale, Hardware, Construction'],

 ['C01', 'CASH_EXPENSE', 'Does not know where the money went', 'টাকা কোথায় যায়|টাকা কই যায়|টাকা থাকে না|খরচ কোথায়|কোথায় খরচ|টাকা হাতে থাকে না|কোথায় যে যায়', '',
  'Sales look fine but cash is always short and the owner cannot say where it went.',
  'Every expense written under a head so leaks become visible.',
  'The expense book has heads (default and custom), reason and date, filter by head and a PDF.',
  'Strong', 'Small expenses are easy to forget to enter.', 'বিক্রি তো ভালো, তাহলে টাকা যায় কোথায়?',
  'Reel, Static question hook, Carousel (where cash leaks)', 'Expense book screen', 'All'],
 ['C02', 'CASH_EXPENSE', 'Daily cash does not match at closing', 'ক্যাশ মিলে না|ক্যাশ কম|ক্যাশ বেশি|দিনের শেষে হিসাব|রাতে ক্যাশ|ক্যাশ মেলাতে|ক্যাশ গরমিল', '',
  'At closing the drawer and the notes disagree and nobody can say why.',
  'Closing cash that matches the entries.',
  'The cash box logs every cash in and out automatically, with manual in and out, and shows the balance on the home screen.',
  'Strong', 'Manual cash entries show in the cash box but not in the business report total.', 'দিন শেষে ক্যাশ মিলছে তো?',
  'Reel (counter at closing), Static', 'Cash box screen', 'Restaurant, Grocery, Pharmacy'],
 ['C03', 'CASH_EXPENSE', 'Shop money and personal money get mixed', 'ব্যক্তিগত খরচ|সংসারের খরচ|ঘরের খরচ|মিশে যায়|দোকানের টাকা সংসারে|নিজের খরচ|পকেট থেকে', '',
  'The owner takes money from the drawer for home needs and never writes it down, so the real shop result is lost.',
  'See owner withdrawals separately from shop costs.',
  'Record withdrawals under their own expense head and filter by head to see shop costs alone.',
  'Partial', 'Owners may not want to write personal spending.', 'দোকানের টাকা আর সংসারের টাকা আলাদা রাখুন',
  'Static, Carousel', 'Expense head list', 'Grocery, Small shops'],
 ['C04', 'CASH_EXPENSE', 'Rent, salary and bills are not tracked', 'দোকান ভাড়া|বেতন|বিদ্যুৎ বিল|বিলের হিসাব|মাসিক খরচ|ভাড়া দিতে|কর্মচারীর বেতন|বেতন দিতে', '',
  'Fixed monthly costs are paid from the drawer and never added up, so margins look better than they are.',
  'One monthly view of every fixed cost against sales.',
  'Custom expense heads for rent, salary and utilities, with day, week and month totals.',
  'Strong', 'Needs a habit of entering at payment time.', 'মাসের শেষে খরচের পুরো হিসাব এক পাতায়',
  'Static, Carousel', 'Monthly expense report', 'Restaurant, Furniture, Fashion'],

 ['P01', 'PROFIT_LOSS', 'Sells a lot but cannot tell the profit', 'লাভ হচ্ছে কিনা|লাভ বুঝি না|লাভ কত হয়|লাভ বুঝতে|বিক্রি হয় কিন্তু লাভ|লাভ থাকে না|কত লাভ|লাভ কত', '',
  'Cash comes in every day and the owner assumes profit, but purchase cost, expenses and baki are never netted off.',
  'A true profit figure per day, month and product.',
  'Profit and loss report by transaction and by product. It needs the purchase price on each product.',
  'Strong', 'Needs the purchase price entered for every product.', 'বিক্রি হচ্ছে, কিন্তু লাভ কত? আজই জানুন',
  'Reel, Static question hook, Testimonial', 'Profit and loss report screenshot', 'Agro, Grocery, Fashion'],
 ['P02', 'PROFIT_LOSS', 'Suspects the business is running at a loss', 'লস হচ্ছে|লোকসান হচ্ছে|ক্ষতি হচ্ছে|লসে|লস খাচ্ছি|লোকসানে', '',
  'The owner feels the business is slipping but has no figure to confirm or fix it.',
  'Find which products or costs cause the loss.',
  'Product wise profit and loss shows loss makers, and the expense report shows cost growth.',
  'Strong', 'The numbers may be uncomfortable.', 'লোকসান কোথায় হচ্ছে, সংখ্যা দিয়ে দেখুন',
  'Static, Reel', 'Product wise profit screen', 'All'],
 ['P03', 'PROFIT_LOSS', 'Needs credible reports for a bank or lender', 'ব্যাংক লোন|লোন নিতে|ঋণ|ব্যাংকে দেখাতে|রিপোর্ট দেখাতে|ঋণের জন্য|পুঁজি লোন', '',
  'A lender asks for proof of sales and profit and the owner has only notebooks.',
  'Printable reports that look credible.',
  'Sales, profit and loss, expense and stock reports download as PDF. This also supports Puji funding conversations.',
  'Strong', 'A lender may still want more documents.', 'ব্যাংক চাইলে দেখানোর মতো হিসাব আছে তো?',
  'Static, Carousel, Reel', 'Sample PDF report', 'Wholesale, Furniture, Construction'],
 ['P04', 'PROFIT_LOSS', 'Wants to grow but has no numbers', 'ব্যবসা বড় করতে|ব্যবসা বাড়াতে|গ্রোথ|বড় করতে চাই|নতুন দোকান|এক্সপ্যান্ড|ব্যবসা বড়', '',
  'The owner wants a second shop or a bigger range but cannot see which product or customer drives profit.',
  'Decide where to put the next taka with real numbers.',
  'Best customer and best product reports and profit by product.',
  'Strong', 'Reports only help if entries are complete.', 'ব্যবসা বড় করতে চান? আগে জানুন কোনটা থেকে লাভ আসছে',
  'Carousel, Reel, Testimonial', 'Best customer report', 'All'],

 ['M01', 'MANUAL_LEDGER', 'Paper khata is slow and full of mistakes', 'খাতায় লিখি|খাতায় লিখতে|খাতায় হিসাব|হাতে লিখে|খাতা কলম|লিখতে সময়|যোগ বিয়োগ', '',
  'Every sale and due is written by hand and added with a calculator. Slips creep in and nobody sees them until month end.',
  'Replace the notebook with entries that add themselves up.',
  'Quick Sell with a calculator, sales and purchase books, and automatic balances.',
  'Strong', 'The shop is used to the notebook.', 'খাতা কলমের দিন শেষ, এবার ফোনেই হিসাব',
  'Reel (khata vs phone), Static, Before and after table', 'Side by side of one day in the khata and in the app', 'Grocery, Small shops'],
 ['M02', 'MANUAL_LEDGER', 'Khata lost, torn or damaged', 'খাতা হারিয়ে|খাতা ছিঁড়ে|খাতা ছিড়ে|খাতা পুড়ে|পানিতে ভিজে|খাতা নষ্ট|খাতা হারাল|খাতা চুরি', '',
  'A single lost or wet notebook can erase months of dues and records.',
  'Records that cannot be lost.',
  'Entries are backed up to the server and can be used again after login on another phone.',
  'Strong', 'Is the data really safe on a phone?', 'খাতা হারালে সব শেষ? অ্যাপে ব্যাকআপ থাকে সবসময়',
  'Reel (khata lost), Static', 'Backup button and last backup time', 'All'],
 ['M03', 'MANUAL_LEDGER', 'Old entries are hard to find', 'পুরনো হিসাব|খুঁজে পাই না|খুঁজতে|পাতা উল্টে|আগের হিসাব|খুঁজে বের', '',
  'Finding one old entry means turning pages and arguing about dates.',
  'Find any customer or date in seconds.',
  'Search by customer name and filter by day, week, month, year or custom dates.',
  'Strong', 'None raised often.', 'পুরনো হিসাব খুঁজতে আর পাতা উল্টাতে হবে না',
  'Static, Short reel', 'Search recording', 'All'],
 ['M04', 'MANUAL_LEDGER', 'Only the owner can read the khata', 'আমি ছাড়া কেউ|আমিই বুঝি|কেউ বুঝে না|ছেলে বুঝে না|অন্য কেউ দেখতে|হাতে দিতে পারি না', '',
  'The owner cannot step away because nobody else understands the notebook.',
  'A record that a manager or family member can use without help.',
  'Give staff or partners their own login and permissions, and the ledger is readable by anyone allowed.',
  'Partial', 'Owner may not want others to see profit.', 'আপনি না থাকলেও দোকানের হিসাব চলবে',
  'Reel, Static', 'App access screen', 'All'],

 ['D01', 'DATA_SAFETY', 'Phone lost, broken or changed', 'ফোন হারিয়ে|ফোন হারালে|ফোন নষ্ট|ফোন চুরি|ফোন বদল|ফোন চেঞ্জ|নতুন ফোন|ফোন পড়ে|ফোন ভেঙে', '',
  'The whole business record sits on one phone. If it is lost, dropped or replaced, the owner fears that everything goes.',
  'Records that survive the phone.',
  'Backup sends data to the server. The home screen shows the last backup time, and the data returns after login on a new phone.',
  'Strong', 'Backup needs to be done regularly.', 'ফোন হারালেও হিসাব হারাবে না',
  'Reel (phone drops), Static', 'Backup screen with last backup time', 'All'],
 ['D02', 'DATA_SAFETY', 'Fear that others can see or steal the data', 'ডাটা নিরাপদ|ডেটা নিরাপদ|তথ্য নিরাপদ|ডাটা সিকিউর|ডেটা সিকিউর|কেউ দেখে ফেলবে|অন্য কেউ দেখবে|তথ্য চুরি|ডাটা চুরি|ডেটা চুরি|ডাটা লিক', '',
  'Sales, profit and dues are private. The owner worries that staff, rivals or the company can see them.',
  'Control over who sees what.',
  'PIN lock on the app, per person login, and permission control by role.',
  'Strong', 'Wants to know where the data is stored.', 'আপনার হিসাব দেখবেন শুধু আপনি, অন্য কেউ নয়',
  'Static, Carousel', 'PIN and permission screens', 'All'],
 ['D03', 'DATA_SAFETY', 'Internet is weak or unavailable in the shop', 'নেট না থাকলে|ইন্টারনেট নেই|ইন্টারনেট থাকে না|নেট থাকে না|অফলাইন|নেট নাই|নেটওয়ার্ক|নেট সমস্যা', '',
  'Network drops in the market or the shop. The owner fears the app stops working at a busy moment.',
  'Keep billing and entries going without internet.',
  'The app holds data offline and syncs when the connection returns.',
  'Strong', 'Will offline entries be lost?', 'নেট নেই? তবু হিসাব থামবে না',
  'Reel (network down), Static', 'Offline entry then sync', 'Rural shops, Markets'],

 ['E01', 'EMPLOYEE_CONTROL', 'Staff skim cash or steal', 'চুরি করে|চুরি হয়|চুরি করছে|টাকা সরায়|টাকা মারে|টাকা মেরে|হাতিয়ে|কর্মচারী চুরি|ক্যাশ থেকে টাকা', '',
  'The owner suspects cash or stock leaks through staff but has no record to prove it, so he either keeps watching or accepts the loss.',
  'Know who sold what and what cash should be in the drawer, without standing there.',
  'Every sale can carry the employee name. Stock history shows which device made each change, and permissions keep staff away from reports and deletes.',
  'Strong', 'Staff may resist being tracked.', 'দোকানে না থেকেও জানুন কে কী বিক্রি করল',
  'Reel (owner away, cash short), Testimonial, Carousel (3 leaks staff cause)', 'Employee access setup and employee sales report', 'Grocery, Mobile, Pharmacy, Fashion'],
 ['E02', 'EMPLOYEE_CONTROL', 'Owner cannot be in the shop all day', 'দোকানে থাকতে পারি না|বাইরে থাকি|আমি না থাকলে|নজর রাখ|সারাদিন বসতে|দোকানে বসতে পারি না|বাইরে যেতে হয়|মার্কেটে যেতে হয়', '',
  'The owner has to go to the market, the bank or home and the shop runs blind.',
  'See the shop from the phone.',
  'Reports, cash and stock can be viewed from anywhere through cloud sync.',
  'Strong', 'Needs staff to enter sales on time.', 'দোকানের বাইরে থেকেও দোকানের খবর রাখুন',
  'Reel, Static', 'Home screen stats on the owner phone', 'All'],
 ['E03', 'EMPLOYEE_CONTROL', 'Staff give discounts or sell at the wrong price', 'কম দামে বিক্রি|ছাড় দিয়ে|দাম কমিয়ে|দাম ভুল|বেশি দাম নেয়|নিজের মতো দাম', '',
  'Staff sell below price to please customers or for a favour and the owner sees the loss only later.',
  'See the price and discount on every bill.',
  'Each sale shows price and discount, and edits show in the history.',
  'Partial', 'The app records price changes but cannot stop them.', 'কে কত দামে বিক্রি করল, প্রতিটি বিলেই দেখুন',
  'Static, Reel', 'Sale entry with discount', 'Mobile, Fashion, Hardware'],
 ['E04', 'EMPLOYEE_CONTROL', 'Wants to limit what each staff member sees', 'সবাই দেখতে|সব দেখতে পারবে|লাভ দেখতে পারবে|স্টাফ দেখলে|কর্মচারী দেখতে পারবে|লাভের হিসাব দেখে ফেলবে', '',
  'Staff need to enter sales but the owner does not want them to see profit, dues or reports.',
  'Give each person only the access they need.',
  'App access: add a user, choose a role and set per feature permissions. Staff log in with their own number and PIN.',
  'Strong', 'The user must log out before access is removed.', 'স্টাফ শুধু ততটুকুই দেখবে, যতটুকু আপনি চান',
  'Tutorial, Static, Reel', 'Role permission screen', 'All'],
 ['E05', 'EMPLOYEE_CONTROL', 'Cannot tell which staff sells the most', 'কে বেশি বিক্রি|কর্মচারীর হিসাব|কে কত বিক্রি|সেরা কর্মচারী|সেলসম্যান|কমিশনের হিসাব', '',
  'The owner wants to reward the best seller and cannot prove who it is.',
  'A fair ranking of staff by sales.',
  'The best employee report works when the employee is entered on sales.',
  'Strong', 'Staff must be selected on each sale.', 'সেরা কর্মচারী কে, এবার সংখ্যাই বলে দেবে',
  'Static, Carousel', 'Best employee report', 'Fashion, Mobile, Furniture'],
 ['E06', 'EMPLOYEE_CONTROL', 'Salary, advance and attendance disputes', 'অ্যাডভান্স|হাজিরা|উপস্থিতি|বেতনের হিসাব|বেতন কাটা|বেতন নিয়ে', '',
  'Advance, leave and pay are remembered differently by the owner and the employee.',
  'A written record of pay and advance.',
  'Record salary and advance under custom expense heads. The app has no attendance feature, so do not promise one.',
  'Weak', 'No attendance tracking.', 'বেতন আর অ্যাডভান্সের হিসাবে আর ভুল বোঝাবুঝি নয়',
  'Static', 'Expense head list', 'Restaurant, Fashion'],

 ['I01', 'INVOICE_BILLING', 'Wants a proper printed memo or receipt', 'মেমো|ক্যাশ মেমো|রসিদ|প্রিন্টার', '',
  'Customers expect a memo and the shop hands over handwritten slips or nothing.',
  'A clean receipt that makes the shop look established.',
  'Print or share a receipt after each sale or purchase. The shop name and number appear on it.',
  'Strong', 'Needs a printer for paper copies.', 'প্রতিটি বিক্রির সাথে পেশাদার মেমো, এক ক্লিকে',
  'Static, Reel, Tutorial', 'Sample receipt', 'Furniture, Electronics, Pharmacy'],
 ['I02', 'INVOICE_BILLING', 'Billing is slow at the counter', 'লাইন লেগে|ভিড় হলে|দ্রুত বিল|বিল করতে সময়|কাস্টমার দাঁড়িয়ে', '',
  'Customers wait while the bill is added by hand and some walk away.',
  'A bill in seconds.',
  'Quick Sell with calculator, or product list billing with barcode.',
  'Strong', 'Slows down if products are not set up.', 'ভিড়ের মধ্যেও বিল হবে মুহূর্তে',
  'Reel (counter rush), Tutorial', 'Timed billing recording', 'Pharmacy, Grocery, Stationery, Restaurant'],
 ['I03', 'INVOICE_BILLING', 'Customers ask for warranty or return proof', 'ওয়ারেন্টি|গ্যারান্টি|রিটার্ন|ফেরত|বিক্রির প্রমাণ|সিরিয়াল|আইএমইআই', '',
  'A customer returns with a fault and nobody can prove the sale date or the warranty.',
  'A record of what was sold, when, and how long it is covered.',
  'Warranty is added at sale time and shows the expiry. Returns can be recorded in the sale book.',
  'Strong', 'Serial number tracking is not a full feature.', 'ওয়ারেন্টির হিসাব রাখুন, ঝামেলা এড়ান',
  'Static, Reel', 'Warranty screen', 'Electronics, Mobile'],
 ['I04', 'INVOICE_BILLING', 'VAT, tax and trade licence paperwork', 'ভ্যাট|ট্যাক্স|টিআইএন|ট্রেড লাইসেন্স|এনবিআর', '',
  'The owner worries about tax papers and has no clean sales record to start from.',
  'Clean sales and purchase records to hand to an accountant.',
  'Products can carry VAT and discount, and reports download as PDF. It is not a tax return tool.',
  'Partial', 'Do not promise tax filing.', 'কর হিসাবের আগে নিজের বিক্রির হিসাব গুছিয়ে নিন',
  'Static, Carousel', 'Sales report PDF', 'Electronics, Furniture'],
 ['I05', 'INVOICE_BILLING', 'Wants to send the bill by SMS or share it', 'বিল পাঠাতে|রসিদ পাঠাতে|মেসেজে বিল|এসএমএসে বিল|বিল শেয়ার', '',
  'Customers who buy on phone or by delivery want the bill sent to them.',
  'A bill that reaches the customer without extra work.',
  'Free transactional SMS on a sale and a share option for the receipt.',
  'Strong', 'SMS credit is limited.', 'বিল পাঠান কাস্টমারের ফোনে, কাগজ ছাড়াই',
  'Static, Short reel', 'Shared receipt screenshot', 'Online sellers, Electronics'],

 ['O01', 'ONLINE_SALES', 'Facebook page and inbox orders are messy', 'ফেসবুক পেজ|ইনবক্স|মেসেজে অর্ডার|অর্ডার মিস|অর্ডার ভুলে|ইনবক্সে অর্ডার|পেজে অর্ডার|ফেসবুকে বিক্রি|এফ কমার্স', '',
  'Orders come through inbox, calls and comments and some are missed or mixed up.',
  'All orders in one place with a clear status.',
  'The online shop shows every order with status and invoice, and links to WhatsApp or Facebook page chat.',
  'Strong', 'Customers may still prefer the inbox.', 'ইনবক্সে অর্ডার হারিয়ে যায়? সব অর্ডার এক স্ক্রিনে',
  'Reel (inbox chaos), Static, Tutorial', 'Order list screenshot', 'Online sellers, Fashion, Cosmetics'],
 ['O02', 'ONLINE_SALES', 'Wants an own website or online store', 'ওয়েবসাইট চাই|নিজের ওয়েবসাইট|নিজস্ব ওয়েবসাইট|নিজের সাইট|নিজস্ব সাইট|অনলাইন স্টোর চাই|অনলাইনে দোকান|ডোমেইন কিনতে|নিজের অ্যাপ', '',
  'The owner wants a shop link that looks trusted, instead of selling only through a page.',
  'A branded online shop without hiring a developer.',
  'A free shop website with a subdomain at registration, custom domain request, logo and banner, and a demo branded app.',
  'Strong', 'Unsure customers will visit the site.', 'আপনার দোকান এখন অনলাইনেও, ১ মিনিটে',
  'Reel, Static, Tutorial', 'Shop website and QR code', 'Fashion, Furniture, Cosmetics, Electronics'],
 ['O03', 'ONLINE_SALES', 'Courier, delivery and cash on delivery hassle', 'কুরিয়ার|ডেলিভারি|ক্যাশ অন ডেলিভারি|সিওডি|পাঠাও|স্টেডফাস্ট|রেডেক্স|পেপারফ্লাই|রিটার্ন আসে|ফেক অর্ডার', '',
  'Returned parcels, fake orders and unclear delivery charges eat the margin.',
  'Fewer fake orders and clear delivery costs.',
  'Delivery charge by location, order status and a fraud check by customer number. There is no courier integration, so do not promise one.',
  'Partial', 'Courier booking is outside the app.', 'ফেক অর্ডার চিনুন অর্ডার নেওয়ার আগেই',
  'Static, Reel', 'Fraud check screen', 'Online sellers'],
 ['O04', 'ONLINE_SALES', 'Online and shop stock go out of sync', 'অনলাইনে আর দোকানে|দুই জায়গায় স্টক|সিঙ্ক|অনলাইন স্টক|অনলাইনে মাল শেষ', '',
  'The item sells in the shop but still shows on the page, or the other way round.',
  'One stock number for shop and online.',
  'Products and stock live in one place and product updates sync to the online shop.',
  'Strong', 'Needs entries to be on time.', 'দোকান আর অনলাইন, স্টক একটাই',
  'Reel, Static', 'Product publish toggle', 'Fashion, Electronics'],

 ['MD1', 'MULTI_DEVICE_BUSINESS', 'Runs more than one shop or branch', 'ব্রাঞ্চ|শাখা|আরেকটা দোকান|দুইটা দোকান|দুটো দোকান|তিনটা দোকান|আলাদা দোকান|আরেক দোকান', '',
  'Each shop keeps its own notes and the owner cannot see the whole business in one place.',
  'Each shop separate, the owner in control of all.',
  'Multiple shops under one login, with a separate account per shop. Each shop needs its own subscription.',
  'Strong', 'Cost per shop.', 'একাধিক দোকান? এক ফোনেই সব সামলান',
  'Reel, Static', 'Shop switch screen', 'Grocery, Fashion, Restaurant'],
 ['MD2', 'MULTI_DEVICE_BUSINESS', 'Needs the same data on more than one phone or computer', 'দুইটা ফোন|দুই ফোনে|কম্পিউটারে চালাতে|ল্যাপটপে চালাতে|পিসিতে|অন্য ফোনে|আরেকটা ফোনে', '',
  'Owner and staff each need the same numbers on their own device.',
  'One set of data on every device.',
  'Data syncs across devices after backup, and a web app link is available.',
  'Strong', 'Backup must be done for sync.', 'ফোনে হোক বা কম্পিউটারে, হিসাব একই',
  'Static, Tutorial', 'Sync between two devices', 'All'],
 ['MD3', 'MULTI_DEVICE_BUSINESS', 'Partner or family shares the business', 'পার্টনার|ভাই মিলে|ছেলে দেখে|স্ত্রী|বউ|একসাথে ব্যবসা|বাবা দেখেন', '',
  'Family members run the counter in turns and each keeps own notes.',
  'A shared record with each person seeing what suits their role.',
  'Give each person access with their own number and PIN.',
  'Strong', 'Family may not agree on who sees what.', 'পরিবার মিলে ব্যবসা? হিসাব থাকুক সবার কাছে',
  'Reel, Static', 'Access list', 'Family shops'],

 ['T01', 'TIME_SAVING', 'Hisab eats up the evening', 'রাতে বসে হিসাব|রাত জেগে|ঘণ্টা লাগে|ঘন্টা লাগে|সময় নষ্ট|হিসাব করতে করতে|সারাদিন হিসাব', '',
  'After a full day in the shop the owner sits for an hour or more adding up slips.',
  'Close the day in minutes.',
  'Automatic totals and reports replace manual adding up.',
  'Strong', 'Needs entries during the day.', 'রাত জেগে হিসাব মেলানোর দিন শেষ',
  'Reel (late night counting), Static', 'Daily report in one screen', 'All'],

 ['X01', 'OTHER', 'Afraid the app is too hard to use', 'পারব না|পারবো না|বুঝি না|বয়স হয়েছে|টেকনোলজি বুঝি|কঠিন লাগে|জটিল লাগে|ফোন চালাতে পারি না|ফোন চালাতে জানি না|ফোন বুঝি না', '',
  'The owner or staff are not used to smartphones and expect a complicated app.',
  'Something simple enough to start today.',
  'The app is fully in Bangla, Quick Sell needs a few taps and support is on WhatsApp and in app live chat.',
  'Strong', 'Staff learning time.', 'বাংলায় সহজ, যে কেউ পারবেন',
  'Reel (older shop owner), Testimonial, Tutorial', 'First sale in under a minute', 'All'],
 ['X02', 'OTHER', 'Already uses another khata app or Excel', 'টালিখাতা|ট্যালিখাতা|বাকির খাতা অ্যাপ|ডিজিটাল খাতা|অন্য অ্যাপ|এক্সেল|আরেকটা অ্যাপ|আগে ব্যবহার', '',
  'The shop keeps dues in one app, stock in another and sales in a sheet.',
  'One place for everything.',
  'Sales, purchases, stock, dues, expenses, reports and an online shop in one app. Do not name competitors in ads.',
  'Strong', 'Moving old data across.', 'কয়টা অ্যাপ লাগে? একটাতেই সব',
  'Static, Carousel', 'Feature comparison without brand names', 'All'],
 ['X03', 'OTHER', 'Wants extra income from mobile recharge', 'টপ আপ|টপআপ|রিচার্জ|ফ্লেক্সিলোড|ফ্লেক্সি|বাড়তি আয়', '',
  'Shops with walk in traffic want a small extra income without extra stock.',
  'Earn a commission on recharge from the same app.',
  'Top-Up inside the app for the main operators, paid with bKash, with a commission on each recharge.',
  'Strong', 'Commission is small per recharge.', 'দোকানে বসেই বাড়তি আয়, মোবাইল রিচার্জে',
  'Static, Reel', 'Top-Up screen', 'Mobile, Grocery, Stationery']
];

// ---------------------------------------------------------------------------
// SHEET: Dash_Pain
// ---------------------------------------------------------------------------

function db_painRowOf_(lib) {
  return [lib[0], 'Yes', lib[1], lib[2], lib[3], lib[4], lib[5], lib[6], lib[7], lib[8], lib[9], lib[10], lib[11], lib[12], lib[13], 'Built-in'];
}

/** Creates the tab on first use and adds built in rows whose ID is missing. Never overwrites an edited row. */
function db_painSeed_() {
  var ss = db_ss_(), sh = ss.getSheetByName(DB.OUT.PAIN), created = false;
  if (!sh) {
    sh = ss.insertSheet(DB.OUT.PAIN); created = true;
    sh.getRange(1, 1, 1, DB_PAIN_HEAD.length).setValues([DB_PAIN_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    [60, 60, 170, 260, 320, 140, 340, 300, 340, 70, 220, 300, 240, 240, 200, 80, 90, 80, 110].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
    sh.getRange(1, 1).setNote('Do not delete rows. Set Active to No instead. Customer words are separated by | (or a comma). A call matches when any customer word is heard (and any Also needs word, if given). The last three columns are filled by the refresh.');
  }
  var have = {};
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { have[String(r[0]).trim()] = 1; });
  var add = [];
  DB_PAIN_LIB.forEach(function (l) { if (!have[l[0]]) add.push(db_painRowOf_(l)); });
  if (add.length) {
    var start = Math.max(sh.getLastRow(), 1) + 1;
    sh.getRange(start, 1, add.length, add[0].length).setNumberFormat('@').setValues(add);
    sh.getRange(start, 1, add.length, add[0].length).setWrap(true).setVerticalAlignment('top');
  }
  return { created: created, added: add.length };
}

function db_painSplit_(s) {
  return String(s == null ? '' : s).replace(/[‌‍]/g, '').split(/[|;\n]+|,\s*(?=[^\s,])/).map(function (x) { return x.trim().replace(/\s+/g, ' '); }).filter(function (x) { return x.length >= 2; }).slice(0, 80);
}
function db_painEsc_(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function db_painRe_(words) { return words.length ? new RegExp('(?:' + words.map(db_painEsc_).join('|') + ')') : null; }

function db_painNeedIdx_(txt) {
  var t = String(txt || '').trim().toLowerCase();
  if (!t) return -1;
  for (var i = 0; i < DB_PROBLEMS.length; i++) if (DB_PROBLEMS[i].c.toLowerCase() === t || DB_PROBLEMS[i].l.toLowerCase() === t) return i;
  return -1;
}

/** Reads the tab into definitions and rule objects (rule.re is not global, so test() and exec() are safe). */
function db_painLoad_() {
  var sh = db_ss_().getSheetByName(DB.OUT.PAIN);
  var defs = [], rules = [];
  if (!sh || sh.getLastRow() < 2) return { defs: defs, rules: rules };
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, DB_PAIN_KEYS.length).getValues();
  for (var i = 0; i < vals.length && defs.length < 400; i++) {
    var o = {};
    DB_PAIN_KEYS.forEach(function (k, j) { o[k] = String(vals[i][j] == null ? '' : vals[i][j]).trim(); });
    if (!o.id || !o.title) continue;
    if (/^(no|n|false|0)$/i.test(o.active)) continue;
    o.row = i + 2;
    o.words = db_painSplit_(o.words); o.also = db_painSplit_(o.also);
    var re = db_painRe_(o.words);
    if (!re) continue;
    o.ndx = db_painNeedIdx_(o.need);
    var rule = { c: o.id, l: o.title, d: o.issue, t: o.how, re: re, g: new RegExp(re.source, 'g'), min: 1, kt: null, also: db_painRe_(o.also), need: o.ndx };
    defs.push(o); rules.push(rule);
  }
  return { defs: defs, rules: rules };
}

/** Compact definitions for the snapshot (the page needs the text, not the regex). */
function db_painDefsForSnap_(defs) {
  return defs.map(function (o) {
    return { id: o.id, t: o.title, nd: o.ndx, issue: o.issue, want: o.want, how: o.how, fit: o.fit, fear: o.fear, hook: o.hook, fmt: o.fmt, proof: o.proof, ind: o.ind, src: o.src, words: o.words, also: o.also };
  });
}

/** Writes shops, sold and revenue back to the tab (columns Q to S). */
function db_painWriteBack_(defs, shops) {
  var sh = db_ss_().getSheetByName(DB.OUT.PAIN);
  if (!sh || !defs.length) return;
  var st = defs.map(function () { return [0, 0, 0]; });
  shops.forEach(function (s) {
    if (s.pv || !s.pn) return;
    s.pn.forEach(function (k) { var r = st[k]; if (!r) return; r[0]++; if (s.g === 'S') { r[1]++; r[2] += s.am || 0; } });
  });
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return;
  var out = []; for (var r = 2; r <= lastRow; r++) out.push(['', '', '']);
  defs.forEach(function (o, i) { out[o.row - 2] = st[i]; });
  sh.getRange(2, 17, out.length, 3).setValues(out);
}

/** Add or update rows sent from the dashboard (the Library tab). Match on ID, then on exact title. */
function db_painSave_(rows) {
  if (!rows || !rows.length) throw new Error('Nothing to save.');
  if (rows.length > 500) throw new Error('Send at most 500 rows at a time.');
  db_painSeed_();
  var sh = db_ss_().getSheetByName(DB.OUT.PAIN), last = sh.getLastRow();
  var cur = last > 1 ? sh.getRange(2, 1, last - 1, 4).getValues() : [];
  var byId = {}, byTitle = {}, maxT = 0;
  cur.forEach(function (r, i) {
    byId[String(r[0]).trim()] = i + 2; byTitle[String(r[3]).trim().toLowerCase()] = i + 2;
    var m = /^T(\d+)$/.exec(String(r[0]).trim()); if (m) maxT = Math.max(maxT, Number(m[1]));
  });
  var added = 0, updated = 0;
  rows.forEach(function (x) {
    var o = {};
    DB_PAIN_KEYS.forEach(function (k) { o[k] = db_clip_(String(x[k] == null ? '' : x[k]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim(), 700); });
    if (!o.title || !o.words) return;
    if (!/^(yes|no)$/i.test(o.active)) o.active = 'Yes';
    if (!/^(strong|partial|weak)$/i.test(o.fit)) o.fit = o.fit ? 'Partial' : '';
    var row = (o.id && byId[o.id]) || byTitle[o.title.toLowerCase()];
    if (row) {
      var keep = sh.getRange(row, 1, 1, DB_PAIN_KEYS.length).getValues()[0];
      var line = DB_PAIN_KEYS.map(function (k, j) { return (k === 'id' || k === 'src') ? keep[j] : (o[k] !== '' ? o[k] : keep[j]); });
      sh.getRange(row, 1, 1, line.length).setNumberFormat('@').setValues([line]);
      updated++;
    } else {
      maxT++; o.id = 'T' + maxT; o.src = 'Team';
      var nl = DB_PAIN_KEYS.map(function (k) { return o[k]; });
      var at = sh.getLastRow() + 1;
      sh.getRange(at, 1, 1, nl.length).setNumberFormat('@').setValues([nl]);
      byId[o.id] = at; byTitle[o.title.toLowerCase()] = at; added++;
    }
  });
  return { added: added, updated: updated };
}