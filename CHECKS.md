# What the review actually checks

Every rule, in plain English, as the code runs it today (v60). Written for
reviewing the assumptions, so each check ends with what it takes for granted and
what it cannot see.

**The division of labour matters.** The model only transcribes figures off the
statements. Every threshold, comparison and judgement below is computed in code.
Earlier versions asked the model to apply the rules and write the sentences, then
re-read those sentences with pattern matching — that is where the missed
balance-sheet imbalances and the false Low Cash flags came from.

A run produces **findings**. Each finding records which check fired, which
column, how serious it is, which account, and the figures behind it. The report
cells are built from the findings, never the other way round.

---

## 1. Balance Sheet — Operating

**Fires when** Total Assets does not equal Total Liabilities & Equity in the
Operating column. **Critical.**

If the column is missing from the statement entirely, that is reported as "Not
provided" — also critical. A column we could not read is not a clean bill of
health.

- Differences under **one cent** are treated as balanced.
- *Assumes* the statement's own totals are right. We compare the two totals as
  printed; we do not re-add the line items to check the totals themselves.

## 2. Balance Sheet — Reserve

Identical to Operating, on the Reserve column. **Critical**, missing column also
critical.

- *Assumes* every community should have a Reserve column. One that genuinely has
  no reserve account reports "Not provided" every month and needs an exception.

## 3. Low Cash

**Fires when** operating cash is under **20%** of the annual income budget
(*warning*), or under **10%** (*critical*, shown as "Very Low Cash").

Cash is the operating cash/checking balance from the Assets section. The budget
is the Annual Budget figure on the "Total Operating Income" row.

- **This check goes silent if either figure is missing** — no cash flag, and
  nothing says so. A community with no readable annual budget is never assessed
  for cash, and the report looks clean.
- *Assumes* annual income budget is a fair proxy for annual spend. For a
  community whose income and expenses diverge, the ratio means less than it
  looks.
- It is reported inside the Operating column cell, alongside any imbalance.

## 4. Pre-Paid Reconciliation

**Fires when** the "Pre-Paid Assessments" figure on the balance sheet does not
match the total on the PrePaid Homeowner List. **Critical.**

- If **one side is missing, it is treated as zero**, so the whole of the other
  side is reported as the discrepancy. This is deliberate: prepaid sitting on the
  homeowner list with no matching balance-sheet liability is exactly what the
  reconciliation exists to catch.
- If **both** sides are absent, it reports "Not provided" instead.
- Differences under one cent are treated as matching.

## 5. Homeowner Ledger Adjustments

**Fires when** the Homeowner Aging Report shows a **negative balance** on any
assessment type other than PrePaid. One finding per row. **Warning.**

Each row is judged on its own balance, never on the account total — an account
can carry an equal positive and negative balance in two line items, netting to
zero while both rows are wrong.

- **If the aging report is not in the package, this reports "Not provided" at
  *info* severity, which counts towards nothing.** It does not make a community
  look worse, and it does not appear in any status. A package that never includes
  the aging report is silently never checked.
- *Assumes* a negative balance is always an error. Some may be legitimate
  credits.

## 6. Section A — the four special income accounts

**Fires on** any activity in these four accounts. **Warning.** They are always
listed, whatever the amount — this is a "look at this" list, not a threshold.

| Account | Name |
|---|---|
| 30850 | NSF Charges |
| 30450 | Leasing Fee Income |
| 30800 | Collection Fee Income |
| 30700 | Pool & Gate Remotes |

Two cases are reported differently:

- **Activity this period** — reported as the current-period figure.
- **No activity this period, but a YTD balance** — reported as carried forward
  from earlier months, clearly labelled, so it is never mistaken for this
  month's.

- **The account number is authoritative, not the name.** A row is Section A if
  its number starts with one of the four, whatever the statement calls it. A
  differently numbered account doing the same job is never picked up.

## 7. Income Variance

**Fires when** current-period actual differs from current-period budget by **more
than 10%** *and* by **at least $50**. **Warning.**

- Only when the **budget is above zero**. See the blind spot below.
- Section A accounts are excluded here — they are already reported in full.

## 8. Negative Income

**Fires on** any negative current-period income actual. **Warning. No dollar
floor** — income that was reversed or refunded is noteworthy at any size.

## 9. Negative Expense

**Fires on** any negative current-period expense actual of **$50 or more**.
**Warning.**

Only the actual column decides this. An over-budget expense has a negative
*variance* but a positive actual, and must not be reported here — that confusion
produced repeated false findings in earlier versions and has its own regression
tests.

- Note the asymmetry with negative income, which has **no** floor. Both
  thresholds are judgement calls, and they currently disagree.

## 10. Expense Variance

**Fires when** current-period actual differs from current-period budget by **more
than 10%** *and* by **at least $50**. **Warning.**

- Only when the **budget is above zero**.
- Negative actuals are skipped — already reported as Negative Expense.

---

## Collection alerts

Read **live from CINC** at run time, per owner, not from the statements. These
are the current position, **not** the position at period end.

**Why these match on words, not numbers.** Every association configures its own
collection ladder, so the number in a status is a *position on that ladder*, not
a portfolio-wide code: "Notification to Atty" sits at step 6, 7, 8 and 9 at
different communities. A step-range rule means something different everywhere.

### Waiting on board approval
Any status mentioning board approval, in any spelling. **Always reported,
whatever the payment history** — the board is the blocker and a recent payment
does not unblock them.

### Collection activity with no recent payment
Named activities only, each with its own quiet period. The later an account sits,
the longer a silence is normal.

| Activity | Reported after |
|---|---|
| Notification to Atty | 60 days |
| Lien Notice and Demand Letter | 60 days |
| Warning of Suit | 60 days |
| Garnishment/Collections | 60 days |
| Judgment Filed | 180 days |
| In Litigation | 365 days |

**A status not on this list is not an alert.** That deliberately excludes the
agency hand-offs — "Sent to Collection Agency", CAS, Axela — on the same
reasoning as TechCollect 1–3: the account is with an agency and the agency is
working it.

### TechCollect stuck at level 4
Level 4 with no payment for **150+ days**. TechCollect runs 30 days per level and
then hands off to the 10-day letter, so an account still sitting at level 4 past
the full run means the hand-off did not happen. **This is a broken automation,
not a collections problem.** Levels 1–3 are ignored at any age.

### On hold, off the ladder, no resume date
An account with **no collection status at all** and a hold reason, **unless** it
has a resume date. A resume date means someone has already decided when it
restarts; without one it simply sits there. That one field is the difference
between parked and forgotten.

### Payment plans
- **In default** — CINC's own flag. Always reported.
- **Active but no payment in 60+ days** — the same failure going unrecorded.
  Reported as a *warning*, and roughly nineteen times commoner than the recorded
  kind.

In every collection rule, **no payment on record counts as stale**, not as
unknown. An account in collections that has never recorded a payment has never
paid.

---

## How a community is graded

- **CRITICAL** — any critical finding in Operating, Reserve or Pre-Paid.
- **WARNING** — any other finding that still counts.
- **OK** — nothing left.

Grading reads the severity recorded on each finding. It never re-reads the
printed sentence; two findings can share a cell joined by " | ", and a plain Low
Cash flag once quietly downgraded an out-of-balance column from critical to
warning because of exactly that.

**Three surfaces grade differently, and this is worth challenging:**

| Surface | Grades on |
|---|---|
| On screen | Everything, all income items |
| Accounting report | Everything, but only Section A income |
| **Manager tab** | **Income statement, plus low cash only** |

A manager's status deliberately ignores an out-of-balance or missing column. The
reasoning is that it is a bookkeeping matter graded on the accounting report
where someone can act on it. **The consequence is that a community with a broken
balance sheet can show OK on its manager tab.** The Operating column is still
displayed in full — only the grade excludes it.

---

## Exceptions

Applied **after** a run, never during it, so a rule can be changed and
re-applied to a saved session for free. Rules match on the finding record —
check, account, community — never on the printed sentence.

Three actions: **suppress**, **downgrade** a severity, or raise a **threshold**
for one account. Nothing is ever deleted; every suppressed finding appears on the
Exceptions Applied sheet with the rule and reason that removed it.

Communities are matched by **prefix, never substring**, and an ambiguous prefix
is refused rather than guessed. Ten short names in the real roster each fit two
communities.

See `EXCEPTIONS.md` for writing rules.

---

## Blind spots — the assumptions I would challenge first

**1. Unbudgeted spending is invisible.** Both variance checks skip any account
whose current-period budget is zero or absent. An expense with no budget line can
be any size and will never be reported, by any check. This is the largest gap in
the review.

**2. Nothing is checked year-to-date.** Every variance is current-period only. A
line running 8% over every month all year never fires, because no single month
clears the threshold.

**3. Net income is never assessed.** The statements carry a full Net Income row.
Nothing reads it — not against budget, not for sign.

**4. Nothing ties the two statements together.** The balance sheet and the income
statement are each checked internally. No check compares them.

**5. Reserve funding is never checked.** Whether the community actually
transferred what the budget says it should is not examined. Neither is the
reserve balance against any study.

**6. Three checks can go silent without saying so.** Low Cash disappears if the
annual budget is unreadable; Ledger Adjustments reports at a severity that counts
towards nothing when the aging report is absent; Reserve reports "Not provided"
which, if exception-suppressed for a community, is then never revisited.

**7. Delinquency and AR totals are not reported** to managers at all, despite the
collection alerts now drawing on the same CINC data.

**8. The 10% / $50 thresholds are portfolio-wide.** A 10% variance on a $200
budget and on a $200,000 budget are treated identically beyond the $50 floor.

**9. Collection alerts are current, the financials are period-end.** The two
halves of the manager report are as of different dates. This is intentional — a
manager chasing an account needs today's position — but it is an inconsistency
worth being explicit about.

---

## Where the figures come from

The model is asked to transcribe, for each community: both balance sheet columns
and their totals, operating cash, the pre-paid figure and homeowner list total,
the annual income budget, the four Section A accounts with current-period and YTD
actuals, every income and expense account with actual and budget, whether the
aging report is present, and any negative aging rows.

Communities CINC has marked inactive are **unchecked by default in the import
preview, not dropped** — they stay visible and one click brings them back. This
happens only on the CINC pull; **files dragged in by hand bypass it entirely**
and an inactive community will be analysed like any other. A community CINC has
never heard of is treated as unknown, not inactive, and is kept checked.

---

*Generated from the code at v60. Thresholds live in the FINDINGS ENGINE section
of `hoa-financial-review.html`; collection thresholds in the COLLECTIONS section.*
