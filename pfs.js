// Shared Personal Financial Statement logic: schedules, math, and HTML rendering.
// Loaded by both site/index.html (the agent's own PFS) and site/guest.html (the buyer's own, separate
// pfs_client/pfs_guarantor_client document - see docs/buyer-ownership-expansion-design.md section 1.1).
// Extracted verbatim from site/index.html 2026-12-19, no logic changed in the move itself.
// Needs from the host page, defined before first use (not before this script loads): escHtml(s), rpc(fn,
// body), sbc (the Supabase client), both already present in both pages.

// ---- Personal Financial Statement, buyer deals only (Frans 2026-12-16: "every buyer needs a PFS, please
// put an empty version of this in a buyer detail page, and make sure the fields are editable, and they
// correspond correctly" - against a real JPMorgan Private Bank Personal Financial Statement workbook he
// forwarded). Field labels and the 12 schedules below are copied from that workbook exactly; nothing here
// is invented. One jsonb blob (kad_deal.pfs, migration 20270229040000; a second, independent one per
// guarantor since 2026-12-19 in kad_deal.pfs_guarantor - see pfsHasGuarantor/pfsNorm) carries it all - the
// schedules are repeating rows with different columns each, not worth twelve new tables for data nothing
// else queries.
// `owner` names which of a schedule's own columns holds the "whose asset/obligation is this" text (Frans:
// "we need two columns purchaser/co-purchaser for the assets and liabilities" - matched to the real REBNY
// PFS's Applicant | Co-Applicant split; inferred from this field against co_borrower.name rather than typed
// twice, so a schedule with no such column, like partnerships, has no `owner` key and falls to Purchaser).
// 2026-12-16, after "still way off": hedge_pe/comm_re/partnerships/derivatives/contingent/debt/retirement were
// all schedules for concepts that only exist in the earlier, separate JPM workbook - his REBNY sheet has no
// such lines at all, and trailing them after his sheet's own rows still left the summary table visibly longer
// than his sheet, with Total assets/liabilities landing several rows after where his sheet puts them. Removed
// outright rather than hidden, so nothing is left to silently fall out of a total a developer might still fill in.
// Generic 3-column itemization (description, owner, value) for the many simple schedules below - a bank
// loan or an unpaid tax bill doesn't need its own bespoke column set the way Cash/Securities/Real estate/
// Life insurance/Other assets do; description + owner + value covers every one of them.
// Every schedule now carries the same attach-a-document capability (Frans 2026-12-17: "make every single
// line available the same way... drop a record or input something manually" - no more picking which
// schedules got it) - so every pfsSimpleSched gets its own statement_date column unconditionally, since the
// AI read (pfsVerifyStatement) needs a date on the document to extract and compare, not just an amount.
const pfsSimpleSched = (k, t, descLabel, valLabel) => ({k, t, owner:"owner", cols:[
  {k:"desc", l:descLabel, w:3}, {k:"owner", l:"Owner", w:2, party:1}, {k:"value", l:valLabel, m:1},
  {k:"statement_date", l:"Document date", dt:1}], tot:["value"]});
// Contingent liabilities and Projected expenses (Frans 2026-12-17) - same shape minus the Owner/"Assigned
// to" column, since neither has anyone to split the figure by; no `owner` key at all, so pfsSplitTotal's
// non-split branch is never reached for these (they're summed with pfsGrLine1/pfsTotal instead).
const pfsFlatSched = (k, t) => ({k, t, cols:[
  {k:"desc", l:"Description", w:3}, {k:"value", l:"Amount", m:1},
  {k:"statement_date", l:"Document date", dt:1}], tot:["value"]});
// Every row on the summary now has its own Supporting schedule (Frans 2026-12-17: "if I hit... the cash in
// bank line, I need to automatically be relocated to... schedule 1... do the same for every row" - confirmed:
// every row, not just the five that already had one). Numbers are assigned by array position just below, in
// the same order the summary itself reads top to bottom: Assets, then Liabilities; a schedule shared by both
// columns (Real estate/Mortgages, Life insurance/Loans) is listed once, where it first appears in Assets.
const PFS_SCHED = [
  // Cash/Money markets/Securities are statement-backed (Frans 2026-12-17: drop the bank/brokerage statement
  // itself onto the row) - every row offers Attach/Submit a link/Enter manually together (pfsFileHtml,
  // pfsLinkHtml, the plain fields), not a toggle picking one. A Purchaser-value/Co-Purchaser-value split (the old "split" flag) was tried
  // and then dropped (Frans 2026-12-17: "it's really a moot point if it is a bank statement... it's all
  // about the complete net worth, not each individual's" - a bank statement is one account with one
  // balance, not two) - back to the single value + one "Assigned to" owner column every other schedule
  // already uses, totaled the same name-matching way via pfsSplitTotal's non-split branch.
  // Checking vs Savings (Frans 2026-12-17: "down at the bottom where it says checking accounts at, that
  // list needs to automatically update" - routing a row into the right summary line needs this distinction,
  // which Cash never had before) - defaults to Checking wherever acct_type isn't set yet (pfsAcctNames'
  // fallback), so existing rows from before this column existed still roll up correctly with no backfill.
  {k:"cash", t:"Cash and other cash equivalents", owner:"owner", cols:[
    {k:"held_with", l:"Held with (bank/institution name)", w:2, auto:"institutions"}, {k:"acct_type", l:"Account type", w:1, opts:["Checking", "Savings"]},
    {k:"owner", l:"Assigned to", w:1, party:1}, {k:"value", l:"Value", m:1},
    {k:"statement_date", l:"Statement date", dt:1}, {k:"pledged", l:"Pledged?", y:1}, {k:"pledged_pct", l:"% of asset pledged", p:1}], tot:["value"]},
  {k:"money_market", t:"Money markets", owner:"owner", cols:[
    {k:"held_with", l:"Held with (bank/institution name)", w:3, auto:"institutions"}, {k:"owner", l:"Assigned to", w:1, party:1}, {k:"value", l:"Value", m:1},
    {k:"statement_date", l:"Statement date", dt:1}], tot:["value"]},
  pfsSimpleSched("contract_deposit", "Contract deposit", "Held with / contract reference", "Deposit amount"),
  {k:"securities", t:"Liquid and publicly traded equities / mutual funds / fixed income", owner:"owner", cols:[
    {k:"held_with", l:"Held with (bank/institution name)", w:2, auto:"institutions"}, {k:"acct", l:"Account number", w:1}, {k:"owner", l:"Assigned to", w:1, party:1},
    {k:"value", l:"Value", m:1}, {k:"statement_date", l:"Statement date", dt:1},
    {k:"pledged", l:"Pledged?", y:1}, {k:"pledged_pct", l:"% of asset pledged", p:1}], tot:["value"]},
  // Own-business holdings aren't statement-backed like a bank account, but Frans still wants to attach
  // supporting evidence (Frans 2026-12-17: "I want to have the ability to add a CPA letter or something
  // along those lines") - same attach-or-manual row as Cash/Money markets/Securities, with the date column
  // relabeled since a CPA letter/valuation isn't a monthly statement.
  {k:"investment_own_business", t:"Investment in own business", owner:"owner", cols:[
    {k:"desc", l:"Business name", w:3}, {k:"owner", l:"Owner", w:1, party:1}, {k:"value", l:"Market value", m:1},
    {k:"statement_date", l:"Letter/valuation date", dt:1}], tot:["value"]},
  pfsSimpleSched("accounts_receivable", "Accounts & notes receivable", "Debtor / description", "Amount receivable"),
  // will_be_sold (Frans 2026-12-19: "there should be an ability for an apartment to click on it and saying
  // will be sold" - moving from a smaller place to a bigger one, the smaller one's own mortgage is on its way
  // out) - read by pfsOtherMortgagesTotal below to leave a marked property's Monthly payment out of the
  // Other-mortgages projected expense, since that obligation won't be there once it sells.
  {k:"res_re", t:"Real estate owned (residential or investment)", owner:"owner", cols:[
    {k:"address", l:"Property address / location / type", w:2}, {k:"owner", l:"Owner", w:2, party:1}, {k:"value", l:"Estimated market value", m:1},
    {k:"mortgage", l:"Mortgage loan amount", m:1}, {k:"terms", l:"Terms (tenor, amortization, rate, etc.)", w:2}, {k:"monthly", l:"Monthly payment", m:1},
    {k:"will_be_sold", l:"Will be sold?", y:1},
    {k:"guarantee", l:"Do you guarantee? (if yes, type and %)", w:1}, {k:"statement_date", l:"Appraisal/deed/mortgage statement date", dt:1}], tot:["value", "mortgage"]},
  // Make/model get real autocomplete (Frans 2026-12-17: "drop downs with autocomplete for all know car
  // brands, and models") - "auto" marks which datalist each field uses; see pfsLoadCarMakes/pfsLoadCarModels
  // for the sourcing (a curated real-brand list for makes, NHTSA's vPIC API for models per make+year).
  // noDoc (Frans 2026-12-19: "if I own a car outright, there is no attachment... the only one where there
  // does not need to be any proof or document shared") - the one schedule with no Attach/Submit-a-link/
  // documentation-status machinery at all; see pfsRowHtml/pfsGrLine/pfsGrLine1/pfsSchedDocStatus.
  {k:"automobiles", t:"Automobiles", owner:"owner", noDoc:true, cols:[
    {k:"year", l:"Year", w:1}, {k:"make", l:"Make", w:1, auto:"makes"}, {k:"model", l:"Model", w:2, auto:"models"},
    {k:"owner", l:"Owner", w:1, party:1}, {k:"value", l:"Market value", m:1}, {k:"statement_date", l:"Document date", dt:1}], tot:["value"]},
  pfsSimpleSched("personal_property", "Personal property & furniture", "Description", "Market value"),
  {k:"life_ins", t:"Life insurance", owner:"owner", cols:[
    {k:"owner", l:"Owner", w:1, party:1}, {k:"company", l:"Insurance company", w:2}, {k:"policy_type", l:"Type of policy", w:1}, {k:"face", l:"Face amount of policy", m:1},
    {k:"csv", l:"Cash surrender value", m:1}, {k:"loans", l:"Total loans against policy", m:1}, {k:"assigned", l:"If assigned, indicate to whom", w:2},
    {k:"statement_date", l:"Statement date", dt:1}], tot:["face", "csv", "loans"]},
  pfsSimpleSched("retirement_401k", "401(k)", "Plan / employer", "Market value"),
  pfsSimpleSched("retirement_keogh", "KEOGH", "Plan / institution", "Market value"),
  pfsSimpleSched("retirement_profit_share", "Profit sharing / pension plan", "Plan / institution", "Market value"),
  {k:"other_assets", t:"Other assets not itemized above (fine art, airplane, yacht, etc.)", owner:"owner", cols:[
    {k:"owner", l:"Owner", w:2, party:1}, {k:"desc", l:"Asset description", w:2}, {k:"value", l:"Market value", m:1},
    {k:"pledged", l:"Pledged?", y:1}, {k:"pledged_pct", l:"% of asset pledged", p:1}, {k:"statement_date", l:"Appraisal/document date", dt:1}], tot:["value"]},
  pfsSimpleSched("to_banks", "Notes payable to banks", "Bank name", "Amount owed"),
  pfsSimpleSched("to_relative", "Notes payable to relatives", "Relative's name", "Amount owed"),
  pfsSimpleSched("to_others", "Notes payable to others", "Creditor name", "Amount owed"),
  pfsSimpleSched("installment_auto", "Installment account - automobile", "Lender", "Balance owed"),
  pfsSimpleSched("installment_other", "Installment account - other", "Lender / description", "Balance owed"),
  pfsSimpleSched("other_payable", "Other accounts payable", "Creditor name", "Amount owed"),
  pfsSimpleSched("unpaid_re_tax", "Unpaid real estate taxes", "Property / jurisdiction", "Amount owed"),
  pfsSimpleSched("unpaid_income_tax", "Unpaid income taxes", "Tax year / authority", "Amount owed"),
  pfsSimpleSched("chattel_mortgages", "Chattel mortgages", "Description / lender", "Balance owed"),
  pfsSimpleSched("credit_card", "Outstanding credit card loans", "Card issuer", "Balance owed"),
  pfsSimpleSched("other_debts", "Other debts - itemize", "Description", "Amount owed"),
  // Sources of income used to be six flat single-amount fields (Frans 2026-12-17: "similar kind of
  // drop-down list for base salary, overtime wages, bonuses and commission..." - full row-based schedules
  // with attach, same as every Asset/Liability line above) - same pfsSimpleSched machinery, nothing new
  // needed beyond these six entries and PFS_INCOME_LINES below driving their own summary rows.
  pfsSimpleSched("income_salary", "Base salary", "Employer", "Amount"),
  pfsSimpleSched("income_overtime", "Overtime wages", "Employer", "Amount"),
  pfsSimpleSched("income_bonus", "Bonus & commissions", "Employer", "Amount"),
  pfsSimpleSched("income_dividends", "Dividends and interest income", "Source / institution", "Amount"),
  pfsSimpleSched("income_re", "Real estate income (net)", "Property / source", "Amount"),
  pfsSimpleSched("income_other", "Other income - itemize", "Description", "Amount"),
  // Contingent liabilities and Projected expenses were the last two flat, single-input sections left (Frans
  // 2026-12-17: "every individual line should be its own schedule... not only enter the manual data, but
  // also submit a link"). Same machinery as every line above, but with no Owner/"Assigned to" column - each
  // one is a single shared figure, not split Purchaser/Co-Purchaser (Frans's own earlier call on Contingent
  // liabilities: "these are potential exposure... not split", and Projected expenses is a household cost
  // with nobody to split it by either) - rendered via pfsGrLine1, not pfsGrLine/pfsSplitTotal.
  pfsFlatSched("cl_endorser", "As endorser or co-maker on notes"),
  pfsFlatSched("cl_alimony", "Alimony"),
  pfsFlatSched("cl_child_support", "Child support"),
  pfsFlatSched("maintenance", "Maintenance / Common charges"),
  pfsFlatSched("mortgage_payments", "Apartment financing"),
  // Other mortgages is no longer its own schedule (Frans 2026-12-19: "when the schedule is completed, that
  // number should automatically reflect the other mortgages that are out there") - see
  // pfsOtherMortgagesTotal/pfsOtherMortgagesLine, which read Real estate owned/Mortgages payable (res_re)'s
  // own Monthly payment column instead.
  pfsFlatSched("bank_loan", "Bank loan"),
  pfsFlatSched("auto_lease", "Auto lease payments"),
  pfsFlatSched("other_loans", "Other loans"),
];
PFS_SCHED.forEach((s, i) => { s.no = i + 1; });
// PFS_ASSET_LINES/PFS_LIAB_LINES are the row ORDER, copied line for line from Frans's REBNY-template
// screenshot (2026-12-16). Every row is now schedule-backed (Frans 2026-12-17: every row gets its own
// Supporting schedule, clicking one jumps to and opens it) - each entry is ["sched", scheduleKey, column,
// label] for a row backed by a Supporting-schedule total, or ["header", label] for a bare group label with
// no value cells of its own (his sheet's "Retirement Funds/IRA" and "Installment Accounts Payable:").
const PFS_ASSET_LINES = [
  ["sched", "cash", "value", "Cash in banks"],
  ["sched", "money_market", "value", "Money market funds"],
  ["sched", "contract_deposit", "value", "Contract deposit"],
  ["sched", "securities", "value", "Stocks & bonds<small>- see schedule</small>"],
  ["sched", "investment_own_business", "value", "Investment in own business"],
  ["sched", "accounts_receivable", "value", "Accounts & notes receivable"],
  ["sched", "res_re", "value", "Real estate owned<small>- see schedule</small>"],
  ["header", "Automobiles:"],
  ["sched", "automobiles", "value", "year / make"],
  ["sched", "personal_property", "value", "Personal property & furniture"],
  ["sched", "life_ins", "face", "Life insurance"],
  ["header", "Retirement Funds/IRA"],
  ["sched", "retirement_401k", "value", "401(k)"],
  ["sched", "retirement_keogh", "value", "KEOGH"],
  ["sched", "retirement_profit_share", "value", "Profit sharing / pension plan"],
  ["sched", "other_assets", "value", "Other assets not itemized above"],
];
const PFS_LIAB_LINES = [
  ["sched", "to_banks", "value", "To banks"],
  ["sched", "to_relative", "value", "To relative"],
  ["sched", "to_others", "value", "To others"],
  ["header", "Installment Accounts Payable:"],
  ["sched", "installment_auto", "value", "Automobile"],
  ["sched", "installment_other", "value", "Other"],
  ["sched", "other_payable", "value", "Other accounts payable"],
  ["sched", "res_re", "mortgage", "Mortgages payable on real estate<small>- see schedule</small>"],
  ["sched", "unpaid_re_tax", "value", "Unpaid real estate taxes"],
  ["sched", "unpaid_income_tax", "value", "Unpaid income taxes"],
  ["sched", "chattel_mortgages", "value", "Chattel mortgages"],
  ["sched", "life_ins", "loans", "Loans on life insurance policies<small>(include premium advances)</small>"],
  ["sched", "credit_card", "value", "Outstanding credit card loans"],
  ["sched", "other_debts", "value", "Other debts - itemize"],
];
// Derived, not hand-maintained twice: read straight off the ordered lists above, so the order only ever
// needs to change in one place.
const PFS_ASSETS = PFS_ASSET_LINES.filter(l => l[0] === "sched").map(([, sk, c, lbl]) => [sk, c, lbl]);
const PFS_LIAB = PFS_LIAB_LINES.filter(l => l[0] === "sched").map(([, sk, c, lbl]) => [sk, c, lbl]);
// Income/expense order also follows his sheet first, JPM extras trailing.
// Sources of income is schedule-backed too now, same ["sched", key, column, label] shape as
// PFS_ASSET_LINES/PFS_LIAB_LINES - PFS_INCOME is the [sk, col] pair list pfsSplitSum needs.
const PFS_INCOME_LINES = [
  ["sched", "income_salary", "value", "Base salary"],
  ["sched", "income_overtime", "value", "Overtime wages"],
  ["sched", "income_bonus", "value", "Bonus & commissions"],
  ["sched", "income_dividends", "value", "Dividends and interest income"],
  ["sched", "income_re", "value", "Real estate income (net)"],
  ["sched", "income_other", "value", "Other income - itemize"],
];
const PFS_INCOME = PFS_INCOME_LINES.map(([, sk, c]) => [sk, c]);
// Other mortgages isn't listed here any more (Frans 2026-12-19) - see pfsOtherMortgagesTotal/
// pfsOtherMortgagesLine, spliced into Projected expenses/monthly between Apartment financing and Bank loan.
const PFS_EXPENSE = [["maintenance", "Maintenance / Common charges"], ["mortgage_payments", "Apartment financing"],
  ["bank_loan", "Bank loan"], ["auto_lease", "Auto lease payments"], ["other_loans", "Other loans"]];
// The three Contingent Liabilities dollar amounts are single combined values, not split - the template
// shows only one $ column for those. Checking/Savings/Loan account(s) at are no longer typed here at all
// (Frans 2026-12-17: "that list needs to automatically update") - pfsGeneralInfoHtml computes them straight
// off the Cash and lender schedules; only loan_purpose is still free text.
const pfsEmptyMisc = () => ({cl_endorser:"", cl_alimony:"", cl_child_support:"", loan_purpose:""});
const pfsEmpty = () => ({as_of:"", q:{judgments:"", bankruptcy:"", defendant:""},
  borrower:{name:""}, co_borrower:{name:"", contact_id:null}, misc:pfsEmptyMisc(),
  sched:Object.fromEntries(PFS_SCHED.map(s => [s.k, []])), expenses:{}});
// field is "pfs" (purchaser) or "pfs_guarantor" (guarantor) - which column on d this card reads/writes;
// role is "buyer" or "guarantor" - which contact(s) pfsAutoFill matches names from. Two independent cards,
// same shape, same normalization (Frans 2026-12-19).
function pfsNorm(d, field, role) {
  const p = d[field]; const e = pfsEmpty();
  if (!p || typeof p !== "object") return pfsMigrateFlatToSched(pfsAutoFill(e, d, role));
  // Whitelisted, not merged-over: a record saved before DOB/citizenship/SSN were dropped (Frans: "the DoB,
  // Citizenship, and SSN are not allowed") must not carry those fields forward into the next autosave.
  const borrower = {name: (p.borrower && p.borrower.name) || ""};
  const co_borrower = {name: (p.co_borrower && p.co_borrower.name) || "", contact_id: (p.co_borrower && p.co_borrower.contact_id) || null};
  const pm = p.misc || {}, em = e.misc;
  const misc = {...em, ...pm};
  const sched = pfsMigrateSplitRows({...e.sched, ...(p.sched || {})});
  return pfsMigrateFlatToSched(pfsAutoFill({...e, ...p, q:{...e.q, ...(p.q || {})}, borrower, co_borrower, misc,
    sched, expenses:{...(p.expenses || {})}}, d, role));
}
// Contingent liabilities (misc.cl_*) and Projected expenses (expenses.*) used to be flat scalars; both are
// schedule-backed now (Frans 2026-12-17: "every individual line should be its own schedule"). Folds any
// already-entered figure into a single seeded manual-mode row, once - only when that schedule is still
// empty, so a deal already edited under the new shape is never touched twice. The old scalar is left alone
// in misc/expenses (nothing reads it any more, but nothing deletes it either).
function pfsMigrateFlatToSched(p) {
  const flat = [["cl_endorser", p.misc.cl_endorser], ["cl_alimony", p.misc.cl_alimony], ["cl_child_support", p.misc.cl_child_support],
    ...PFS_EXPENSE.map(([k]) => [k, p.expenses[k]])];
  for (const [k, v] of flat) {
    if (pfsNum(v) && (!p.sched[k] || !p.sched[k].length)) p.sched[k] = [{_id: crypto.randomUUID(), value: v}];
  }
  return p;
}
// Cash/Money markets/Securities rows saved while the Purchaser-value/Co-Purchaser-value split briefly
// existed (2026-12-17) carry value_purchaser/value_coPurchaser instead of today's single value+owner -
// folded in here, once, on load, so nothing already entered just goes blank. Both populated on one row
// (true only if someone edited a row mid-split) are summed rather than one silently dropped.
function pfsMigrateSplitRows(sched) {
  for (const sch of PFS_SCHED) {
    if (!sch.owner) continue;
    for (const r of sched[sch.k] || []) {
      if (r.value_purchaser === undefined && r.value_coPurchaser === undefined) continue;
      const pv = pfsNum(r.value_purchaser), cv = pfsNum(r.value_coPurchaser);
      if (r.value === undefined) r.value = String(pv + cv || "");
      if (r.owner === undefined) r.owner = cv > 0 && pv <= 0 ? "Co-Purchaser" : "Purchaser";
      delete r.value_purchaser; delete r.value_coPurchaser;
    }
  }
  return sched;
}
// Borrower name(s) default from the deal's own Buyer/Guarantor roles up in Contact info, live, not a frozen
// copy (Frans: "if no guarantor is up top, that field is automatically set to BUYER and the names are those
// of the buyer"). Which card this is - purchaser or guarantor - comes from the role this card was rendered
// for (pfsCardHtml/wirePfs's own "role" argument), not a per-statement toggle any more (Frans 2026-12-19: a
// guarantor gets a genuinely second, independent statement, not a relabeled view of the same one - see
// pfsHasGuarantor/pfsPurchaserTitle and the pfs_guarantor column). Only a still-blank name field keeps
// tracking Contact info - once either is typed (or auto-filled and then saved by any other edit), it's
// recorded like any other PFS field.
function pfsAutoFill(p, d, role) {
  const matches = r => role === "guarantor" ? r === "guarantor" : r !== "guarantor";
  const name1 = matches(d.contact_role) ? d.contact_name : (matches(d.co_contact_role) ? d.co_contact_name : "");
  const name2 = (matches(d.contact_role) && matches(d.co_contact_role)) ? d.co_contact_name : "";
  if (!p.borrower.name) p.borrower.name = name1 || "";
  if (!p.co_borrower.name) p.co_borrower.name = name2 || "";
  return p;
}
// Whether this deal has a guarantor at all (pfsCardHtml renders the second card only then) and the
// purchaser card's own title - "Purchaser" alone, or "Purchaser and Co-Purchaser" when both contact slots
// are buyers (Frans 2026-12-19: "on top, it should say personal financial statement buyer or purchaser,
// purchaser and co-purchaser. And the second one should say personal financial statement guarantor").
const pfsHasGuarantor = d => d.contact_role === "guarantor" || d.co_contact_role === "guarantor";
function pfsPurchaserTitle(d) {
  const buyerSlots = (d.contact_role !== "guarantor" ? 1 : 0) + (d.co_contact_id && d.co_contact_role !== "guarantor" ? 1 : 0);
  return "Personal financial statement \u2014 " + (buyerSlots > 1 ? "Purchaser and Co-Purchaser" : "Purchaser");
}
function pfsSetPath(obj, path, val) { const parts = path.split("."); let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; } o[parts[parts.length - 1]] = val; }
// A Supporting schedule opens inline, right after the summary row that was clicked, genuinely pushing the
// rows below it down (Frans 2026-12-17; a first attempt used a floating position:fixed popover, which Frans
// caught as transparent/overlapping and asked instead for "a slide down... a gap in between in which the
// information could be added"). There's no permanent trailing copy of each schedule to move in and out of
// place any more (Frans 2026-12-17: "we can remove all those schedules on the bottom, they're not needed
// then") - a schedule's <details> is built fresh (pfsHtmlToNode(pfsScheduleHtml(...))) and wired
// (wireSchedule, inside wirePfs) each time it's opened, and simply discarded on close. Module-level, not
// inside wirePfs, so re-running wirePfs (navigating between deals) never leaves stale state behind.
let pfsInlineSk = null, pfsInlineDet = null;
function pfsCloseInline() {
  if (!pfsInlineSk) return;
  if (pfsInlineDet) pfsInlineDet.remove();
  pfsInlineSk = null; pfsInlineDet = null;
}
function pfsOpenInline(sch, det, row) {
  pfsCloseInline();
  pfsInlineSk = sch.k; pfsInlineDet = det;
  det.classList.add("pfsinline"); det.open = true;
  row.insertAdjacentElement("afterend", det);
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "pfspopclose"; btn.textContent = "×"; btn.setAttribute("aria-label", "Close");
  btn.onclick = e => { e.stopPropagation(); pfsCloseInline(); };
  det.querySelector("summary").appendChild(btn);
}
let pfsInlineEscAttached = false;
function pfsEnsureInlineEscListener() {
  if (pfsInlineEscAttached) return; pfsInlineEscAttached = true;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && pfsInlineSk) pfsCloseInline(); });
}
const pfsNum = x => { const n = parseFloat(x); return isFinite(n) ? n : 0; };
const pfsTotal = (rows, col) => (rows || []).reduce((s, r) => s + pfsNum(r[col]), 0);
const pfsMoney = n => "$" + Math.round(n || 0).toLocaleString("en-US");
const pfsNameMatch = (a, b) => !!(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
// Owner is now a plain Purchaser/Co-Purchaser select (Frans 2026-12-17: "owner should onle select purchaser
// /co...", replacing the old "type the co-purchaser's exact name" field - a typo silently broke the name
// match with no error shown). pfsNameMatch stays as a fallback read so a deal saved before this change, where
// someone already typed the matching name, keeps totaling correctly without a data migration.
const pfsIsCoParty = (val, coName) => val === "Co-Purchaser" || pfsNameMatch(val, coName);
// A statement over 3 months old (Frans 2026-12-17: "if the statement is more that 3 months old, a red dot
// will appear"); 30.44 is the average days/month, close enough for a staleness check, not an accounting figure.
const pfsStale = dateStr => { if (!dateStr) return false; const d = new Date(dateStr);
  return !isNaN(d) && (Date.now() - d.getTime()) / 86400000 > 3 * 30.44; };
// A plain red dot wasn't enough (Frans 2026-12-17: "I want to have a 3-color coded system") - green: a
// statement is attached and it's current; amber: a statement is attached but over 90 days old; red: an
// amount was entered with no statement at all; no dot: the row is still empty, nothing to flag yet. Every
// schedule can show this now, since every row can carry a file_path.
// "Verified" now means the AI actually read the attachment and its numbers match (Frans 2026-12-17: "AI
// for company amounts and dates. It's the only way that we can check and call it a verified") - a file
// sitting there with nobody having checked it, or one the AI read but that doesn't match what's entered,
// is "review", a distinct color from green, not a silent pass. ai_status on the row is one of undefined
// (never checked), "checking" (call in flight - rendered as a text hint, not a dot color), "match",
// "mismatch" or "error" (see pfsVerifyStatement).
const PFS_DOC_TITLE = {red: "No supporting documentation attached", review: "Attached, but not confirmed by the AI reading - check it",
  amber: "AI-verified, but the statement is over 90 days old", green: "Verified: the AI read this document and it matches"};
function pfsAmountCol(sch) { return sch.tot && sch.tot[0]; }
function pfsDocStatus(sch, r) {
  const amountCol = pfsAmountCol(sch);
  const hasValue = amountCol ? pfsNum(r[amountCol]) > 0 : false;
  // A submitted link counts as documentation the same way an attached file does (Frans 2026-12-17: "submit
  // a link" as a third, equally-valid source) - both get read by the same AI pipeline (pfsVerifyStatement).
  if (!r.file_path && !r.source_url) return hasValue ? "red" : null;
  if (r.ai_status !== "match") return "review";
  return pfsStale(r.statement_date) ? "amber" : "green";
}
function pfsSchedDocStatus(sch, rows) {
  if (!sch || sch.noDoc || !rows || !rows.length) return null;
  const statuses = rows.map(r => pfsDocStatus(sch, r)).filter(Boolean);
  if (statuses.includes("red")) return "red";
  if (statuses.includes("review")) return "review";
  if (statuses.includes("amber")) return "amber";
  if (statuses.includes("green")) return "green";
  return null;
}
// A row counts toward Co-Purchaser only when its own owner/"in the name of" text matches the co-borrower's
// name; everything else - blank, the purchaser's own name, or a schedule with no such column at all (e.g.
// partnerships) - counts as Purchaser. Matches the real REBNY form's "if other than applicant" convention.
// Cash/Money markets/Securities used a Purchaser/Co-Purchaser value split for a while (two cells per row) -
// dropped 2026-12-17 ("it's all about the complete net worth, not each individual's"), back to this same
// one-value-plus-owner path every schedule uses.
function pfsSplitTotal(p, sk, col) {
  const sch = PFS_SCHED.find(s => s.k === sk), rows = p.sched[sk] || [];
  let purchaser = 0, coPurchaser = 0;
  for (const r of rows) { const v = pfsNum(r[col]);
    if (sch.owner && pfsIsCoParty(r[sch.owner], p.co_borrower.name)) coPurchaser += v; else purchaser += v; }
  return {purchaser, coPurchaser};
}
function pfsSplitSum(p, list) {
  let purchaser = 0, coPurchaser = 0;
  for (const [sk, c] of list) { const s = pfsSplitTotal(p, sk, c); purchaser += s.purchaser; coPurchaser += s.coPurchaser; }
  return {purchaser, coPurchaser};
}

// The dropped statement itself (Frans 2026-12-17: "I need the ability to drop a file into this schedule...
// the numbers... need to be recorded in the schedule... the schedule will also show the bank's name and
// date of statement") - file_path/file_name live on the row alongside its other fields, set by upload, not
// by a [data-col] input; the stale dot reads the same statement_date column every other field here can edit.
// Shared by pfsFileHtml and pfsLinkHtml - the "checking"/"doesn't match" hints read the same ai_* fields
// regardless of whether the source was an uploaded file or a submitted link (pfsVerifyStatement sets them
// identically either way).
function pfsAiNoteHtml(r, hasSource, notReadMsg) {
  const checking = hasSource && r.ai_status === "checking" ? `<span class="pfsaichecking">${notReadMsg ? "Reading the link" : "Verifying with AI"}&hellip;</span>` : "";
  const mismatchNote = hasSource && r.ai_status === "mismatch"
    ? `<span class="pfsaimismatch">AI read ${escHtml(r.ai_institution || "no institution")}${r.ai_amount != null ? `, ${pfsMoney(r.ai_amount)}` : ""}${r.ai_date ? `, ${escHtml(r.ai_date)}` : ""} - doesn't match what's entered</span>`
    : hasSource && r.ai_status === "error" ? `<span class="pfsaimismatch">${escHtml(r.ai_error || notReadMsg || "Could not read this document automatically")}</span>` : "";
  return checking + mismatchNote;
}
function pfsFileHtml(sch, r) {
  const status = pfsDocStatus(sch, r);
  const dot = status ? `<span class="pfsdot pfsdot-${status}" title="${PFS_DOC_TITLE[status]}"></span>` : "";
  return r.file_path
    ? `<span class="pfsfile">${dot}<a href="#" class="lnk pfsfileview">${escHtml(r.file_name || "Statement")}</a><button type="button" class="lnk pfsfileremove">Remove file</button>${pfsAiNoteHtml(r, true)}</span>`
    : `<span class="pfsfile pfsfiledrop">${dot}<label class="lnk pfsfileadd">Attach statement<input type="file" accept="application/pdf" hidden></label></span>`;
}
// Submit a link (Frans 2026-12-17: "not only enter the manual data, but also submit a link") - a third,
// equally-valid source alongside an uploaded file: a URL is read server-side the same way an uploaded PDF
// is (pfsVerifyStatement passes {url} instead of {path}), filling the same who/amount/date columns and
// setting the same ai_* fields, so pfsFileHtml's checking/mismatch hints apply unchanged via pfsAiNoteHtml.
function pfsLinkHtml(sch, r) {
  const status = pfsDocStatus(sch, r);
  const dot = status ? `<span class="pfsdot pfsdot-${status}" title="${PFS_DOC_TITLE[status]}"></span>` : "";
  return r.source_url
    ? `<span class="pfsfile">${dot}<a href="${escHtml(r.source_url)}" target="_blank" rel="noopener" class="lnk pfslinkview">${escHtml(r.source_url.length > 44 ? r.source_url.slice(0, 41) + "…" : r.source_url)}</a><button type="button" class="lnk pfslinkremove">Remove link</button>${pfsAiNoteHtml(r, true, "Could not read this link automatically")}</span>`
    : `<span class="pfsfile pfsfiledrop">${dot}<input type="url" class="pfslinkin" placeholder="Paste a link to the statement"><button type="button" class="lnk pfslinksubmit">Read link</button></span>`;
}
// Attach, Submit a link and Enter manually all sit on the row together, no toggle picking one (Frans
// 2026-12-18, after trying the dropdown version: "I want to have both options available right there on the
// card... no questions asked, boom, you just submit it" - reverting the Dec 17 single-mode dropdown. The
// who/amount/statement-date columns (pfsModeCols) still matter for refreshFileUI below: editing any of them
// can change the documentation dot the attach/link widgets show, so they still trigger that refresh - they
// just no longer hide/show based on a chosen mode, since there isn't one any more.
function pfsModeCols(sch) { return new Set([pfsWhoCol(sch), pfsAmountCol(sch), "statement_date"].filter(Boolean)); }
// A schedule's <details> is built fresh each time it's opened inline and thrown away on close (no more
// permanent "Supporting schedules" copy at the bottom - Frans 2026-12-17: "we can remove all those schedules
// on the bottom, they're not needed then") - this turns pfsScheduleHtml's markup string into a real node to
// insert, since there's no longer a template already sitting in the DOM to find and reuse.
function pfsHtmlToNode(html) { const tmp = document.createElement("div"); tmp.innerHTML = html.trim(); return tmp.firstElementChild; }
// Path convention <deal_id>/<schedule_key>/<row_id>-<filename> matches the "pfs-statements" storage policy
// (supabase/migrations/20270229180000_pfs_statement_uploads.sql), which scopes access by the deal_id folder.
async function pfsUploadStatement(dealId, sk, row, file) {
  const path = `${dealId}/${sk}/${row._id}-${file.name}`;
  const {error} = await sbc.storage.from("pfs-statements").upload(path, file, {upsert: true, contentType: "application/pdf"});
  if (error) { alert("Could not upload statement: " + error.message); return false; }
  row.file_path = path; row.file_name = file.name; return true;
}
async function pfsOpenStatement(path) {
  const {data} = await sbc.storage.from("pfs-statements").createSignedUrl(path, 3600);
  if (data && data.signedUrl) window.open(data.signedUrl, "_blank");
}
// The field that names who/what this row is about - the thing the AI reading should fill in when it's
// blank. Only held_with/company/desc are ever used that way across the schedules.
function pfsWhoCol(sch) { return sch.cols.find(c => ["held_with", "company", "desc"].includes(c.k))?.k; }
// AI document verification (Frans 2026-12-17: "AI for company amounts and dates. It's the only way that
// we can check and call it a verified") - calls the pfs-statement-read Edge Function, which reads the
// actual PDF server-side (or, for a submitted link, fetches and reads the URL server-side - 2026-12-17:
// "submit a link" - same function, same response shape, just a different source). row is mutated in place;
// the caller still does save()/refreshRow/refreshSummary.
async function pfsVerifyStatement(sch, row) {
  row.ai_status = "checking"; delete row.ai_error;
  try {
    const body = row.file_path ? {path: row.file_path} : {url: row.source_url};
    const {data, error} = await sbc.functions.invoke("pfs-statement-read", {body});
    if (error || !data || !data.ok) {
      row.ai_status = "error"; row.ai_error = (data && data.error) || (error && error.message) || "Could not read this document automatically";
      return;
    }
    const whoCol = pfsWhoCol(sch);
    if (whoCol && !row[whoCol] && data.institution) row[whoCol] = data.institution;
    if (!row.statement_date && data.date) row.statement_date = data.date;
    // Same self-completing list "Held with" already feeds (Frans 2026-12-17) - a name the AI read off a
    // real statement is exactly the kind of real-use addition that list is for.
    const instCol = sch.cols.find(c => c.auto === "institutions")?.k;
    if (instCol && data.institution) pfsAddInstitution(data.institution);
    row.ai_institution = data.institution; row.ai_date = data.date; row.ai_amount = data.amount;
    const amountCol = pfsAmountCol(sch), raw = amountCol ? row[amountCol] : undefined;
    // Frans 2026-12-17: "if I don't put the information in but I scan... update the records immediately and
    // accordingly" - nothing typed yet means the scan IS the entry, not a check against one; fill it in and
    // call it verified, rather than comparing the real figure against a blank (which read as a mismatch).
    if ((raw === undefined || raw === null || raw === "") && data.amount != null) {
      row[amountCol] = data.amount; row.ai_status = "match";
    } else {
      const entered = amountCol ? pfsNum(row[amountCol]) : 0;
      row.ai_status = (data.amount != null && Math.abs(entered - data.amount) < 1) ? "match" : "mismatch";
    }
  } catch (e) {
    row.ai_status = "error"; row.ai_error = String((e && e.message) || e);
  }
}
// Make = a curated list of real consumer car brands. NHTSA's GetMakesForVehicleType (tried first) is a DOT
// VIN-decoding registry, not a brand catalog - it returned real brands mixed with every registered trailer/
// kit-car/industrial-equipment maker (e.g. "ATLANTA FABRICATING & EQUIPMENT CO"), which Frans flagged
// 2026-12-17 as "those are not car companies." Model stays on NHTSA's GetModelsForMakeYear, scoped to one
// selected real make + year - that endpoint returned only legitimate models in testing (e.g. 2020 Toyota ->
// Camry, Corolla, RAV4...), so it's kept as the live, sourced per-row lookup.
const PFS_CAR_MAKES = ["Acura", "Alfa Romeo", "AMC", "Aston Martin", "Audi", "Bentley", "BMW", "Bugatti",
  "Buick", "Cadillac", "Chevrolet", "Chrysler", "Datsun", "Dodge", "Eagle", "Ferrari", "Fiat", "Fisker",
  "Ford", "Genesis", "Geo", "GMC", "Honda", "Hummer", "Hyundai", "Infiniti", "Isuzu", "Jaguar", "Jeep", "Kia",
  "Lamborghini", "Land Rover", "Lexus", "Lincoln", "Lotus", "Lucid", "Maserati", "Maybach", "Mazda",
  "McLaren", "Mercedes-Benz", "Mercury", "MG", "Mini", "Mitsubishi", "Nissan", "Oldsmobile", "Plymouth",
  "Polestar", "Pontiac", "Porsche", "Ram", "Rivian", "Rolls-Royce", "Saab", "Saturn", "Scion", "Smart",
  "Subaru", "Suzuki", "Tesla", "Toyota", "Volkswagen", "Volvo", "VinFast"].sort();
async function pfsLoadCarMakes() { return PFS_CAR_MAKES; }
// Self-completing list of financial institutions for "Held with" (Frans 2026-12-17: "an auto-completing
// list of the main financial institutions in the US... if we find people adding financial institutions
// that are not on the list, add that as a possibility to the list"). Backed by pfs_institution, shared
// across every PFS, not loaded from a hardcoded const like PFS_CAR_MAKES - kad_pfs_institution_add below is
// what makes it actually grow.
async function pfsLoadInstitutions() { const r = await rpc("kad_pfs_institutions", {}); return Array.isArray(r) ? r : []; }
async function pfsAddInstitution(name) { return rpc("kad_pfs_institution_add", {p_name: name}); }
async function pfsLoadCarModels(year, make) {
  if (!year || !make) return [];
  try {
    const r = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/${encodeURIComponent(make)}/modelyear/${encodeURIComponent(year)}?format=json`);
    const j = await r.json();
    return [...new Set((j.Results || []).map(m => m.Model_Name))].sort();
  } catch { return []; }
}
// Average market value (Frans 2026-12-17: "add the average market value using a real valuation API") - the
// mean/median asking price across live US dealer listings for this exact year/make/model, via the
// pfs-car-value Edge Function (Firecrawl's Alexandria/Visor data, key kept server-side). Real, sourced
// figures from current listings, never invented; returns found:false rather than guessing when Visor has
// none.
async function pfsLoadCarValue(year, make, model) {
  try {
    const {data, error} = await sbc.functions.invoke("pfs-car-value", {body: {year, make, model}});
    if (error) return null;
    return data;
  } catch { return null; }
}
// an amount is kept as the plain number it always was, whatever the box shows (numbers.js)
const pfsCell = el => el.dataset.fmt === "usd" ? (n => n === null ? "" : String(n))(kadNum(el.value)) : el.value;
function pfsRowHtml(sch, r, coName, purchaserName, guestMode) {
  // Who/amount/statement-date always render now (Frans 2026-12-18) - there's no mode to hide them behind.
  const fields = sch.cols.map(c => {
    const val = r[c.k] != null ? r[c.k] : "", wcls = "w" + (c.w || 1);
    // "makes" shares one page-wide datalist; "models" gets its own per-row list, since the options depend
    // on THIS row's own year+make (re-populated in wirePfs whenever either changes).
    // Shows the real first name(s), not the generic "Purchaser"/"Co-Purchaser" labels (Frans 2026-12-17:
    // "it should be Sam or Andrea... if there is only one person, it should default to that one person's
    // name"). With no co-purchaser on this PFS yet there's nothing to actually choose between, so it's
    // disabled rather than a live two-option dropdown - it still becomes one the moment a co-purchaser name
    // is added, since this re-renders from the current p.co_borrower.name every time.
    const ctrl = c.party ? (() => { const isCo = pfsIsCoParty(val, coName);
        const pLabel = escHtml(purchaserName || "Purchaser"), cLabel = escHtml(coName || "");
        if (!coName) return `<select data-col="${c.k}" disabled><option value="Purchaser" selected>${pLabel}</option></select>`;
        return `<select data-col="${c.k}"><option value="Purchaser" ${!isCo ? "selected" : ""}>${pLabel}</option><option value="Co-Purchaser" ${isCo ? "selected" : ""}>${cLabel}</option></select>`; })()
      : c.y ? `<select data-col="${c.k}"><option value=""></option><option value="Yes" ${val === "Yes" ? "selected" : ""}>Yes</option><option value="No" ${val === "No" ? "selected" : ""}>No</option></select>`
      : c.m ? `<span class="pfsmoneyin"><input type="text" inputmode="decimal" data-fmt="usd" data-only data-col="${c.k}" value="${escHtml(kadShow(val, "usd"))}" placeholder="$0.00"></span>`
      : c.p ? `<input type="number" step="0.01" min="0" max="100" data-col="${c.k}" value="${escHtml(val)}" placeholder="0">`
      : c.dt ? `<input type="date" data-col="${c.k}" value="${escHtml(val)}">`
      : c.auto === "makes" ? `<input type="text" list="pfs_car_makes" data-col="${c.k}" value="${escHtml(val)}">`
      : c.auto === "models" ? `<input type="text" list="pfs_car_models_${escHtml(r._id)}" data-col="${c.k}" value="${escHtml(val)}"><datalist id="pfs_car_models_${escHtml(r._id)}"></datalist>`
      : c.auto === "institutions" ? `<input type="text" list="pfs_institutions" data-col="${c.k}" value="${escHtml(val)}">`
      // A fixed short list of choices (so far just Cash's Checking/Savings) - unset defaults to the first
      // option, so a row added before this column existed still routes somewhere sensible.
      : c.opts ? `<select data-col="${c.k}">${c.opts.map(o => `<option value="${escHtml(o)}" ${(val || c.opts[0]) === o ? "selected" : ""}>${escHtml(o)}</option>`).join("")}</select>`
      : `<input type="text" data-col="${c.k}" value="${escHtml(val)}">`;
    return `<label class="${wcls}">${c.l}${ctrl}</label>`;
  }).join("");
  // Attach and Submit-a-link both lead the row, same spot "attach statement" always had (Frans 2026-12-17:
  // "put the attach statement on top") - wrapped together so refreshFileUI below can redraw both at once.
  // Frans 2026-12-18, after seeing all three sit on the row with nothing saying so: "I want to make sure
  // that on all of them there is clarity that it's one or the other" - showing every way side by side
  // (the point of this whole change) still has to read as alternatives, not three required steps. An
  // explicit "or" divides the two document ways, and a second one marks where manual entry starts.
  // noDoc (Frans 2026-12-19: automobiles only, "if I own a car outright, there is no attachment") - no
  // Attach/Submit-a-link/manual-entry-divider row at all, just the fields themselves.
  // guestMode (2026-12-19, buyer's own PFS in guest.html): no file-attach control - there is no tested
  // kad_guest storage policy on the pfs-statements bucket yet (scope cut, named in the handoff) - but a
  // pasted link still works (pfsVerifyStatement never touches storage) and so does plain manual entry.
  const sourceHtml = sch.noDoc ? "" : guestMode
    ? `<span class="pfssrc">${pfsLinkHtml(sch, r)}</span><span class="pfsor pfsormanual">or enter the details manually</span>`
    : `<span class="pfssrc">${pfsFileHtml(sch, r)}<span class="pfsor">or</span>${pfsLinkHtml(sch, r)}</span><span class="pfsor pfsormanual">or enter the details manually</span>`;
  return `<div class="nrow" data-id="${escHtml(r._id)}">${sourceHtml}${fields}${sch.k === "automobiles" ? `<span class="pfscarhint" id="pfs_car_hint_${escHtml(r._id)}"></span>` : ""}<button type="button" class="lnk pfsdel">Remove</button></div>`;
}
function pfsScheduleHtml(sch, rows, coName, purchaserName, guestMode) {
  const totLine = sch.tot.map(tk => `${sch.cols.find(c => c.k === tk).l}: ${pfsMoney(pfsTotal(rows, tk))}`).join(" &middot; ");
  // No "Schedule N:" prefix (Frans 2026-12-18: "take that schedule 1, schedule 2, schedule 3 wording out of
  // all the things. No point in that") - the title alone is enough; sch.no still exists for assigning each
  // schedule its position (summary ordering, PFS_SCHED.forEach), just not shown.
  return `<details class="pfssched" data-sk="${sch.k}"><summary>${sch.t}</summary>
    <div class="pfsrows">${rows.length ? rows.map(r => pfsRowHtml(sch, r, coName, purchaserName, guestMode)).join("") : `<p class="nnote" style="padding:10px 0">No entries yet.</p>`}</div>
    <button type="button" class="btn ghost pfsadd">+ Add row</button>
    <p class="pfstot" data-tot-for="${sch.k}">${totLine}</p></details>`;
}
// Purchaser | Co-Purchaser as two value columns per line (Frans: "we need two columns purchaser/co-purchaser
// for the assets and liabilities... so it looks like it on screen as well") - the real REBNY PFS's own
// Applicant | Co-Applicant split, not one combined figure; each row's two numbers come from pfsSplitTotal.
// Every row is schedule-backed (Frans 2026-12-17), so every row is a read-only computed total here, clicking
// it jumps to and opens its own Supporting schedule below (wired in wirePfs) - no row is directly editable
// in the summary any more; editing happens in the schedule itself.
const PFS_HD = `<div class="pfsgr pfsghd"><span></span><b>Purchaser</b><b>Co-Purchaser</b></div>`;
// Shared by the Assets/Liabilities summary AND Sources of income below it, now that income is
// schedule-backed too - a plain top-level function (not a closure over one p) so both can call it.
// Documentation status anywhere in the schedule flags the summary line too (Frans 2026-12-17: a red dot
// first, now a 3-color system - see pfsDocStatus/pfsSchedDocStatus).
// Dot sits BEFORE the label, in its own fixed-width slot, so every line's label starts at the same x
// whether or not that row has a dot at all (Frans 2026-12-17: "I requested for it to be on the left
// side... so that all of them are in a line").
function pfsGrLine(p, lbl, x, cls, schedKey) {
  const sch = schedKey && PFS_SCHED.find(s => s.k === schedKey);
  const status = sch ? pfsSchedDocStatus(sch, p.sched[schedKey]) : null;
  const dot = status ? `<span class="pfsdot pfsdot-${status}" title="${PFS_DOC_TITLE[status]}"></span>` : "";
  return `<div class="pfsgr${cls ? " " + cls : ""}"${schedKey ? ` data-sched="${schedKey}"` : ""}><span><span class="pfsdotslot">${dot}</span>${lbl}</span><b>${pfsMoney(x.purchaser)}</b><b>${pfsMoney(x.coPurchaser)}</b></div>`;
}
// Same click-to-open mechanism as pfsGrLine, for a schedule with no Owner column to split by (Contingent
// liabilities, Projected expenses) - one combined $ column spanning both of pfsGrLine's, same as the
// existing "Combined assets"/"Combined liabilities" total rows already use (.pfsspan2).
function pfsGrLine1(p, lbl, schedKey) {
  const sch = PFS_SCHED.find(s => s.k === schedKey), rows = p.sched[schedKey] || [];
  const status = pfsSchedDocStatus(sch, rows);
  const dot = status ? `<span class="pfsdot pfsdot-${status}" title="${PFS_DOC_TITLE[status]}"></span>` : "";
  return `<div class="pfsgr" data-sched="${schedKey}"><span><span class="pfsdotslot">${dot}</span>${lbl}</span><b class="pfsspan2">${pfsMoney(pfsTotal(rows, pfsAmountCol(sch)))}</b></div>`;
}
// Other mortgages (Frans 2026-12-19: "when the schedule is completed, that number should automatically
// reflect the other mortgages that are out there") - no longer its own manually-entered schedule; reads the
// Monthly payment column straight off Real estate owned/Mortgages payable (res_re) instead, skipping any
// property marked "will be sold" - that financing goes away once the sale closes, so it shouldn't count as
// an ongoing projected expense. Not clickable/schedule-backed (no data-sched, no dot of its own) - the
// documentation lives on res_re's own rows, not here.
function pfsOtherMortgagesTotal(p) { return pfsTotal((p.sched.res_re || []).filter(r => r.will_be_sold !== "Yes"), "monthly"); }
function pfsOtherMortgagesLine(p) {
  return `<div class="pfsgr"><span><span class="pfsdotslot"></span>Other mortgages</span><b class="pfsspan2">${pfsMoney(pfsOtherMortgagesTotal(p))}</b></div>`;
}
// Group-header row with no $ value of its own, matching the template's bare "Retirement Funds/IRA" and
// "Installment Accounts Payable:" labels sitting above their own dollar-bearing sub-rows.
function pfsGrHeader(lbl) { return `<div class="pfsgr pfsghead2"><span><span class="pfsdotslot"></span>${lbl}</span><b></b><b></b></div>`; }
function pfsSummaryHtml(p) {
  const aTot = pfsSplitSum(p, PFS_ASSETS), lTot = pfsSplitSum(p, PFS_LIAB);
  const gr = (lbl, x, cls, schedKey) => pfsGrLine(p, lbl, x, cls, schedKey);
  const hd = PFS_HD;
  // Render in the exact order of PFS_ASSET_LINES/PFS_LIAB_LINES (his sheet's own sequence, JPM extras
  // trailing) - cash surrender value rides along under Life insurance, matching the template's nested row,
  // not summed a second time.
  // Retirement Funds/IRA's own three lines read as part of that group, not flush with everything else
  // (Frans 2026-12-19: "the profit sharing, the KOC [KEOGH] and the 401k need to be indented a little bit
  // because they are sort of like part of the retirement fund IRA") - same .pfsindent already used for
  // Installment Accounts Payable's own two lines below. "Other assets not itemized above" reads in bold
  // (Frans: "needs to be in bold letters") - a new .pfsbold, nothing else on this side needed it yet.
  const RETIREMENT_SKS = ["retirement_401k", "retirement_keogh", "retirement_profit_share"];
  const assetRows = PFS_ASSET_LINES.map(line => {
    if (line[0] === "header") return pfsGrHeader(line[1]);
    const [, sk, c, lbl] = line;
    const cls = RETIREMENT_SKS.includes(sk) ? "pfsindent" : sk === "other_assets" ? "pfsbold" : "";
    const row = gr(lbl, pfsSplitTotal(p, sk, c), cls, sk);
    return sk === "life_ins" && c === "face" ? row + gr("Cash surrender value", pfsSplitTotal(p, sk, "csv"), "pfssub", sk) : row;
  }).join("");
  const liabRows = PFS_LIAB_LINES.map(line => {
    if (line[0] === "header") return pfsGrHeader(line[1]);
    const [, sk, c, lbl] = line;
    return gr(lbl, pfsSplitTotal(p, sk, c), (sk === "installment_auto" || sk === "installment_other") ? "pfsindent" : "", sk);
  }).join("");
  const net = (aTot.purchaser + aTot.coPurchaser) - (lTot.purchaser + lTot.coPurchaser);
  // His sheet shows two distinct total rows per side, not one: TOTAL ASSETS/LIABILITIES split by
  // Applicant|Co-Applicant, then a separate COMBINED ASSETS/LIABILITIES row with the one summed figure -
  // Net worth below is its own third figure, not a stand-in for the combined row.
  const grCombined = (lbl, total, cls) => `<div class="pfsgr pfsgtot${cls ? " " + cls : ""}"><span>${lbl}</span><b class="pfsspan2">${pfsMoney(total)}</b></div>`;
  return `<div class="pfssummary">
    <div class="pfsgrid">
      <div class="pfscol"><div class="pfsgh">Assets</div>${hd}${assetRows}${gr("Total assets", aTot, "pfsgtot")}${grCombined("Combined assets", aTot.purchaser + aTot.coPurchaser)}</div>
      <div class="pfscol"><div class="pfsgh">Liabilities</div>${hd}${liabRows}${gr("Total liabilities", lTot, "pfsgtot")}${grCombined("Combined liabilities", lTot.purchaser + lTot.coPurchaser)}${grCombined("Net worth", net, "pfsnet")}</div>
    </div>
  </div>`;
}
// Sources of Income is schedule-backed now too (Frans 2026-12-17: "similar kind of drop-down list for base
// salary, overtime wages..." - full add-a-row-plus-attach schedules, same as every Assets/Liabilities line),
// so it renders through the exact same pfsGrLine/click-to-open-schedule path as Assets/Liabilities, not its
// own input row. Projected Expenses/Monthly stays the one place with a single flat $ figure per line, no
// split and no schedule - a bank statement doesn't back a rent estimate the way it backs an account balance.
function pfsIncomeHtml(p) {
  const rows = PFS_INCOME_LINES.map(([, sk, c, lbl]) => pfsGrLine(p, lbl, pfsSplitTotal(p, sk, c), "", sk)).join("");
  const tot = pfsSplitSum(p, PFS_INCOME);
  return PFS_HD + rows + pfsGrLine(p, "Total income", tot, "pfsgtot")
    + `<div class="pfsgr pfsgtot"><span>Combined income</span><b class="pfsspan2">${pfsMoney(tot.purchaser + tot.coPurchaser)}</b></div>`;
}
const PFS_QS = [["defendant", "Are you a defendant in any legal action?"],
  ["judgments", "Are there any unsatisfied judgments against you?"],
  ["bankruptcy", "Have you ever taken bankruptcy?"]];
// Contingent-liability dollar amounts (Frans's REBNY-template screenshot): one combined figure each, not a
// Purchaser/Co-Purchaser split - these are potential exposure, disclosed alongside the Yes/No questions but
// deliberately left out of Total liabilities/Net worth above, same as the template's own layout.
const PFS_CL_AMTS = [["cl_endorser", "As endorser or co-maker on notes"], ["cl_alimony", "Alimony"], ["cl_child_support", "Child support"]];
// One compact row, no "Name(s)"/"Statement as of" headers (Frans: "these should be a single row, and [no]
// need for the NAMES, or the STATEMENT AS OF lines") - see pfsAutoFill for how the names default from
// Contact info above.
function pfsNameDateHtml(p, px) {
  // Co-borrower's name is a contact search-or-create (wirePfs wires #${px}pfs_coborrower_name), not free
  // text: Frans wants the second person on a joint PFS to be a real contact, picked or created inline, same
  // as the contact pickers elsewhere in the app - not retyped by hand. No more "For" dropdown (2026-12-19) -
  // which statement this is comes from which card it's rendered in, not a manual per-field toggle.
  const nameField = (prefix, obj, lbl) => prefix === "co_borrower"
    ? `<label class="w2">${lbl}<span class="nfield"><input type="text" id="${px}pfs_coborrower_name" data-pf="${prefix}.name" autocomplete="off" value="${escHtml(obj.name)}"><span class="sug" hidden></span></span></label>`
    : `<label class="w2">${lbl}<input type="text" data-pf="${prefix}.name" value="${escHtml(obj.name)}"></label>`;
  return `<div class="nrow">
    ${nameField("borrower", p.borrower, "Purchaser")}
    ${nameField("co_borrower", p.co_borrower, "Co-Purchaser")}
    <label class="pfsdate">Date<input type="date" data-pf="as_of" value="${escHtml(p.as_of)}"></label>
  </div>`;
}
// Positioned right after the Assets/Liabilities summary, matching the REBNY PFS's own layout, where
// Contingent Liabilities sits in the same row as Sources of Income - directly after the main ledger.
// One .pfsgr row each, same as every row in the Assets/Liabilities table (Frans 2026-12-17: "make the
// second table match the entire style of the first") - a single value column here, not Purchaser/
// Co-Purchaser, so no header row above these the way Income's two columns need one.
function pfsQuestionnaireHtml(p) {
  // Yes/No gets its own narrow column (pfsqval, not the 234px pfsval2 every other field here uses) so the
  // question itself has room to read as one line (Frans 2026-12-19: "that should be one line, not two").
  // Answering Yes opens an Explain field right under it (Frans: "automatically a space needs to open up
  // beneath it saying explain" - asked for only once there's something to explain) - wireDataPf's own
  // refreshSummary call on a q.* change (see wirePfs) redraws this live.
  const qRow = (k, l) => {
    const row = `<div class="pfsgr pfsqrow"><span>${l}</span><select class="pfsqval" data-pf="q.${k}"><option value=""></option><option value="Yes" ${p.q[k] === "Yes" ? "selected" : ""}>Yes</option><option value="No" ${p.q[k] === "No" ? "selected" : ""}>No</option></select></div>`;
    const explain = p.q[k] === "Yes" ? `<div class="pfsgr pfsindent pfsexplainrow"><span>Explain</span><input type="text" class="pfstextval" data-pf="q.${k}_explain" value="${escHtml(p.q[k + "_explain"] || "")}"></div>` : "";
    return row + explain;
  };
  return PFS_CL_AMTS.map(([k, l]) => pfsGrLine1(p, l, k)).join("") + PFS_QS.map(([k, l]) => qRow(k, l)).join("");
}
// Institution names a row names it after - held_with (Cash) or desc (every pfsSimpleSched-based lender
// schedule) - deduped and comma-joined, in the order they first appear (Frans 2026-12-17: "if I say that
// there's a checking account at Chase Manhattan... that list needs to automatically update and say Chase.
// If I add Citibank for the co-purchaser, then it also needs to say Chase, Citibank").
function pfsAcctNames(rows) { return [...new Set((rows || []).map(r => (r.held_with || r.desc || "").trim()).filter(Boolean))].join(", "); }
// General information (Frans's REBNY-template screenshot): where accounts are held and what a loan (if
// any) is for. Checking/Savings/Loan account(s) at are no longer typed - they're read straight off the
// Cash schedule's new Account type column and off every lender schedule with a name field, so they can
// never drift from what's actually entered in the schedules themselves. Only loan_purpose stays free text.
function pfsGeneralInfoHtml(p) {
  const dRow = (l, text) => `<div class="pfsgr"><span>${l}</span><span class="pfsval2 pfstextval pfscomputed">${escHtml(text || "—")}</span></div>`;
  const tRow = (k, l) => `<div class="pfsgr"><span>${l}</span><input type="text" class="pfsval2 pfstextval" data-pf="misc.${k}" value="${escHtml(p.misc[k])}"></div>`;
  const cash = p.sched.cash || [];
  const checking = pfsAcctNames(cash.filter(r => (r.acct_type || "Checking") === "Checking"));
  const savings = pfsAcctNames(cash.filter(r => (r.acct_type || "Checking") === "Savings"));
  // Loan account(s) at: every liability schedule with a real lender-name field, not notes to a relative/
  // other individual (not a bank loan account) and not the real-estate mortgage (no lender-name field -
  // just an address).
  const loanAt = pfsAcctNames(["to_banks", "installment_auto", "installment_other", "other_payable"].flatMap(sk => p.sched[sk] || []));
  return dRow("Checking account(s) at", checking) + dRow("Savings account(s) at", savings)
    + dRow("Loan account at", loanAt) + tRow("loan_purpose", "Purpose of loan");
}
// His sheet's page is three side-by-side pairs, not six stacked sections (2026-12-16, "this still looks
// nothing like the image... do we really have to go line by line"): Assets|Liabilities, then Sources of
// income|Contingent liabilities, then General information|Projected expenses/monthly - each pair in its own
// .pfsgrid, reusing the same dark .pfsgh header bar the first pair already uses.
// Income and General info each live in their own .pfssummary block so refreshSummary (wirePfs) can
// re-render just that block - via outerHTML, same as the Assets/Liabilities block already did - whenever a
// schedule it reads from (income schedules; Cash; the lender schedules behind Loan account(s) at) changes.
function pfsIncomeSectionHtml(p) {
  return `<div class="pfssummary"><div class="pfsgrid">
    <div class="pfscol"><div class="pfsgh">Sources of income</div>${pfsIncomeHtml(p)}</div>
    <div class="pfscol"><div class="pfsgh">Contingent liabilities</div>${pfsQuestionnaireHtml(p)}</div>
  </div></div>`;
}
function pfsGeneralSectionHtml(p) {
  // Other mortgages (pfsOtherMortgagesLine) sits between Apartment financing and Bank loan - the same spot
  // it always had - but is spliced in by hand, not read off PFS_EXPENSE, since it's a computed line now, not
  // a schedule of its own (Frans 2026-12-19).
  const expenseRows = `${pfsGrLine1(p, "Maintenance / Common charges", "maintenance")}${pfsGrLine1(p, "Apartment financing", "mortgage_payments")}${pfsOtherMortgagesLine(p)}${pfsGrLine1(p, "Bank loan", "bank_loan")}${pfsGrLine1(p, "Auto lease payments", "auto_lease")}${pfsGrLine1(p, "Other loans", "other_loans")}`;
  const totalExpenses = PFS_EXPENSE.reduce((s, [k]) => s + pfsTotal(p.sched[k], "value"), 0) + pfsOtherMortgagesTotal(p);
  return `<div class="pfssummary"><div class="pfsgrid">
    <div class="pfscol"><div class="pfsgh">General information</div>${pfsGeneralInfoHtml(p)}</div>
    <div class="pfscol"><div class="pfsgh">Projected expenses/monthly</div>${expenseRows}<div class="pfsgr pfsgtot"><span>Total expenses</span><b class="pfsspan2">${pfsMoney(totalExpenses)}</b></div></div>
  </div></div>`;
}
