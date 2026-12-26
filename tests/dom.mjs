/**
 * tests/dom.mjs — mount the radar in a real React 19 + jsdom environment.
 *
 * Complements the hook-stub contract tests (verify-client.mjs): this runs the
 * real hooks, real effects and real event handlers, so it catches what a stub
 * hides — e.g. React error #31 from a LocalizedText badge object ({en, zh})
 * being rendered as a child, or a subscription that re-renders forever.
 *
 * Requires devDependencies (npm install): react, react-dom, jsdom.
 * Usage: node tests/dom.mjs
 */
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1:50255/', pretendToBeVisual: true });
const win = dom.window;
global.window = win; global.document = win.document;
Object.defineProperty(global, 'navigator', { value: win.navigator, configurable: true });
global.localStorage = win.localStorage; global.requestAnimationFrame = win.requestAnimationFrame; global.cancelAnimationFrame = win.cancelAnimationFrame;
global.IS_REACT_ACT_ENVIRONMENT = true;

const errors = [];
let captureConsole = true;
const origError = console.error;
console.error = (...a) => { if (captureConsole) errors.push(a.map(String).join(' ').slice(0, 300)); };
win.addEventListener('error', (e) => errors.push('window.error: ' + (e.message || e.error)));

const require = createRequire(import.meta.url);
const React = require('react');
const ReactDOM = require('react-dom');
const ReactDOMClient = require('react-dom/client');

let captured = null;
win.__ModuleLoader__ = { load(entry) { captured = entry; } };
new Function('window', readFileSync(join(root, 'client.js'), 'utf8'))(win);
if (!captured) throw new Error('client.js never called __ModuleLoader__.load');
const mod = captured.factory((id) => id === 'react' ? React : id === 'react-dom' ? ReactDOM : (() => { throw new Error('unexpected require ' + id); })());

const fetchCalls = [];
win.fetch = global.fetch = async (url, init) => {
  const body = init && init.body ? JSON.parse(init.body) : {};
  fetchCalls.push(body.command);
  let payload = { ok: true };
  if (body.command === 'catalog') payload = { ok: true, providers: [{ provider: 'workbuddy', name: 'WorkBuddy', models: [{ id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', contextWindow: 128000 }] }], current: null, recent: [], failures: [] };
  else if (body.command === 'modelInfo') payload = { ok: true, efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' };
  else if (body.command === 'credits') payload = { ok: true, missing: true };
  return { ok: true, json: async () => payload };
};

const catalogValue = { default: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' }, routableProviders: ['workbuddy', 'zhipu'], groups: [
  { id: 'workbuddy', name: 'WorkBuddy', models: [
    { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', badge: { text: { en: 'Beta', zh: '测试' }, tone: 'info' },
      reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } },
    { id: 'deepseek-chat', name: 'deepseek-chat' },
  ] },
  { id: 'zhipu', name: 'Zhipu', models: [{ id: 'glm-5.3', name: 'glm-5.3' }] },
], failures: [] };

function makeApp(opts = {}) {
  const registrations = [];
  const dicts = {};
  const listeners = new Set();
  let snapshot = { current: { provider: 'workbuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' }, routable: true, groups: catalogValue.groups, failures: [], status: 'ready', pending: null, error: null };
  const selectCalls = [];
  const set = (next) => { snapshot = next; for (const fn of [...listeners]) fn(); };
  const dir = {
    store: { getSnapshot: () => snapshot, subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
    async load() { set({ ...snapshot, groups: catalogValue.groups, status: 'ready' }); return snapshot; },
    async select(selection) {
      selectCalls.push(selection);
      set({ ...snapshot, status: 'selecting', pending: selection, error: null });
      await Promise.resolve();
      set({ ...snapshot, status: 'ready', pending: null, current: selection, error: null });
      return { ok: true };
    },
  };
  const ctx = {
    effect(fn) { return fn(); },
    slots: { inject(name, cb) { return cb(); }, register(options, component) { registrations.push({ options, component }); return () => {}; } },
    locale: {
      register(ns, d) { dicts[ns] = d; return () => {}; },
      bind(ns) {
        if (opts.throwOnTranslate) return () => { throw new Error('locale exploded'); };
        return (key, params) => { const d = dicts[ns] && dicts[ns].zh; const tpl = (d && d[key]) || key; return params ? tpl.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : tpl; };
      },
    },
    get(name) { return name === 'modelDirectories' && !opts.noDirectory ? { directoryFor: () => dir } : undefined; },
  };
  mod.apply(ctx);
  return { registrations, set, snapshot: () => snapshot, selectCalls, dir };
}

const act = React.act;
const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

const main = async () => {
  // ── 1. official directory: pill, panel, LocalizedText badge, scroll, follow, select
  const app = makeApp();
  const dock = app.registrations.find(r => r.options.name === 'conversation.composer.dock');
  assert(dock, 'dock registration missing');
  const container = document.getElementById('root');
  const root = ReactDOMClient.createRoot(container);
  await act(async () => { root.render(React.createElement(dock.component, { sessionId: 's1' })); });
  const pill = container.querySelector('.mr-pill');
  assert(pill && pill.textContent.includes('模型列表'), 'pill label should be 模型列表');
  await act(async () => { click(pill); });
  await new Promise(r => setTimeout(r, 30));
  assert(document.querySelector('.mr-pop'), 'panel did not open');
  const bodyText = () => document.body.textContent;
  assert(bodyText().includes('测试'), 'LocalizedText badge was not resolved to 测试');
  const models = document.querySelector('.mr-models');
  assert(models, 'model column missing');
  for (let i = 0; i < 6; i++) {
    await act(async () => { models.dispatchEvent(new win.Event('scroll', { bubbles: false })); win.dispatchEvent(new win.Event('scroll')); });
  }
  await new Promise(r => setTimeout(r, 30));
  assert(container.querySelector('.mr-pill'), 'pill vanished after scrolling');
  assert(document.querySelector('.mr-pop'), 'panel closed after scrolling');
  // external switch (official selector / projection update): the pill title and the panel follow
  await act(async () => { app.set({ ...app.snapshot(), current: { provider: 'zhipu', model: 'glm-5.3' }, status: 'ready', pending: null }); });
  assert(container.querySelector('.mr-pill').title.includes('glm-5.3'), 'pill did not follow the external selection');
  // selecting a model goes through directory.select
  const row = [...document.querySelectorAll('.mr-model')].find(el => el.textContent.includes('glm-5.3'));
  assert(row, 'glm-5.3 row missing after external switch');
  await act(async () => { click(row); });
  assert(app.selectCalls.some(s => s.provider === 'zhipu' && s.model === 'glm-5.3'), 'pick did not go through directory.select');
  assert(!container.querySelector('.mr-pop'), 'panel should close after a pick');
  assert(errors.length === 0, 'unexpected errors in main flow: ' + errors.slice(0, 3).join(' | '));
  await act(async () => { root.unmount(); });
  console.log('dom: official directory = pill/panel/badge/scroll/follow/select all OK');

  // ── 2. error boundary: a throwing render keeps a clickable pill with the error
  captureConsole = false;
  const bad = makeApp({ throwOnTranslate: true });
  const badDock = bad.registrations.find(r => r.options.name === 'conversation.composer.dock');
  const c2 = document.createElement('div'); document.body.appendChild(c2);
  const root2 = ReactDOMClient.createRoot(c2);
  await act(async () => { root2.render(React.createElement(badDock.component, { sessionId: 's2' })); });
  const fallback = c2.querySelector('.mr-pill');
  assert(fallback, 'boundary fallback pill missing');
  assert(fallback.title.includes('加载失败'), 'fallback title should carry the failure: ' + fallback.title);
  await act(async () => { click(fallback); });
  assert(c2.querySelector('.mr-pop') && c2.querySelector('.mr-pop').textContent.includes('locale exploded'), 'clicking the fallback pill should show the error message');
  assert(fetchCalls.includes('clientLog'), 'componentDidCatch did not report through clientLog');
  await act(async () => { root2.unmount(); });
  captureConsole = true;
  console.log('dom: error boundary = fallback pill kept, error shown on click, clientLog reported');

  // ── 3. no official service: falls back to /radar/api and still opens
  const plain = makeApp({ noDirectory: true });
  const plainDock = plain.registrations.find(r => r.options.name === 'conversation.composer.dock');
  const c3 = document.createElement('div'); document.body.appendChild(c3);
  const root3 = ReactDOMClient.createRoot(c3);
  await act(async () => { root3.render(React.createElement(plainDock.component, { sessionId: 's3' })); });
  const pill3 = c3.querySelector('.mr-pill');
  assert(pill3, 'fallback pill missing');
  await act(async () => { click(pill3); });
  await new Promise(r => setTimeout(r, 30));
  assert(document.querySelector('.mr-pop'), 'fallback panel did not open');
  assert(fetchCalls.includes('catalog'), 'fallback did not call /radar/api catalog');
  await act(async () => { root3.unmount(); });
  console.log('dom: fallback = /radar/api catalog rendered without the official service');
  console.log('OK — real React 19 + jsdom: official directory, LocalizedText badge, wheel scroll, external follow, directory.select, error boundary, fallback.');
};

main().then(() => { process.exit(0); }).catch((e) => { origError('DOM TEST FAILED:', e && e.stack ? e.stack : e); for (const er of errors.slice(0, 5)) origError('ERR:', er); process.exit(1); });
