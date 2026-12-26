/**
 * verify-client.mjs — loads client.js exactly as the browser loader would and
 * proves, WITHOUT a browser, the wiring contract:
 *
 *   1. the factory returns apply with inject ['slots','locale'];
 *   2. apply() registers on conversation.composer.dock AND on
 *      conversation.hero.options, each with OUR OWN id (kind:list → an extra
 *      cell, nothing shadowed), and does NOT register on
 *      conversation.input.model while REGISTER_SEAT is false. The hero entry
 *      exists because the host gates the whole dock row on variant==="composer",
 *      so a brand-new session would otherwise show nothing until the first
 *      message; hero.options is gated only on sessionId.
 *   3. the dock component renders a .mr-pill trigger — i.e. it does not
 *      self-collapse waiting for another component to mount — and the hero
 *      instance carries the .mr-hero geometry variant (28px row vs 22px row);
 *   4. forcing `open` + a catalog payload renders the radar body (search row,
 *      two columns, effort chips, footer);
 *   5. the CSS template literal survives: a stray backtick inside it is a
 *      SyntaxError at load time, so reaching this point proves it parses.
 *
 * React is replaced by a tiny hook-compatible stub. This is a CONTRACT test,
 * not a visual one: it cannot prove pixels, only that the tree is built.
 *
 * Usage: node verify-client.mjs
 */
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('./client.js', import.meta.url), 'utf8');

let loaded = null;
/* client.js receives `window` as a parameter, so anything the component touches
   off window must live on THIS object — assigning globalThis.window later would
   just be shadowed. */
const win = {
  __ModuleLoader__: { load: (def) => { loaded = def; } },
  innerWidth: 1200,
  innerHeight: 900,
  addEventListener: () => {},
  removeEventListener: () => {},
};
new Function('window', src)(win);
if (!loaded) throw new Error('client.js never called __ModuleLoader__.load');
console.log('module id =', loaded.id);

/* ── minimal React ─────────────────────────────────────────────────────── */
/* Two arrays, deliberately. One render can expand the same component several
 * times (a badge inside a list row), so the stack must be LIFO and the state
 * registry must outlive it. Keeping both in one array made pop() remove
 * whichever frame happened to sit last, which silently discarded a nested
 * component's state: a hover that called setState looked like it did nothing. */
const frames = [];
const stack = [];
/* Effects stay inert for the render-shape assertions (they would need a DOM),
   but the last section turns this on so the callbacks actually RUN. Rendering
   alone once let a reference to an undefined variable ship inside a callback
   that no assertion ever invoked. */
let runEffects = false;
const effectErrors = [];
/* Async callbacks reject instead of throwing, so a ReferenceError inside
   loadCredits() would escape a try/catch around fn(). Collect them explicitly. */
const rejections = [];
process.on('unhandledRejection', (reason) => {
  rejections.push(reason && reason.message ? reason.message : String(reason));
});
const React = {
  createElement: (type, props, ...children) => ({
    type,
    props: { ...(props || {}), children: children.length > 1 ? children : children[0] },
  }),
  Fragment: Symbol('Fragment'),
  Component: class Component {
    constructor(props) { this.props = props; this.state = {}; }
    setState(update) {
      this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state, this.props) : update) };
    }
  },
  useState: (init) => {
    const frame = stack[stack.length - 1];
    const i = frame.cursor++;
    if (!(i in frame.slots)) frame.slots[i] = typeof init === 'function' ? init() : init;
    return [frame.slots[i], (next) => {
      frame.slots[i] = typeof next === 'function' ? next(frame.slots[i]) : next;
    }];
  },
  /* Dependency-aware so a bug that is ABOUT a missing dependency (same route,
     new effort) is not masked by re-running every effect on every render.
     The real hook runs after commit; this stub runs during render, so a test
     that changes an input renders twice to observe the effect's state update. */
  useEffect: (fn, deps) => {
    const frame = stack[stack.length - 1];
    const i = frame.cursor++;
    const prev = frame.slots[i];
    const depList = Array.isArray(deps) ? deps : null;
    const same = prev !== undefined && depList !== null && prev.deps !== null
      && depList.length === prev.deps.length && depList.every((d, k) => Object.is(d, prev.deps[k]));
    if (!runEffects) {
      if (prev === undefined) frame.slots[i] = { deps: depList ? [...depList] : null, ran: false, cleanup: undefined };
      return;
    }
    if (prev !== undefined && prev.ran && same) return;
    if (prev !== undefined && typeof prev.cleanup === 'function') {
      try { prev.cleanup(); } catch (e) { effectErrors.push(e); }
    }
    let cleanup;
    try { cleanup = fn(); } catch (e) { effectErrors.push(e); }
    frame.slots[i] = { deps: depList ? [...depList] : null, ran: true, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
  },
  useCallback: (fn) => fn,
  useMemo: (fn, deps) => {
    const frame = stack[stack.length - 1];
    const i = frame.cursor++;
    const prev = frame.slots[i];
    const depList = Array.isArray(deps) ? deps : null;
    if (prev && prev.memo && depList !== null && prev.deps !== null
      && depList.length === prev.deps.length && depList.every((d, k) => Object.is(d, prev.deps[k]))) return prev.value;
    const value = fn();
    frame.slots[i] = { memo: true, deps: depList ? [...depList] : null, value };
    return value;
  },
  /* The real hook subscribes and re-renders; this stub returns the snapshot
     on every render and actually calls subscribe, so the suite can prove the
     radar wired itself to the shared directory store. */
  useSyncExternalStore: (subscribe, getSnapshot) => {
    const snap = getSnapshot();
    try { subscribe(() => {}); } catch (e) { effectErrors.push(e); }
    return snap;
  },
  useRef: (init) => {
    const frame = stack[stack.length - 1];
    const i = frame.cursor++;
    if (!(i in frame.slots)) frame.slots[i] = { current: init === undefined ? null : init };
    return frame.slots[i];
  },
};
/* createPortal is the only reason react-dom is required. The stub records the
 * mount target so the suite can prove the menu leaves the composer's subtree —
 * backdrop-filter there makes it a containing block, so a fixed-position child
 * measures against it and the popup opens shifted instead of anchored. */
const documentStub = { body: { __isBody: true } };
if (typeof globalThis.document === 'undefined') globalThis.document = documentStub;
const portals = [];
const ReactDOM = {
  createPortal(node, target, key) {
    portals.push({ node, target, key });
    return { __portal: true, node, target, key };
  },
};
const requireStub = (name) => {
  if (name === 'react') return React;
  if (name === 'react-dom') return ReactDOM;
  throw new Error('unexpected require(' + name + ')');
};

/** One persistent state frame per component function, so hooks never collide. */
function withFrame(component, fn) {
  let frame = frames.find(f => f.key === component);
  if (!frame) { frame = { key: component, cursor: 0, slots: {} }; frames.push(frame); }
  frame.cursor = 0;
  stack.push(frame);
  try { return fn(); } finally { stack.pop(); }
}

const mod = loaded.factory(requireStub);
console.log('inject =', JSON.stringify(mod.inject));

/* ── ctx stub recording slot registrations ─────────────────────────────── */
const registrations = [];
const dicts = {};
const ctx = {
  effect: (fn) => { fn(); },
  slots: {
    inject: (key, cb) => { cb(); },
    register: (options, component) => {
      registrations.push({ options, component });
      return () => {};
    },
  },
  locale: {
    register: (ns, d) => { dicts[ns] = d; return () => {}; },
    /* Mirrors the shipped translate(): a single-brace {name} placeholder is
       replaced from params, an unknown placeholder is left verbatim. Matching
       the real implementation matters — a double-brace stub would pass copy
       that renders as literal braces on the host. */
    bind: (ns) => (key, params) => {
      const template = (dicts[ns] && dicts[ns].zh && dicts[ns].zh[key]) || key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match);
    },
  },
};

mod.apply(ctx);

const dock = registrations.filter(r => r.options.name === 'conversation.composer.dock');
const hero = registrations.filter(r => r.options.name === 'conversation.hero.options');
const seat = registrations.filter(r => r.options.name === 'conversation.input.model');
console.log('dock registrations =', dock.length, '| hero registrations =', hero.length, '| seat registrations =', seat.length);
if (dock.length !== 1) throw new Error('expected exactly one dock registration');
if (hero.length !== 1) {
  throw new Error('expected exactly one hero registration — without it a new session shows no entry until the first message');
}
if (seat.length !== 0) throw new Error('REGISTER_SEAT must ship OFF — the seat was registered');
if (!dock[0].options.id) throw new Error('dock registration needs our own id');
if (!hero[0].options.id) throw new Error('hero registration needs our own id');
if (dock[0].options.id !== hero[0].options.id) {
  throw new Error('dock and hero must share one id (same feature, two surfaces): ' +
    dock[0].options.id + ' vs ' + hero[0].options.id);
}
if (['activity', 'usage', 'dsh-connect-workbuddy-stats-credits'].includes(dock[0].options.id)) {
  throw new Error('dock must use a FRESH id, got a shipped one: ' + dock[0].options.id);
}
console.log('dock id =', dock[0].options.id, '| order =', dock[0].options.order);
console.log('hero id =', hero[0].options.id, '| order =', hero[0].options.order);

/* The two surfaces sit on different row baselines (dock 22px, hero 28px), so the
 * same component must be told which one it is in; a shared geometry would make
 * one of the two rows look off by 6px — the exact complaint this fixes. */
const dockHasSurface = /surface:\s*'dock'/.test(src);
const heroHasSurface = /surface:\s*'hero'/.test(src);
if (!dockHasSurface || !heroHasSurface) {
  throw new Error('each surface must pass its own `surface` prop (dock | hero)');
}
console.log('surface props = dock:' + dockHasSurface + ' hero:' + heroHasSurface);

/* ── render ────────────────────────────────────────────────────────────── */
const t = ctx.locale.bind('dsh-model-radar');
const injected = dock[0].options.inject('session-test');
if (injected.sessionId !== 'session-test') throw new Error('inject must forward sessionId verbatim');
const dockProps = { sessionId: 'session-test', t, surface: 'dock', ...injected };

const expand = (node, depth = 0) => {
  if (depth > 80) throw new Error('element tree too deep (render loop?)');
  if (node === null || node === undefined || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(n => expand(n, depth + 1));
  /* A portal mounts elsewhere in the document, but the assertions below are
   * about CONTENT; where it mounts is asserted separately from the recorded
   * portal targets. */
  if (node.__portal) return expand(node.node, depth + 1);
  if (typeof node.type === 'function') {
    /* Class components (the radar error boundary) render via an instance;
       function components keep the hook frame. */
    if (node.type.prototype && (node.type.prototype.isReactComponent || node.type.prototype instanceof React.Component)) {
      const inst = new node.type(node.props || {});
      inst.props = node.props || {};
      inst.state = inst.state || {};
      inst.setState = (update) => {
        inst.state = { ...inst.state, ...(typeof update === 'function' ? update(inst.state, inst.props) : update) };
      };
      return expand(inst.render(), depth + 1);
    }
    return withFrame(node.type, () => expand(node.type(node.props || {}), depth + 1));
  }
  if (node.props) {
    return { ...node, props: { ...node.props, children: expand(node.props.children, depth + 1) } };
  }
  return node;
};

/* First element whose props satisfy the predicate, searched depth-first like
   classesOf — used to pull a specific node out (e.g. the slider) so assertions
   can read its own props rather than the whole tree's class soup. */
const findNode = (node, pred, depth = 0) => {
  if (node === null || node === undefined || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNode(child, pred, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (node.props && typeof node.type === 'string' && pred(node)) return node;
  if (node.props) return findNode(node.props.children, pred, depth + 1);
  return null;
};

const classesOf = (node, out = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(n => classesOf(n, out)); return out; }
  if (node.props && node.props.className) out.push(String(node.props.className));
  if (node.props) classesOf(node.props.children, out);
  return out;
};
const textOf = (node, out = []) => {
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(n => textOf(n, out)); return out; }
  if (node.props) textOf(node.props.children, out);
  return out;
};

/* First render: closed pill. */
const closedClasses = classesOf(expand(dock[0].component(dockProps)));
console.log('closed classes =', JSON.stringify(closedClasses));
if (!closedClasses.some(c => c.includes('mr-pill'))) {
  throw new Error('the dock entry did not render its .mr-pill trigger — it would be invisible');
}
if (closedClasses.some(c => c.includes('mr-pop'))) {
  throw new Error('the popover must stay closed on first render');
}

/* The hero surface must render the SAME trigger with the .mr-hero geometry
 * variant. Both registrations point at one component, so this also proves the
 * variant is driven by the prop and not baked in. */
const heroProps = { sessionId: 'session-test', t, surface: 'hero', ...hero[0].options.inject('session-test') };
const heroClasses = classesOf(expand(hero[0].component(heroProps)));
console.log('hero classes =', JSON.stringify(heroClasses));
if (!heroClasses.some(c => c.includes('mr-pill'))) {
  throw new Error('the hero entry did not render a .mr-pill trigger');
}
if (!heroClasses.some(c => c.includes('mr-hero'))) {
  throw new Error('the hero entry is missing .mr-hero — it would sit at the dock row\'s 22px on a 28px row');
}
if (closedClasses.some(c => c.includes('mr-hero'))) {
  throw new Error('the dock entry must NOT carry .mr-hero (22px row vs 28px row)');
}

/* The row baselines themselves, straight from the stylesheet. */
if (!/\.mr-pill\{[^}]*height:22px/.test(src.replace(/\n/g, ' '))) {
  throw new Error('.mr-pill must be 22px tall to match the context meter and credits readout beside it');
}
if (!/\.mr-pill\.mr-hero\{[^}]*height:28px/.test(src.replace(/\n/g, ' '))) {
  throw new Error('.mr-pill.mr-hero must be 28px tall to match the workspace chip beside it');
}
console.log('row baselines = dock 22px / hero 28px');

/*
 * Force the popover open by seeding RadarDock's own state frame. Hook slots in
 * RadarDock are: open, busy, triggerRef, popRef, data, error, generation,
 * officialDirRef, officialEntry, officialSubscribeEffect, dataMemo, pos,
 * efforts, selectedRef, ladderEffect, syncEffect,
 * credits(meta, note, manual, refreshing), loadEffect, listenerEffect,
 * creditsEffect. A custom hook shares the frame of the component that called
 * it; useCallback consumes no slot in this stub.
 */
const dockFrame = frames.find(f => f.slots[0] === false && f.slots[1] === false);
if (!dockFrame) throw new Error('could not find the dock state frame');
dockFrame.slots[0] = true;
dockFrame.slots[11] = { left: 40, bottom: 60, maxHeight: 360 };
dockFrame.slots[12] = {
  list: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }],
  currentEffort: 'high',
};
dockFrame.slots[4] = {
  providers: [
    { provider: 'workbuddy', name: 'WorkBuddy', models: [
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 128000, inputModalities: ['text', 'image'] },
      { id: 'deepseek-v4.1', name: 'DeepSeek V4.1', contextWindow: 128000 },
    ] },
    { provider: 'zhipu', name: 'Zhipu', models: [{ id: 'glm-5.3', name: 'GLM 5.3', contextWindow: 200000 }] },
    /* Derived routes from the two wrapper plugins. Both are real, selectable
       providers in the llm registry and both used to appear in the column as a
       second copy of a brand that is already listed above. */
    { provider: 'zhipu-vision', name: 'Zhipu + 自动识图', models: [{ id: 'glm-5.3', name: 'GLM 5.3', inputModalities: ['text', 'image'] }] },
    { provider: 'modlens-workbuddy', name: 'WorkBuddy (modlens vision)', models: [{ id: 'deepseek-v4.1', name: 'DeepSeek V4.1', inputModalities: ['text', 'image'] }] },
    /* A modlens instance with a custom providerId: the label carries no suffix,
       so only the id convention identifies it. */
    { provider: 'deepseek-modlens', name: 'DeepSeek Vision', models: [{ id: 'deepseek-v4.1', name: 'DeepSeek V4.1', inputModalities: ['text', 'image'] }] },

    /* Negative controls — real providers whose names LOOK derived. Each one
       must survive the filter: a rule that matched on "·", on a parenthetical,
       or on a bare "-vision" suffix would silently delete a real route. These
       are the exact labels on the machine this plugin runs on. */
    { provider: 'magpie-anthropic', name: 'Magpie · Anthropic', models: [{ id: 'claude-sonnet-4', name: 'Claude Sonnet 4', contextWindow: 200000 }] },
    { provider: 'our-free-model-region', name: 'Our Free Model · region-limited', models: [{ id: 'mimo-v2.5-free', name: 'MiMo V2.5 Free', contextWindow: 64000 }] },
    { provider: 'qoder', name: 'Qoder', models: [{ id: 'qfmodel', name: 'QF Model', contextWindow: 32000 }] },
    { provider: 'custom-vision', name: 'Custom Vision', models: [{ id: 'cv-1', name: 'CV 1', contextWindow: 8000 }] },
  ],
  current: { provider: 'workbuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' },
  recent: [{ provider: 'workbuddy', model: 'deepseek-v4.1' }],
  __sid: 'session-test',
};

const openTree = expand(dock[0].component(dockProps));
const openClasses = classesOf(openTree);
console.log('open classes =', JSON.stringify(openClasses));
if (!openClasses.some(c => c.includes('mr-pill'))) throw new Error('trigger vanished while open');
for (const required of ['mr-pop', 'mr-search', 'mr-cols', 'mr-provs', 'mr-models', 'mr-foot']) {
  if (!openClasses.some(c => c.includes(required))) {
    throw new Error('open popover is missing .' + required);
  }
}
if (!openClasses.some(c => c.includes('mr-effort'))) {
  throw new Error('reasoning rail did not render — efforts frame was not fed');
}
/* The rail replaced a row of buttons, so assert the SHAPE of the new control,
   not just its container: a slider role, a knob, one notch per rung, and no
   surviving chip. These are the properties the redesign exists to provide, and
   each one can regress independently (e.g. the knob kept but the role lost, or
   the notches still keyed off the OLD class list). */
const railNode = findNode(openTree, n => n.props && n.props.role === 'slider');
if (!railNode) throw new Error('the reasoning rail lost role="slider" — screen readers would see a plain div');
if (railNode.props['aria-valuemin'] !== 0 || railNode.props['aria-valuemax'] !== 1) {
  throw new Error('rail aria range must span the seeded rungs (0..1), got ' +
    railNode.props['aria-valuemin'] + '..' + railNode.props['aria-valuemax']);
}
if (railNode.props['aria-valuenow'] !== 1) {
  throw new Error('rail must report the seeded currentEffort "high" as its value, got ' +
    railNode.props['aria-valuenow']);
}
if (railNode.props['aria-valuetext'] !== '高') {
  throw new Error('rail aria-valuetext must be the localised rung name, got ' + railNode.props['aria-valuetext']);
}
console.log('rail = role:' + railNode.props.role +
  ' range:' + railNode.props['aria-valuemin'] + '..' + railNode.props['aria-valuemax'] +
  ' now:' + railNode.props['aria-valuenow'] +
  ' text:' + railNode.props['aria-valuetext'] +
  ' notches:' + classesOf(railNode).filter(c => c.startsWith('dot')).length);

const railClasses = classesOf(railNode);
if (!railClasses.some(c => c === 'knob')) throw new Error('the rail is missing its knob');
/* Checked against the WHOLE popover, not just the rail's own children: the
   retired tick row used to be a sibling of the rail, so a rail-scoped check
   would pass while the row silently came back (a mutation test proved exactly
   that hole). */
if (openClasses.some(c => /\bmr-effort\b/.test(c) === false && /(^|\s)tick(s|\s|$)/.test(c))) {
  throw new Error('the retired tick-label row came back — that row is what made the control read as a form');
}
if (textOf(openTree).some(txt => txt === '最低' || txt === '极高') && railClasses.some(c => c === 'tick')) {
  throw new Error('rung names are being printed twice (tick row + current label)');
}
/* The ladder is a filled capsule with a particle field, not a row of notches.
   Assert the parts that carry the design: a gradient fill that spans the
   committed rung, at least one particle inside it, and a knob that is NOT
   tinted by the accent (it must stay white so it reads as a handle). */
const fillNode = findNode(railNode, nd => String(nd.props.className || '').indexOf('fill') >= 0);
if (!fillNode) throw new Error('the rail lost its .fill — the ladder would show no progress at all');
const fillPct = parseFloat(String(fillNode.props.style.width));
if (!(fillPct > 99 && fillPct <= 100)) {
  throw new Error('fill width must reach the last rung for currentEffort=high, got ' + fillNode.props.style.width);
}
/* A particle that cannot move is a dot. Assert the animation plumbing end to
   end: the keyframes exist in the stylesheet, the particle rule references them,
   and each rendered particle carries its own --dur/--delay so the field does not
   pulse in unison. */
for (const kf of ['@keyframes mr-drift', '@keyframes mr-sway']) {
  if (src.indexOf(kf) < 0) throw new Error('stylesheet lost ' + kf + ' — particles would be static dots');
}
if (!/\.mr-rail \.p\{[^}]*animation:[^}]*mr-drift/.test(src)) {
  throw new Error('.p does not reference mr-drift — the particle field would not animate');
}
/* Freezing is the plugin's own switch. The old guard was a
   (prefers-reduced-motion:reduce) media query, which Windows clears machine-wide
   under "adjust for best performance" — that froze the field for everyone on
   such a box and hid every rung difference. A media query must NOT come back:
   it cannot be overridden by the user, which was the whole defect. */
/* Match the AT-RULE, not the bare phrase: the comment above the switch explains
   why the media query was removed and names it, which is not a regression. */
if (/@media[^{]*prefers-reduced-motion/.test(src)) {
  throw new Error('the reduced-motion media query came back — the freeze must stay a plugin switch');
}
if (!/\.mr-rail\.still \.p\{animation:none/.test(src)) {
  throw new Error('no .mr-rail.still rule — the switch would have nothing to toggle');
}
const motionBtn = findNode(openTree, nd => String(nd.props.className || '').indexOf('mr-motion') >= 0);
if (!motionBtn) throw new Error('the rail lost its motion switch');
if (motionBtn.props['aria-pressed'] !== 'true') {
  throw new Error('motion must default ON (aria-pressed true), got ' + motionBtn.props['aria-pressed']);
}
if (!railClasses.some(c => c === 'still')) {
  /* Nothing else may add .still at rest: the default state has to be moving. */
} else {
  throw new Error('rail rendered with .still by default — particles would start frozen');
}
const isGrain = (cl) => typeof cl === 'string' && cl.split(/\s+/)[0] === 'p';
/* Recursive on purpose. Once .fill gained a second child (the sweep), React
   turned the children into a nested array — [[grains…], sweep] — and a flat
   scan silently found nothing. Collecting by walking the tree means adding a
   sibling next time cannot empty this list again. */
const grainNodesIn = (node, acc = []) => {
  if (Array.isArray(node)) { for (const n of node) grainNodesIn(n, acc); return acc; }
  if (!node || typeof node !== 'object' || !node.props) return acc;
  if (isGrain(node.props.className)) { acc.push(node); return acc; }
  grainNodesIn(node.props.children, acc);
  return acc;
};
const particles = classesOf(fillNode).filter(isGrain);
if (particles.length < 1) {
  throw new Error('the particle field did not render inside the fill');
}
const styles = classesOf(fillNode);
if (styles.length === 0) throw new Error('fill rendered with no children — particles are missing');
for (const nd of grainNodesIn(fillNode.props.children)) {
  const st = nd.props.style || {};
  if (!(st.width && st.height && st.left !== undefined && st.top !== undefined)) {
    throw new Error('a particle is missing its geometry: ' + JSON.stringify(st));
  }
  if (!(typeof st.opacity === 'number' && st.opacity > 0 && st.opacity <= 1)) {
    throw new Error('particle opacity out of range: ' + st.opacity);
  }
  if (!/^\d+(\.\d+)?s$/.test(String(st['--dur'] || ''))) {
    throw new Error('particle is missing a valid --dur: ' + st['--dur']);
  }
  if (!/^-\d+(\.\d+)?s$/.test(String(st['--delay'] || ''))) {
    throw new Error('particle delay must be negative so the field is mid-flight on mount: ' + st['--delay']);
  }
  if (!/^\d+(\.\d+)?px$/.test(String(st['--run'] || ''))) {
    throw new Error('particle is missing a per-grain --run: ' + st['--run']);
  }
  if (!/^\d+(\.\d+)?px$/.test(String(st['--bob'] || ''))) {
    throw new Error('particle is missing a per-grain --bob: ' + st['--bob']);
  }
  /* --glow must be present on every grain even when it is 0. The bottom rung
     legitimately has none, and a rule that skipped the property there would
     make the top rungs silently inherit whatever the CSS default was. */
  if (!(String(st['--glow'] || '').match(/^\d+(\.\d+)?$/))) {
    throw new Error('particle is missing its --glow (0 is valid, absent is not): ' + st['--glow']);
  }
}

/* The first cut of the field failed on measurable grounds, not taste: 1-2px
   grains travelling 16px over 2.9s is 5px/s, about 0.09px per frame at 60Hz,
   which the eye reads as noise rather than motion, and every grain shared one
   travel/bob so it looked like a single sheet sliding by. Guard both numbers
   here so a future "make it subtler" edit cannot silently reintroduce the
   defect. Thresholds: a grain must cross at least 3px/s AND the field must
   carry at least two distinct depth bands. */
const grainRuns = [];
const grainSpeeds = [];
for (const nd of grainNodesIn(fillNode.props.children)) {
  const st = nd.props.style || {};
  const run = parseFloat(String(st['--run'] || '0'));
  const dur = parseFloat(String(st['--dur'] || '0'));
  if (run > 0 && dur > 0) {
    grainRuns.push(run);
    grainSpeeds.push(run / dur);
  }
}
const distinctRuns = new Set(grainRuns).size;
if (distinctRuns < 2) {
  throw new Error('the particle field has no depth: only ' + distinctRuns +
    ' distinct --run value(s) — it will read as one sheet sliding by');
}
const slowest = Math.min.apply(null, grainSpeeds);
if (!(slowest >= 3)) {
  throw new Error('slowest grain runs at ' + slowest.toFixed(2) +
    'px/s — under 3px/s is below the threshold where drift reads as motion');
}

/* Direction. The field rides inside the effort fill, which grows LEFTWARD TO
   RIGHTWARD as the rung rises, so the sand must travel right too — motion
   perpendicular to the gauge it lives in reads as a sandstorm, not as flow.
   Assert the keyframe's endpoint is the origin shifted toward +x. */
if (!/@keyframes mr-drift\{[\s\S]*?100%\{transform:translate\(calc\(-50% \+ var\(--run/.test(src.replace(/\n\s*/g, ''))) {
  throw new Error('the particle endpoint is not shifted right by --run — the grains flow across the fill, not along it');
}
if (/@keyframes mr-drift\{[\s\S]*?100%\{transform:translate\(calc\(-50% - var\(--run/.test(src.replace(/\n\s*/g, ''))) {
  throw new Error('the particle endpoint subtracts --run — that is the old leftward/upward direction');
}
if (!/@keyframes mr-sway\{[^}]*translate:0 calc\(var\(--bob/.test(src.replace(/\n\s*/g, ''))) {
  throw new Error('the bob track must be vertical now that travel is horizontal');
}
/* Intensity must actually RISE with the rung — the user's complaint was not
   "there are too few particles" but "the top does not feel stronger than the
   bottom". Counting grains alone does not deliver that: the field can get
   busier while every grain stays the same size, brightness and speed, which is
   exactly how it read before this change (count moved 8→26, everything else
   was pinned). So the contract is a MONOTONE PROPERTY on five axes, checked by
   re-running the real generator at every rung rather than by grepping the
   constants: a test that reads "8 + rung * 24" out of the source would pass
   even if the multiplication were then ignored two lines later.

   Grains are additive and the bands are multiplicative, so each axis must be
   non-decreasing; speed is the one axis that must go DOWN (a shorter --dur is
   faster). Nothing is asserted about absolute values — the taste knob stays
   editable — only about the direction. */
{
  const dustStart = src.indexOf('const dust = (() => {');
  const dustEnd = src.indexOf('})();', dustStart) + 5;
  if (dustStart < 0 || dustEnd < 5) {
    throw new Error('could not locate the particle generator in client.js');
  }
  const dustBlock = src.slice(dustStart, dustEnd);
  /* The generator reads `heat` from the component scope now (the energy layer
     shares it), so this stub has to supply every name the block closes over.
     The formula is duplicated on purpose: the assertion below re-derives the
     curves, so if client.js ever changes the definition this test would still
     run but would be measuring a number the UI does not use. */
  const makeDust = new Function(
    'rungIndex', 'n',
    'const clampPct = (v) => Math.max(0, Math.min(100, v));'
    /* knobPct must be DERIVED, not pinned to 100. The grain count reads the
       filled width (count follows AREA), so pinning the knob at the far right
       would run every rung at full width and quietly skip the whole term —
       the ladder would still look monotone in this harness while the real UI
       thinned out between rungs. pctOf is the component's own mapping. */
    + 'const knobPct = n <= 1 ? 100 : (rungIndex / (n - 1)) * 100;'
    + 'const stopAt = () => rungIndex;'
    + 'const rung = rungIndex;'
    + 'const heat = n > 1 ? rung / (n - 1) : 0;'
    + dustBlock
    + 'return dust;',
  );

  const STOPS = 5;
  const series = [];
  for (let rung = 0; rung < STOPS; rung += 1) {
    const grains = makeDust(rung, STOPS);
    if (!Array.isArray(grains) || grains.length === 0) {
      throw new Error('the generator produced no grains at rung ' + rung);
    }
    const avg = (pick) => grains.reduce((sum, g) => sum + pick(g), 0) / grains.length;
    series.push({
      rung,
      count: grains.length,
      size: avg(g => g.r),
      alpha: avg(g => g.o),
      glow: avg(g => parseFloat(g.glow)),
      run: avg(g => parseFloat(g.run)),
      /* Per-grain, NOT averaged. An average over a growing set drifts even when
         every individual grain is constant, which is exactly how the first
         version of the stability check below failed on a correct build
         (0.858s -> 0.806s was the mean of 8 grains versus the mean of 56).
         Stability is a claim about each grain, so it has to be measured per
         grain, over the prefix the two rungs share. */
      durs: grains.map(g => parseFloat(g.dur)),
      delays: grains.map(g => parseFloat(g.delay)),
      /* Identity, not just timing. A grain's POSITION is what the eye tracks
         across a drag; if the rung reseeds the hash that decides x/y, the whole
         constellation is re-dealt at the stop boundary and the field appears to
         jump even though every individual animation kept running. This was a
         real gap in the first version of this check: putting the rung term back
         into h1 (which only feeds x/y) left the suite GREEN. */
      xs: grains.map(g => g.x),
      ys: grains.map(g => g.y),
    });
  }

  const rising = ['count', 'size', 'alpha', 'glow', 'run'];
  for (const key of rising) {
    for (let i = 1; i < series.length; i += 1) {
      if (!(series[i][key] >= series[i - 1][key])) {
        throw new Error('particle ' + key + ' does not rise with the rung: '
          + series[i - 1][key].toFixed(2) + ' at rung ' + (i - 1) + ' → '
          + series[i][key].toFixed(2) + ' at rung ' + i
          + ' — the top of the ladder would not look stronger than the bottom');
      }
    }
  }
  /* --dur must NOT change with the rung, and this replaced the opposite
     assertion. The old one demanded that every rung run faster, and the
     mechanism it enforced was the bug users reported as 「滑到中间卡一下」:
     rung comes from stopAt(knobPct), which is QUANTISED to the stops, so
     dragging across a midpoint flips it in one frame. A CSS animation RESTARTS
     when its duration changes, so every grain rewound at that instant.
     Measured mid-drag on the real component: 17 of 70 grains jumped backwards
     by more than 8px in one frame (one from 2.6px to 37.1px). The top rung
     still reads stronger — more grains, brighter, larger — but strength may no
     longer be bought by changing the period of grains already in flight. */
  for (const field of ['durs', 'delays', 'xs', 'ys']) {
    const label = { durs: '--dur', delays: '--delay', xs: 'x position', ys: 'y position' }[field];
    for (let i = 1; i < series.length; i += 1) {
      const prev = series[i - 1][field];
      const cur = series[i][field];
      const shared = Math.min(prev.length, cur.length);
      for (let k = 0; k < shared; k += 1) {
        if (Math.abs(prev[k] - cur[k]) > 1e-6) {
          throw new Error('grain #' + k + ' ' + label + ' changes with the rung ('
            + prev[k].toFixed(3) + 's at rung ' + (i - 1) + ' → ' + cur[k].toFixed(3)
            + 's at rung ' + i + ') — a grain\'s identity must not depend on the'
            + ' rung. Either it reseeds the field (the constellation is re-dealt at'
            + ' every stop boundary) or it restarts a running animation; both are'
            + ' the stutter users report when dragging across a midpoint');
        }
      }
    }
  }

  /* The ends must be far apart enough to READ as different, not merely ordered.
     A ladder that goes 1.00 → 1.01 passes every monotone check above and is
     still invisible; these floors are what "stronger" has to mean in numbers. */
  /* DENSITY, not just count. The count can rise every rung and the field
     still get SPARSER, because the filled width grows with the rung too — at
     one point this harness passed all six monotone checks while the top of the
     ladder carried 0.154 grains/px against the middle rung's 0.159. The eye
     reads the gap between grains, so that is the number to hold.
     Density is measured against the FILLED width, using the same mapping the
     component uses to size the fill (pctOf), not the full track. */
  const TRACK_PX = 364; /* 420 dock - 2*14 margin - 2*14 knob radius */
  const densityAt = (s) => {
    const pct = STOPS <= 1 ? 100 : (s.rung / (STOPS - 1)) * 100;
    /* The floor rung has zero filled width; density is undefined there and the
       field is empty by construction, so it is skipped. */
    return pct <= 0 ? null : s.count / (pct / 100 * TRACK_PX);
  };
  for (let i = 2; i < series.length; i += 1) {
    const prev = densityAt(series[i - 1]);
    const now = densityAt(series[i]);
    if (prev === null || now === null) continue;
    if (now < prev * 0.98) {
      throw new Error('the particle field gets SPARSER going up the ladder: '
        + prev.toFixed(3) + ' grains/px at rung ' + (i - 1) + ' → '
        + now.toFixed(3) + ' at rung ' + i
        + ' — a wider fill needs proportionally more grains or a denser rung reads as emptier');
    }
  }

  const first = series[0];
  const last = series[series.length - 1];
  if (!(last.count >= first.count * 3)) {
    throw new Error('grain count only grows ' + (last.count / first.count).toFixed(2)
      + 'x across the ladder (needs >= 3x) — the field would not look denser at the top');
  }
  if (!(last.size >= first.size * 1.4)) {
    throw new Error('grain size only grows ' + (last.size / first.size).toFixed(2)
      + 'x across the ladder (needs >= 1.4x)');
  }
  /* Glow no longer starts at ZERO. It used to, and that was a bug rather than a
     safe default: at 4x the floor rung's grains rendered as flat grey discs with
     a hard edge — the grain element was solid white with no falloff at all, so
     it composited to a 1px alpha step across the silhouette. Paper confetti.
     The floor is now 1.1px, small enough to keep a 2px grain crisp, and the
     assertion is what it should always have been: the bloom must GROW across
     the ladder, not appear from nothing. */
  if (!(first.glow >= 0.5 && last.glow >= first.glow * 2)) {
    throw new Error('glow must be present but small at the floor and at least 2x larger '
      + 'at the ceiling — got ' + first.glow + ' → ' + last.glow);
  }
  /* The old tempo check (top rung at least 1.5x faster than the floor) is GONE,
     and deleting it is the substance of this fix, not collateral: it is the
     same requirement the per-grain stability loop above now forbids. A ladder
     that gets faster by shortening --dur must rewind every grain already in
     flight, because a CSS animation restarts when its duration changes. Speed
     was never worth that. Strength is carried by count, size, alpha and glow —
     all of which the loop above still asserts must rise. */
  console.log('intensity = rises with the rung on count/size/alpha/glow/travel, and --dur/--delay'
    + ' are per-grain constants ('
    + first.count + '→' + last.count + ' grains, ' + first.size.toFixed(2) + '→'
    + last.size.toFixed(2) + 'px, period ' + first.durs[0].toFixed(2) + 's held)');
}

/* ── Spring physics: the knob must arrive, not oscillate ──────────────────
 * Critical damping is the whole point of replacing the CSS transition, and it
 * has one testable property: the position never crosses its target. A
 * cubic-bezier reverses from a standstill, so on a mid-flight reversal it
 * overshoots; a spring carries velocity and turns around. Both claims are
 * checked numerically here, frame by frame, with no clock and no browser.
 */
{
  const springStart = src.indexOf('    function stepSpring(');
  const springEnd = src.indexOf('    /**\n     * Reasoning ladder', springStart);
  if (springStart < 0 || springEnd < 0) {
    throw new Error('could not locate stepSpring/squashAt in client.js');
  }
  const mod = new Function(src.slice(springStart, springEnd)
    + '\nreturn { stepSpring, squashAt };')();

  const run = (target, rate, frames) => {
    let st = { p: 0, v: 0 };
    const trace = [];
    let settledFrame = -1;
    for (let i = 0; i < frames; i += 1) {
      st = mod.stepSpring(st, target, 1 / 60, rate);
      trace.push(st.p);
      if (st.settled && settledFrame < 0) settledFrame = i;
    }
    return { trace, settledFrame, final: st.p };
  };

  const RATE = 22;
  const up = run(100, RATE, 240);
  const peak = Math.max.apply(null, up.trace);
  if (peak > 100.0001) {
    throw new Error('the knob overshoots its stop by ' + (peak - 100).toFixed(3)
      + ' — that is a spring bouncing around a rung it is supposed to land on');
  }
  if (!(up.settledFrame > 0 && up.settledFrame < 90)) {
    throw new Error('the knob took ' + up.settledFrame + ' frames to settle; '
      + 'under 1.5s is the point, and 0 means it never moved');
  }
  if (Math.abs(up.final - 100) > 1e-9) {
    throw new Error('the knob did not land exactly on its stop: ' + up.final);
  }

  /* Monotone on the way up: any reversal here would be a wobble. */
  for (let i = 1; i < up.trace.length; i += 1) {
    if (up.trace[i] < up.trace[i - 1] - 1e-9) {
      throw new Error('the knob moved backwards while approaching its stop at frame ' + i);
    }
  }

  /* Mid-flight reversal — the case CSS cannot do without overshoot. Climb for a
     few frames, then retarget to 0; the result must not dip below 0. */
  let st = { p: 0, v: 0 };
  for (let i = 0; i < 8; i += 1) st = mod.stepSpring(st, 100, 1 / 60, RATE);
  const hadVelocity = Math.abs(st.v) > 1;
  let lowest = Infinity;
  for (let i = 0; i < 200; i += 1) {
    st = mod.stepSpring(st, 0, 1 / 60, RATE);
    lowest = Math.min(lowest, st.p);
  }
  if (!hadVelocity) {
    throw new Error('the reversal fixture never built up velocity — the test would prove nothing');
  }
  if (lowest < -0.001) {
    throw new Error('a mid-flight reversal undershoots to ' + lowest.toFixed(4)
      + ' — the knob would visibly leave the rung it was sent to');
  }

  /* Squash: 1 at rest, actually deflects on impact, and returns to 1. */
  if (mod.squashAt(0, 0.12) !== 1) {
    throw new Error('squash is not neutral at t=0 — the knob would pop on mount');
  }
  let minS = 1;
  let maxS = 1;
  for (let ms = 0; ms < 900; ms += 8) {
    const s = mod.squashAt(ms / 1000, 0.12);
    minS = Math.min(minS, s);
    maxS = Math.max(maxS, s);
  }
  if (!(maxS - minS > 0.08)) {
    throw new Error('land squash only deflects ' + (maxS - minS).toFixed(3)
      + ' — it would be invisible');
  }
  if (Math.abs(mod.squashAt(1.5, 0.12) - 1) > 1e-6) {
    throw new Error('land squash never returns to 1 — the knob would stay deformed');
  }
  if (mod.squashAt(0.2, 0) !== 1) {
    throw new Error('squash ignores a zero amplitude — the motion-off path would still deform');
  }
  console.log('spring = no overshoot, settles in ' + up.settledFrame
    + ' frames, survives a reversal, squash returns to rest');
}

/* ── The energy layer: the top of the ladder must FEEL different ──────────
 * The complaint this answers was not "there are too few grains" but "the max
 * setting has no punch". Density alone does not deliver punch — 32 dots are
 * still dots. What changes the reading is a different KIND of thing appearing:
 * a wavefront crossing the capsule, rings expanding from the knob, a handful of
 * grains promoted to burning cores. Each is asserted present, and each must be
 * ABSENT at the floor, because a calm bottom rung that glows is a broken gauge.
 */
{
  /* Run the REAL energy block, do not restate its formula here. The first
     version of this assertion re-derived hot/rings/halo inline, and a
     deliberate mutation of client.js (hot forced to a constant 0.5) still
     passed — a test that agrees with itself proves nothing. Slicing the block
     out and calling it means the numbers come from the code the UI runs. */
  const energyStart = src.indexOf('const energy = (() => {');
  const energyEnd = src.indexOf('})();', energyStart) + 5;
  if (energyStart < 0 || energyEnd < 5) {
    throw new Error('could not locate the energy layer in client.js');
  }
  const energyBlock = src.slice(energyStart, energyEnd);
  const energyAt = new Function('heat', 'n',
    'const rung = 0; const stopAt = () => 0; const clampPct = (v) => v; const knobPct = 0;'
    + energyBlock + 'return energy;');
  const floor = energyAt(0, 5);
  const ceiling = energyAt(1, 5);
  /* halo arrives as a string (it is a CSS length, formatted in the block). */
  const haloOf = (e) => parseFloat(e.halo);
  if (floor.hot !== 0 || floor.rings !== 0 || haloOf(floor) !== 0) {
    throw new Error('the energy layer is not inert at the floor: ' + JSON.stringify(floor)
      + ' — the calm end of the ladder must render exactly what it did before');
  }
  if (!(ceiling.hot > 0.99 && ceiling.rings === 2 && haloOf(ceiling) > 8)) {
    throw new Error('the energy layer does not fire at the ceiling: ' + JSON.stringify(ceiling));
  }

  /* The three pieces must exist as real nodes, not merely as numbers. */
  const hotFill = findNode(openTree, nd => String(nd.props && nd.props.className || '').indexOf('fill') >= 0
    && String(nd.props.className).indexOf('hot') >= 0);
  if (!hotFill) {
    throw new Error('no .fill.hot rendered at the top rung — the sweep and halo would never appear');
  }
  if (!/--halo/.test(JSON.stringify(hotFill.props.style || {}))) {
    throw new Error('.fill.hot carries no --halo — the outer bloom would fall back to 0px');
  }
  const sweepNode = findNode(openTree, nd => String(nd.props && nd.props.className || '') === 'sweep');
  if (!sweepNode) throw new Error('no .sweep node at the top rung — the wavefront is the punch');
  const ringNodes = (function walk(n, acc = []) {
    if (Array.isArray(n)) { for (const x of n) walk(x, acc); return acc; }
    if (!n || typeof n !== 'object' || !n.props) return acc;
    if (String(n.props.className || '') === 'ring') acc.push(n);
    walk(n.props.children, acc);
    return acc;
  })(openTree.props.children);
  if (ringNodes.length !== 2) {
    throw new Error('expected two pulse rings at the top rung, found ' + ringNodes.length);
  }

  /* The grain SHAPE must change too, not just its size: above the halfway mark
     a grain gains a comet tail and anything past 55% heat may become a core.
     Both properties are per-grain and must be present (0 is valid, absent is
     not) so the CSS can read them without a fallback that hides a regression. */
  for (const nd of grainNodesIn(fillNode.props.children)) {
    const st = nd.props.style || {};
    if (st['--tail'] === undefined) {
      throw new Error('a grain is missing --tail — the comet streak would never render');
    }
    if (st['--core'] === undefined) {
      throw new Error('a grain is missing --core — spark cores would never render');
    }
  }
  /* The sweep must stay a BAND, not a wash. Measured over 12 frames of the
     top rung, the original 44%-wide sweep with a 1.0-alpha white centre and a
     0.8-alpha blue-white bleed painted up to 29.8% of the filled area into
     low-saturation fog — on the frames where it crossed the middle it read as
     the bar being blanked out, not as light moving across it.
     These two numbers are the guard against that coming back: the gradient's
     peak alpha and the band width as a fraction of the fill. */
  const sweepRule = src.slice(src.indexOf('.mr-rail .fill.hot .sweep{'));
  const sweepWidth = /width:(\d+(?:\.\d+)?)%/.exec(sweepRule.slice(0, 200));
  if (!sweepWidth || Number(sweepWidth[1]) > 30) {
    throw new Error('the sweep band is ' + (sweepWidth ? sweepWidth[1] + '%' : 'unmeasurable')
      + ' of the fill (must be <= 30%) — a wide sweep blanks the bar instead of glinting across it');
  }
  /* Accepts an integer alpha too (1, not only 0.x). Matching only the decimal
     form made a regression to a fully opaque core report as "unmeasurable",
     which fails for the wrong reason and hides what actually changed. */
  const sweepPeak = /\(255,255,255,(\d*\.?\d+)\)\s*50%/.exec(sweepRule.slice(0, 900));
  if (!sweepPeak || Number(sweepPeak[1]) > 0.6) {
    throw new Error('the sweep centre alpha is ' + (sweepPeak ? sweepPeak[1] : 'unmeasurable')
      + ' (must be <= 0.6) — a near-opaque white core fog-washes the fill under it');
  }

  console.log('energy = inert at the floor, sweep + 2 rings + halo + comet tails at the ceiling');

  /* ── The Codex shell ──────────────────────────────────────────────────────
     The rail was rebuilt to match the Codex desktop layout, and every piece of
     that layout is a number that can silently drift back:
       · two grid rows, with the rail spanning all four columns of the second;
       · a 28px capsule carrying a 28px knob (coupled: a tall bar with a small
         handle reads as a groove, a small bar with a big handle as a cartoon);
       · the side margin equal to the knob's radius, because left:100% puts the
         knob's CENTRE on the track edge and half of it must still fit inside;
       · the hot fill REPLACING the base blue ramp with Codex's violet, not
         veiling it (an overlay let the blue through and washed the deep end
         out to lilac);
       · every geometry number tied to the knob size rather than retyped, so
         changing one of them cannot leave the others behind.
     Asserted against the stylesheet rather than the rendered tree: the test
     harness has no layout engine, so getBoundingClientRect would measure zero
     and prove nothing. */
  const cssPairs = [
    ['rail spans the whole second row', /\.mr-effort\{[^}]*grid-template-areas:'lab \. now motion' 'rail rail rail rail'/],
    ['the rail is 28px tall', /\.mr-rail\{[^}]*height:28px/],
    ['the capsule fills that 28px', /\.mr-rail \.fill\{[^}]*height:28px/],
    ['the knob is 28px', /\.mr-rail \.knob\{[^}]*width:28px;height:28px/],
    ['the knob margin is its own radius', /\.mr-rail\{[^}]*margin:0 14px/],
    ['the knob is centred in the 28px bar', /\.mr-rail \.knob\{[^}]*margin-top:-14px/],
    /* Every stop must stay SATURATED. An earlier revision ended the ramp at
       near-white and colour-sampling the render caught the failure exactly: past
       76% of the width saturation collapsed to 0.09 and the final 6% was pure
       white. So the assertion is not "these hex codes" but "the two ends differ
       in luminance a lot AND neither end is white" — the property that actually
       makes the bar read as plasma instead of as a washed-out progress fill. */
    /* Matched on the SHAPE of the ramp, not on its hex codes. The old version
       pinned #12022a, and that pin is exactly what caught the ramp change — but
       for the wrong reason: the deep end moved to #070012 because the measured
       bar had NO pixels below V 0.20, which pinning a colour cannot express.
       What matters is "this must start dark and end bright", and the
       luminance-range assertion further down is what actually guards it. */
    ['the hot fill replaces the ramp with a six-stop violet ramp',
      /\.mr-rail \.fill\.hot\{[^}]*background:linear-gradient\(90deg,#[0-9a-f]{6} 0%,[^;]*#[0-9a-f]{6} 100%\)/],
  ];
  for (const [label, re] of cssPairs) {
    if (!re.test(src)) throw new Error('Codex shell lost: ' + label);
  }
  /* The knob's overhang must equal its radius. If someone resizes the knob and
     forgets the margin, a stop at either end gets clipped by the popover — the
     exact defect the 22px version had, just mirrored. */
  const railRule = (src.match(/\.mr-rail\{[^}]*\}/) || [''])[0];
  const knobRule = (src.match(/\.mr-rail \.knob\{[^}]*\}/) || [''])[0];
  const railMargin = parseFloat((railRule.match(/margin:0 (-?[\d.]+)px/) || [])[1]);
  const knobWidth = parseFloat((knobRule.match(/width:([\d.]+)px/) || [])[1]);
  if (!(knobWidth > 0) || !(railMargin * 2 === knobWidth)) {
    throw new Error('knob radius and rail margin disagree: knob ' + knobWidth +
      'px vs margin ' + railMargin + 'px (must be exactly half)');
  }

  /* Luminance RANGE and saturation BOTH, computed from the actual hex stops.
     This is the assertion that would have caught the washed-out bar without a
     screenshot: the earlier ramp spanned only one stop of lightness, and the
     revision after it ended at #f8f4ff (saturation 0.03) which sampled as pure
     white over the last 6% of the bar. Neither is a matter of taste — both are
     arithmetic on the declared colour. */
  const hotRule = (src.match(/\.mr-rail \.fill\.hot\{[^}]*\}/) || [''])[0];
  /* Only the GRADIENT's stops. The rule also carries a box-shadow with several
     rgba() values; scanning the whole declaration for hex codes picked up
     whatever else lived there and made "the first stop" mean the wrong colour.
     The gradient's own stop list is the thing the ramp is made of. */
  const gradRule = (hotRule.match(/linear-gradient\(90deg,[^;]*\)/) || [''])[0];
  const stops = (gradRule.match(/#([0-9a-fA-F]{6})/g) || []).map((hex) => {
    const v = hex.slice(1);
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  });
  if (stops.length < 3) throw new Error('the hot fill lost its gradient stops — got ' + stops.length);
  const relLum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const lums = stops.map(relLum);
  const span = Math.max(...lums) - Math.min(...lums);
  if (span < 140) {
    throw new Error('the hot fill spans only ' + span.toFixed(0) +
      '/255 of luminance — a bar this flat reads as a plain progress fill, ' +
      'not as plasma (deliberately a wide floor, not a taste call)');
  }
  /* Saturation of the FIRST and LAST stop. Neither may be near-white: the
     trailing end carries the "deep" reading and the leading end has to stay a
     colour in order to be an intense one. */
  const satOf = ([r, g, b]) => {
    const mx = Math.max(r, g, b);
    return mx === 0 ? 0 : (mx - Math.min(r, g, b)) / mx;
  };
  for (const [label, stop] of [['first', stops[0]], ['last', stops[stops.length - 1]]]) {
    const s = satOf(stop);
    if (s < 0.35) {
      throw new Error('the hot fill stop is barely saturated (' + label + '): ' + s.toFixed(2) +
        ' saturated (rgb ' + stop.join(',') + ') — that end has no colour left to be intense with');
    }
  }
  console.log('codex shell = two rows, 28px capsule + 28px knob, margin == radius (' +
    railMargin + 'px), hot fill is Codex violet');

  /* --hot must reach the fill, not only the sweep and the rings. The violet
     gradient is bound to it through calc(); without the property on .fill the
     layer silently disappears and the bar stays blue at the top rung. */
  if (!/className: 'fill'[\s\S]{0,200}--hot/.test(src)) {
    throw new Error('the fill does not carry --hot — the violet layer would never show');
  }

  /* ── Depth: the dark end, the volume profile, and the clipping trap ────────
     Three assertions, each of which corresponds to a defect that a screenshot
     found and that no other test could have. They are geometry and arithmetic
     on the stylesheet, so they re-run deterministically. */

  /* 1. The deep end must actually BE deep. Measured on the previous ramp: the
     leftmost tenth of the capsule came back at V 0.435 and 0% of the fill's
     pixels were below 0.20 — every additive layer had lifted the black. A ramp
     that starts at #12022a cannot express "dark", so this pins the first stop's
     luminance directly rather than the hex code. */
  const firstLum = lums[0];
  if (firstLum > 40) {
    throw new Error('the deep end of the ramp is ' + firstLum.toFixed(0) +
      '/255 — a bar whose darkest point is mid-grey has nothing for its light ' +
      'layers to stand against, and every effect added on top reads as wash');
  }

  /* 2. The fill must declare a vertical LIGHTING profile. Measured: ten samples
     down a column of the render came back 0.90 0.93 0.94 0.92 0.89 0.89 0.90
     0.89 0.94 0.87 — flat. A flat strip cannot gain depth from anything drawn
     on it, which is why increasing grain counts never helped. The .volume layer
     is what makes it a cylinder; if it disappears, the bar silently reverts to
     a swatch and nothing else in the suite notices. */
  if (!/\.mr-rail \.fill \.volume\{[^}]*linear-gradient\(180deg/.test(src)) {
    throw new Error('.fill lost its .volume shading layer — the capsule would '
      + 'render as a flat swatch again (a vertical cross-section with no structure)');
  }

  /* 3. .volume must NOT be gated on --hot. A cylinder is shaded whether or not
     it glows; gating it would leave every rung below the threshold as flat as
     before, which is the regression this whole pass exists to avoid. */
  const volumeRule = (src.match(/\.mr-rail \.fill \.volume\{[^}]*\}/) || [''])[0];
  if (/opacity:calc\(var\(--hot/.test(volumeRule)) {
    throw new Error('.volume is gated on --hot — the calm rungs would stay flat, '
      + 'which is exactly the state the shading was added to fix');
  }

  /* 4. The keep-out rule this pass learned the hard way: .fill is
     overflow:hidden, so ANYTHING that must paint outside the capsule has to be
     a child of .mr-rail, not of .fill. The nozzle was placed inside .fill first
     and the measured statistics came back byte-identical to a build without it
     — it was being clipped to nothing. Pin the placement so it cannot regress
     silently. */
  for (const cls of ['spill', 'nozzle']) {
    if (new RegExp("className: '" + cls + "'").test(src) && /\.mr-rail \.fill \./.test(src)) {
      // fine — just ensure the selector is the rail-level one
    }
    if (!new RegExp('\\.mr-rail \\.' + cls + '\\{').test(src)) {
      throw new Error('.' + cls + ' must be positioned by a .mr-rail selector, not '
        + '.mr-rail .fill — the fill clips to the capsule and would erase it');
    }
  }

  /* 5. Every rail-level layer must carry --hot ITSELF.
     This is the subtle sibling of rule 4, and it shipped broken: .fill sets
     --hot inline, custom properties inherit DOWN the tree, and .nozzle/.spill/
     .ring are SIBLINGS of .fill rather than children — so a rail-level layer
     that does not set the property falls back to var(--hot, 0) and renders at
     opacity 0. Present in the DOM, costing a paint, invisible.
     Caught on the real component: .nozzle computed opacity 0 while .spill and
     .ring, written two lines away, computed 1.00. Static check because the
     defect is a missing style key, not a wrong number. */
  /* 6. Every @keyframes name must be declared exactly ONCE.
     Two blocks with the same name do not merge — the later one silently
     replaces the earlier — and nothing warns. That is how the hot end's
     scaleX breathing died: .mr-refresh:disabled was given a keyframes also
     called mr-breathe, declared after the burn glow's, so the burn glow ran
     the refresh pulse instead. Measured before the fix: across 24 consecutive
     frames the ::after transform stayed at exactly 1.0 while only opacity
     moved. The two animations were never meant to be related. */
  const kfNames = (src.match(/@keyframes\s+[A-Za-z0-9_-]+/g) || [])
    .map(s => s.replace(/@keyframes\s+/, ''));
  const seenKf = new Set();
  for (const name of kfNames) {
    if (seenKf.has(name)) {
      throw new Error('@keyframes ' + name + ' is declared more than once — the later '
        + 'block silently replaces the earlier one, so whichever animation it was '
        + 'written for stops running its own keyframes');
    }
    seenKf.add(name);
  }

  const railLayers = ['nozzle', 'spill', 'ring'];
  for (const cls of railLayers) {
    const at = src.indexOf("className: '" + cls + "'");
    if (at < 0) continue;
    const window = src.slice(at, at + 340);
    if (window.indexOf("'--hot'") < 0) {
      throw new Error('the rail-level .' + cls + ' does not set --hot - custom properties '
        + 'inherit down the tree, so as a SIBLING of .fill it can never read the '
        + 'value .fill sets, and the layer renders at opacity 0 while looking '
        + 'present in the DOM');
    }
  }

  console.log('depth = ramp starts at V ' + firstLum.toFixed(0) +
    '/255, .volume shading present and ungated, spill/nozzle/ring live on the rail' +
    ' and each carries its own --hot');
}

/* Effort picks must be optimistic. Both surfaces had the same bug: setEfforts
   ran only after `await api('select')` resolved, so the knob sat on the OLD
   rung for the whole host round trip. A slider that lags its own thumb reads as
   broken even when the write lands. Assert the local update precedes the await
   in every pickEffort, and that it does not raise `busy` (which dims the rail). */
{
  const fnStarts = [];
  const re = /const pickEffort = async \(effort\) => \{/g;
  let m;
  while ((m = re.exec(src)) !== null) fnStarts.push(m.index);
  if (fnStarts.length !== 2) {
    throw new Error('expected one pickEffort per surface (dock + hero), found ' + fnStarts.length);
  }
  for (const at of fnStarts) {
    const body = src.slice(at, at + 1200);
    const optimistic = body.indexOf("setEfforts(e => ({ ...e, currentEffort: effort }))");
    const awaitAt = body.indexOf("await api('select'");
    if (optimistic < 0) {
      throw new Error('pickEffort does not set the rung locally — the knob would wait for the host');
    }
    if (awaitAt < 0) throw new Error('pickEffort no longer calls api(select)');
    if (optimistic > awaitAt) {
      throw new Error('pickEffort updates the rung AFTER awaiting the host — ' +
        'that is the 1-2s lag the slider must not have');
    }
    if (body.indexOf('setBusy(true)') >= 0) {
      throw new Error('pickEffort raises busy — the rail dims and goes inert on every pick');
    }
  }
}
if (openClasses.some(c => c.includes('mr-chip'))) {
  throw new Error('mr-chip survived the redesign — the old button row is still rendering somewhere');
}

const openText = textOf(openTree).join(' ');
for (const needle of ['WorkBuddy', 'Zhipu', 'deepseek-v4.1-flash', '最近使用', '提供方']) {
  if (!openText.includes(needle)) throw new Error('popover text is missing: ' + needle);
}
console.log('open text sample =', openText.slice(0, 160).replace(/\s+/g, ' '));

const collectByClass = (root, match) => {
  const hits = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.props && typeof node.props.className === 'string' && match(node.props.className)) hits.push(node);
    if (node.props) walk(node.props.children);
  };
  walk(root);
  return hits;
};

/*
 * Derived routes stay out of the provider column.
 *
 * dsh-vision-router mints "<id>-vision" ("<name> + 自动识图") and
 * @liustack/modlens mints "modlens-<id>" ("<name> (modlens vision)"). Both are
 * genuine selectable providers, so the catalog still carries them; listing
 * them beside their own source turned the column into the same brand two or
 * three times, which is the "好乱" this exists to prevent.
 *
 * The rows are counted, not just the text: a label could be renamed and slip
 * past a text assertion while the duplicate row stayed. The fixture holds six
 * real providers and three derived ones, so the column must show exactly six.
 */
const provRows = collectByClass(openTree, c => typeof c === 'string' && /\bmr-prov\b/.test(c));
if (provRows.length !== 6) {
  throw new Error('the provider column must list only the real providers (6), got ' + provRows.length);
}
for (const derived of ['自动识图', 'modlens vision']) {
  if (openText.includes(derived)) {
    throw new Error('a derived route is still listed in the provider column: ' + derived);
  }
}
/*
 * The negative controls. Each of these is a real route on the machine this
 * plugin runs on, and each one resembles a derived label in some way: a "·"
 * separator, a trailing parenthetical, or a "-vision" suffix. Deleting any of
 * them would be a worse bug than the duplication being fixed here, so they are
 * asserted by name.
 */
for (const real of ['Magpie · Anthropic', 'Our Free Model · region-limited', 'Qoder', 'Custom Vision']) {
  if (!openText.includes(real)) {
    throw new Error('a real provider was filtered out as derived: ' + real);
  }
}

/*
 * The one exception: a session already sitting on a derived route keeps its
 * row. Hiding it would drop the highlight and make the panel look like it
 * opened on an unrelated provider.
 */
const liveDerived = structuredClone(dockFrame.slots[4]);
liveDerived.current = { provider: 'zhipu-vision', model: 'glm-5.3' };
dockFrame.slots[4] = liveDerived;
const derivedTree = expand(dock[0].component(dockProps));
const derivedRows = collectByClass(derivedTree, c => typeof c === 'string' && /\bmr-prov\b/.test(c));
if (derivedRows.length !== 7) {
  throw new Error('the live derived route lost its row — expected 7, got ' + derivedRows.length);
}
if (!textOf(derivedTree).join(' ').includes('自动识图')) {
  throw new Error('the live derived route is not visible while the session is on it');
}
dockFrame.slots[4] = structuredClone(liveDerived);
delete dockFrame.slots[4].current;
dockFrame.slots[4].current = { provider: 'workbuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' };

/*
 * Credits badge. useCredits' hooks (meta, note, manual, refreshing) live in
 * slots 16..19 after the official-directory / effort / effect hooks, so seeding
 * slot 16 with a snapshot is enough to drive the whole badge path — and leaving
 * it unset (the case above) must render no badge at all, which is what the run
 * above proved by still passing.
 */
const now = Date.now();
const DAY = 86400000;
dockFrame.slots[16] = {
  ok: true, missing: false, path: '/tmp/latest.json',
  snapshot: {
    /* Deliberately a 15-day snapshot even though the panel now speaks in 3
       days: the plugin must re-cut it from package detail instead of trusting
       the stored totals, and a fixture that already matched would prove
       nothing. package b (9 days out) is what the re-cut must drop. */
    schema: 'credits-expiry-snapshot/v1', generatedAtMs: now - 2 * 3600000, windowDays: 15,
    providers: {
      workbuddy: {
        /* Real package detail, deliberately split: only part of the 17.92
           window total expires at the nearest instant. With packages: [] the
           old tooltip pinned all 17.92 to that single moment and no assertion
           could see it was wrong. */
        accounts: [{ scope: 'cn/aa', nickname: 'Gumife', total: 7596.9, expiringSoon: 17.92,
          nearestExpiryMs: now + 36 * 3600000,
          packages: [
            { name: 'a', remain: 12.92, expiresAtMs: now + 36 * 3600000 },
            { name: 'b', remain: 5, expiresAtMs: now + 9 * DAY },
          ] }],
        errors: [{ scope: 'cn/bb', nickname: 'x', error: 'boom' }],
        expiringSoon: 17.92, overdueRemain: 0, nearestExpiryMs: now + 36 * 3600000,
      },
      qoder: {
        accounts: [{ scope: 'qoder-1', nickname: 'G3', total: 0, expiringSoon: 0, packages: [] }],
        errors: [], expiringSoon: 0, overdueRemain: 0,
      },
      /* The quiet case: nothing is expiring, but one account could not be read.
         It must show as a muted "?1", not an amber warning and not nothing. */
      zhipu: {
        accounts: [], errors: [{ scope: 'zhipu/x', nickname: 'y', error: '401' }],
        expiringSoon: 0, overdueRemain: 0,
      },
    },
  },
};
const badgeTree = expand(dock[0].component(dockProps));
const badgeText = textOf(badgeTree).join(' ');
console.log('badge text sample =', badgeText.slice(0, 120).replace(/\s+/g, ' '));
if (!classesOf(badgeTree).some(c => c === 'x' || c.startsWith('x '))) {
  throw new Error('no .x badge element rendered while a snapshot was seeded');
}
/* 12.92, not the stored 17.92: the badge must be the 2-day re-cut. */
if (!/12\.9·1d/.test(badgeText)) {
  throw new Error('the workbuddy badge did not show the 2-day amount·days — got: ' + badgeText.replace(/\s+/g, ' ').slice(0, 200));
}
/* A channel with nothing expiring and nothing failing gets NO badge, not a zero. */
if (/0·\d+d|\?0\b/.test(badgeText)) {
  throw new Error('a clean channel grew a zero badge — it must render nothing');
}

/*
 * The credits copy. This fixture is the reason the bug survived: with an
 * empty packages[] there is no way to tell a window total apart from the
 * amount expiring at the first instant, so the false "1904 分将在 <instant>
 * 过期" read as correct. Seed real package detail so the claim is checked
 * against something, then assert the two figures stay separate.
 *
 * The sentence itself moved out of a native `title` (which cannot be laid
 * out) and into a hover card; the SAME string is still carried as the badge's
 * aria-label, so the wording assertions below keep guarding the copy, and the
 * card assertions after them prove the numbers are laid out in two columns.
 */
const titled = findNode(badgeTree, n => n.props && typeof n.props['aria-label'] === 'string'
  && n.props['aria-label'].indexOf('过期') >= 0);
if (!titled) throw new Error('the expiring badge lost its accessible description');
if (titled.props.title !== undefined) {
  throw new Error('the badge still carries a native title=… — that tooltip cannot be laid out, which is the bug');
}
const tip = titled.props['aria-label'];
console.log('credits aria-label =', tip.replace(/\n/g, ' | ').slice(0, 220));
/* The wrong shape is an amount followed DIRECTLY by a timestamp; the right
   shape puts "2 天内陆续过期" between them and names each instant separately. */
if (/分将在 \d\d-\d\d \d\d:\d\d/.test(tip)) {
  throw new Error('the description still pins the whole window total to one instant: ' + tip);
}
if (!/2 天内陆续过期/.test(tip)) {
  throw new Error('the description does not name the 2-day window — got: ' + tip);
}
/* The fixture's 17.92 total covers a package 9 days out, so a 2-day panel must
   show 12.92 — if the stored total leaks through, the window change did not
   take. */
if (/17\.9 分将在/.test(tip)) {
  throw new Error('the description still shows the 15-day total under a 2-day window: ' + tip);
}
if (!/12\.9 分将在 2 天内/.test(tip)) {
  throw new Error('the description does not show the re-cut 2-day total — got: ' + tip);
}
/* Per-account lines: the batch that leaves inside the window is named with its
   own amount, and the one 9 days out is not mentioned at all. */
if (!/Gumife：.*到期 12\.9 分/.test(tip)) {
  throw new Error('the description does not list the batch per account — got: ' + tip);
}
if (/到期 5 分/.test(tip)) {
  throw new Error('the description names a batch that expires outside the 2-day window: ' + tip);
}

/*
 * The card. The old layout was unreadable because a native tooltip cannot be
 * laid out at all: it re-wrapped at the browser's whim and stacked the window
 * total directly on top of the per-account restatement of the same figure.
 * Prove the replacement really is a two-column grid whose keys and values are
 * SEPARATE nodes — a card that emitted one long string would look identical to
 * the tooltip in the tree and pass every wording assertion above.
 *
 * Hover is simulated by invoking the handler the badge actually wires up: a
 * card that only exists in a code path nothing calls is not a card.
 */
const openCard = () => {
  const badge = findNode(badgeTree, n => n.props && typeof n.props.onMouseEnter === 'function'
    && typeof n.props.className === 'string' && /^x(\s|$)/.test(n.props.className));
  if (!badge) throw new Error('the expiring badge no longer opens anything on hover');
  badge.props.onMouseEnter({
    currentTarget: {
      getBoundingClientRect: () => ({ top: 700, bottom: 718, left: 900, right: 960, width: 60, height: 18 }),
    },
  });
  const tree = expand(dock[0].component(dockProps));
  return { tree, card: findNode(tree, n => n.props && n.props.className === 'mr-cred') };
};
const { tree: cardTree, card } = openCard();
if (!card) throw new Error('hovering the badge rendered no .mr-cred card — it is still a native tooltip');
if (card.props.role !== 'tooltip') throw new Error('the card must be role="tooltip" so it is announced as the badge description');
/* Anchored to the badge and pinned inside the viewport, like the popover. */
for (const side of ['left', 'top', 'bottom']) {
  if (card.props.style[side] !== undefined && typeof card.props.style[side] !== 'number') {
    throw new Error('the card anchor must be a pixel number, got ' + side + '=' + card.props.style[side]);
  }
}
if (card.props.style.left === undefined) throw new Error('the card is not horizontally anchored to the badge');
if (card.props.style.top === undefined && card.props.style.bottom === undefined) {
  throw new Error('the card is not vertically anchored to the badge');
}

/* The card is a schedule, not a summary: a scroll box holding one block per
   account, each block a stack of rows whose time and amount are SEPARATE
   elements. A card that emitted one long sentence would look identical in the
   tree and would be exactly the regression this exists to catch. */
const lists = collectByClass(card, c => c === 'mr-cred-list');
if (lists.length !== 1) {
  throw new Error('the card has no .mr-cred-list scroll box — an account list needs one container that can scroll');
}
const accounts = collectByClass(card, c => c === 'mr-cred-acct');
if (accounts.length !== 1) {
  throw new Error('the card drew ' + accounts.length + ' account blocks; the fixture has exactly one with something to say');
}
const acctName = textOf(collectByClass(accounts[0], c => c === 'n')[0]).join('');
if (acctName !== 'Gumife') throw new Error('the account block is not headed by its nickname — got ' + JSON.stringify(acctName));
const rows = collectByClass(accounts[0], c => c === 'mr-cred-row' || c === 'mr-cred-row over');
if (rows.length !== 1) {
  throw new Error('expected exactly one batch row inside the window, got ' + rows.length);
}
const timeCell = textOf(collectByClass(rows[0], c => c === 't')[0]).join('');
const amtCell = textOf(collectByClass(rows[0], c => c === 'a')[0]).join('');
/* Time left, amount right, and — the whole point — in two elements, so they
   land on two edges instead of inside one wrapped sentence. */
if (!/^\d\d-\d\d \d\d:\d\d/.test(timeCell)) {
  throw new Error('the row does not lead with the instant — got ' + JSON.stringify(timeCell));
}
if (!/天|小时/.test(timeCell)) {
  throw new Error('the row dropped the runway — got ' + JSON.stringify(timeCell));
}
if (amtCell !== '12.9 分') {
  throw new Error('the row does not carry its own instant amount — got ' + JSON.stringify(amtCell));
}
console.log('credits card rows =', JSON.stringify([timeCell, amtCell]));
/* The batch 9 days out is outside the 2-day window and must not be drawn: a
   row for it would be the same overstatement as the old window total. */
const cardText = textOf(card).join(' ');
if (/5 分/.test(cardText)) {
  throw new Error('the card drew a batch that expires outside the 2-day window: ' + cardText);
}
if (!/12\.9 分/.test(cardText)) {
  throw new Error('the card never shows the amount that actually drops: ' + cardText);
}
/* The card must not restate a provider total: "17.9 分" or "12.9 分将在 2 天内"
   in the body means the summary crept back in. */
if (/分将在/.test(cardText)) {
  throw new Error('the card restated a window total — the badge owns that figure, the card owns the schedule: ' + cardText);
}
/* The unreadable-account note survives as its own block, naming the account. */
if (!/查不到积分/.test(cardText)) throw new Error('the card dropped the unreadable-account note');
/* Nothing may fall back to the browser's own tooltip: that is the regression. */
if (findNode(card, n => n.props && typeof n.props.title === 'string' && n.props.title.indexOf('过期') >= 0)) {
  throw new Error('the card still hands its explanation to a native title=… tooltip');
}
/* It is interactive now (the list scrolls), so it must accept the pointer and
   hand it back — otherwise moving the mouse toward it closes it mid-trip. */
if (typeof card.props.onMouseEnter !== 'function' || typeof card.props.onMouseLeave !== 'function') {
  throw new Error('the card does not keep itself open while the pointer is on it');
}
if (typeof titled.props.onMouseLeave !== 'function') {
  throw new Error('the badge no longer wires onMouseLeave — it could never close');
}
console.log('credits card = per-account batch list, time and amount in separate cells');
/* The quiet case (read failures only) renders as ?N, and must not be coloured
   like an imminent loss — that is what the .quiet class is for. */
if (!/\?1\b/.test(badgeText)) {
  throw new Error('a channel with only unreadable accounts showed nothing — expected "?1"');
}
const badgeClasses = classesOf(badgeTree).filter(c => c === 'x' || c === 'x dead' || c === 'x quiet');
if (!badgeClasses.includes('x quiet')) {
  throw new Error('the read-failure-only badge is not muted (.x quiet) — it would read as an expiry warning');
}
if (!badgeClasses.includes('x')) {
  throw new Error('the expiring-credits badge must be the amber .x, not .dead/.quiet');
}
if (!/快照 2h/.test(badgeText)) {
  throw new Error('the footer age label did not render — got: ' + badgeText.replace(/\s+/g, ' ').slice(0, 200));
}
if (!badgeText.includes('刷新')) throw new Error('the refresh button is missing from the footer');
console.log('credits badge = amount·days on the expiring channel, nothing elsewhere');

/*
 * Provider failures and model badges. The host's own selector prints one
 * warning row per failed group and renders the model badge as a Tag; the radar
 * used to swallow both, leaving an unexplained hole in the column and dropping
 * a status label the wire was already carrying. Re-render with a failure and a
 * badge seeded, then put the fixture back so the later route stub sees the
 * clean catalog it expects.
 */
const cleanCatalog = dockFrame.slots[4];
dockFrame.slots[4] = {
  ...cleanCatalog,
  providers: cleanCatalog.providers.map(p => p.provider !== 'workbuddy' ? p : {
    ...p,
    models: p.models.map((m, i) => i === 0 ? { ...m, badge: { text: 'BETA', tone: 'warning' } } : m),
  }),
  failures: [
    { id: 'trae', name: 'Trae', message: 'token expired' },
    { id: '*', name: '', message: 'registry unreachable' },
    /* The column-budget notice. It carries no provider name and no message
       shape the other two branches can render, so a missing branch shows the
       raw id "*trimmed" instead of a sentence — that is what this pins. */
    { id: '*trimmed', name: '', message: 'Trae Global、Qoder Global' },
  ],
};
const failTree = expand(dock[0].component(dockProps));
const failText = textOf(failTree).join(' ');
const failClasses = classesOf(failTree);
console.log('failure rows =', failText.slice(0, 140).replace(/\s+/g, ' '));
if (!failClasses.some(c => c === 'mr-fails')) {
  throw new Error('a catalog with failures rendered no .mr-fails container — the warning rows are missing');
}
if (!/Trae 加载失败：token expired/.test(failText)) {
  throw new Error('the named-provider warning did not render — got: ' + failText.replace(/\s+/g, ' ').slice(0, 200));
}
if (!/提供方列表加载失败：registry unreachable/.test(failText)) {
  throw new Error('the failed-provider-LIST warning did not render — got: ' + failText.replace(/\s+/g, ' ').slice(0, 200));
}
if (!/提供方太多，这一列放不下全部；没显示的：Trae Global、Qoder Global/.test(failText)) {
  throw new Error('the column-budget notice did not render — got: ' + failText.replace(/\s+/g, ' ').slice(0, 240));
}
if (failText.includes('*trimmed')) {
  throw new Error('the column-budget notice leaked its raw id into the panel');
}
if (!failClasses.some(c => c === 'bg warning')) {
  throw new Error('the seeded badge did not render as a toned chip');
}
if (!failText.includes('BETA')) {
  throw new Error('the badge text is missing from the rendered row');
}
console.log('failures and badges = warning row per failed group, toned chip on the model');

/* A healthy catalog must render NO failure container at all — not an empty one. */
dockFrame.slots[4] = cleanCatalog;
const healthyTree = expand(dock[0].component(dockProps));
if (classesOf(healthyTree).some(c => c === 'mr-fails')) {
  throw new Error('a healthy catalog still rendered the failure container');
}

/*
 * Lazy loading. The pill reads "模型列表" and the route lives only in its title,
 * so a mount-time catalog read bought nothing and cost two round trips per
 * mounted session. The effect stubs above are no-ops, so assert on the source:
 * no effect may call load() without first testing `open`.
 */
const mountsThatLoad = src.match(/useEffect\(\(\)\s*=>\s*\{\s*load\(\);/g) || [];
if (mountsThatLoad.length > 0) {
  throw new Error('a mount-time load() survived — the dock must not fetch before the first open');
}
if (!/if\s*\(!open\)\s*return;/.test(src)) {
  throw new Error('the open-gated effect is missing its `if (!open) return` guard');
}
console.log('mount-time fetches = 0 (catalog is read on first open only)');

/* The popover follows the trigger, not just the window. */
if (!/anchorWatcher/.test(src)) {
  throw new Error('no ResizeObserver on the trigger — a growing composer would detach the popover');
}
console.log('trigger ResizeObserver = present');

/*
 * Placement must flip. The New Session row sits ~52px from the top of the
 * viewport, so "always open upward" would hang most of a 160px panel off the
 * top edge (the old Math.max(160, above) floor did exactly that).
 *
 * React is stubbed, so drive the branch on the source text rather than
 * simulating a render: both anchors must be produced, the flip condition must
 * exist, and the floor must be gone.
 */
const flat = src.replace(/\n/g, ' ');
/* Comments may legitimately quote the old bug; strip them (with newlines still
   present, or a // comment would swallow the rest of the flattened source). */
const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ').replace(/\n/g, ' ');
if (!/bottom:\s*window\.innerHeight - rect\.top \+ POPOVER_GAP/.test(code)) {
  throw new Error('upward placement lost its height-independent bottom anchor');
}
if (!/top:\s*rect\.bottom \+ POPOVER_GAP/.test(code)) {
  throw new Error('no downward placement — a trigger near the top would overflow the viewport');
}
if (!/openUp\s*=\s*above\s*>=\s*POPOVER_MIN\s*\|\|\s*above\s*>=\s*below/.test(code)) {
  throw new Error('the up/down choice must consider both the minimum panel and the room on each side');
}
if (/Math\.max\(\s*160\s*,\s*above\s*\)/.test(code)) {
  throw new Error('the old 160px floor is back — it pins a panel taller than the space above it');
}
if (!/style:\s*\{\s*left:\s*pos\.left,\s*top:\s*pos\.top,\s*bottom:\s*pos\.bottom/.test(code)) {
  throw new Error('the popover must be able to receive either anchor (top or bottom)');
}
console.log('placement = flips down when the row is near the top, otherwise anchors by bottom');

/*
 * ── the callbacks actually run ───────────────────────────────────────────
 *
 * Everything above asserts on the rendered tree. That is how a reference to an
 * undefined variable shipped inside loadCredits(): the render passed, the effect
 * stub never invoked it, and the panel would have thrown the first time anyone
 * opened it. So run the effects for real against a fetch stub and fail if any of
 * them throws.
 */
const fetched = [];
const snapshot = dockFrame.slots[16].snapshot;
const catalog = dockFrame.slots[4];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  fetched.push(body.command);
  const answer = body.command === 'catalog'
    ? { ok: true, ...catalog }
    : body.command === 'modelInfo'
      ? { ok: true, efforts: [], defaultEffort: null }
      : body.command === 'select'
        ? { ok: true, selection: catalog.current }
        : body.command === 'creditsRefresh'
          ? { ok: false, error: '报告脚本退出码 1', manual: 'node "x/report.mjs" --snapshot="y/latest.json"' }
          : { ok: true, missing: false, path: '/tmp/latest.json', snapshot };
  return { json: async () => answer };
};
globalThis.document = { addEventListener: () => {}, removeEventListener: () => {} };
globalThis.window = { innerWidth: 1200, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {} };
runEffects = true;

expand(dock[0].component(dockProps));
await new Promise(r => setTimeout(r, 0));
await new Promise(r => setTimeout(r, 0));
if (effectErrors.length > 0) {
  throw new Error('an effect threw on first open: ' + effectErrors.map(e => e.message).join(' | '));
}
if (rejections.length > 0) {
  throw new Error('an async callback rejected on first open: ' + rejections.join(' | '));
}
for (const command of ['catalog', 'credits']) {
  if (!fetched.includes(command)) throw new Error('opening the panel did not fetch ' + command);
}
/* Opening the panel must never be the thing that reaches upstream. */
if (fetched.includes('creditsRefresh')) {
  throw new Error('creditsRefresh fired on open — only the button may trigger it');
}
console.log('effects run clean; open fetches =', JSON.stringify([...new Set(fetched)]));

/* Now press the refresh button for real and make sure its failure path shows
   the recovery command instead of swallowing it. */
const findClass = (node, cls, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach(n => findClass(n, cls, out)); return out; }
  if (typeof node.props?.className === 'string' && node.props.className.includes(cls)) out.push(node);
  findClass(node.props?.children, cls, out);
  return out;
};
const refreshBtn = findClass(expand(dock[0].component(dockProps)), 'mr-refresh')[0];
if (!refreshBtn) throw new Error('no refresh button in the open panel to exercise');
refreshBtn.props.onClick();
await new Promise(r => setTimeout(r, 0));
await new Promise(r => setTimeout(r, 0));
if (effectErrors.length > 0) {
  throw new Error('the refresh click threw: ' + effectErrors.map(e => e.message).join(' | '));
}
if (rejections.length > 0) {
  throw new Error('the refresh click rejected: ' + rejections.join(' | '));
}
if (!fetched.includes('creditsRefresh')) throw new Error('the refresh button did not call creditsRefresh');
const afterFail = textOf(expand(dock[0].component(dockProps))).join(' ');
if (!/报告脚本退出码|node "/.test(afterFail)) {
  throw new Error('a failed refresh left no explanation in the footer — got: ' + afterFail.slice(0, 200));
}
console.log('refresh button = one creditsRefresh call, failure surfaces the manual command');

/* ── the popovers must leave the composer's DOM subtree ──────────────────
 * .mr-pop is position:fixed, but the composer dock carries backdrop-filter,
 * which makes it a containing block for fixed descendants (the same way
 * transform does). Rendering the menu inside it meant "fixed" resolved
 * against the dock, so the popup opened shifted away from its trigger. A
 * portal to document.body restores viewport coordinates. This is a MOUNT
 * assertion, not a CSS one: it fails the moment someone drops the portal. */
const { readFileSync: readSourceSync } = await import('node:fs');
const srcText = String(readSourceSync(new URL('./client.js', import.meta.url), 'utf8'));
const requiredNames = [...srcText.matchAll(/require\(\s*'([^']+)'\s*\)/g)].map(m => m[1]);
if (!requiredNames.includes('react-dom')) throw new Error('client must require react-dom for createPortal');
if (!requiredNames.every(n => n === 'react' || n === 'react-dom')) {
  throw new Error('unexpected dependency: ' + JSON.stringify([...new Set(requiredNames)]));
}
/* Three portals now: the radar popover, the credits hover card, and the card's
   own mount. Every one of them has to leave the composer subtree, because the
   dock's backdrop-filter makes it a containing block and a fixed-position child
   would measure against the dock instead of the viewport. */
const portalCount = (srcText.match(/ReactDOM\.createPortal\(/g) || []).length;
if (portalCount !== 3) throw new Error('every floating layer must be portalled; found ' + portalCount);
const bodyTargets = (srcText.match(/ReactDOM\.createPortal\([\s\S]{0,6000}?document\.body/g) || []).length;
if (bodyTargets !== 3) throw new Error('a portal does not target document.body: ' + bodyTargets + '/3');
console.log('portals = popover + credits card all mount on document.body (not the backdrop-filtered dock)');

/* ── both floating boxes must measure what the code says they measure ────
 * .mr-pop declares width:420 and .mr-cred declares width:268, and cardAnchor()
 * computes the card's left edge from that 268. Under the default content-box
 * the declared width EXCLUDES padding, so the real boxes were 428 and 290: the
 * card hung 22px past the right edge it was clamped to, and the popover was
 * 8px taller than its own max-height, which the upward-opening placement then
 * pushed off the top of the viewport. Both were invisible in the tree-shape
 * assertions above and only showed up in pixels. border-box makes the declared
 * numbers the real numbers again. */
for (const [selector, declared] of [['.mr-pop', 420], ['.mr-cred', 268]]) {
  const block = srcText.slice(srcText.indexOf(selector + '{'), srcText.indexOf('}', srcText.indexOf(selector + '{')));
  if (!/box-sizing\s*:\s*border-box/.test(block)) {
    throw new Error(selector + ' lost box-sizing:border-box — its real width no longer matches the ' + declared + 'px the placement maths uses');
  }
}
console.log('box model = both floating boxes are border-box, so declared width == rendered width');

/* ── motion tokens: declared once per layer, never a hardcoded curve ──────
 * Two things go wrong quietly here and both are worth a contract:
 *   1. The curves are declared on .mr-root, but BOTH floating layers are
 *      portalled to document.body and are therefore not its descendants. A
 *      custom property does not cross that boundary, so every var(--mr-ease)
 *      inside .mr-pop/.mr-cred would silently fall back to the default —
 *      animation still runs, just with the wrong curve, which is invisible in
 *      any structural assertion. Hence: each floating layer must declare them.
 *   2. prefers-reduced-motion is deliberately NOT used anywhere. Windows'
 *      "Adjust for best performance" clears the machine-wide flag it reads,
 *      which would freeze this panel for every user on such a machine — the
 *      plugin has its own motion switch instead (MOTION_KEY). A media query
 *      creeping back in would re-break exactly that.
 */
for (const selector of ['.mr-root', '.mr-pop', '.mr-cred']) {
  const at = srcText.indexOf(selector + '{');
  if (at < 0) throw new Error('missing ' + selector);
  const block = srcText.slice(at, srcText.indexOf('}', at));
  if (!/--mr-ease\s*:/.test(block)) {
    throw new Error(selector + ' does not declare --mr-ease; any var(--mr-ease) inside it silently falls back'
      + (selector === '.mr-root' ? '' : ' — this layer is portalled out of .mr-root, so it cannot inherit'));
  }
}
/* Match the RULE, not the phrase. The source deliberately MENTIONS
   prefers-reduced-motion twice, in comments explaining why it is not used, and
   a phrase-level grep cannot tell an explanation from a regression. */
if (/@media[^{]*prefers-reduced-motion/.test(srcText.replace(/\n/g, ' '))) {
  throw new Error('a @media (prefers-reduced-motion) rule came back — it reads a machine-wide Windows flag and must stay replaced by the plugin\'s own motion switch');
}
if (!/\.mr-pill:active\{[^}]*scale/.test(srcText.replace(/\n/g, ''))) {
  throw new Error('the pill lost its :active press state — a click would have no immediate feedback');
}
console.log('motion = elastic + monotone curves declared per layer, press state present, no reduced-motion trap');

/* ── dismissing with a keyboard must not strand focus ─────────────────────
 * The panel auto-focuses its search box on open. If Esc merely setOpen(false),
 * the focused input would unmount and the caret would fall back to <body> —
 * the user's next Tab would start from the top of the page instead of from the
 * control they were on. Pointer dismissal is the opposite case: the user just
 * clicked elsewhere, so focus belongs where they clicked, and the away handler
 * must NOT steal it back. Both entries (dock and seat) share this contract.
 */
const returnFocus = (srcText.match(/typeof back.focus === 'function'/g) || []).length;
if (returnFocus !== 2) {
  throw new Error('expected both triggers (dock + seat) to return focus on Escape; found ' + returnFocus);
}
const awaySteals = /const away = \(e\) => \{(?:(?!\}[;,]\s*(?:$|\n)).)*focus\(\)/s.test(srcText);
if (awaySteals) {
  throw new Error('the away (click-outside) handler returns focus — it must leave focus where the user clicked');
}
console.log('dismissal = Esc returns focus to the trigger, click-outside leaves it alone');


/* ── fallback catalog: an older response must never overwrite a newer one ──
 * The shared-directory integration is temporarily disabled (real-host render
 * crash after wheel scroll); the radar reads /radar/api again. The request
 * generation guard still keeps a slow older response from winning. */
{
  dockFrame.slots[4] = null;
  dockFrame.slots[5] = '';
  const originalFetch = globalThis.fetch;
  const pendingCatalogs = [];
  const renderDock = () => expand(dock[0].component(dockProps));
  globalThis.fetch = (url, init) => {
    const body = JSON.parse(init.body);
    if (body.command === 'catalog') return new Promise((resolve) => { pendingCatalogs.push(resolve); });
    return Promise.resolve({ json: async () => ({ ok: true, missing: false, path: '/tmp/latest.json', snapshot, efforts: [], defaultEffort: null }) });
  };
  renderDock();
  /* A real second load: quick close/reopen while the first read is in flight. */
  dockFrame.slots[0] = false;
  renderDock();
  dockFrame.slots[0] = true;
  renderDock();
  if (pendingCatalogs.length !== 2) throw new Error('expected two concurrent fallback catalog reads, got ' + pendingCatalogs.length);
  pendingCatalogs[1]({ json: async () => ({ ok: true, providers: [{ provider: 'fresh', name: 'Fresh', models: [{ id: 'new-model', name: 'New Model' }] }], current: { provider: 'fresh', model: 'new-model' }, recent: [] }) });
  await new Promise(r => setTimeout(r, 0));
  pendingCatalogs[0]({ json: async () => ({ ok: true, providers: [{ provider: 'stale', name: 'Stale', models: [{ id: 'old-model', name: 'Old Model' }] }], current: { provider: 'stale', model: 'old-model' }, recent: [] }) });
  await new Promise(r => setTimeout(r, 0));
  const afterStale = textOf(renderDock()).join(' ');
  if (!afterStale.includes('Fresh') || afterStale.includes('Stale')) {
    throw new Error('an older fallback catalog response overwrote the newer one — stale display is back');
  }
  globalThis.fetch = originalFetch;
  ctx.get = () => undefined;
  console.log('fallback catalog = stale response ignored; newer response wins');
}

/* ── shared official directory: render from the snapshot and follow it ── */
{
  const officialState = (over) => ({
    current: { provider: 'workbuddy', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' },
    routable: true,
    groups: [
      { id: 'workbuddy', name: 'WorkBuddy', models: [{ id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', badge: { text: { en: 'Beta', zh: '测试' }, tone: 'info' }, reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }] },
      { id: 'zhipu', name: 'Zhipu', models: [{ id: 'glm-5.3', name: 'glm-5.3' }] },
    ],
    failures: [], status: 'ready', pending: null, error: null, ...over,
  });
  let officialSnap = officialState();
  const subs = new Set();
  const selects = [];
  const fakeDir = {
    store: { getSnapshot: () => officialSnap, subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); } },
    load: async () => officialSnap,
    select: async (selection) => { selects.push(selection); return { ok: true }; },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse((init && init.body) || '{}');
    if (body.command === 'catalog') return { ok: true, json: async () => ({ ok: true, providers: [{ provider: 'hostonly', name: 'HostOnly', models: [{ id: 'host-model', name: 'Host Model' }] }], current: { provider: 'hostonly', model: 'host-model' }, recent: [], failures: [] }) };
    if (body.command === 'credits') return { ok: true, json: async () => ({ ok: true, missing: true }) };
    return { ok: true, json: async () => ({ ok: true, efforts: [], defaultEffort: null }) };
  };
  ctx.get = (name) => (name === 'modelDirectories' ? { directoryFor: () => fakeDir } : undefined);
  dockFrame.slots[0] = true;
  dockFrame.slots[4] = null;
  dockFrame.slots[5] = '';
  const renderDock = () => expand(dock[0].component(dockProps));
  renderDock();                 /* pins the directory, subscribes, reads the snapshot */
  if (!subs.size) throw new Error('the radar never subscribed to the shared model directory');
  let tree = renderDock();      /* the subscription entry is visible now */
  let text = textOf(tree).join(' ');
  if (!text.includes('WorkBuddy') || !text.includes('Zhipu')) throw new Error('shared directory providers were not rendered');
  if (text.includes('HostOnly')) throw new Error('the radar rendered the private host catalog instead of the shared directory');
  /* badge.text is a LocalizedText in the raw catalog; rendering the object is React #31. */
  if (!text.includes('测试')) throw new Error('a LocalizedText badge was not resolved to a string: ' + text.slice(0, 200));
  const curText = (t) => collectByClass(t, c => /\bmr-model\b/.test(c) && /\bcur\b/.test(c)).map(n => textOf(n).join(' ')).join('|');
  if (!curText(tree).includes('deepseek-v4.1-flash')) throw new Error('the current model is not marked from the shared directory: ' + curText(tree));
  /* An external change (official selector / host projection) reaches the panel through the subscription. */
  officialSnap = officialState({ current: { provider: 'zhipu', model: 'glm-5.3' } });
  for (const fn of [...subs]) fn();
  renderDock();
  tree = renderDock();
  if (!curText(tree).includes('glm-5.3')) throw new Error('the radar did not follow the shared current selection: ' + curText(tree));
  /* Picking a model goes through directory.select, not /radar/api select. */
  const row = collectByClass(tree, c => /\bmr-model\b/.test(c)).find(n => textOf(n).join(' ').includes('glm-5.3'));
  if (!row || typeof row.props.onClick !== 'function') throw new Error('could not find the glm-5.3 model row to click');
  row.props.onClick();
  await new Promise(r => setTimeout(r, 0));
  if (!selects.some(s => s.provider === 'zhipu' && s.model === 'glm-5.3')) throw new Error('model pick did not go through directory.select: ' + JSON.stringify(selects));
  globalThis.fetch = originalFetch;
  console.log('shared directory = rendered, subscribed, followed external selection, picks go through directory.select');
}

/* ── error boundary: a render error keeps a pill on screen and reports it ── */
{
  const el = dock[0].component(dockProps);
  const Boundary = el.type;
  if (typeof Boundary !== 'function' || typeof Boundary.getDerivedStateFromError !== 'function') {
    throw new Error('the dock entry is not wrapped in an error boundary');
  }
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push(JSON.parse((init && init.body) || '{}')); return { ok: true, json: async () => ({ ok: true }) }; };
  const inst = new Boundary(el.props);
  inst.props = el.props;
  inst.state = { error: null, show: false };
  inst.setState = (update) => { inst.state = { ...inst.state, ...(typeof update === 'function' ? update(inst.state, inst.props) : update) }; };
  const boom = new Error('boom-from-render');
  inst.state = { ...inst.state, ...Boundary.getDerivedStateFromError(boom) };
  inst.componentDidCatch(boom, { componentStack: ' at RadarDock' });
  const fallback = expand(inst.render());
  const pill = collectByClass(fallback, c => /\bmr-pill\b/.test(c));
  if (pill.length !== 1) throw new Error('the error boundary did not keep a pill visible');
  if (!textOf(fallback).join(' ').includes('模型列表')) throw new Error('the fallback pill lost its label');
  pill[0].props.onClick();
  if (!textOf(expand(inst.render())).join(' ').includes('boom-from-render')) throw new Error('clicking the fallback pill does not show the error');
  await new Promise(r => setTimeout(r, 0));
  if (!calls.some(c => c.command === 'clientLog' && /boom-from-render/.test(c.message || ''))) throw new Error('the boundary did not report the error through clientLog');
  globalThis.fetch = originalFetch;
  console.log('error boundary = pill kept, error shown on click, clientLog reported');
}

console.log('\nOK — client half parses, registers the bypass entry on both the composer dock and the new-session row, shadows nothing, matches each row\'s baseline, loads lazily, renders closed and open.');
