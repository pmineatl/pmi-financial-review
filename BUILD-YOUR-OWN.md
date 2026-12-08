# Build your own HOA financial review app

This describes a working system that reviews a month of HOA financial statement
packages — roughly 110 communities — and produces two Excel reports: one for the
accounting team and one for the community managers, each manager on their own
tab. A run takes about 25 minutes and costs about $30 in API usage.

It is written for **you and a Claude session**. Hand Claude this file, point it
at a few of your own PDFs, and work through the build order at the end. Every
place your setup will differ from ours is marked **CUSTOMIZE**.

Nothing here is copied from our books. The account numbers, thresholds and
status names below are examples of the *shape* of the thing you need to supply,
not values you should adopt.

---

## 1. What the thing actually is

One HTML file. About 3,000 lines. No build step, no framework, no server-side
code, no node_modules. You open it in a browser, drag in a folder of PDFs, and
it writes an .xlsx file to your downloads.

```
hoa-financial-review.html     the whole app
index.html                    a byte-identical copy (what GitHub Pages serves)
tests/                        node test files, run from the terminal
worker/                       optional Cloudflare Worker, if your management
                              system has an API worth talking to
```

**Why a single file.** The people using this are not developers. A single file
can be emailed, copied to a shared drive, opened from a desktop, and version-
controlled without anybody installing anything. It can also be read end to end
by a Claude session without hunting through imports, which matters more than it
sounds like it should — most of the maintenance on this app is a conversation
with Claude about a rule, and the whole program fitting in context makes that
conversation accurate.

**Why vanilla JS.** Same reason. Adding React would mean a build step, which
means a `dist/` that drifts from the source, which means the thing a manager
opens is not the thing you edited.

The cost of this choice is real: you get no module boundaries, so discipline
about section markers matters. The file is divided by comment banners:

```js
// ===== SESSION STORAGE (pause/resume) =====
// ===== CINC INTEGRATION =====          <- your management system
// ===== MANAGER ASSIGNMENTS =====
// ===== MANAGER ASSIGNMENTS UI =====
// ===== EXCEPTIONS UI =====
// ===== COLLECTIONS =====
// ===== FINDINGS ENGINE =====
// ===== EXCEPTIONS =====
// ===== EXTRACTION =====
```

Keep those. They are how you and Claude both navigate.

### Libraries

- **ExcelJS** from a CDN, for the workbook. Sheet names are capped at 31
  characters by the Excel format — truncate manager tab names.
- **pdf.js** only if you want client-side page counting. The PDFs go to the API
  as base64; nothing parses them locally.
- Nothing else.

---

## 2. The one principle that matters

> **The model transcribes. The code judges.**

Claude reads the PDF and returns *numbers*. It is told, in the prompt, not to
decide anything:

```
You are transcribing figures from an HOA financial report package. You are not
judging anything: do not decide what is notable, do not apply thresholds, do
not flag problems. Report the numbers exactly as printed. Downstream code
applies all rules.
```

Every threshold, comparison and severity lives in JavaScript constants you can
read, test and change.

This was learned the hard way. Two earlier designs asked the model to write
finished sentences ("Operating column is out of balance by $4,312") which the
code then parsed with regular expressions to decide severity. Both broke:

- One version silently missed real balance-sheet imbalances, because the model
  phrased a handful of them in wording the regex did not match.
- Another version flagged healthy communities as low on cash, because the model
  applied its own idea of "low" inconsistently across 110 packages.

Neither failure was visible in testing, because the output *looked* right. A
wrong number in a sentence reads exactly like a right one.

The corollary: if you find yourself writing "and decide whether this is a
problem" into the prompt, stop. Add a field to the schema instead and write the
comparison in code.

### Findings are records, not sentences

Every detected issue is a structured object:

```js
{
  check: 'expenseVariance',       // which rule fired
  column: 'incomeStatement',      // which report column it belongs in
  severity: 'critical',           // critical | warning | info
  account: '40700',               // normalized account prefix
  accountNumber: '40700-000',     // as printed
  accountName: 'Landscape Contract',
  figures: { actual: 8200, budget: 5000, variance: -3200 },
  amount: -3200,
  text: 'Landscape Contract over budget by $3,200 (64%)',
  notProvided: false
}
```

The report cell renders `text`. Everything else — grading, exceptions,
filtering, sorting — matches on the fields. Never on the sentence. The moment
an exception rule matches a string, somebody rewording a message breaks it
silently.

---

## 3. The extraction call

### Model and parameters

```js
const MODEL = 'claude-opus-5';
```

The call uses structured outputs so the response is schema-valid JSON rather
than JSON you hope parses:

```js
{
  model: MODEL,
  max_tokens: 16000,
  output_config: {
    effort: 'high',
    format: { type: 'json_schema', schema: EXTRACTION_SCHEMA }
  },
  system: [{ type: 'text', text: EXTRACTION_PROMPT,
             cache_control: { type: 'ephemeral' } }],
  messages: [{ role: 'user', content: [
    { type: 'document', source: { type: 'base64',
      media_type: 'application/pdf', data: base64 } },
    { type: 'text', text: userText }
  ]}]
}
```

Three things to know:

1. **Prompt caching.** The long prompt goes in `system`, which renders before
   the message, so it forms a stable cacheable prefix across all 110 calls.
   Putting it in the user turn after the document defeats this entirely.

2. **The schema parameter ceiling.** Structured outputs allow a limited number
   of union-typed (nullable) parameters in one schema — 16 in our experience.
   We use 14. Watch this, because a shared sub-schema multiplies: our
   `ACCOUNT_ITEM_SCHEMA` is used by both `incomeAccounts` and `expenseAccounts`,
   so adding two nullable fields to it costs four of the sixteen. When you hit
   the ceiling the API rejects the request outright; it does not degrade.

3. **Timeout.** Hard-cap each call (we use 300s). Observed runs are 6–45
   seconds. Without a cap, one hung request parks a concurrency slot for the
   rest of the batch.

Concurrency of 3 is a reasonable starting point; it is a constant at the top of
the extraction section.

### The schema

```js
const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    communityName:     { type: 'string' },
    balanceSheet: {
      columnsPresent: { type: 'array',
        items: { type: 'string', enum: ['operating','reserve','total'] } },
      operating:      BALANCE_COLUMN_SCHEMA,   // totalAssets, totalLiabilitiesAndEquity
      reserve:        BALANCE_COLUMN_SCHEMA,
      cashOperating:  { type: ['number','null'] }
    },
    prepaid: {
      listPresent:         { type: 'boolean' },
      balanceSheetAmount:  { type: ['number','null'] },
      homeownerListTotal:  { type: ['number','null'] }
    },
    annualIncomeBudget: { type: ['number','null'] },
    specialIncome:      { type: 'array', items: SPECIAL_INCOME_SCHEMA },
    incomeAccounts:     { type: 'array', items: ACCOUNT_ITEM_SCHEMA },
    expenseAccounts:    { type: 'array', items: ACCOUNT_ITEM_SCHEMA },
    agingReportPresent: { type: 'boolean' },
    agingNegatives:     { type: 'array', items: AGING_NEGATIVE_SCHEMA }
  },
  additionalProperties: false
};
```

`ACCOUNT_ITEM_SCHEMA` is `{ accountNumber, accountName, currentPeriodActual,
currentPeriodBudget }`. Mark everything `required` and set
`additionalProperties: false` — a required nullable field forces the model to
say "not present" explicitly instead of quietly omitting it, and the difference
between *zero* and *absent* is most of what you are checking.

### Prompt lessons that cost us real money

These are not generic prompting advice. Each one is a bug we shipped.

**Column positions, counted explicitly.** Our income statement rows have seven
values: Current Period Actual, Current Period Budget, Current Period Variance,
YTD Actual, YTD Budget, YTD Variance, Annual Budget. The prompt names all seven
in order and says *"A dash means zero and still occupies a position — count
carefully so values do not shift left."* Without that, rows containing dashes
had every subsequent value shifted one column left, and the figures looked
entirely plausible.

**CUSTOMIZE:** your statement's column order and count. Write it out
positionally in the prompt and give the position number for each field you
want. This is the single highest-value sentence in the prompt.

**Parentheses.** "Parentheses mean negative: an actual printed as (850.00) is
-850.00." And the separate warning: *"Never convert a negative variance in
position 3 into a negative actual in position 1 — they are different columns."*

**Column independence.** The balance sheet has Operating, Reserve and Total
columns. The model would occasionally copy the Total column's figures into
Operating when Operating was sparse. The fix: *"Read each column independently
and never copy the Total column's figures into Operating or Reserve."*

**Where a figure may NOT come from.** Our Section A income accounts kept getting
populated from transaction detail in invoice addenda, which look like income
rows. The prompt now lists the places that are not the income statement —
cash disbursements, invoice addenda, AR aging, transaction histories, homeowner
ledgers — and gives a verbatim example of a line that must be ignored.
Negative instructions work much better with a concrete specimen attached.

**Don't skip the zero-total account.** On the aging report an owner can hold
+$300 in one line and −$300 in another; the account total is zero and both rows
are wrong. The prompt says to judge each row on its own balance.

**Ignore the roll-up.** The aging report ends with an association-wide summary
that looks like another homeowner account. Without an explicit instruction to
ignore it, every balance was counted twice.

**CUSTOMIZE:** your package will have its own look-alikes and its own roll-ups.
The way to find them is to run ten communities, open the Excel output next to
the PDFs, and check every number by hand. Do this before you trust a single
run. It is tedious and it is the only thing that works.

---

## 4. The checks

Full plain-English detail of ours is in `CHECKS.md`. The shapes:

| Check | What it compares | Threshold constant |
|---|---|---|
| Balance sheet, Operating | Total Assets vs Total Liabilities & Equity | `BALANCE_TOLERANCE` ($0.01) |
| Balance sheet, Reserve | same, when the column exists | same |
| Low cash | operating cash vs annual income budget | `LOW_CASH_RATIO`, `VERY_LOW_CASH_RATIO` |
| Pre-paid reconciliation | balance sheet line vs homeowner list total | exact |
| Ledger adjustments | negative non-PrePaid aging balances | any |
| Section A special income | named accounts, current period and YTD | any non-zero |
| Income variance | actual vs budget, revenue rows | `VARIANCE_PCT_THRESHOLD` + `VARIANCE_MIN_DOLLARS` |
| Negative income | revenue actual below zero | `NEGATIVE_EXPENSE_MIN` |
| Negative expense | expense actual below zero | `NEGATIVE_EXPENSE_MIN` |
| Expense variance | actual vs budget, expense rows | `VARIANCE_PCT_THRESHOLD` + `VARIANCE_MIN_DOLLARS` |

Ours:

```js
const VARIANCE_PCT_THRESHOLD = 10;    // percent
const VARIANCE_MIN_DOLLARS   = 50;    // and at least this many dollars
const NEGATIVE_EXPENSE_MIN   = 50;
const BALANCE_TOLERANCE      = 0.01;
const LOW_CASH_RATIO         = 0.20;  // cash < 20% of annual income budget
const VERY_LOW_CASH_RATIO    = 0.10;
```

**CUSTOMIZE: all six.** Ten percent and fifty dollars is a judgement about how
much noise your reviewers will tolerate, not a fact. Set them deliberately,
with a comment saying who decided and when. The two-part variance test (percent
*and* dollars) exists so a $30 line that doubles does not generate a finding;
if you only use percent you will drown.

### Account identity — the part that will bite you

**CUSTOMIZE: this is the biggest customization in the whole app.**

We single out four income accounts for separate treatment:

```js
const SECTION_A_ACCOUNTS = {
  '30850': 'NSF Charges',
  '30450': 'Leasing Fee Income',
  '30800': 'Collection Fee Income',
  '30700': 'Pool & Gate Remotes'
};
```

Your chart of accounts will use different numbers and different names. Two
things made this survivable:

**Match on number, not name.** The same account is printed as "Pool & Gate
Remotes", "Pool and Gate Remotes" and "Pool/Gate Remotes" across our
associations. The number is stable; the label is not. If your chart of accounts
does *not* have stable numbers across associations, you have a harder problem —
build a normalization map from printed name to canonical key, keep it in one
place, and log every unmatched name so the map can be filled in over time.

**Normalize suffixes.** Account numbers appear as both `40700` and `40700-000`.
Everything matches on the prefix:

```js
const acctPrefix = n => String(n == null ? '' : n).split('-')[0].trim();
```

**CUSTOMIZE:** if your suffixes use a different separator, or if the segment
after the separator is meaningful in your books, change this one function. It
is used by every account-matching path, so getting it right once fixes
everything.

### Grading

Different audiences get different grades off the same findings. We have three
scopes:

```js
const STATUS_CRITICAL_COLUMNS = ['bsOperating', 'bsReserve', 'prepaid'];
const STATUS_SCOPES = {
  screen:     { columns: [...all...], income: 'all' },
  accounting: { columns: [...all...], income: 'sectionA' },
  manager:    { columns: ['incomeStatement','bsOperating'],
                income: 'other',
                only: { bsOperating: ['lowCash'] } }
};
```

A manager should not see a balance-sheet imbalance — it is not theirs to fix,
and showing it trains them to ignore the report. The accounting team sees the
balance sheet and the special income accounts but not routine budget variances.

**CUSTOMIZE:** your org chart decides this. Decide who is accountable for each
check *before* you write the report, not after.

---

## 5. Exceptions

A review system that cannot be told "yes, we know" gets ignored within two
months. Ours takes a table of rules — editable in the app, saved as CSV:

```
community, check, account, amount, action, value, reason, expires
```

- `community`, `check`, `account`, `amount` — the matchers. Blank, `*`, `all` or
  `any` are wildcards.
- `action` — `suppress`, `downgrade` (one severity step), or `threshold`
  (re-judge this line at a different number).
- `value` — for threshold rules: `25%` or `$2500`. A bare number means percent.
- `reason` — free text, printed in the report.
- `expires` — **required**. No permanent exceptions.

Three design decisions worth stealing:

**Exceptions apply after the run, never during it.** The analysis is untouched.
You can edit a rule and re-apply it to a saved session without spending
anything on the API. This turns exception-tuning from a $30 experiment into a
free one, which means people actually tune them.

**Nothing is deleted.** A suppressed finding moves to an "Exceptions Applied"
sheet along with the rule and the reason. A report always says what it is not
showing you. Without this, an exception is indistinguishable from a bug.

**Rules that did not fire are reported too.** A second table lists rules that
matched nothing, rules that expired, and rules naming an amount that was not
found. A silently dead exception is how a real problem hides for a year.

**CUSTOMIZE:** the `check` names and their aliases. We keep an alias map so
people can type `cash` or `aging` or `specialincome` rather than the internal
camelCase names, because the people writing exceptions are not the people who
named the checks.

---

## 6. Talking to your management system (optional)

We pull two things from our management platform's REST API:

1. **Manager assignments** — which community belongs to which manager, so the
   report can be split into tabs.
2. **Collection status per owner** — to flag accounts stuck in the collection
   process.

**CUSTOMIZE: everything in this section.** If your platform has no API, skip it:
keep manager assignments in a CSV the app imports, and drop the collections
feature entirely. The financial review stands alone.

### The proxy

The API credentials cannot live in a browser page, so a small Cloudflare Worker
sits in between. It:

- holds the client ID and secret as Worker secrets
- exchanges them for a token and caches it
- exposes a handful of narrow read-only routes
- **relays only the fields the app needs** — ours returns exactly
  `owner, unit, status, attorney, holdReason, paymentPlan, lastPaymentDate,
  resumeDate` and nothing else
- checks an `Origin` against an explicit allowlist
- requires a shared token from the browser

That field whitelist matters. The upstream response carries far more homeowner
data than the app needs; relaying it all would put PII in a browser's network
log for no reason.

Deploy with `npx wrangler deploy`. Secrets go in `.dev.vars` locally (gitignored)
and `wrangler secret put` in production.

### Credentials are per-browser

The Worker URL and shared token are stored in browser local storage. This is
fine and it is also the single biggest source of support calls: a colleague
opens the app on a new laptop, gets `401 Unauthorized`, and reports an outage.

Two fixes, both worth copying:

```js
if (response.status === 401) {
  throw new Error('The Worker rejected this browser\'s token. '
    + 'The URL and token are saved per browser, so a new laptop needs them '
    + 'entered once. Re-enter the token in the bar at the top of the page and '
    + 'press Save. If a password manager filled that box, clear it and paste '
    + 'the token by hand.');
}
```

And keep password managers out of the box entirely, or they will helpfully fill
it with the user's email:

```html
<input type="password" id="tokenInput" autocomplete="new-password"
       data-1p-ignore data-lpignore="true" data-bwignore />
```

Never relay a raw upstream error message to a user. "Unauthorized" is true and
useless.

### Collection alerts

Ours flag six situations. The logic is simple; the *discovery* was not.

```js
const COLLECTION_ACTIVITIES = [
  { type: 'Notification to Atty',          days: 60  },
  { type: 'Lien Notice and Demand Letter', days: 60  },
  { type: 'Warning of Suit',               days: 60  },
  { type: 'Garnishment/Collections',       days: 60  },
  { type: 'Judgment Filed',                days: 180 },
  { type: 'In Litigation',                 days: 365 }
];
```

The thing we got wrong first: our platform numbers each collection step, and we
wrote the rules against step numbers. They are *positions on each association's
own ladder*, not portfolio-wide codes — "Notification to Atty" sits at step 6
in one association and step 9 in another. Matching on the step number produced
confident nonsense. We now match on the activity name.

**CUSTOMIZE:** check whether your platform's status codes are global or
per-association before you write a single rule against them. Pull the real
distinct values across all your associations and look at them.

Other rules: broken payment plans; payment plans with no payment in 60 days;
accounts parked at the last automated collection level past 150 days with no
payment (ours escalates every 30 days, so 150 means the automation stalled);
and accounts with a blank status but an active hold, *unless* a "resume
collections" date is set. That last exception halved the flagged set.

### Day arithmetic — a real bug

Do not subtract timestamps:

```js
// WRONG: a span crossing a DST boundary is an hour short of 86,400,000 ms,
// which floors a near-midnight run onto the wrong side of a threshold.
Math.round((now - then) / 86400000)

// RIGHT: compare calendar days.
const d0 = Date.UTC(then.getFullYear(), then.getMonth(), then.getDate());
const d1 = Date.UTC(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
return Math.round((d1 - d0) / 86400000);
```

Test it at both 00:00 and 23:59 local time, on both sides of your DST changes.

---

## 7. Testing

There are no API calls in the test suite and there is no browser. Tests run
with plain `node`.

### Getting the functions out of a single HTML file

The functions live inside a `<script>` tag. The test harness extracts a section
by its banner comments and evaluates it. `eval` will not do — `const` and `let`
declared inside an `eval` do not escape it. Use `new Function` and return an
interface object:

```js
const src = fs.readFileSync('hoa-financial-review.html', 'utf8');
const section = src.slice(src.indexOf('// ===== FINDINGS ENGINE ====='),
                          src.indexOf('// ===== EXCEPTIONS ====='));
const api = new Function(section + '; return { buildFindings, acctPrefix };')();
```

Now the real production code is under test, not a copy of it. A copy drifts.

### Golden-master regression

The expensive part of a run is extraction. So cache it: save the model's JSON
output per community once, then replay those cached extractions through the
findings engine on every test run. Zero cost, two seconds, and it catches
exactly the class of bug that matters — a rule change that quietly alters 40
communities you were not thinking about.

```
tests/golden/        cached extractions + expected findings (gitignored: real data)
tests/golden-check.js
```

Our suite: 99 findings tests, 78 exceptions tests, 91 collections tests, 41
manager-assignment tests, and a golden check over 110 communities. The unit
tests catch logic; the golden check catches blast radius.

### What the tests do not reach

The workbook builder. ExcelJS needs a browser-ish environment and the output is
a binary file. We once shipped a regression there that every test passed. Now,
before a release, the workbook is generated in a real browser for four cases:
a manager tab with findings, one without, an empty collections set, and the
accounting sheet. Twenty minutes, and it has caught two bugs.

### The sync check

If you keep `index.html` as a copy for hosting, assert it byte-matches the
source as part of the test run. Ours also prints the version string from the
header. We shipped two releases where the code was live but the visible version
number was stale, and the user — correctly — reported the app had not updated.

---

## 8. Things that will waste your time

Collected so you can skip them.

**The hand-maintained version label.** There is no source of truth for the
version number in a single HTML file. Pick one place, print it in your test
output, and check it before every push. Or generate it from the git hash at
save time. Do not rely on remembering.

**Byte-identical copies.** If the app exists in more than one place — a repo, a
shared drive, a hosting directory — automate the copy or test for it. Manual
copying fails silently and the symptom is "it works for me".

**Community name matching.** Match on *prefix*, not substring. "Maple Ridge"
and "Maple Ridge North" will otherwise collapse into one, and you will not
notice because the report still looks complete. Normalize case and whitespace,
and log every name that failed to match rather than dropping it.

**Cached data without a shape check.** We cached the manager map in local
storage. A later version added a field to it. Users with the old cache got an
empty report section with nothing explaining why, because the code only
refreshed the cache when it was *missing*, not when it was *stale*. Version
your caches, or check for the field you need:

```js
function managerMapNeedsRefresh() {
  const entries = Object.values(managerMap || {});
  return entries.length > 0 && !entries.some(e => e && e.code);
}
```

**Inactive communities.** Decide explicitly what happens to them, and say so in
your documentation. Ours are unchecked by default in the import preview — which
is not the same as excluded, and the distinction matters when somebody drags
files in directly and bypasses the preview.

**Sheet name length.** 31 characters, hard limit. Truncate manager tab names or
ExcelJS throws mid-build after a 25-minute run.

**Public repositories.** If yours is public, you need a pre-commit scan for
homeowner names, staff names and association names. We gitignore `*.pdf`,
`*.xlsx`, `*.csv`, the golden fixtures, `.dev.vars` and `.env*`, and run a
script that cross-checks the staged diff against the real association list.
Assume you will one day paste a real community name into a test fixture.

**Cost.** Ours: about $29 per full run of 110 communities (input ~$20, cache
~$0.19, output ~$8.80). Know this number before you promise anyone a dashboard
that refreshes hourly. Monthly, by hand, with a pause/resume button, is the
right cadence.

---

## 9. Build order

Don't build it in the order it's described. Build it in this order, verifying
each step against real PDFs before moving on.

1. **One PDF, one call.** A page with a file input that sends a single PDF to
   the API and prints the raw JSON. Get the schema and prompt right here, with
   a tight loop and three or four packages. Expect to spend real time on column
   positions. This step is most of the work.

2. **Check the numbers by hand.** Ten communities, output next to the PDFs,
   every figure verified. You are looking for systematic shifts, not typos.
   Do not skip this. Everything downstream assumes extraction is correct.

3. **The findings engine.** Pure functions: extraction in, finding records out.
   Write the unit tests here, while the function signatures are small.

4. **A plain HTML table** of findings on screen. No Excel yet. Confirm the
   checks fire on the right communities.

5. **Batch processing.** Folder drop, concurrency, progress, retry on failure,
   and pause/resume to session storage. A 25-minute run that cannot be resumed
   will be abandoned the first time a laptop sleeps.

6. **The Excel reports.** One sheet first. Add manager tabs after the single
   sheet is right.

7. **Exceptions.** Only once people are using it and complaining. You will
   build the wrong rule shape if you guess early; the first dozen real
   exceptions tell you what the matchers need to be.

8. **Management system integration**, if any. Last, and genuinely optional.

9. **The golden master**, as soon as you have one full good run. Freeze it.

---

## 10. Working with Claude on this

A few things that make the collaboration better:

- **Keep a `CHECKS.md`** — every rule in plain English with its assumptions, and
  a "blind spots" section listing what the system does *not* catch. It is the
  document you hand a reviewer, and it is the document you hand Claude at the
  start of a session. Ours lists nine blind spots; writing them down was more
  useful than fixing them.

- **Ask for the test first** when changing a threshold. "Change the variance
  threshold to 15%" should produce a failing test, then the change.

- **Ask what else moved.** After any rule change, run the golden check and ask
  specifically how many communities changed. "Three findings appeared and one
  disappeared" is a different conversation from "it works".

- **Give it real values to reason about.** When we were setting the collection
  thresholds, running the engine over the live portfolio and counting
  — 476 alerts across 80 associations, median 4 per community, max 51 — turned
  an argument about principle into a decision about workload.

- **Do not let it write judgement into the prompt.** If a proposed fix is a
  sentence added to the extraction prompt that asks the model to decide
  something, push back and ask for a schema field and a code comparison
  instead. This is the rule that keeps the system honest, and it is the one
  most likely to erode.

---

## Appendix: file-by-file

| File | Purpose |
|---|---|
| `hoa-financial-review.html` | The app. |
| `index.html` | Byte-identical copy for hosting. |
| `CHECKS.md` | Every rule in plain English, plus known blind spots. |
| `EXCEPTIONS.md` | How to write exception rules, for non-developers. |
| `tests/findings.test.js` | Findings engine unit tests. |
| `tests/exceptions.test.js` | Exception matching and application. |
| `tests/collections.test.js` | Collection alert rules. |
| `tests/managers.test.js` | Name matching and cache staleness. |
| `tests/golden-check.js` | Regression over cached extractions. |
| `tests/sync-check.js` | Asserts the hosting copy matches; prints version. |
| `worker/src/index.js` | Cloudflare Worker proxy, if you need one. |
| `serve.js` | Local static server for development. |
