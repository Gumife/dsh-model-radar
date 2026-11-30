/**
 * Unit checks for the credits-expiry wording helpers in client.js.
 *
 * Why a dedicated file: verify-client.mjs can only drive the rendered tree,
 * and its credits fixture carries no packages[] — so the one thing that was
 * actually wrong (a window total printed next to a single instant) fell
 * through every existing assertion. These helpers are pure, so slice them out
 * of the factory and evaluate them directly.
 *
 * The card no longer carries a provider total at all: it lists, per account,
 * the instants a balance drops and how much goes with each. So the checks here
 * are about the batch list — its filter, its order, its cap — and about the
 * accessible title staying in step with what the card draws.
 *
 * Usage: node tests/credits.mjs
 */
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = src.indexOf('    const DAY_MS = 86400000;');
const end = src.indexOf('    /** How old the snapshot is, in hours');
if (start < 0 || end < 0 || end <= start) throw new Error('could not locate the credits helper block in client.js');

const body = src.slice(start, end);
const {
  daysUntil, humanUntil, untilToken, expiringAtInstant, expiringWithin, expiringBatches,
  creditsView, DISPLAY_WINDOW_DAYS, shortTime, creditNum,
} = new Function(body + '\nreturn { daysUntil, humanUntil, untilToken, expiringAtInstant, expiringWithin, expiringBatches, creditsView, DISPLAY_WINDOW_DAYS, shortTime, creditNum };')();

let failures = 0;
const ok = (label, cond, extra = '') => {
  if (cond) console.log('  ok   ' + label + (extra ? ' — ' + extra : ''));
  else { failures++; console.log('  FAIL ' + label + (extra ? ' — ' + extra : '')); }
};

const H = 3600000;
const D = 86400000;
const NOW = Date.UTC(2026, 10, 10, 8, 54, 57); // the real snapshot instant

console.log('daysUntil rounds DOWN (a warning must not overstate runway):');
ok('30.7h is 1 day, not 2', daysUntil(NOW + 30.71 * H, NOW) === '1', daysUntil(NOW + 30.71 * H, NOW));
ok('27.8h is 1 day', daysUntil(NOW + 27.83 * H, NOW) === '1', daysUntil(NOW + 27.83 * H, NOW));
ok('exactly 2 days is 2 (epsilon absorbs render delay)', daysUntil(NOW + 2 * D, NOW) === '2', daysUntil(NOW + 2 * D, NOW));
/* The 60s epsilon means anything up to a minute short of a boundary still
   reads as that boundary. Deliberate: it absorbs the gap between computing a
   figure and painting it, and erring by <1min on an expiry warning is
   harmless, whereas erring by a whole day is not. */
ok('within the 60s epsilon still says 2', daysUntil(NOW + 2 * D - 30000, NOW) === '2', daysUntil(NOW + 2 * D - 30000, NOW));
ok('past the epsilon drops to 1', daysUntil(NOW + 2 * D - 90000, NOW) === '1', daysUntil(NOW + 2 * D - 90000, NOW));
ok('already expired clamps to 0', daysUntil(NOW - 5 * H, NOW) === '0', daysUntil(NOW - 5 * H, NOW));
ok('NaN yields empty, not "NaN"', daysUntil(NaN, NOW) === '', daysUntil(NaN, NOW));

console.log('\nuntilToken never says "0d" for a drop that is still hours away:');
/* The real snapshot produced "300·0d" for a batch 16 hours out. The number was
   arithmetically right and read as "already gone", which is the one thing an
   expiry badge must never imply. */
ok('16h is "16h", not "0d"', untilToken(NOW + 16 * H, NOW) === '16h', untilToken(NOW + 16 * H, NOW));
ok('23.5h floors to "23h"', untilToken(NOW + 23.5 * H, NOW) === '23h', untilToken(NOW + 23.5 * H, NOW));
ok('exactly 24h becomes "1d"', untilToken(NOW + 24 * H, NOW) === '1d', untilToken(NOW + 24 * H, NOW));
ok('40h is "1d" (days again once a day is left)', untilToken(NOW + 40 * H, NOW) === '1d', untilToken(NOW + 40 * H, NOW));
ok('48h is "2d"', untilToken(NOW + 2 * D, NOW) === '2d', untilToken(NOW + 2 * D, NOW));
ok('30 minutes left floors to "0h", never "0d"', untilToken(NOW + 0.5 * H, NOW) === '0h', untilToken(NOW + 0.5 * H, NOW));
ok('NaN yields empty, not "NaN"', untilToken(NaN, NOW) === '', untilToken(NaN, NOW));

console.log('\nhumanUntil spells the same instant out:');
/* NOW is the snapshot instant, so the gap is the full 30.71h; by render time
   it has shrunk to ~27.8h and reads "1 天 3 小时". Both spellings come from the
   same branch, so pin the one this NOW produces. */
ok('30.71h reads 1 day 6 hours', humanUntil(NOW + 30.71 * H, NOW) === '1 天 6 小时', humanUntil(NOW + 30.71 * H, NOW));
ok('27.83h reads 1 day 3 hours', humanUntil(NOW + 27.83 * H, NOW) === '1 天 3 小时', humanUntil(NOW + 27.83 * H, NOW));
ok('6h reads 6 hours', humanUntil(NOW + 6 * H, NOW) === '6 小时', humanUntil(NOW + 6 * H, NOW));
ok('exactly 2 days has no dangling 0 小时', humanUntil(NOW + 2 * D, NOW) === '2 天', humanUntil(NOW + 2 * D, NOW));
ok('past instants say 已过期', humanUntil(NOW - H, NOW) === '已过期', humanUntil(NOW - H, NOW));

console.log('\nexpiringAtInstant sums only packages sharing that exact instant:');
const at = NOW + 30.71 * H;
const entry = {
  expiringSoon: 1904.0716,
  nearestExpiryMs: at,
  accounts: [{
    nickname: 'u', expiringSoon: 1904.0716, nearestExpiryMs: at,
    packages: [
      { name: 'a', remain: 404.0716, expiresAtMs: at },
      { name: 'b', remain: 100, expiresAtMs: at },
      { name: 'c', remain: 100, expiresAtMs: at + 7 * 60000 },
      { name: 'd', remain: 100, expiresAtMs: at + 14 * D },
    ],
  }],
};
ok('the instant total is 504.0716, not the 1904 window total',
  Math.abs(expiringAtInstant(entry, at) - 504.0716) < 1e-9, String(expiringAtInstant(entry, at)));
ok('detail present but no package at that instant is a known 0, not null',
  expiringAtInstant(entry, at + 12345) === 0, String(expiringAtInstant(entry, at + 12345)));
ok('no package detail yields null so the caller drops the claim',
  expiringAtInstant({ accounts: [{ packages: [] }] }, at) === null);
ok('a missing accounts array yields null', expiringAtInstant({}, at) === null);
ok('zero/negative remain is not counted as expiring',
  expiringAtInstant({ accounts: [{ packages: [{ remain: 0, expiresAtMs: at }] }] }, at) === 0);

console.log('\nexpiringWithin recomputes the panel\'s own window over package detail:');
ok('the display window is 2 days', DISPLAY_WINDOW_DAYS === 2, String(DISPLAY_WINDOW_DAYS));
ok('only packages inside 2 days count (404.07 + 100 + 100, not the 14-day one)',
  Math.abs(expiringWithin(entry, NOW, 2).soon - 604.0716) < 1e-9,
  String(expiringWithin(entry, NOW, 2).soon));
ok('it reports the nearest of those, not the stored one',
  expiringWithin(entry, NOW, 2).nearest === at, String(expiringWithin(entry, NOW, 2).nearest));
/* The far package sits at NOW+15.28d, so a 15-day cut still excludes it —
   widening the window has to reach past it, which is the point of the check. */
ok('a wider window picks up the far package too',
  Math.abs(expiringWithin(entry, NOW, 20).soon - 704.0716) < 1e-9,
  String(expiringWithin(entry, NOW, 20).soon));
ok('already-expired packages are not counted as expiring',
  expiringWithin({ accounts: [{ packages: [{ remain: 5, expiresAtMs: NOW - H }] }] }, NOW, 2).soon === 0);
/* The distinction that makes the fallback safe: a provider holding accounts
   with no package detail is UNKNOWN, while a provider holding no accounts at
   all is KNOWN to be empty. Collapsing the two would either fabricate a zero
   or resurrect a stale total. */
ok('no package detail yields null so the caller keeps the stored figure',
  expiringWithin({ accounts: [{ packages: [] }] }, NOW, 2) === null);
ok('no accounts at all is a known empty, not unknown',
  JSON.stringify(expiringWithin({ accounts: [] }, NOW, 2)) === '{"soon":0,"nearest":null}',
  JSON.stringify(expiringWithin({ accounts: [] }, NOW, 2)));
ok('a non-object yields null', expiringWithin(null, NOW, 2) === null);

console.log('\nthe fallback is per account, so one detail-less row cannot veto the rest:');
/* The real WorkBuddy snapshot: one account with three dated batches and one
   account whose packages[] is empty. A provider-wide fallback let the empty row
   veto the enumeration, so the badge quoted the stored 3-day total (300) while
   the card listed the 2-day batches (200) — two different numbers for the same
   balance, three pixels apart. */
const mixed = {
  expiringSoon: 300,
  accounts: [
    { nickname: 'a', expiringSoon: 300, packages: [
      { remain: 100, expiresAtMs: NOW + 16 * H },
      { remain: 100, expiresAtMs: NOW + 40 * H },
      { remain: 100, expiresAtMs: NOW + 65 * H },
    ] },
    { nickname: 'b', expiringSoon: 0, packages: [] },
  ],
};
const mixedView = creditsView(mixed, NOW);
ok('the badge counts only what the card can show (100 + 100, not the 3-day 300)',
  mixedView.label === '200·16h', mixedView.label);
ok('the detail-less account is not invented as a zero and not listed',
  mixedView.card.accounts.length === 1, JSON.stringify(mixedView.card.accounts.map((a) => a.name)));
ok('the badge total equals the sum of the rows the card draws',
  Math.abs(mixedView.card.accounts[0].batches.reduce((s, b) => s + b.amount, 0) - 200) < 1e-9,
  JSON.stringify(mixedView.card.accounts[0].batches.map((b) => b.amount)));
/* A detail-less row that DOES know its own total still contributes it: dropping
   it would understate the balance, which is the opposite error. */
const withStored = { expiringSoon: 400, accounts: [
  { nickname: 'a', packages: [{ remain: 100, expiresAtMs: NOW + 16 * H }] },
  { nickname: 'b', expiringSoon: 300, nearestExpiryMs: NOW + 20 * H, packages: [] },
] };
ok('a detail-less row contributes its stored total instead of vanishing',
  creditsView(withStored, NOW).label === '400·16h', creditsView(withStored, NOW).label);

console.log('\nexpiringBatches lists each instant once, in order, with its own amount:');
const row = entry.accounts[0];
const batches = expiringBatches(row, NOW, 2);
ok('two instants fall inside 2 days, the 14-day one does not',
  batches.length === 2, JSON.stringify(batches.map((b) => b.at)));
ok('ascending by time', batches[0].atMs < batches[1].atMs, String(batches[0].atMs));
ok('each batch carries its own instant total, not the window total',
  Math.abs(batches[0].amount - 504.0716) < 1e-9 && Math.abs(batches[1].amount - 100) < 1e-9,
  batches.map((b) => b.amount).join(' / '));
ok('the label is short time, not a full date', /^\d\d-\d\d \d\d:\d\d$/.test(batches[0].at), batches[0].at);
ok('the runway rides along for the card to show in parentheses',
  batches[0].runway === '1 天 6 小时', batches[0].runway);
/* Two packages sharing an instant must collapse to ONE row, or the card
   double-counts the same drop in the reader's head. */
ok('packages sharing an instant collapse into one batch',
  expiringBatches({ packages: [
    { remain: 1, expiresAtMs: at }, { remain: 2, expiresAtMs: at },
  ] }, NOW, 2).length === 1);
ok('no packages[] is null (unknown), not an empty list',
  expiringBatches({}, NOW, 2) === null && expiringBatches({ packages: [] }, NOW, 2) === null);
ok('a batch already expired is not listed',
  expiringBatches({ packages: [{ remain: 5, expiresAtMs: NOW - H }] }, NOW, 2).length === 0);
ok('a batch with zero remain is not listed',
  expiringBatches({ packages: [{ remain: 0, expiresAtMs: at }] }, NOW, 2).length === 0);

console.log('\ncreditsView builds a per-account batch list, with no provider total:');
const view = creditsView(entry, NOW);
ok('the card carries no headline total any more', view.card.headline === undefined);
ok('the card states the window it is showing',
  view.card.windowDays === 2, String(view.card.windowDays));
ok('one account block', view.card.accounts.length === 1, String(view.card.accounts.length));
const acc = view.card.accounts[0];
ok('the block is keyed by nickname', acc.name === 'u', acc.name);
ok('the block lists both batches', acc.batches.length === 2, String(acc.batches.length));
ok('nothing is hidden, so more is 0', acc.more === 0, String(acc.more));
ok('the detail was readable, so unknown is false', acc.unknown === false, String(acc.unknown));
ok('the badge still shows a total, because a 12px chip cannot list batches',
  view.label === '604·1d', view.label);
/* The accessible name is assembled from the same rows the card draws, so a
   screen reader and the card can never quote different numbers. */
ok('the title opens with the window, not with a bare instant',
  /^604 分将在 2 天内陆续过期/.test(view.title), view.title.split('\n')[0]);
ok('the title names each batch per account',
  /u：11-11 23:37 到期 504 分，11-11 23:44 到期 100 分/.test(view.title),
  (view.title.split('\n')[1] || '(no second line)'));
ok('the false "whole window drops at the first instant" sentence is gone',
  !/604 分将在 11-11 23:37/.test(view.title));

console.log('\nthe list is capped and says how much it left out:');
const many = [];
for (let i = 0; i < 8; i++) many.push({ remain: 10, expiresAtMs: NOW + (i + 1) * H });
const manyView = creditsView({ accounts: [{ nickname: 'm', packages: many }] }, NOW);
ok('at most 6 rows are drawn', manyView.card.accounts[0].batches.length === 6,
  String(manyView.card.accounts[0].batches.length));
ok('the overflow is counted, not silently dropped', manyView.card.accounts[0].more === 2,
  String(manyView.card.accounts[0].more));
ok('the title still names every batch, so nothing is invisible to a screen reader',
  (manyView.title.match(/到期 10 分/g) || []).length === 8,
  String((manyView.title.match(/到期 10 分/g) || []).length));

console.log('\nrows with nothing to say are dropped, unknown detail is not:');
/* A row whose only balance expires beyond the window must not appear at all:
   a heading with no rows under it is noise, and naming a batch under a "2 天内"
   caption is the same overstatement one level down. */
const farOnly = {
  expiringSoon: 100,
  accounts: [{ nickname: 'far', expiringSoon: 100, nearestExpiryMs: NOW + 14 * D, packages: [{ remain: 100, expiresAtMs: NOW + 14 * D }] }],
  errors: [],
};
ok('a row expiring beyond the window is dropped, not restated',
  creditsView(farOnly, NOW) === null, JSON.stringify(creditsView(farOnly, NOW)));
/* Unknown detail is the opposite case: the badge total is real, we just cannot
   enumerate it, and saying "看不到到期明细" is the only honest line. */
/* The row keeps its own stored total — that is what makes it worth listing at
   all when its package detail is missing. Without it the row has no claim to
   make and is dropped like any other empty one. */
const bare = { expiringSoon: 500, nearestExpiryMs: at, accounts: [{ nickname: 'b', expiringSoon: 500, packages: [] }], errors: [] };
const bareView = creditsView(bare, NOW);
ok('the stored total survives when detail is unknown', bareView.soon === 500, String(bareView.soon));
ok('the account is still listed', bareView.card.accounts.length === 1);
ok('it is flagged unknown rather than given an empty list',
  bareView.card.accounts[0].unknown === true && bareView.card.accounts[0].batches === null,
  JSON.stringify(bareView.card.accounts[0]));
ok('the title says so instead of claiming nothing expires',
  /b：看不到到期明细/.test(bareView.title), bareView.title.split('\n')[1]);
/* Read failures survive the window filter — they are not about expiry. */
const failedOnly = { expiringSoon: 0, overdueRemain: 0, accounts: [], errors: [{ scope: 'x', nickname: 'gone', error: '401' }] };
ok('read failures still produce a badge when nothing expires',
  (creditsView(failedOnly, NOW) || {}).label === '?1', (creditsView(failedOnly, NOW) || {}).label);
ok('and the unreadable account is named in the title',
  /1 个账号查不到积分.*gone/.test((creditsView(failedOnly, NOW) || { title: '' }).title),
  (creditsView(failedOnly, NOW) || { title: '' }).title);

console.log('\noverdue balance is its own row, never folded into a batch:');
const overdueRow = creditsView({
  expiringSoon: 100, overdueRemain: 30,
  accounts: [{ nickname: 'o', overdueRemain: 30, packages: [{ remain: 100, expiresAtMs: at }] }],
  errors: [],
}, NOW);
ok('the account carries its overdue figure', overdueRow.card.accounts[0].overdue === 30,
  String(overdueRow.card.accounts[0].overdue));
ok('the overdue figure is not summed into the batch list',
  Math.abs(overdueRow.card.accounts[0].batches[0].amount - 100) < 1e-9,
  String(overdueRow.card.accounts[0].batches[0].amount));

console.log('\nnothing to say yields null (no empty badge):');
ok('a clean channel returns null',
  creditsView({ expiringSoon: 0, overdueRemain: 0, errors: [] }, NOW) === null);
ok('a missing entry returns null', creditsView(null, NOW) === null);

/* The snapshot is an external file — older script, hand edit, half a write.
   A malformed shape must degrade the badge, never throw: a throw inside render
   takes the whole panel down, which is far worse than a missing number. */
console.log('\nmalformed snapshots degrade instead of throwing:');
const hostile = [
  ['accounts is not an array', { expiringSoon: 5, accounts: 'x' }],
  ['an accounts element is null', { expiringSoon: 5, accounts: [null] }],
  ['an accounts element is a string', { expiringSoon: 5, accounts: ['x'] }],
  ['errors is not an array', { errors: 'x', expiringSoon: 0 }],
  ['an errors element is null', { errors: [null], expiringSoon: 0 }],
  ['an errors element is a number', { errors: [5], expiringSoon: 0 }],
  ['a packages element is null', { expiringSoon: 5, nearestExpiryMs: NOW + H, accounts: [{ packages: [null], expiringSoon: 5, nearestExpiryMs: NOW + H }] }],
  ['expiringSoon is NaN', { expiringSoon: NaN }],
  ['every field is missing', {}],
];
for (const [label, hostileEntry] of hostile) {
  let threw = null;
  let hostileView;
  try { hostileView = creditsView(hostileEntry, NOW); } catch (error) { threw = error; }
  ok(label + ' does not throw', threw === null,
    threw === null ? 'view=' + (hostileView === null ? 'null' : JSON.stringify(hostileView.label)) : threw.message);
}

console.log('\nthe degraded figure never borrows this panel\'s window:');
/* The bug this pins down: a detail-less account falls back to the stored
   expiringSoon, which was summed by whatever window the SCRIPT that wrote the
   snapshot used. The title captioned that number with DISPLAY_WINDOW_DAYS
   unconditionally, so a 15-day total was announced as "2 天内陆续过期" one line
   above "看不到到期明细" — two contradictory claims in the same popover, and the
   user's only actionable reading ("spend it in the next 2 days") was wrong by
   eleven days. Keep the amount (dropping it understates the balance, the
   opposite error) and drop the claim. */
const farStored = {
  expiringSoon: 300,
  nearestExpiryMs: NOW + 13 * D,
  accounts: [{ nickname: 'z', expiringSoon: 300, nearestExpiryMs: NOW + 13 * D, packages: [] }],
  errors: [],
};
const farView = creditsView(farStored, NOW);
ok('the stored amount still shows — understating the balance is the other error',
  farView.soon === 300, String(farView.soon));
ok('but it is NOT captioned with our window', !/2 天内/.test(farView.title), farView.title.split('\n')[0]);
ok('and the caption says why the window cannot be claimed',
  /无法确认具体到期日/.test(farView.title), farView.title.split('\n')[0]);
/* The recount path must keep its window wording: this fix must not silence the
   ONE case where the number really is "2 天内". */
const recounted = { expiringSoon: 999, accounts: [{ nickname: 'r', packages: [{ remain: 100, expiresAtMs: NOW + 16 * H }] }], errors: [] };
ok('a recounted figure still names the window',
  /100 分将在 2 天内陆续过期/.test(creditsView(recounted, NOW).title), creditsView(recounted, NOW).title.split('\n')[0]);

console.log('\nperiodic quota is its own kind, never part of the expiry schedule:');
/* WorkBuddy's monthly 500 (CapacityType 4) refills at the cycle boundary. It
   used to be dropped from the snapshot entirely, so the card showed a 3608 total
   next to 203 of visible packages and the rest was simply nowhere. It is now
   carried — but as its own list: putting it among the dated rows would say it
   expires, and adding it to the badge would make the badge's "expires within 2
   days" claim include a number that never expires. */
const withMonthly = {
  expiringSoon: 203.17,
  accounts: [{
    nickname: 'm', expiringSoon: 203.17, packages: [
      { name: '裂变包', remain: 3.17, expiresAtMs: NOW + 2 * H },
      { name: '裂变包', remain: 100, expiresAtMs: NOW + 13 * H },
      { name: '基础积分', remain: 500, monthly: true, refreshAtMs: NOW + 14 * H, total: 500 },
    ],
  }],
};
const mView = creditsView(withMonthly, NOW);
ok('the monthly package is carried on its own list',
  mView.card.accounts[0].periodic.length === 1
  && mView.card.accounts[0].periodic[0].remain === 500,
  JSON.stringify(mView.card.accounts[0].periodic));
ok('it is NOT in the dated batch list', mView.card.accounts[0].batches.length === 2,
  JSON.stringify(mView.card.accounts[0].batches.map((b) => b.amount)));
ok('the badge keeps counting only the expiring 103, not the 500',
  mView.label === '103·2h', mView.label);
ok('the title names the refill and its reset time',
  /基础积分 500 分.*重置/.test(mView.title), mView.title.split('\n').slice(-1)[0]);
ok('the title never claims the monthly quota expires in the window',
  !/500 分将在 2 天内/.test(mView.title), mView.title);
/* The case that made the bug user-visible: a channel whose ONLY balance is the
   monthly refill has nothing expiring, so the old early-return threw the whole
   channel away — "查不出来" from the outside. */
const periodicOnly = {
  expiringSoon: 0,
  accounts: [{ nickname: 'p', expiringSoon: 0, packages: [{ name: '基础积分', remain: 500, monthly: true, refreshAtMs: NOW + H }] }],
};
const pView = creditsView(periodicOnly, NOW);
ok('a periodic-only channel is not thrown away', pView !== null);
ok('it exposes the monthly figure', pView !== null && pView.card.accounts[0].periodic[0].remain === 500);
ok('but it grows NO badge — a refill is not an expiry',
  pView !== null && pView.label === null, pView === null ? '(null view)' : String(pView.label));

console.log('\n' + (failures === 0
  ? 'OK — the card lists each drop per account with its own amount, the badge keeps the total, nothing rounds runway up, and a degraded figure never borrows this panel\'s window.'
  : failures + ' FAILURE(S)'));
process.exit(failures === 0 ? 0 : 1);
