/**
 * verify-catalog-budget.mjs — proves the provider-column budget behaves.
 *
 * The bug this pins down: the column budget used to be applied to the RAW
 * provider list, before zero-model providers were dropped. Disabled regions
 * (workbuddy-global, trae-enterprise, qoder-global) and derived twin routes
 * (<provider>-vision) advertise nothing, so they consumed slots and pushed
 * real providers out of the column — with no warning row, which reads exactly
 * like "the plugin lost my provider".
 *
 * Three things must hold, and each is judged by a value, not by eye:
 *   1. zero-model providers never occupy a slot;
 *   2. the column caps at COLUMN_BUDGET real providers;
 *   3. whatever the cap hides is reported, never silently dropped.
 *
 * Runs in its own process because the catalog cache is module state.
 *
 * Usage: node verify-catalog-budget.mjs
 */
import * as plugin from './index.js';

let failures = 0;
const ok = (label, cond, extra = '') => {
  if (cond) console.log('  ok   ' + label + (extra ? ' — ' + extra : ''));
  else { failures++; console.log('  FAIL ' + label + (extra ? ' — ' + extra : '')); }
};

/* 30 dead groups first, then 45 stocked ones. Order matters: a budget applied
   to the raw list would spend 30 slots on groups that advertise nothing. */
const EMPTY_COUNT = 30;
const STOCKED_COUNT = 95;
/* The host caps the column at 80 real providers. Spelled out here rather than
   imported: this script must fail if the constant changes without the notice
   being updated, which is exactly the coupling the old code lacked. */
const COLUMN_BUDGET = 80;
const emptyIds = Array.from({ length: EMPTY_COUNT }, (_, i) => 'dead-' + String(i).padStart(2, '0'));
const stockedIds = Array.from({ length: STOCKED_COUNT }, (_, i) => 'real-' + String(i).padStart(2, '0'));

const llm = {
  listProviders: async () => [
    ...emptyIds.map(id => ({ provider: id, name: id.toUpperCase() })),
    ...stockedIds.map(id => ({ provider: id, name: id.toUpperCase() })),
  ],
  listModels: async (provider) => (provider.startsWith('real-')
    ? [{ id: provider + '-m', name: provider + ' Model', contextWindow: 128000 }]
    : []),
  resolveModelInfo: async () => undefined,
  resolveCallConfig: async (config) => ({ ok: true, config }),
};

const ctx = {
  get: (key) => (key === 'llm' ? llm : key === 'agentDefaultModel' ? { currentSelection: () => undefined } : undefined),
  effect: (fn) => fn(),
  webServer: { register: (route) => { ctx.__route = route; return () => {}; } },
  connection: { requestRejection: () => undefined },
};

plugin.apply(ctx, {});
const route = ctx.__route;
if (!route) throw new Error('apply() never registered a route');

/* readJsonBody() consumes the request with `for await`, so the stub has to be
   an async-iterable stream — a plain object body answers 400. */
const payload = JSON.stringify({ command: 'catalog', sessionId: '' });
const req = {
  method: 'POST',
  headers: {},
  async *[Symbol.asyncIterator]() { yield Buffer.from(payload); },
};
const res = {
  status: 0, body: undefined,
  writeHead(code) { this.status = code; },
  setHeader() {},
  end(text) { this.body = text === undefined ? undefined : JSON.parse(text); },
};
await route.handler(req, res);

const providers = res.body?.providers ?? [];
console.log('  providers =', providers.length, '| failures =', JSON.stringify(res.body?.failures ?? []));

ok('catalog answers 200', res.status === 200, 'status ' + res.status);
ok('zero-model providers never occupy a column slot',
  !providers.some(p => p.provider.startsWith('dead-')),
  providers.filter(p => p.provider.startsWith('dead-')).map(p => p.provider).join(','));
ok('the column caps at ' + COLUMN_BUDGET + ' real providers', providers.length === COLUMN_BUDGET, 'got ' + providers.length);
ok('the cap keeps real providers, in registration order',
  providers[0]?.provider === 'real-00' && providers[COLUMN_BUDGET - 1]?.provider === 'real-' + String(COLUMN_BUDGET - 1).padStart(2, '0'),
  (providers[0]?.provider ?? '-') + '..' + (providers[COLUMN_BUDGET - 1]?.provider ?? '-'));

const trimmed = (res.body?.failures ?? []).filter(f => f.id === '*trimmed');
ok('a hidden provider is reported, not dropped in silence', trimmed.length === 1, 'got ' + trimmed.length);
ok('the report names every hidden provider',
  stockedIds.slice(COLUMN_BUDGET).every(id => String(trimmed[0]?.message ?? '').includes(id.toUpperCase())),
  String(trimmed[0]?.message ?? ''));
ok('the report names exactly the hidden ones, nothing more',
  String(trimmed[0]?.message ?? '').split('、').filter(Boolean).length === STOCKED_COUNT - COLUMN_BUDGET,
  String(trimmed[0]?.message ?? ''));

console.log('\n' + (failures === 0 ? 'OK — the column budget keeps real providers and reports what it hides.' : failures + ' FAILURE(S)'));
process.exit(failures === 0 ? 0 : 1);