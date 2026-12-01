# Tests

Three layers, all free to run and none needing an API key.

## `node tests/findings.test.js`

Unit tests for the findings engine — the code that decides what appears in a
report. All data is synthetic, so this file is safe to commit and safe to read.

Cases tagged `[regression]` reproduce bugs that actually reached a monthly
report. The most persistent one: an over-budget expense has a *negative
variance* but a *positive actual*, and was repeatedly reported as a negative
expense. Don't delete those cases.

Run it after any change to thresholds, formats, or section rules.

## `node tests/exceptions.test.js`

Unit tests for the exception rules — parsing a rule, resolving the community it
names, applying suppress / downgrade / threshold to a finished run, and reading
the rule spreadsheet (flexible headings, quoted commas, Excel dates). All data
is synthetic.

Exceptions are applied to a finished run, never during it, so a rule can be
changed and re-applied to a saved session without re-analysing anything. That is
why the engine takes records rather than PDFs, and why these tests need no
fixtures.

Community names are matched by **prefix, never by substring**, and an ambiguous
prefix is refused rather than guessed. That is not a theoretical concern: the
real roster contains ten short names that each fit two communities — phase one
and phase two of the same subdivision, a community and its park, two streets off
the same name. An exception applied to the wrong community is the worst thing
this feature could do, so the refusal path has its own cases and should keep them.

## `node tests/collections.test.js`

Unit tests for the collections alert rules — the per-owner alerts read live from
CINC rather than from the statements. All owner and community names are
invented. The collection status *labels* are real, and that is the point.

Every association has its own collection ladder, and the number in a status is a
**position on that ladder, not a portfolio-wide code**: "Notification to Atty"
sits at step 6, 7, 8 and 9 at different communities, and
"Garnishment/Collections" at 11, 12 and 13. A step-range test therefore means
something slightly different at every community, so the rules match on the named
activity instead. The resolution cases pin that down and should keep the
same-activity-different-step examples.

Each activity carries its own quiet period, because the later an account sits on
the ladder the longer a silence is normal — 60 days for notification, lien,
warning of suit and garnishment; 180 for a judgment; 365 for live litigation.
**A status not named is not an alert.** That deliberately excludes the agency
hand-offs ("Sent to Collection Agency", "CAS", "Axela") on the same reasoning as
TechCollect 1-3: the account is with an agency and the agency is working it.
Those have their own negative cases, and they matter — "6 - Sent to Collection
Agency" sits inside the step range an earlier version of this rule used, so it
fired on 46 owners who should never have been raised.

Three traps have their own cases:

- `TechCollect - N` is a parallel ladder carrying **no number in the ordinary
  step space at all**. Levels 1-3 are the automation working normally and are
  ignored; level 4 past 150 days means the hand-off to the 10-day letter never
  happened.
- `2 - TechCollect notice to Mgr` is an ordinary step 2 that merely mentions
  TechCollect. It must not be read as a TechCollect level, or step 2 would start
  tripping the level-4 rule.
- `4 - 10-Day Warning Letter` and `6 - 30-Day Final Notice Warning Letter` are
  not `Warning of Suit`. Loosen the activity matching and they start firing.

An account on hold with **no status at all** has been taken off the ladder and
is on no automated path back onto it. A resume date means someone has already
decided when it restarts; without one it simply sits there. That single field is
the whole difference between parked and forgotten — on the live portfolio it
exempts 13 of 28 such accounts.

Day counts are whole **calendar** days, not elapsed milliseconds: a span
crossing the November DST change is an hour short of a round number, which is
enough to floor a run started near midnight onto the wrong side of a threshold.

## `node tests/golden-check.js`

Golden-master check across a full validated month (110 communities), so a rule
change is measured against real statements rather than invented ones.

The model's extractions for that month are cached, so this re-runs only the
findings engine over them — about a second, no API calls, no cost. It reports
every community whose output would change.

```
node tests/golden-check.js            # compare against the snapshot
node tests/golden-check.js --update   # accept current output as the new snapshot
```

Only run `--update` once you have confirmed every reported change is intended.
The snapshot is the record of what "correct" looks like; updating it without
reading the diff defeats the point.

### The identity invariant

Alongside the snapshot comparison, this check asserts that every report cell is
exactly reproducible from the finding records it was rendered from, on all 110
communities. The findings engine builds structured records — `{ check, column,
severity, account, figures, text }` — and renders the cells from them; the
exception rules match on the record, never on the sentence.

If that invariant ever fails, the record and the wording have drifted apart, and
an exception would silence something other than the item it names. Treat a
failure here as a bug in the engine, not a snapshot to update.

### Fixtures are deliberately not committed

`tests/golden/` is gitignored. **This repository is public** — it is served as a
GitHub Pages site — and the fixtures contain real community financial data.
HOA packages also carry homeowner names, addresses and email addresses, so no
client data of any kind belongs in this repo.

To rebuild the fixtures from a month you have just run:

1. Run the month as normal.
2. Check the output is right — this becomes the definition of correct, so a
   mistake here is a mistake every later run is measured against.
3. Press **⬇ Extractions (tests)** on the results screen. It writes what the
   model read from each statement, keyed by community name, in exactly the shape
   this file needs. It costs nothing: the analysis has already happened.
4. Save it as `tests/golden/extractions.json`, outside any commit.
5. `node tests/golden-check.js` to see what changes against the old snapshot,
   then `--update` once every change is one you intended.

The extraction is the only record of what the model actually read. Before v54 it
was discarded as soon as the findings were built, so a month could not be turned
into a fixture afterwards without paying to analyse every statement again — which
is why the snapshot lagged the code by several versions. It is now kept on the
result and saved with the session; if that ever exceeds the browser's storage,
the session is saved without it rather than not at all.

The snapshot currently in use was built from **August 2026** (110 communities,
1,093 findings). It was verified against that month's finished workbook rather
than against itself: every balance-sheet, pre-paid and ledger cell the report
printed was recompared to what the engine builds from the fixture — 429 cells
and 101 Section A columns, no mismatches — with the cells an exception had
touched excluded from the comparison.

It replaced a July snapshot that could not exercise two checks at all. July's
extractions carried a YTD figure on only 5 of 36 special-income rows and had no
aging report on any community, so `ledgerAdjustment` was "Not provided" 110
times out of 110. August has a YTD on all 40 special-income rows and an aging
report on all 110 communities, six of which carry real negative balances. Those
two rules have real regression coverage for the first time.

Two communities differ between the months and both are expected: one was marked
inactive in CINC and left out of August, and one is new. A third changed only by
gaining a trailing comma, which is why communities are matched on letters and
digits rather than on the exact name.
