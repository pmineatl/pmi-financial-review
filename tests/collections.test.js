// Unit tests for the collections alert rules.
//
//   node tests/collections.test.js
//
// No API key, no network. Owner and community names here are invented; the
// collection status LABELS are real, because the rules match on those words.

const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'hoa-financial-review.html');
const src = fs.readFileSync(APP, 'utf8').match(/<script>([\s\S]*)<\/script>/)[1];
const block = src.slice(src.indexOf('// ===== COLLECTIONS ====='), src.indexOf('// ===== FINDINGS ENGINE ====='));

const {
  collectionActivity, techCollectLevel, isBoardApprovalStatus, hasResumeDate,
  daysSincePayment, paymentIsStale, collectionAlertsFor, collectionAlertsForCommunity
} = new Function('document', block + `
  return { collectionActivity, techCollectLevel, isBoardApprovalStatus, hasResumeDate,
           daysSincePayment, paymentIsStale, collectionAlertsFor, collectionAlertsForCommunity };
`)({ getElementById: () => ({ style: {}, textContent: '' }) });

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log('  pass  ' + name); }
  else { fail++; console.log('  FAIL  ' + name); console.log('          got:  ' + JSON.stringify(got)); console.log('          want: ' + JSON.stringify(want)); }
}
const section = n => console.log('\n' + n);

const ASOF = new Date('2026-12-01T00:00:00');
// n days before the run date, in the shape CINC returns: a local wall-clock
// stamp with no timezone. Built by date arithmetic rather than by subtracting
// milliseconds, so a span crossing DST is still a whole number of days.
const ago = n => {
  const d = new Date(ASOF.getFullYear(), ASOF.getMonth(), ASOF.getDate() - n);
  const p2 = v => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T00:00:00`;
};
const codes = row => collectionAlertsFor(row, ASOF).map(a => a.code).sort();
const act = s => { const a = collectionActivity(s); return a ? [a.type, a.days] : null; };

// ------------------------------------------------------- activity resolution
section('Activity resolution');
// The number in front is a position on that community's ladder, not a code. The
// same activity therefore has to resolve from whatever number precedes it.
t('Notification to Atty at step 6', act('6 - Notification to Atty'), ['Notification to Atty', 60]);
t('Notification to Atty at step 7', act('7 - Notification to Atty'), ['Notification to Atty', 60]);
t('Notification to Atty at step 9', act('9 - Notification to Atty'), ['Notification to Atty', 60]);
t('Lien Notice at step 8', act('8 - Lien Notice and Demand Letter'), ['Lien Notice and Demand Letter', 60]);
t('Lien Notice at step 9', act('9 - Lien Notice and Demand Letter'), ['Lien Notice and Demand Letter', 60]);
t('Warning of Suit at step 10', act('10 - Warning of Suit'), ['Warning of Suit', 60]);
t('Garnishment at step 11', act('11 - Garnishment/Collections'), ['Garnishment/Collections', 60]);
t('Garnishment at step 13', act('13 - Garnishment/Collections'), ['Garnishment/Collections', 60]);
t('Judgment Filed carries 180 days', act('11 - Judgment Filed'), ['Judgment Filed', 180]);
t('In Litigation carries 365 days', act('10 - In Litigation'), ['In Litigation', 365]);
t('case insensitive', act('9 - WARNING OF SUIT'), ['Warning of Suit', 60]);

section('Statuses that are deliberately NOT activities');
// The agency hand-offs are left out on the same reasoning as TechCollect 1-3:
// the account is with an agency and the agency is working it.
t('Sent to Collection Agency', act('6 - Sent to Collection Agency'), null);
t('Sent to CAS Collection agency', act('Sent to CAS Collection agency'), null);
t('Axela', act('Sent to Collection Agency (Axela)'), null);
t('1st Late Notice', act('1 - 1st Late Notice'), null);
t('2nd Late Notice', act('2 - 2nd Late Notice'), null);
t('10-Day Warning Letter is not Warning of Suit', act('4 - 10-Day Warning Letter'), null);
t('30-Day Warning Letter/Water Shut Off is not Warning of Suit', act('4 - 30-Day Warning Letter/Water Shut Off'), null);
t('Final Notice Warning Letter is not Warning of Suit', act('6 - 30-Day Final Notice Warning Letter'), null);
t('Chapter 7 Bankruptcy', act('15 - Chapter 7 Bankruptcy'), null);
t('blank', act(''), null);
t('null', act(null), null);

// ---------------------------------------------------------- TechCollect level
section('TechCollect level');
t('level 4', techCollectLevel('TechCollect - 4'), 4);
t('level 1', techCollectLevel('TechCollect - 1'), 1);
t('case insensitive', techCollectLevel('techcollect - 4'), 4);
t('tight spacing', techCollectLevel('TechCollect-4'), 4);
// An ordinary step 2 that merely mentions TechCollect. Reading it as a level
// would let step 2 trip the level-4 rule.
t('"2 - TechCollect notice to Mgr" is not a level', techCollectLevel('2 - TechCollect notice to Mgr'), null);
t('ordinary status', techCollectLevel('9 - Warning of Suit'), null);

// ---------------------------------------------------------------- board text
section('Board approval detection');
t('Board Approval for Atty Collections', isBoardApprovalStatus('5 - Board Approval for Atty Collections'), true);
t('Board appvl abbreviation', isBoardApprovalStatus('5 - Board appvl for Atty action'), true);
t('10-day board approval', isBoardApprovalStatus('3 - 10-day board approval'), true);
t('Board appvl for Water Shut off', isBoardApprovalStatus('5 - Board appvl for Water Shut off'), true);
t('not a board status', isBoardApprovalStatus('9 - Lien Notice and Demand Letter'), false);

// ------------------------------------------------------------------ staleness
section('Payment age');
t('60 days ago', daysSincePayment(ago(60), ASOF), 60);
t('no date is null, not zero', daysSincePayment(null, ASOF), null);
t('unparseable date is null', daysSincePayment('not a date', ASOF), null);
t('exactly 60 is NOT stale at 60', paymentIsStale(ago(60), ASOF, 60), false);
t('61 is stale at 60', paymentIsStale(ago(61), ASOF, 60), true);
t('no payment on record counts as stale', paymentIsStale(null, ASOF, 60), true);

// ------------------------------------------------------------ board approval
section('Rule: waiting on board approval');
// Always reported, whatever the payment history: the board is the blocker and a
// recent payment does not unblock them.
t('flagged even with a payment yesterday',
  codes({ status: '5 - Board Approval for Atty Collections', lastPaymentDate: ago(1), paymentPlan: 'None' }),
  ['boardApproval']);
t('flagged at step 3',
  codes({ status: '3 - 10-day board approval', lastPaymentDate: ago(1), paymentPlan: 'None' }), ['boardApproval']);

// ----------------------------------------------------------- named activities
section('Rule: named activity with no recent payment');
t('Notification to Atty at 61 days',
  codes({ status: '7 - Notification to Atty', lastPaymentDate: ago(61), paymentPlan: 'None' }), ['activityStale']);
t('Notification to Atty at exactly 60 days is NOT flagged',
  codes({ status: '7 - Notification to Atty', lastPaymentDate: ago(60), paymentPlan: 'None' }), []);
t('Lien Notice with no payment on record',
  codes({ status: '8 - Lien Notice and Demand Letter', lastPaymentDate: null, paymentPlan: 'None' }), ['activityStale']);
t('Warning of Suit at 90 days',
  codes({ status: '10 - Warning of Suit', lastPaymentDate: ago(90), paymentPlan: 'None' }), ['activityStale']);
t('Garnishment at 90 days',
  codes({ status: '13 - Garnishment/Collections', lastPaymentDate: ago(90), paymentPlan: 'None' }), ['activityStale']);
// The agency hand-offs sit inside the old 6-13 window and must no longer fire.
t('"6 - Sent to Collection Agency" never fires however stale',
  codes({ status: '6 - Sent to Collection Agency', lastPaymentDate: null, paymentPlan: 'None' }), []);
t('1st Late Notice never fires',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: null, paymentPlan: 'None' }), []);

section('Rule: longer thresholds for judgment and litigation');
// A judgment and a live suit are slow by nature; chasing them monthly tells the
// manager nothing they can act on.
t('Judgment Filed at 90 days is NOT flagged',
  codes({ status: '11 - Judgment Filed', lastPaymentDate: ago(90), paymentPlan: 'None' }), []);
t('Judgment Filed at exactly 180 days is NOT flagged',
  codes({ status: '11 - Judgment Filed', lastPaymentDate: ago(180), paymentPlan: 'None' }), []);
t('Judgment Filed at 181 days is flagged',
  codes({ status: '11 - Judgment Filed', lastPaymentDate: ago(181), paymentPlan: 'None' }), ['activityStale']);
t('In Litigation at 180 days is NOT flagged',
  codes({ status: '10 - In Litigation', lastPaymentDate: ago(180), paymentPlan: 'None' }), []);
t('In Litigation at exactly 365 days is NOT flagged',
  codes({ status: '10 - In Litigation', lastPaymentDate: ago(365), paymentPlan: 'None' }), []);
t('In Litigation at 366 days is flagged',
  codes({ status: '10 - In Litigation', lastPaymentDate: ago(366), paymentPlan: 'None' }), ['activityStale']);
t('In Litigation with no payment on record is flagged',
  codes({ status: '10 - In Litigation', lastPaymentDate: null, paymentPlan: 'None' }), ['activityStale']);

// ------------------------------------------------------------- TechCollect 4
section('Rule: TechCollect stuck at level 4');
t('level 4 at 151 days is flagged',
  codes({ status: 'TechCollect - 4', lastPaymentDate: ago(151), paymentPlan: 'None' }), ['techCollectStuck']);
t('level 4 at exactly 150 days is NOT flagged',
  codes({ status: 'TechCollect - 4', lastPaymentDate: ago(150), paymentPlan: 'None' }), []);
t('level 4 at 140 days is NOT flagged',
  codes({ status: 'TechCollect - 4', lastPaymentDate: ago(140), paymentPlan: 'None' }), []);
t('level 4 with no payment on record is flagged',
  codes({ status: 'TechCollect - 4', lastPaymentDate: null, paymentPlan: 'None' }), ['techCollectStuck']);
t('level 1 ignored at 900 days',
  codes({ status: 'TechCollect - 1', lastPaymentDate: ago(900), paymentPlan: 'None' }), []);
t('level 2 ignored with no payment on record',
  codes({ status: 'TechCollect - 2', lastPaymentDate: null, paymentPlan: 'None' }), []);
t('level 3 ignored at 900 days',
  codes({ status: 'TechCollect - 3', lastPaymentDate: ago(900), paymentPlan: 'None' }), []);
t('"2 - TechCollect notice to Mgr" trips nothing',
  codes({ status: '2 - TechCollect notice to Mgr', lastPaymentDate: ago(900), paymentPlan: 'None' }), []);

// ------------------------------------------------------------- held, no resume
section('Rule: on hold, off the ladder, no resume date');
t('blank status on hold with no resume date is flagged',
  codes({ status: '', holdReason: 'Hold', resumeDate: null, lastPaymentDate: ago(10), paymentPlan: 'None' }),
  ['heldNoResume']);
// A resume date means someone has already decided when it restarts. That is the
// whole difference between parked and forgotten.
t('a resume date exempts it',
  codes({ status: '', holdReason: 'Hold', resumeDate: ago(-30), lastPaymentDate: ago(10), paymentPlan: 'None' }), []);
t('other hold reasons count too',
  codes({ status: '', holdReason: 'Pending Resale', resumeDate: null, lastPaymentDate: ago(10), paymentPlan: 'None' }),
  ['heldNoResume']);
t('blank status with NO hold is not flagged',
  codes({ status: '', holdReason: '', resumeDate: null, lastPaymentDate: ago(900), paymentPlan: 'None' }), []);
t('whitespace-only status counts as blank',
  codes({ status: '   ', holdReason: 'Hold', resumeDate: null, lastPaymentDate: ago(10), paymentPlan: 'None' }),
  ['heldNoResume']);
// The rule is about accounts taken OFF the ladder. An account on hold that
// still carries a status is still on one.
t('a held account that still has a status is not flagged by this rule',
  codes({ status: '1 - 1st Late Notice', holdReason: 'Hold', resumeDate: null, lastPaymentDate: ago(10), paymentPlan: 'None' }), []);
t('unparseable resume date does not exempt',
  codes({ status: '', holdReason: 'Hold', resumeDate: 'not a date', lastPaymentDate: ago(10), paymentPlan: 'None' }),
  ['heldNoResume']);
t('hasResumeDate on a real date', hasResumeDate({ resumeDate: '2027-01-15T00:00:00' }), true);
t('hasResumeDate on null', hasResumeDate({ resumeDate: null }), false);
t('hasResumeDate on empty string', hasResumeDate({ resumeDate: '' }), false);

// -------------------------------------------------------------- payment plans
section('Rule: broken payment plans');
t('plan in default is flagged regardless of payment age',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: ago(1), paymentPlan: 'In Default of Payment Plan' }),
  ['planDefault']);
t('active plan with a stale payment is flagged',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: ago(90), paymentPlan: 'Active' }), ['planStale']);
t('active plan paying on time is NOT flagged',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: ago(20), paymentPlan: 'Active' }), []);
t('active plan with no payment on record is flagged',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: null, paymentPlan: 'Active' }), ['planStale']);
// Default and stale are mutually exclusive: CINC already says it is broken, so
// the inferred version must not also fire and double-count it.
t('default does not also raise the stale-plan warning',
  codes({ status: '1 - 1st Late Notice', lastPaymentDate: ago(900), paymentPlan: 'In Default of Payment Plan' }),
  ['planDefault']);
t('severities: default critical, stale warning',
  [collectionAlertsFor({ status: '1 - 1st Late Notice', lastPaymentDate: ago(1), paymentPlan: 'In Default of Payment Plan' }, ASOF)[0].severity,
   collectionAlertsFor({ status: '1 - 1st Late Notice', lastPaymentDate: ago(90), paymentPlan: 'Active' }, ASOF)[0].severity],
  ['critical', 'warning']);

section('Several rules at once');
t('board approval and a defaulted plan both reported',
  codes({ status: '5 - Board appvl for Atty action', lastPaymentDate: ago(1), paymentPlan: 'In Default of Payment Plan' }),
  ['boardApproval', 'planDefault']);
t('stale activity and a stale plan both reported',
  codes({ status: '9 - Warning of Suit', lastPaymentDate: ago(200), paymentPlan: 'Active' }),
  ['activityStale', 'planStale']);

// ------------------------------------------------------------------ community
section('Per-community roll-up');
const rows = [
  { owner: 'A Owner', unit: 'U1', status: '1 - 1st Late Notice', lastPaymentDate: ago(10), paymentPlan: 'None' },
  { owner: 'B Owner', unit: 'U2', status: '9 - Warning of Suit', lastPaymentDate: ago(200), paymentPlan: 'None' },
  { owner: 'C Owner', unit: 'U3', status: '8 - Lien Notice and Demand Letter', lastPaymentDate: null, paymentPlan: 'None' },
  { owner: 'D Owner', unit: 'U4', status: '7 - Notification to Atty', lastPaymentDate: ago(400), paymentPlan: 'None' }
];
const roll = collectionAlertsForCommunity('Birchwood Commons', rows, ASOF);
t('only alerting owners are returned', roll.length, 3);
t('clean owner is excluded', roll.some(r => r.owner === 'A Owner'), false);
// No payment on record sorts first, then oldest payment first, so the
// longest-quiet accounts head the manager's tab.
t('no payment on record sorts first', roll[0].owner, 'C Owner');
t('then oldest payment', roll.map(r => r.owner), ['C Owner', 'D Owner', 'B Owner']);
t('community name carried through', roll[0].community, 'Birchwood Commons');
t('day count exposed for the report', roll[2].daysSince, 200);
t('null day count for no payment on record', roll[0].daysSince, null);
t('resume date carried through for the report',
  collectionAlertsForCommunity('X', [{ owner: 'E', status: '', holdReason: 'Hold', resumeDate: null, lastPaymentDate: null, paymentPlan: 'None' }], ASOF)[0].holdReason,
  'Hold');
t('empty input', collectionAlertsForCommunity('Birchwood Commons', [], ASOF), []);
t('null input', collectionAlertsForCommunity('Birchwood Commons', null, ASOF), []);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
