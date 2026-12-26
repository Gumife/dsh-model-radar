/**
 * dsh-model-radar — Client half (bypass edition).
 *
 * WHAT THIS IS
 * A standalone radar panel that lives in `conversation.composer.dock` — the
 * ambient row BELOW the composer card. It does NOT register on
 * `conversation.input.model`, so the shipped model selector keeps its seat and
 * stays fully functional. Clicking the radar pill opens the grouped directory:
 * the provider column on the left, each provider's MODELS FLYING OUT TO ITS
 * RIGHT (hover previews, click pins), a search box that filters both columns,
 * a 最近使用 rail, and the 推理等级 (reasoning effort) chips for the current
 * route. Switching commits through /radar/api, whose Host half validates via
 * llm.resolveCallConfig and calls the host's sessionController.selectModel —
 * the same authoritative path the stock composer uses, so both controls can
 * never disagree about what is selected.
 *
 * WHY BYPASS INSTEAD OF TAKEOVER
 * The previous revision registered on `conversation.input.model` (replaceRisk
 * `shadows-shipped-ui`) and, together with a profile bundle change, left the
 * composer with no model button at all. The instructions for this revision are
 * explicit: get a working entry point FIRST, do not shadow shipped UI. The
 * seat code is kept below behind REGISTER_SEAT so the takeover is a one-line
 * flip, but it ships OFF.
 *
 * Layout contract: the popover is a flex COLUMN bounded by
 * `max-width: min(420px, 100vw - 32px)` / `max-height: min(360px, 100vh - 96px)`
 * and placed from its measured offsetWidth/offsetHeight (MARGIN 12, clamped
 * into the viewport, re-placed on resize/scroll and on the card's own resize).
 * The two-column body is `min-height: 0` so `overflow-y: auto` on each column
 * actually produces a scrollbar instead of pushing the footer past the border.
 * Default selection is the CURRENT model's provider, else the first provider
 * that actually advertises models — never a provider with an empty list.
 *
 * Keyboard: type to filter, ↑/↓ move the highlight, Enter switches, Esc closes.
 *
 * Styling uses only --dsw-alias-* theme tokens; the <style> tag renders inside
 * the component so unmounting removes it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-model-radar',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;

    /* Both popovers are PORTALLED to document.body.
     *
     * .mr-pop is position:fixed and its coordinates are viewport rects from
     * getBoundingClientRect(). The composer's dock carries backdrop-filter,
     * which — exactly like transform — makes it a containing block for fixed
     * descendants. While the panel rendered inside that dock, "fixed" resolved
     * against the dock rather than the viewport and the menu opened shifted,
     * away from its trigger. document.body has no such property, so the portal
     * restores the coordinate system the placement maths already assumes.
     * (dsh-prompt-forge had the identical defect; it was copied from here.) */

    const NS = 'dsh-model-radar';

    /*
     * ── 交付开关（HANDOFF 优先级①）──────────────────────────────────────────
     * false（本版默认）— 只做旁路入口：模型列表住在 conversation.composer.dock，
     *                    官方模型按钮（shipped-ui / Kb）完整保留、不被遮蔽。
     * true            — 额外注册 conversation.input.model，接管官方席位。
     *
     * 接管前必读（该槽 replaceRisk = 'shadows-shipped-ui'，注册即顶掉官方按钮，
     * 上一轮就是在这里把 composer 的模型按钮整个弄没的）：
     *   0. 退回手段只有一条：把本常量改回 false，然后**整进程重启**。客户端插件
     *      替换已安装的包不会热更，HMR 只对新装 bundle 生效。
     *   1. inject 首参就是 sessionId：`inject: (sessionId) => ({ sessionId })`。
     *      写成 `inject: () => ({ sessionId })` 会拿到 undefined；也不要指望从
     *      standardProps 里拿——binding.props 不携带 session id。
     *   2. effortsOf() 必须兼容 `{ id, name, description }` 对象形状。早期按
     *      `typeof e === 'string'` 过滤会把整排推理等级静默吞掉。
     *   3. 弹层里滚动容器的子项必须 `min-height: 0`（见 .mr-cols），否则 grid
     *      行拒绝收缩，两列永远不出滚动条，footer 被顶出边框。
     */
    const REGISTER_SEAT = false;

    /*
     * Particle motion: on by default, and the user's choice is remembered.
     *
     * It used to be driven by (prefers-reduced-motion:reduce), which reads
     * SPI_GETCLIENTAREAANIMATION — a Windows-wide flag that "Adjust for best
     * performance" clears. On such a machine every user of this panel got a
     * frozen field with no way to say otherwise, and the rung differences the
     * field exists to show were unreachable. A per-plugin switch can be
     * disagreed with; a machine-wide preference cannot.
     *
     * window.localStorage is absent in the verify harness and can throw in a
     * privacy mode, so both reads and writes are guarded and a failure just
     * means "not remembered", never a broken panel.
     */
    const MOTION_KEY = 'dsh-model-radar:motion';

    function readMotion() {
      try {
        const raw = window.localStorage.getItem(MOTION_KEY);
        return raw === null ? true : raw !== 'still';
      } catch { return true; }
    }

    function writeMotion(on) {
      try { window.localStorage.setItem(MOTION_KEY, on ? 'move' : 'still'); }
      catch { /* not remembered; the panel still works */ }
    }

    const CSS = `
/* flex:none is load-bearing. The dock row is display:flex with gap:12px,
   justify-content:center, max-width:100% and NO flex-wrap, and it already
   carries activity / usage / credits / the context meter. Every flex child
   defaults to min-width:auto + flex-shrink:1, so without flex:none this entry
   is the one that gets squeezed to zero width once the row is full — the
   occupant still shows up in the Slot tree as active, but nothing paints. */
/* Two curves, borrowed as design tokens rather than retyped per rule.
   --mr-spring overshoots (1.45 on the control points) so a released control
   settles with a little life; --mr-ease is the monotone one, for anything whose
   motion is carrying information (a panel opening, a bar filling) where an
   overshoot would read as a wrong value that corrected itself.
   Durations are separate: press is fast enough to feel caused by the finger,
   release is slow enough to be seen. */
.mr-root{position:relative;display:inline-flex;flex:none;font-size:13px;
  color:var(--dsw-alias-label-primary);
  --mr-spring:cubic-bezier(.3,1.45,.5,1);
  --mr-ease:cubic-bezier(.16,1,.3,1);
  --mr-press:90ms;
  --mr-release:280ms}

/* Dock pill: the bypass entry point. This row sits on a 22px baseline, not the
   28px of the input bar above it: the shipped ContextMeter next to us is
   padding 1px 8px over a 20px line box, and the workbuddy credits readout is
   2px 6px over 18px — both settle at exactly 22px. An explicit 28px here stood
   6px proud of both neighbours, and that extra height is also what made the
   radius read as wrong (8px looks tighter on a taller box). So: 22px box,
   radius stays --dsw-radius-sm to match the context meter in the same row,
   no border, and the hover/expanded fill is --dsw-alias-interactive-bg-hover.
   The label stays just "模型列表": the shipped trigger elsewhere already names
   the live model and effort. */
.mr-pill{display:inline-flex;align-items:center;gap:4px;box-sizing:border-box;
  height:22px;max-width:320px;
  padding:0 4px 0 8px;background:0 0;border:0;border-radius:var(--dsw-radius-sm);
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}

/* Hero-row variant. The New Session row is NOT the composer dock row and must
   not borrow its metrics: the shipped member of that row is the workspace chip
   at min-height 28px, 13px/20px, font-weight 500, padding 0 8px. Rendering the
   22px pill there would just move the same "does not match its neighbour"
   complaint up one surface. Only geometry and weight change. */
.mr-pill.mr-hero{height:28px;padding:0 8px;font-weight:500;color:var(--dsw-alias-label-primary)}
.mr-pill.mr-hero .txt{font-weight:500}
.mr-pill:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.mr-pill[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.mr-pill:focus-visible{outline:none;box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary)))}
.mr-pill .ico{flex:none;width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.4;
  stroke-linecap:round;opacity:.9}
.mr-pill .txt{flex:none;white-space:nowrap}
.mr-pill .chev{flex:none;width:10px;height:10px;stroke:currentColor;fill:none;stroke-width:2;
  color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary));
  transition:transform var(--mr-release,280ms) var(--mr-spring,ease)}
/* The press state is the cheapest honest feedback a control can give: it
   confirms the pointer landed on THIS control before anything async happens.
   Press is fast (90ms) and the release rides the spring, so a click feels
   answered rather than merely detected. */
.mr-pill{transition:background .18s var(--mr-ease),color .18s var(--mr-ease),
  scale var(--mr-release) var(--mr-spring)}
.mr-pill:active{scale:.96;transition-duration:var(--mr-press)}
.mr-pill[aria-expanded="true"] .chev{transform:rotate(180deg)}

/* Seat trigger (only used when REGISTER_SEAT is flipped on). Same metrics. */
.mr-trigger{display:inline-flex;align-items:center;gap:4px;height:28px;max-width:360px;
  padding:0 4px 0 8px;background:0 0;border:0;border-radius:var(--dsw-radius-sm);
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}
.mr-trigger:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.mr-trigger[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}
.mr-trigger .txt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mr-trigger .chev{flex:none;width:10px;height:10px;stroke:currentColor;fill:none;stroke-width:2;
  color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary));
  transition:transform var(--mr-release,280ms) var(--mr-spring,ease)}
.mr-trigger[aria-expanded="true"] .chev{transform:rotate(180deg)}

/* Popover: flex column bounded by the space above the trigger (inline style).
   Everything here is copied from the shipped model menu so the two surfaces are
   indistinguishable: width max 420 / height max 360, 4px inset padding, no
   border, the .5px hairline + soft shadow come from --dsw-elevation-prominent
   (its stroke colour is pinned to border-l1 exactly as the shipped menu does),
   and the fill/backdrop come from the shared menu-surface tokens. Never
   hardcode a shadow or a colour here — light/dark both have to work. */
/* The curves live here as well as on .mr-root: both floating layers are
   portalled to document.body, so they are NOT descendants of .mr-root and a
   custom property declared there does not reach them. Redeclaring keeps the
   token honest instead of silently falling back to the default in every var(). */
.mr-pop{position:fixed;z-index:1100;display:flex;flex-direction:column;
  box-sizing:border-box;
  --mr-spring:cubic-bezier(.3,1.45,.5,1);
  --mr-ease:cubic-bezier(.16,1,.3,1);
  --mr-press:90ms;
  --mr-release:280ms;
  animation:mr-pop-in 160ms var(--mr-ease);
  transform-origin:bottom center;
  width:420px;min-width:min(240px,calc(100vw - 32px));
  max-width:min(420px,calc(100vw - 32px));max-height:min(360px,calc(100vh - 96px));
  padding:4px;overflow:hidden;border:0;border-radius:var(--dsw-radius-lg);
  background:var(--dsw-specific-menu,var(--dsw-alias-bg-overlay));
  -webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color:var(--dsw-alias-border-l1);
  box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}

.mr-search{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:2px 2px 4px}
.mr-search input{flex:1;min-width:0;background:0 0;color:var(--dsw-alias-label-primary);
  border:0;border-radius:var(--dsw-radius-md);padding:5px 7px;font:inherit;font-size:12px;
  outline:none}
.mr-search input::placeholder{color:var(--dsw-alias-label-caption,var(--dsw-alias-label-secondary))}
.mr-search input:focus-visible{box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary)))}

/* Body: min-height:0 is the whole fix — without it the grid rows refuse to
   shrink, the columns never overflow, and no scrollbar ever appears. */
.mr-cols{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:196px minmax(0,1fr);
  overflow:hidden}
/* A 9px scrollbar is the only cue that these columns continue, and on a short
   window it is easy to miss entirely. The mask fades the last few pixels of
   content into the surface at whichever end still has content, so "there is
   more below" reads without a scroll. mask-image is used rather than an
   overlaying gradient element because it needs no extra DOM and cannot block
   pointer events on the rows underneath.
   The fade is expressed on both ends and the browser simply has nothing to fade
   at the end that is already scrolled to. */
.mr-provs,.mr-models{min-height:0;overflow-y:auto;padding:2px;overscroll-behavior:contain}
/* The fade is applied ONLY to the edges that still have content behind them,
   and only when the column actually overflows. An unconditional mask dims the
   first or last row of a two-item list — it would "hint at more" when there is
   nothing more, which is a small lie the eye pays for on every open. The
   classes are set from measured geometry in RadarPanel's scroll effect. */
.mr-provs.fade-t,.mr-models.fade-t{
  -webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 9px);
  mask-image:linear-gradient(to bottom,transparent 0,#000 9px)}
.mr-provs.fade-b,.mr-models.fade-b{
  -webkit-mask-image:linear-gradient(to top,transparent 0,#000 12px);
  mask-image:linear-gradient(to top,transparent 0,#000 12px)}
.mr-provs.fade-t.fade-b,.mr-models.fade-t.fade-b{
  -webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 9px,#000 calc(100% - 12px),transparent 100%);
  mask-image:linear-gradient(to bottom,transparent 0,#000 9px,#000 calc(100% - 12px),transparent 100%)}
.mr-provs{border-right:1px solid var(--dsw-alias-border-l1)}
.mr-provs::-webkit-scrollbar,.mr-models::-webkit-scrollbar{width:9px}
.mr-provs::-webkit-scrollbar-thumb,.mr-models::-webkit-scrollbar-thumb{
  background:var(--dsw-alias-border-l2);border-radius:9px}
.mr-provs::-webkit-scrollbar-track,.mr-models::-webkit-scrollbar-track{background:transparent}

/* Section labels scroll with their column on purpose: two sticky headers in
   one scroll container pin to the same top:0 and paint over each other, which
   reads as a broken/clipped row. */
/* Section labels use label-SECONDARY, not the caption/tertiary rung. Those are
   #81858c on the menu surface — 3.61:1, under the 4.5:1 floor for text this
   small. label-secondary is #6b7280 (4.70:1) and still reads a full step
   quieter than label-primary, which is what the hierarchy needs. */
.mr-sec{padding:7px 8px 4px;color:var(--dsw-alias-label-secondary);
  font-size:11px;line-height:16px;letter-spacing:.06em;text-transform:uppercase}
/* Second line of the model column header: a quieter hint, not a second title.
   It inherits the section colour deliberately — opacity would stack alpha on
   an already-muted token and drop it back under 4.5:1. */
.mr-sec.sub{padding-top:0;text-transform:none;letter-spacing:0;font-size:11px}
.mr-prov,.mr-model{transition:background .14s var(--mr-ease,ease),color .14s var(--mr-ease,ease);
  display:flex;align-items:center;gap:6px;width:100%;background:none;
  border:1px solid transparent;border-radius:var(--dsw-radius-md);min-height:34px;padding:5px 7px;
  color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.mr-prov{font-size:13px;line-height:20px}
.mr-prov:hover,.mr-prov.on,.mr-model:hover,.mr-model.hl{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}
/* These rows are buttons and were the only interactive elements in the panel
   with NO focus style at all — a keyboard user tabbing through could not see
   where they were. Hover already paints the row, so focus only has to add the
   ring; using the same hover fill as well would make "focused" and "hovered"
   indistinguishable, and on these lists the difference matters (arrow keys move
   a DIFFERENT highlight, .hl, that is not the focus target). */
.mr-prov:focus-visible,.mr-model:focus-visible{outline:none;
  box-shadow:inset 0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4c6ef5))}
.mr-prov.on{border-color:var(--dsw-alias-border-l2)}
.mr-model.cur{border-color:var(--dsw-alias-brand-primary)}
.mr-model.hl{border-color:var(--dsw-alias-border-l2)}
.mr-prov .n,.mr-model .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Model ids are identifiers, so they get the code face — but the shipped menu
   renders model names in the text face, so this stays same-size (13px/18px)
   and un-bolded; the code face alone carries the distinction. */
.mr-model .n{font-family:var(--ds-font-family-code);font-size:13px;font-weight:400;line-height:18px}
.mr-prov .c,.mr-model .b{color:var(--dsw-alias-label-secondary);
  font-size:11.5px;white-space:nowrap}
.mr-prov .c.zero{opacity:.45}

/* Model badge (llm.listModels ships {text, tone}; the shipped selector renders
   it as a Tag). flex:none so it never squeezes the id — the id is what the row
   exists to say — and shrinks with an ellipsis only when the row truly runs out. */
.mr-model .bg{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;
  padding:0 5px;border-radius:var(--dsw-radius-sm,6px);
  font-family:var(--dsw-font-family);font-size:11px;line-height:16px;white-space:nowrap;
  color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-layer-2)}
.mr-model .bg.warning{background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d8862c) 18%, transparent);
  color:var(--dsw-alias-state-warn-primary,#d8862c)}
.mr-model .bg.success{background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#30a46c) 18%, transparent);
  color:var(--dsw-alias-state-success-primary,#30a46c)}
.mr-model .bg.danger{background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#e5484d) 18%, transparent);
  color:var(--dsw-alias-state-error-primary,#e5484d)}
.mr-model .bg.info,.mr-model .bg.solid{background:color-mix(in srgb, var(--dsw-alias-state-business-primary,#4c6ef5) 18%, transparent);
  color:var(--dsw-alias-state-business-primary,#4c6ef5)}

/* Provider load failures. A hole with no explanation is worse than a warning
   row: the host's own selector prints one line per failed group, and so do we.
   Bounded height — a host with every provider down must not push the columns
   out of the popover. */
.mr-fails{flex:none;max-height:72px;overflow-y:auto;overscroll-behavior:contain;
  margin:0 6px 4px;padding:4px 7px;border-radius:var(--dsw-radius-md);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d8862c) 10%, transparent)}
.mr-fail{font-size:11.5px;line-height:17px;color:var(--dsw-alias-state-warn-primary,#d8862c);
  overflow-wrap:anywhere}
.mr-fail + .mr-fail{margin-top:2px}

/* Reasoning ladder: a filled capsule you drag, not a row of pill buttons.
   The accent is deliberately its own colour pair rather than a theme token —
   the ladder is the one control in this popover that should read as "live",
   and the monochrome tokens (label-primary is pure black / pure white) would
   make the fill indistinguishable from a progress bar. Both light and dark
   values are declared so neither theme is an afterthought; the dark pair is
   lifted in luminance so it does not vibrate against #2c2c2e. */
/* Two rows, the way Codex lays this out: the label and the committed rung share
   the top line, and the rail owns a full-width line of its own beneath them.
   The one-row version this replaces (label | rail | rung | switch) gave the
   rail whatever width was left after four things fought over 420px, so the
   ladder — the only control here that is meant to read as "live" — was the
   narrowest element in its own row. On its own line it gets the full 400px,
   which is also what makes a 28px-tall capsule look deliberate rather than
   squeezed.
   Grid rather than two flex rows because the rail must span exactly the same
   width the label row occupies, and grid-area states that once. */
.mr-effort{flex:0 0 auto;display:grid;
  grid-template-columns:auto minmax(0,1fr) auto auto;
  grid-template-areas:'lab . now motion' 'rail rail rail rail';
  align-items:center;column-gap:8px;row-gap:3px;padding:8px 10px 9px;
  border-top:1px solid var(--dsw-alias-border-l1)}
.mr-effort .lab{grid-area:lab;color:var(--dsw-alias-label-secondary);
  font-size:12px;line-height:18px;white-space:nowrap}
/* The motion switch: 18px, glyph-only, meaning carried by title + aria-label.
   Text ("粒子：动") measured 48px and squeezed the rail on the 420px popover;
   the glyph costs one column-gap instead. Dimmed while frozen so the state is
   readable without hovering. */
.mr-motion{grid-area:motion;flex:none;width:18px;height:18px;padding:0;background:0 0;border:0;
  border-radius:var(--dsw-radius-sm,6px);color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:12px;line-height:18px;cursor:pointer;text-align:center}
.mr-motion:hover{color:var(--dsw-alias-label-primary)}
.mr-motion:focus-visible{outline:none;
  box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4c6ef5))}
.mr-motion.still{opacity:.55}

/* 22px rail: the capsule itself is 18px, and the 2px top/bottom slack is pure
   hit area so the drag does not demand pixel accuracy. The 11px side margin is
   the knob's radius — a knob parked at 0% or 100% sits fully inside the box. */
.mr-rail{--mr-a:#5b6cf9;--mr-b:#7c5cf5;--mr-dot:#fff;
  grid-area:rail;
  /* 28px track, 28px knob — Codex's own numbers, and they are coupled: the
     capsule is as tall as the handle that rides it. A 22px knob on a 28px bar
     looks stuck in the groove.
     The 14px side margin IS the knob's radius, exactly as the old 11px was the
     old radius: left:100% puts the knob's CENTRE on the track's right edge,
     so half of it hangs outside the track. The margin reserves that overhang
     inside the popover, which is what keeps a stop at either end from being
     clipped. Change the knob's width and this must change with it. */
  position:relative;height:28px;margin:0 14px;cursor:pointer;
  touch-action:none;-webkit-user-select:none;user-select:none}
@media (prefers-color-scheme:dark){
  .mr-rail{--mr-a:#6c7bff;--mr-b:#9a72ff}
}
.mr-rail:focus-visible{outline:none}
.mr-rail:focus-visible .knob{box-shadow:0 1px 3px rgba(0,0,0,.28),
  0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--mr-a))}

/* The empty half has to stay visible on a dark menu: border-l1 is .06 white,
   which a 18px capsule swallows — border-l2 (.12 / .1) is the same family one
   step up. */
.mr-rail .track{position:absolute;left:0;right:0;top:0;height:28px;
  border-radius:999px;background:var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));
  /* The track is a CHANNEL, not a stripe. Without the inset shadow the fill sits
     on top of a flat bar and the whole control reads as a printed strip; one
     inset highlight above and one inset shade below is what makes it a groove
     that something can sit inside. */
  box-shadow:inset 0 1px 2px rgba(0,0,0,.34),inset 0 -1px 0 rgba(255,255,255,.07)}
/* overflow:hidden is what lets the particles be plain absolutely-positioned
   spans: they clip to the capsule's own rounded edge for free, so a particle
   near the leading end never pokes past the rounded corner. */
.mr-rail .fill{position:absolute;left:0;top:0;height:28px;border-radius:999px;
  overflow:hidden;pointer-events:none;
  background:linear-gradient(90deg,var(--mr-a),var(--mr-b));
  transition:width .18s var(--mr-ease,cubic-bezier(.16,1,.3,1))}
/* While dragging the fill must track the pointer exactly; an easing curve here
   would make the capsule lag the knob and look broken. */
.mr-rail.dragging .fill{transition:none}
/* Particles FLOW ALONG THE FILL, left to right — the same direction the
   capsule grows when the rung rises. They used to rise vertically, which read
   as a sandstorm inside a horizontal gauge: motion perpendicular to the thing
   it is measuring. Two independent keyframe tracks (travel-and-fade, and a
   vertical bob) are combined per particle. EVERY number that matters here is
   per-particle and set inline from the hash: --dur, the delay, --run (how far
   it travels), --bob (how far it wanders off the centreline) and --o-max.
   Nothing is shared, so the field never pulses in unison.
   The first cut of this got three things wrong and looked like static noise:
   1-2px grains at 16px per 2.9s is 5px/s, i.e. 0.08px per frame at 60Hz —
   below the threshold where the eye reads motion at all. Grains are now
   0.8-3.1px travelling 11-26px in 0.6-2.5s (4-40px/s), and the rung shortens
   --dur directly so the harder the model thinks the faster the sand runs. */
/* --glow is per-grain and rises with the rung (0 at the floor). A shadow on a
   handful of sub-4px spans costs nothing measurable, and at 0 the browser drops
   it entirely — so the bottom rung is exactly as cheap as it was before. */
/* Grains are STARS, not marbles.
   The first attempt drew each one as a radial gradient AND put a drop-shadow
   filter on it — two soft falloffs compounded, so at 2-5px every grain became
   an indistinct smudge. Measured on a screenshot, the field's dynamic range
   was fine (P5 46 / P95 246); what was missing was any HARD edge. A glowing
   thing reads as glowing because it has a saturated-to-white core that falls
   off sharply, and the eye needs that core to be a few pixels of real white,
   not the middle of a gradient.
   So: a solid white disc for the core (no gradient at all — the element IS
   white), and every bit of softness moved into box-shadow, where it can be
   stacked in rings. Two shadows: a tight one for the corona, a wide one for
   the bloom. That is the standard way to draw a light point and it holds up
   at 1px.
   --hue is per-grain (near grains warm, far grains cool) so the depth split
   shows in colour as well as size. */
/* A grain is a white pixel with a HALO AROUND IT, and the halo is a separate
   ::before layer rather than a box-shadow.
   Both were rendered side by side at 4x and compared: box-shadow halos cap out
   where the shadow spread ends — the grains came out as half-transparent discs
   with a faint ring, closer to confetti than to light. A radial gradient on an
   inset:-300% pseudo-element can have its own falloff curve over a much larger
   area, which is what makes it read as emission instead of tint.
   The element itself stays a solid white disc (no gradient in its own
   background): that is the hard core, and it is what keeps a 1px grain from
   dissolving into the blur the way the earlier gradient-filled version did. */
.mr-rail .p{position:absolute;border-radius:50%;
  /* A GRADIENT core, not a solid white disc.
     The solid-disc version was chosen to keep 1px grains from dissolving, and
     it does — but at 3-5px it means every grain is a hard-edged circle of
     constant white. Measured at 4x against a dark fill: a 50%-opaque white disc
     over #2a0a5c composites to RGB ~(147,128,163) — a flat grey-violet puck.
     That is paper, not light. Real light has a maximum at the centre and falls
     off continuously; the eye identifies it by the falloff, not the plateau.
     So the element now carries its own two-stop falloff (white core to
     transparent at the rim) and .p::before adds the wide ambient bloom on top.
     Two falloff curves at different radii is what reads as emission. */
  /* Core stays white but SMALL; the falloff leaves white immediately.
     Measured after the first gradient version: median saturation 0.567 while
     the old flat-white-disc build scored 0.719. The reason is that ~40% of each
     grain's area sat at white; here only the inner 22% does, and the rest of the
     falloff is violet-tinted, so the grain adds light without adding whiteness
     over the area that actually covers pixels. */
  background:radial-gradient(circle,
    rgba(255,255,255,1) 0%,rgba(255,250,255,.95) 20%,
    rgba(240,220,255,.62) 40%,rgba(216,180,254,.26) 64%,
    rgba(192,132,252,.08) 84%,transparent 100%);
  transform:translate(-50%,-50%);
  box-shadow:0 0 calc(var(--glow,0px) * .5) rgba(255,255,255,.55);
  animation:mr-drift var(--dur,1.6s) linear infinite,
            mr-sway calc(var(--dur,1.6s) * 1.9) ease-in-out infinite alternate,
            mr-twinkle var(--twk,1.1s) ease-in-out infinite;
  animation-delay:var(--delay,0s), calc(var(--delay,0s) * -0.7), var(--delay,0s);
  will-change:transform,opacity}
.mr-rail .p::before{content:'';position:absolute;inset:-210%;border-radius:50%;
  /* The ambient ring is tinted, not white: a white halo around a white core
     just makes a bigger soft disc. The hue is what says "this has a colour
     temperature", and it is what stops thirty grains from reading as one
     material. */
  background:radial-gradient(circle,
    hsla(var(--hue,280),100%,92%,.22) 0%,
    hsla(var(--hue,280),100%,82%,.42) 16%,
    hsla(var(--hue,280),100%,70%,.18) 34%,
    hsla(var(--hue,280),100%,58%,.05) 52%,
    transparent 72%)}

/* Twinkle runs on its OWN phase per grain. Without it the field drifts as one
   rigid sheet: every grain keeps a constant brightness while sliding, which no
   light source actually does. The keyframes only touch opacity, so it composes
   with drift and sway instead of fighting them for the layer. */
@keyframes mr-twinkle{
  0%,100%{opacity:calc(var(--o-max,.6) * .45)}
  50%{opacity:var(--o-max,.6)}
}

/* Sparks are a STRONGER HALO, not a starburst.
   Three renderings of a lens-flare cross were produced and compared at 4x, and
   all of them failed the same way: the arms are only a few device pixels long
   at this grain size, so they read as insects or as scratches on the glass.
   Glare needs absolute size, and this control has none to spare. The spark is
   therefore expressed the way light reads at 3-4px — a wider, brighter halo,
   which the eye resolves as "hotter" without needing to identify a shape.
   The pulse is opacity-only on the pseudo-element so it composites with the
   grain's own drift/sway/twinkle instead of competing for the transform. */
.mr-rail .p.spark::before{
  inset:-190%;
  background:radial-gradient(circle,
    rgba(255,255,255,.92) 0%,
    hsla(var(--hue,285),100%,96%,.52) 14%,
    hsla(var(--hue,285),100%,82%,.24) 32%,
    hsla(var(--hue,285),100%,66%,.08) 50%,
    transparent 72%);
  animation:mr-pulse-glow calc(var(--dur,1.6s) * 1.15) ease-in-out infinite}
@keyframes mr-pulse-glow{
  0%,100%{opacity:.62}
  50%{opacity:1}
}
/* The travel is in PIXELS, not percentages: a percentage of a 1px particle is
   under 3px, which reads as jitter rather than flow. --run is a per-layer
   constant (26 / 17 / 11) and the endpoint is shifted RIGHT of the origin, so
   every grain leaves toward the fill's leading end and the gradient edge clips
   it instead of it dying in mid-air. */
@keyframes mr-drift{
  0%  {transform:translate(-50%,-50%) scale(.45);opacity:0}
  12% {opacity:var(--o-max,.8)}
  62% {opacity:calc(var(--o-max,.8) * .55)}
  100%{transform:translate(calc(-50% + var(--run,17px)),-50%) scale(1.15);opacity:0}
}
/* --bob is a per-layer half-height: the near band wanders 4px off the
   centreline, the far band 1.5px. Without it every grain tracked the same
   horizontal line and the field read as one sheet sliding right rather than
   sand with depth. */
@keyframes mr-sway{
  from{translate:0 calc(var(--bob,2.5px) * -1)}
  to  {translate:0 var(--bob,2.5px)}
}
/* Freezing the field is the plugin's OWN switch, never a media query.
   (prefers-reduced-motion:reduce) is derived from SPI_GETCLIENTAREAANIMATION,
   which Windows flips globally for reasons that have nothing to do with this
   panel — "adjust for best performance" in the classic performance-options
   dialog sets it. On such a machine the field was frozen forever, and with it
   every rung difference (5->20 particles, 2.9s->2.0s) was invisible. The
   switch keeps the same look when frozen: the dust still gives the capsule its
   texture, it just stops travelling. */
.mr-rail.still .p{animation:none;opacity:var(--o-max,.5)}
/* ══ Energy layer ═════════════════════════════════════════════════════════
   Everything here is inert until the rung passes the middle of the ladder:
   .fill.hot and .ring only exist at heat > 0.35, and their intensities are
   inline custom properties driven by that same heat. The calm end of the bar
   therefore renders exactly the pixels it rendered before this feature — no
   hidden cost, no colour shift, nothing to explain.

   The pieces are deliberately independent elements rather than more keyframes
   on the grains. They are different KINDS of motion: grains flow ALONG the bar,
   rings expand OUTWARD from the knob, the sweep crosses the capsule once per
   cycle. One element cannot carry three such tempos. */

/* Outer bloom: the whole capsule appears lit from inside. A box-shadow rather
   than a filter so it does not create a stacking context (which would trap the
   particles' own shadows inside the fill). */
/* The energy layer proper: at the top of the ladder the capsule stops being a
   blue progress bar and becomes a deep violet plasma. Codex's own stops, taken
   from its ces-energy rule (#3b1178 → #6d28d9 → #9333ea → #c084fc) — the
   point of copying them is that the far end is LIGHTER than the near end, which
   is what makes the fill read as emitting rather than as filling up. A plain
   blue→purple ramp (what the base .fill already is) cannot do that.
   Implemented as ::before rather than another element so the particle field
   stays the only children .fill has: generated content is painted before the
   real children, and every grain is absolutely positioned, so the sand rides
   ON the plasma instead of being buried by it. opacity is bound to --hot, so
   the layer fades in with the ladder and the calm end is untouched. */
/* The plasma REPLACES the base ramp rather than veiling it: an overlay at 95%
   opacity still lets the blue underneath through, which turned the deep end
   into a washed-out lilac instead of Codex's near-black violet. Overriding
   background on the element itself is the only way the far end actually reads
   as #3b1178. */
/* The hot fill is a plasma column, not a progress bar.
   The luminance RANGE is the whole effect: the trailing end runs almost black
   (#16032e) so the leading end (#f5e8ff, near white) has somewhere to be bright
   FROM. The previous ramp went #3b1178 to #c084fc — barely one stop — so every
   pixel sat in the mid-tones and nothing could read as either deep or blazing.
   That is what "not impressive" actually meant: not too few particles, but too
   little contrast for them to stand against. */
/* Every stop stays SATURATED. An earlier version ended at #f8f4ff to make the
   leading end "bright", and sampling the render showed exactly what that costs:
   past 76% of the width the saturation fell to 0.09 and the last centimetre was
   pure white (0.00). A white end does not read as energy, it reads as the bar
   being washed out — there is no colour left to be intense WITH.
   Brightness and saturation are not the same lever. The bar now ends at
   #d8b4fe: light enough to be the brightest thing in the control, still a
   colour. Contrast comes from the trailing #16032e instead. */
.mr-rail .fill.hot{
  /* Measured, not eyeballed. The previous ramp ended at #c084fc and the fill
     sat at V_p50 0.871 with 0% of its pixels below 0.20 — i.e. the bar had no
     dark, so every "energy" layer added on top of it (aurora, grain halos,
     burn glow) was light added to light and read as a milky wash. A light
     source is only visible against what it is NOT. The ramp therefore ends one
     full stop darker (#8b5cf6, V .55) and the first third stays near-black, so
     the same layers now have somewhere to happen. */
  /* Short dark lead-in, then a steep climb. The previous attempt darkened the
     WHOLE ramp to create contrast and the comparison rendered it as "structured
     but dim" — the deep end was right and the bright two thirds had lost the
     intensity they were there for. What "strong" needs is both ends at once,
     which means the transition has to be COMPRESSED into the front third
     instead of spread across the whole bar: near-black at the shoulder, then
     58% of the total luminance range covered by 40% of the width. The lead-in
     is still long enough (0-20%) to read as depth rather than as a smudge. */
  background:linear-gradient(90deg,#070012 0%,#1a0638 12%,#2e0d63 24%,
    #5b21b6 42%,#7c3aed 62%,#a855f7 82%,#c084fc 100%);
  box-shadow:0 0 calc(var(--halo,0px) * .8) rgba(216,180,254,.9),
    0 0 calc(var(--halo,0px) * 2) rgba(168,85,247,.75),
    0 0 calc(var(--halo,0px) * 4.5) rgba(126,34,206,.5),
    0 0 calc(var(--halo,0px) * 8) rgba(88,28,135,.3)}

/* Aurora: soft gas drifting through the capsule.
   A linear gradient is static no matter how wide its range, so the ramp alone
   would still look like a printed label. Five blobs on one very wide element,
   translated across and blurred once — one compositor layer, one paint area.
   A blurred div per blob would be five of each.
   screen blending makes the blobs ADD light to the ramp underneath instead of
   painting over it, which is the difference between "coloured fog" and "the bar
   is lit from inside".
   ::before is available because the violet ramp is now the element's own
   background — it used to be an overlay pseudo-element, which is exactly why
   the deep end washed out to lilac. */
.mr-rail .fill.hot::before{content:'';position:absolute;top:-35%;bottom:-35%;
  left:0;width:200%;pointer-events:none;
  background:
    radial-gradient(circle at 11% 50%,rgba(168,85,247,.85) 0%,transparent 15%),
    radial-gradient(circle at 28% 38%,rgba(232,121,249,.65) 0%,transparent 13%),
    radial-gradient(circle at 45% 62%,rgba(139,92,246,.8) 0%,transparent 16%),
    radial-gradient(circle at 63% 44%,rgba(217,70,239,.6) 0%,transparent 12%),
    radial-gradient(circle at 81% 56%,rgba(192,132,252,.75) 0%,transparent 15%);
  filter:blur(5px);
  mix-blend-mode:screen;
  /* 0.5, not 0.85. At 0.85 the gas lightened the trailing 40% of the bar from
     #16032e to a mid violet, which destroyed the dark end the whole contrast
     argument depends on — measured P5 rose from 46 to 122 and the bar went
     uniformly lavender. The gas should be something you notice in the
     mid-tones, never something that lifts the black. */
  /* Raised from .34 now that the ramp underneath is dark: screen blending
     against near-black shows the gas instead of blowing it out, which is the
     opposite of what .34 did over the old mid-violet base. */
  opacity:calc(var(--hot,0) * .62);
  animation:mr-aurora var(--aurora-dur,11s) linear infinite}
@keyframes mr-aurora{
  0%{transform:translate3d(0,0,0)}
  100%{transform:translate3d(-50%,0,0)}
}

/* The leading edge burns. Anchored to right:0 inside the fill, and the fill's
   width IS the committed rung — so this light sits exactly on the knob without
   a single line of position math, and slides there by itself when the rung
   changes. Breathing keeps it from reading as a static white cap. */
.mr-rail .fill.hot::after{content:'';position:absolute;top:-45%;bottom:-45%;
  right:-10px;width:70px;pointer-events:none;
  /* The hot end glows white at its INNERMOST point only — 0.55 alpha at the
     centre falling off by 30% of the width. The previous 0.95 over a 70px band
     painted a solid white cap across the last 6% of the bar, which is what the
     colour sampling caught at x=0.92 (pure 255,255,255). A light source can
     have a white core; it cannot be a white block. */
  /* Measured: at 0.85 white over a 30% core this lit the last ~60px of the bar
     to a sampled 255,255,255 — saturation 0.00 — which is the exact washout the
     gradient change was meant to fix. The hot end now peaks at 0.55 alpha over
     an 18% core, so it brightens the violet instead of erasing it. */
  background:radial-gradient(ellipse at right center,
    rgba(255,255,255,.72) 0%,rgba(233,213,255,.40) 16%,
    rgba(192,132,252,.20) 38%,transparent 66%);
  opacity:calc(var(--hot,0) * .9);
  animation:mr-breathe 2.4s ease-in-out infinite alternate}
@keyframes mr-breathe{
  0%{transform:scaleX(.92);opacity:calc(var(--hot,0) * .78)}
  100%{transform:scaleX(1.08);opacity:calc(var(--hot,0) * 1)}
}

/* The sweep. A narrow bright band travelling left→right inside the capsule.
   skewX gives it a leading edge; without that it reads as a sliding rectangle
   instead of a wavefront. mix-blend-mode:screen lets it add light to the
   gradient underneath rather than paint over it — the difference between
   "a white bar crossed it" and "the bar lit up". */
/* Two stacked bands, not one: a hot white core and a wide coloured bleed
   behind it. A single gradient reads as a white bar sliding past; the pair
   reads as something burning its way through — the core gives the edge, the
   bleed gives the heat. Both are ::before/::after so the sweep stays one node. */
.mr-rail .fill.hot .sweep{position:absolute;top:-3px;bottom:-3px;left:-30%;width:22%;
  transform:skewX(-18deg);pointer-events:none;mix-blend-mode:screen;
  animation:mr-sweep var(--sweep-dur,1.8s) cubic-bezier(.4,0,.5,1) infinite}
.mr-rail .fill.hot .sweep::before{content:'';position:absolute;inset:0;
  background:linear-gradient(90deg,transparent 0%,rgba(255,255,255,.16) 30%,
    rgba(255,255,255,.45) 50%,rgba(255,255,255,.16) 70%,transparent 100%)}
.mr-rail .fill.hot .sweep::after{content:'';position:absolute;inset:-40% -30%;
  background:radial-gradient(ellipse at center,rgba(190,210,255,.3),transparent 68%);
  filter:blur(2px)}
@keyframes mr-sweep{
  0%{left:-48%;opacity:0}
  10%{opacity:calc(var(--hot,1) * 1.1)}
  70%{opacity:calc(var(--hot,1) * .75)}
  100%{left:106%;opacity:0}
}

/* ── Liquid body ─────────────────────────────────────────────────────────
   Everything above paints SURFACE: a gradient, a sweep crossing it, a bloom at
   its hot end. All of it sits on the capsule like ink on paper, which is why
   adding more of it (denser dust, brighter glow) never made the bar feel
   stronger — more ink is still ink. What was missing is a BODY: something with
   depth that the light is travelling through.
   Three parts, and they only work as a set — any one alone is just another
   decoration:
     .caustic   light bent by moving liquid INSIDE the capsule. It is the only
                layer whose dark and bright patches MOVE INDEPENDENTLY of the
                fill's length, which is what stops the bar reading as a
                gradient with a fixed ramp.
     .meniscus  the bright rim where the liquid meets the empty channel. Hard
                edge, no fade — a liquid level has a boundary, and that boundary
                is the single strongest "this is contained" cue available in a
                28px strip.
     .spill     light ESCAPING the capsule onto the popover behind it. This is
                the part no existing layer did: the bar used to be self-
                contained, so it could never look like it was lighting the room.
   Every one of them is gated on --hot, which is 0 below the middle rung, so the
   calm end of the ladder renders exactly as it did before. */
.mr-rail .fill .caustic{position:absolute;inset:-34% -10%;pointer-events:none;
  mix-blend-mode:screen;opacity:calc(var(--hot,0) * .78);
  /* The tilt is set inline from drag velocity on the parent .fill, so this
     element's own transform must stay free for the easing back to level. */
  transform:rotate(var(--tilt,0deg));
  transition:transform .5s cubic-bezier(.16,1,.3,1)}
.mr-rail.dragging .caustic{transition:none}
/* The blobs live on ::before so their drift animation (translate) cannot fight
   the tilt (rotate) — two transforms on one node means one of them wins, and
   whichever loses stops working while still being in the stylesheet. */
.mr-rail .fill .caustic::before{content:'';position:absolute;inset:-16% -22%;
  filter:blur(3.5px);
  background:
    radial-gradient(ellipse 24% 58% at 16% 32%,rgba(255,255,255,.42),transparent 60%),
    radial-gradient(ellipse 19% 74% at 44% 70%,rgba(216,180,254,.46),transparent 64%),
    radial-gradient(ellipse 29% 46% at 71% 30%,rgba(147,197,253,.34),transparent 62%),
    radial-gradient(ellipse 17% 62% at 90% 68%,rgba(255,255,255,.30),transparent 66%),
    radial-gradient(ellipse 14% 50% at 58% 44%,rgba(244,214,255,.26),transparent 70%);
  animation:mr-caustic-drift var(--caustic-dur,9s) ease-in-out infinite alternate}
/* Two axes moving at different rates: the blobs slide right while breathing up.
   A single-axis drift reads as a scrolling texture; two makes them look like
   they are being pushed around by something. */
@keyframes mr-caustic-drift{
  0%{transform:translate3d(0,0,0) scale(1)}
  50%{transform:translate3d(7%,-4%,0) scale(1.12)}
  100%{transform:translate3d(-9%,5%,0) scale(.94)}}

/* The dark end has to be GUARANTEED, not hoped for.
   Every layer above this point is additive (screen, white radials, grain halos).
   Measured: with all of them at their natural strength the leftmost tenth of
   the capsule still came back at V 0.435 instead of the 0.07 the ramp asks for,
   because additive light cannot be subtracted by being "spread thinner" — enough
   of them overlap and the dark end becomes mid violet. So the depth is enforced
   by a NORMAL-blended veil over the trailing third. It is deliberately opaque
   at the very start (0.94) and gone by 34%, which is exactly the region the
   ramp calls near-black: the two agree instead of fighting, and no future
   effect added in between can undo it. */
.mr-rail .fill .veil{position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(90deg,
    rgba(2,0,8,.96) 0%,rgba(3,0,12,.82) 8%,
    rgba(6,1,20,.44) 16%,rgba(10,3,30,.14) 23%,transparent 30%)}

/* ── Volume ───────────────────────────────────────────────────────────────
   The measurement that reframed this whole pass: a vertical cross-section of
   the fill, sampled every 28px, came back FLAT — at x=280 the ten samples from
   top to bottom were 0.90 0.93 0.94 0.92 0.89 0.89 0.90 0.89 0.94 0.87. Ten
   runs of colour, no structure. That is why grain counts and glow radii never
   produced "strength": the capsule was a flat swatch with things drawn on it,
   and nothing painted on a flat swatch can make it look like it has depth.
   What every convincing 3D object in a 2D strip has is a vertical LIGHTING
   profile: a bright band above the centre where a cylinder catches the key
   light, a fall-off to the top edge, and a darker band along the bottom where
   the surface turns away. Three stops, painted over the whole fill, NORMAL
   blended (this is shading, not emission — screen would only brighten and the
   bottom band has to DARKEN).
   It is cheap and it is static: two gradient layers on one pseudo-element, no
   animation, identical at every rung. */
.mr-rail .fill .volume{position:absolute;inset:0;pointer-events:none;
  /* TINTED highlight, not white.
     The first version used rgba(255,255,255,.30) for the key-light band and it
     measured as a real regression: median saturation fell 0.719 → 0.481 across
     the whole bar, because a white wash over every pixel of the fill is exactly
     a desaturation. The band has to carry the surface's own hue — a highlight
     on violet is a lighter VIOLET, not white — so the highlight is now a pale
     violet with a quarter of the alpha. It still separates the top third (the
     vertical structure measurement is unchanged), it just does it in colour. */
  background:
    linear-gradient(180deg,
      rgba(196,150,255,0) 0%,rgba(196,150,255,.05) 22%,
      rgba(214,178,255,.17) 40%,rgba(200,160,255,.12) 52%,
      rgba(180,140,255,0) 66%),
    linear-gradient(180deg,
      rgba(0,0,0,0) 62%,rgba(12,2,30,.20) 86%,rgba(7,0,18,.36) 100%);
  /* 1, not a --hot product: a cylinder is shaded whether or not it is glowing,
     and gating this on heat would leave the calm rungs as flat as before. */
  opacity:1}

/* The hot end is a NOZZLE, not a gradient stop.
   Everything so far describes what happens inside the fill. But at the top of
   the ladder the strongest read available is that the energy is being EMITTED
   at the far end and the bar is downstream of it — the direction the sweep and
   the grains already travel. A small intense source just outside the trailing
   edge, with light thrown forward INTO the capsule, gives the whole strip a
   cause instead of making it a receptacle. */
/* On the RAIL, not inside .fill. .fill is overflow:hidden (deliberately — that
   is what clips the grains to the capsule's rounded ends), so a source placed
   at the fill's trailing edge gets clipped away to nothing. First attempt did
   exactly that and the measured statistics came back byte-identical to the
   build without it, which is how the mistake was caught. Positioned from
   --edge-x, i.e. the same percentage the knob uses. */
.mr-rail .nozzle{position:absolute;top:-11px;width:30px;height:50px;
  left:var(--edge-x,50%);margin-left:-22px;pointer-events:none;
  background:radial-gradient(ellipse at 78% 50%,
    rgba(255,255,255,.95) 0%,rgba(240,220,255,.72) 12%,
    rgba(216,180,254,.5) 28%,rgba(168,85,247,.28) 48%,transparent 72%);
  filter:blur(1.6px);
  opacity:calc(var(--hot,0) * 1);
  animation:mr-nozzle 1.9s ease-in-out infinite alternate}
@keyframes mr-nozzle{
  0%{transform:scale(.9,.86);opacity:calc(var(--hot,0) * .78)}
  100%{transform:scale(1.06,1.08);opacity:calc(var(--hot,0) * 1)}}

/* Plasma filaments: REMOVED after measurement.
   The idea was right — an elongated streak is a different KIND of mark than a
   round dot, and the eye does read "fast" from a smear. It failed on the actual
   pixels: at 4x the two brightest filaments rendered as two long, parallel,
   near-horizontal white lines spanning most of the capsule, i.e. exactly the
   visual grammar of a ruler or a scanline. Anything longer than ~15% of a 28px
   tall strip reads as a DIVIDER, not as a moving particle, because there is no
   vertical room for the eye to see the taper. Removed rather than shrunk: at
   the lengths where the taper would be visible they no longer read as motion,
   which was the whole point. The direction they were chasing (energy you can see
   travelling) is carried instead by the sweep and the meniscus, which are short
   and local. */

.mr-rail .fill .meniscus{position:absolute;top:-12%;bottom:-12%;right:-2px;width:11px;
  pointer-events:none;mix-blend-mode:screen;
  /* White core, violet tail: the rim is the brightest thing in the capsule
     because it is the only place a liquid surface catches light head-on. */
  background:linear-gradient(90deg,transparent 0%,rgba(233,213,255,.30) 26%,
    rgba(255,255,255,.86) 58%,rgba(216,180,254,.34) 82%,transparent 100%);
  filter:blur(1.4px);
  opacity:calc(var(--hot,0) * .95);
  animation:mr-meniscus-breathe 2.6s ease-in-out infinite alternate}
@keyframes mr-meniscus-breathe{
  0%{transform:translateX(0) scaleY(.92);opacity:calc(var(--hot,0) * .82)}
  100%{transform:translateX(1px) scaleY(1.04);opacity:calc(var(--hot,0) * 1)}}

/* Spill is a child of the RAIL, not of the fill: it has to paint outside the
   capsule's rounded clip, and it is centred on the knob rather than on the
   fill's edge, because the handle is where the energy is being applied. */
.mr-rail .spill{position:absolute;top:50%;left:var(--spill-x,50%);pointer-events:none;
  width:var(--spill-w,150px);height:var(--spill-h,54px);
  transform:translate(-50%,-50%);
  background:radial-gradient(ellipse at center,
    rgba(168,85,247,.55) 0%,rgba(139,92,246,.34) 28%,
    rgba(109,40,217,.16) 54%,transparent 78%);
  filter:blur(10px);
  /* NO mix-blend-mode here, and that is the whole point of this element.
     screen was the obvious choice — every other light layer uses it — but the
     popover is a LIGHT surface, and screen approaches arithmetic identity the
     closer the backdrop gets to white, so the cast it deposits is far too weak
     to see. Measured by A/B against the same frame with .spill hidden, every
     animation paused: screen changed 5738 px with max channel delta 15;
     normal blending changed 6558 px with max delta 35. Same footprint, more
     than twice the intensity — and 15/255 is below the threshold where a
     gradient reads as a gradient at all. Normal blending with a translucent
     violet is what actually puts a cast on a pale surface. */
  opacity:calc(var(--hot,0) * .85);
  animation:mr-spill-breathe 3.4s ease-in-out infinite alternate}
@keyframes mr-spill-breathe{
  0%{opacity:calc(var(--hot,0) * .7);transform:translate(-50%,-50%) scale(.92)}
  100%{opacity:calc(var(--hot,0) * 1);transform:translate(-50%,-50%) scale(1.1)}}

/* Rings. Positioned on the rail (NOT inside .fill) because the fill clips to
   its rounded ends — a ring expanding from the knob would be cut in half the
   moment it crossed the edge, which is the opposite of what an expanding pulse
   should look like. */
.mr-rail .ring{position:absolute;top:14px;width:22px;height:22px;
  margin-left:-11px;margin-top:-11px;border-radius:50%;
  border:2px solid rgba(225,235,255,1);pointer-events:none;
  box-shadow:0 0 6px rgba(200,215,255,.95),0 0 14px rgba(140,165,255,.7),
    inset 0 0 6px rgba(255,255,255,.6);
  animation:mr-pulse var(--ring-dur,1.6s) cubic-bezier(.2,.7,.3,1) infinite;
  animation-delay:var(--ring-delay,0s)}
@keyframes mr-pulse{
  0%{transform:scale(.35);opacity:0}
  15%{opacity:calc(var(--hot,1) * 1);border-width:2.5px}
  60%{opacity:calc(var(--hot,1) * .5)}
  100%{transform:scale(calc(var(--ring-size,20) / 22));opacity:0;border-width:.5px}
}

/* Spark cores: the few grains promoted from dots to burning points. The ring
   around them is what sells "this one is different" — a bigger white dot alone
   just reads as a bigger dot. */
.mr-rail .p.core{background:#fff;
  box-shadow:0 0 calc(var(--glow,3px) * 1.6) rgba(255,255,255,1),
             0 0 calc(var(--glow,3px) * 3.4) rgba(170,190,255,.9),
             0 0 calc(var(--glow,3px) * 1.2) rgba(255,255,255,.9) inset}
/* The ring is GONE. A 1px border on an inset:-140% pseudo-element looked like
   a crisp halo at 4x, but at the size these grains actually render (1-4px) the
   ring survives while the disc inside it does not — every core read as a tiny
   doughnut floating on the bar. Several of them were clearly visible in the
   render. The core is now expressed by brightness alone (the halo's inner
   stops go to full white), which is the only cue that still works at 2px. */
.mr-rail .p.core::before{
  background:radial-gradient(circle,
    #fff 0%,
    rgba(255,255,255,.95) 10%,
    hsla(var(--hue,285),100%,94%,.55) 24%,
    hsla(var(--hue,285),100%,78%,.24) 42%,
    transparent 64%)}

/* Comet tails. --tail is 0 below the halfway mark, so this adds nothing to the
   calm end. Grains travel RIGHT, so the tail is a glow offset to the LEFT of
   the grain — a negative-x box-shadow is the cheapest possible streak (no
   pseudo-element, no extra node) and it inherits the grain's own opacity, so
   a faint grain gets a faint tail for free. */
/* Comet tails live HERE, in the same declaration as the halo, because a second
   .mr-rail .p rule would win on source order and silently replace the halo
   instead of adding to it — which is exactly what happened: the glow measured
   on the render was the OLD three-shadow stack, not the new one. One rule, one
   box-shadow list, no later override.
   --tail is 0 below the halfway mark, so the calm end is untouched. Grains
   travel RIGHT, so the tail is offset to the LEFT; a negative-x box-shadow is
   the cheapest possible streak — no pseudo-element, no extra node — and it
   inherits the grain's own opacity. */
.mr-rail .p{box-shadow:calc(var(--tail,0px) * -1) 0 calc(var(--tail,0px) * 1.8)
      hsla(var(--hue,280),100%,85%,.7),
    0 0 calc(var(--glow,0px) * .35) rgba(255,255,255,.95)}

.mr-rail .knob{position:absolute;top:14px;width:28px;height:28px;
  margin-left:-14px;margin-top:-14px;
  border-radius:50%;background:#fff;pointer-events:none;
  box-shadow:0 1px 5px rgba(0,0,0,.34),0 0 0 .5px rgba(0,0,0,.06);
  /* The knob answers the pointer directly — grabbing it should feel immediate,
     so the scale uses the short press duration while only the shadow eases. */
  transition:box-shadow .16s var(--mr-ease,ease),transform .12s var(--mr-ease,ease)}
/* At high heat the knob itself becomes part of the glow — a bright white ball
   with a coloured corona, so the pulse rings appear to come FROM something
   rather than from empty space. --knob-heat is 0 below the middle rung, which
   leaves the plain white knob untouched at the calm end. */
.mr-rail.hot .knob{background:#fff;
  box-shadow:0 2px 6px rgba(0,0,0,.28),
    0 0 calc(var(--knob-heat,0px) * 1.4) rgba(255,255,255,1),
    0 0 calc(var(--knob-heat,0px) * 3) rgba(150,175,255,.9),
    0 0 calc(var(--knob-heat,0px) * 5.5) rgba(110,135,255,.55)}
.mr-rail:hover .knob{box-shadow:0 2px 6px rgba(0,0,0,.32)}
.mr-rail.dragging .knob{transform:scale(1.06);box-shadow:0 2px 8px rgba(0,0,0,.35)}
.mr-rail.dis{opacity:.55}
.mr-rail.dis,.mr-rail.dis *{cursor:default}

/* Current rung. min-width holds the rail's own width steady as the label
   changes 低 → 极高; without it the whole ladder reflows on every pick. */
.mr-effort .now{grid-area:now;color:var(--mr-now,#5b6cf9);
  font-size:12px;line-height:18px;
  font-weight:600;white-space:nowrap;min-width:2.4em;text-align:right}
@media (prefers-color-scheme:dark){ .mr-effort .now{--mr-now:#8f9cff} }

.mr-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding:5px 8px;border-top:1px solid var(--dsw-alias-border-l1);
  color:var(--dsw-alias-label-secondary);
  font-size:12px;line-height:18px;min-height:26px;white-space:nowrap;overflow:hidden}
.mr-foot>span{overflow:hidden;text-overflow:ellipsis;min-width:0}
.mr-foot>span:last-child{flex:none}
.mr-foot .err{color:var(--dsw-alias-state-error-primary)}
.mr-foot .meta{font-family:var(--ds-font-family-code);font-size:11px}
.mr-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
  min-height:120px;padding:20px 14px;text-align:center;
  color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
/*
 * Credits-expiry badge. It sits between the provider name and the model count
 * and must never push the count out of the 196px column, so it is flex:none,
 * tabular-numeral and one token wide ("1258·3d").
 *
 * It is a filled pill rather than tinted text: the warning token alone measured
 * 2.78:1 at 11.5px on the dark theme (the same trap dsh-better-display avoided
 * with a 16% colour-mix fill), and the figure is the point of the badge — it
 * must be legible, not decorative. Text is the primary label token, so the
 * colour carries meaning on top of a readable number instead of replacing it.
 */
.mr-prov .x{flex:none;display:inline-block;padding:0 5px;border-radius:var(--dsw-radius-sm,6px);
  font-size:12px;line-height:16px;white-space:nowrap;font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-label-primary);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d8862c) 18%, transparent)}
.mr-prov .x.dead{background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#e5484d) 18%, transparent)}
.mr-prov .x.quiet{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}

/* Credits hover card. The badge above is one token wide on purpose, but its
   explanation used to live in a native title tooltip, which cannot be laid out
   at all: the browser wrapped it at its own whim and stacked "300 分将在 3 天内
   陆续过期，最早 11-13 09:02（剩 17 小时）到期 100 分" with the per-account line
   directly under it, so the window total and the first drop read as one run-on
   sentence with no column to compare them in.
   This is a real card instead, and it answers a different question: not "how
   much in total" but "which day does it leave, and how much goes". One block
   per account, one row per instant, time on the left, amount on the right, on
   tabular numerals so the amounts line up in a column the eye can scan.
   pointer-events is auto because the list scrolls when an account has more
   batches than the card can hold; the badge delays its close so the pointer
   can travel here without the card vanishing mid-journey. */
/* Opens with the same monotone curve as the panel: a hover card that bounced
   would read as unsettled for as long as it bounced. */
@keyframes mr-pop-in{from{opacity:0;scale:.97}to{opacity:1;scale:1}}
.mr-cred{position:fixed;z-index:1200;box-sizing:border-box;width:268px;max-width:calc(100vw - 16px);
  --mr-ease:cubic-bezier(.16,1,.3,1);
  animation:mr-card-in 130ms var(--mr-ease);
  transform-origin:bottom center;
  --mr-spring:cubic-bezier(.3,1.45,.5,1);
  --mr-press:90ms;
  --mr-release:280ms;
  display:flex;flex-direction:column;gap:8px;padding:10px 11px;border:0;
  border-radius:var(--dsw-radius-md);pointer-events:auto;
  background:var(--dsw-specific-menu,var(--dsw-alias-bg-overlay));
  -webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color:var(--dsw-alias-border-l1);
  box-shadow:var(--dsw-elevation-prominent);
  color:var(--dsw-alias-label-primary);font-size:12px;line-height:17px}
@keyframes mr-card-in{from{opacity:0;scale:.96}to{opacity:1;scale:1}}
.mr-cred-hd{display:flex;align-items:baseline;justify-content:space-between;gap:10px;
  font-size:11px;line-height:15px;letter-spacing:.04em;
  color:var(--dsw-alias-label-secondary)}
.mr-cred-hd .n{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* The scroll box. It shrinks (flex:0 1 auto) rather than pushing the card past
   the viewport: the card is already clamped by max-height at the anchor, and a
   list that overflowed anyway would hide its own last rows. */
.mr-cred-list{display:flex;flex-direction:column;gap:9px;min-height:0;
  flex:0 1 auto;overflow-y:auto;overscroll-behavior:contain;
  scrollbar-width:thin}
/* One block per account, separated by a hairline: two accounts' figures must
   never read as one account's, which is what the single run-on line did. */
.mr-cred-acct{display:flex;flex-direction:column;gap:3px}
.mr-cred-acct + .mr-cred-acct{padding-top:9px;
  border-top:1px solid var(--dsw-alias-border-l1)}
.mr-cred-acct .n{font-size:11.5px;line-height:15px;font-weight:600;margin-bottom:1px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Time left, amount right. The time is the key, so it stays secondary and
   tabular; the amount is what the eye is looking for, so it is the bold one. */
.mr-cred-row{display:flex;align-items:baseline;gap:10px;justify-content:space-between}
.mr-cred-row .t{min-width:0;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.mr-cred-row .t .r{opacity:.72;margin-left:5px}
.mr-cred-row .a{flex:none;font-weight:600;font-variant-numeric:tabular-nums;
  color:var(--dsw-alias-state-warn-primary,#d8862c)}
.mr-cred-row.over .a{color:var(--dsw-alias-state-error-primary,#e5484d)}
/* Periodic quota refills instead of expiring, so it must not wear the amber
   "about to lose this" colour the dated rows use. Muted, with a hairline above
   it to separate the two kinds of balance at a glance. */
.mr-cred-row.periodic{padding-top:9px;margin-top:2px;
  border-top:1px solid var(--dsw-alias-border-l1)}
.mr-cred-row.periodic .a{color:var(--dsw-alias-label-primary)}
/* The reset instant is the actionable half of this row, so it must never be the
   thing that gets clipped. The name gives way instead: a truncated
   "CodeBuddy个人体验版" is still recognisable, a truncated "12-01 00:0…" is not. */
.mr-cred-row.periodic .t{display:flex;align-items:baseline;gap:0;white-space:nowrap}
.mr-cred-row.periodic .t .nm{min-width:0;overflow:hidden;text-overflow:ellipsis}
.mr-cred-row.periodic .t .r{flex:none;white-space:nowrap;margin-left:5px}
.mr-cred-more,.mr-cred-note{font-size:11px;line-height:15px;
  color:var(--dsw-alias-label-secondary)}
.mr-cred-more{padding-top:1px}
/* Footer slot for the snapshot age + the one button allowed to reach upstream.
   flex:0 1 auto — it takes only what its short label needs so the model meta
   on the left keeps priority, and shrinks (with the ellipsis below) if the row
   runs out of room. */
.mr-foot .x{flex:0 1 auto;display:flex;align-items:center;justify-content:flex-end;gap:6px;min-width:0;overflow:visible}
.mr-foot .x .lab{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-secondary);font-size:12px}
.mr-foot .x .lab.warn{color:var(--dsw-alias-state-warn-primary,#d8862c);font-weight:600}
.mr-refresh{flex:none;background:0 0;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-md);min-height:20px;padding:1px 8px;
  color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:16px;cursor:pointer}
.mr-refresh:hover:not(:disabled){color:var(--dsw-alias-label-primary);
  background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}
.mr-refresh:focus-visible{outline:none;
  box-shadow:0 0 0 var(--dsw-focus-ring-width,2px) var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4c6ef5))}
.mr-refresh:disabled{opacity:.55;cursor:default}
.mr-refresh{transition:background .18s var(--mr-ease),color .18s var(--mr-ease),
  scale var(--mr-release) var(--mr-spring)}
.mr-refresh:active:not(:disabled){scale:.94;transition-duration:var(--mr-press)}
/* While a refresh is in flight the button says so; a slow pulsing opacity makes
   "still working" visible without animating the label itself (which would
   reflow the footer on every cycle). */
/* Named mr-refresh-pulse, NOT mr-breathe. Two @keyframes blocks with the same
   name do not merge — the later one silently replaces the earlier — and this
   one was added AFTER the burn glow's mr-breathe, so it won: the hot end's
   scaleX breathing was dead. Measured before the fix: across 24 consecutive
   frames the ::after transform stayed at exactly 1.0 while only opacity moved,
   i.e. the 0.92→1.08 breath the layer was written for never ran. */
.mr-refresh:disabled{animation:mr-refresh-pulse 1.4s var(--mr-ease) infinite}
@keyframes mr-refresh-pulse{0%,100%{opacity:.55}50%{opacity:.85}}
`;

    /* Host Tag tones we have a palette for. Anything else falls back to the
       neutral chip rather than inventing a colour the theme does not own. */
    const BADGE_TONES = {
      warning: 'warning', success: 'success', danger: 'danger',
      info: 'info', solid: 'info', neutral: '', outline: '', quiet: '',
    };

    const EFFORT_KEYS = {
      minimal: 'effortMinimal', low: 'effortLow', medium: 'effortMedium',
      high: 'effortHigh', xhigh: 'effortXhigh',
    };

    /* Host effort ids are stable (`minimal`…`xhigh`), but the display names
       they arrive with are host-localised and a bare-string ladder carries no
       name at all. Resolve through the plugin locale first, so an English UI
       never falls back to the Chinese table that used to live here. */
    function effortLabel(t, id, hostName) {
      if (typeof id !== 'string' || id === '') return '';
      const key = EFFORT_KEYS[id];
      if (key !== undefined) {
        const text = t(key);
        if (typeof text === 'string' && text !== '' && text !== key) return text;
      }
      if (typeof hostName === 'string' && hostName !== '') return hostName;
      return id;
    }

    /*
     * ── Spring physics for the effort knob ─────────────────────────────────
     *
     * Borrowed from dsh-claude-slider, which drives its thumb by integrating a
     * damped oscillator every frame instead of handing the job to a CSS
     * transition. The reason is not that CSS is slow — it is that a
     * cubic-bezier has NO MEMORY: it restarts from zero velocity, so reversing
     * mid-flight (click a higher rung, then immediately a lower one) always
     * overshoots past the new target before coming back. A spring carries the
     * velocity it already had, so a reversal decelerates through zero and turns
     * around, which is what a physical control does.
     *
     * These two functions are PURE and take dt explicitly, so the motion can be
     * asserted in tests without a clock, a browser, or a single rendered frame.
     * Critical damping (ζ = 1) is used rather than the under-damped variant the
     * plugin uses for its liquid mercury: a knob must not oscillate around its
     * own rest position, it must arrive and stop. The overshoot people read as
     * "silky" comes from the squash below, not from wobbling the position.
     *
     * state = { p, v }; target in the same units as p; rate in 1/s.
     */
    /* 22/s puts the knob inside half a pixel of its stop in ~400ms. 16 measured
       550ms, which reads as lag on a 330px track; much above ~26 the damping is
       so strong that the reversal advantage below stops being visible and it
       is indistinguishable from a plain ease-out. */
    const SPRING_RATE = 22;

    function stepSpring(state, target, dt, rate) {
      const displacement = state.p - target;
      /* Two independent exit criteria: far away, integrate; close and slow,
         snap. Without the snap the knob creeps toward the stop forever and the
         last tenth of a pixel renders as a permanently mid-animation element. */
      if (Math.abs(displacement) < 8e-4 && Math.abs(state.v) < 8e-3) {
        return { p: target, v: 0, settled: true };
      }
      const envelope = Math.exp(-rate * dt);
      const phase = state.v + rate * displacement;
      return {
        p: target + envelope * (displacement + phase * dt),
        v: envelope * (state.v - rate * phase * dt),
        settled: false,
      };
    }

    /*
     * Land squash. A body with weight deforms on impact; the knob's job is the
     * same. This is a decaying sine on SCALE only — never on position, because
     * a position wobble would move the knob off the stop the user picked and
     * make it look like a mis-click.
     *
     * Returns 1 at rest, so callers can multiply unconditionally.
     */
    function squashAt(elapsedSec, amplitude) {
      if (!(elapsedSec >= 0) || amplitude <= 0) return 1;
      const decay = Math.exp(-elapsedSec * 8.5);
      if (decay * amplitude < 0.004) return 1;
      return 1 + Math.sin(elapsedSec * 30) * amplitude * decay;
    }

    /**
     * Reasoning ladder as one continuous rail.
     *
     * The button row it replaces fired a host round trip on every press; a rail
     * must instead follow the pointer without talking to the host, so the knob
     * is drawn from local drag state and only the RELEASE commits. Snapping picks
     * the nearest stop in percentage space, which keeps the rungs evenly spaced
     * whether there are three, four, or five of them.
     *
     * Keys mirror a native slider (arrows step, Home/End jump) and stop
     * propagating: the dock listens on document in the capture phase and drives
     * the model list with the arrow keys, so the rail must claim them while it
     * has focus.
     */
    function EffortBar({ t, list, value, onPick, disabled }) {
      const railRef = React.useRef(null);
      /* Whether a press is in flight has to survive pointermove without a
         render, so it lives in a ref; only the dragged percentage re-renders. */
      const draggingRef = React.useRef(false);
      const [dragPct, setDragPct] = React.useState(null);
      const [motion, setMotion] = React.useState(readMotion);
      /* Physics state lives in refs, not React state: it changes every frame and
         a 60Hz setState would re-render the whole rail (and all 32 grains) 60
         times a second to move one 22px circle. The knob is written directly
         through knobRef; React only owns the CSS-transition fallback path. */
      /* Tilt state. The liquid surface leans against the direction of travel
         while the knob is being dragged and eases back level when it stops —
         the one cue in this control that says the contents have MASS and are
         being sloshed rather than the knob sliding over a printed strip. Kept
         in React state (not a ref) because it is a style value on every frame
         of the drag, and the drag is already re-rendering for dragPct. */
      const [tilt, setTilt] = React.useState(0);
      const tiltTrack = React.useRef({ pct: 0, ts: 0, timer: 0 });
      /* Restored: this declaration was lost during an earlier edit in this pass.
         The frame loop below dereferences it on every tick, so its absence threw
         a bare ReferenceError from inside an effect rather than at parse time —
         found by the suite's "an effect threw on first open" assertion, not by
         any of the eleven pixel checks. */
      const springRef = React.useRef({ p: 0, v: 0, ready: false });
      const knobRef = React.useRef(null);
      const squashRef = React.useRef({ at: -1, amp: 0 });
      const rafRef = React.useRef(0);
      const lastTsRef = React.useRef(0);
      /* Cleared on unmount: the tilt timer outlives a pointerup by 90ms and a
         panel closing inside that window would otherwise call setState on an
         unmounted component. Lives here, AFTER every ref it touches — hoisting
         it above springRef threw a temporal-dead-zone ReferenceError on first
         open, which the effect-throwing assertion caught. */
      React.useEffect(() => () => {
        const tt = tiltTrack.current;
        if (tt && tt.timer) clearTimeout(tt.timer);
      }, []);
      const toggleMotion = () => {
        setMotion((was) => { writeMotion(!was); return !was; });
      };

      const n = list.length;
      const indexOfValue = () => {
        const at = list.findIndex(e => e.id === value);
        return at < 0 ? 0 : at;
      };
      const pctOf = (i) => (n <= 1 ? 100 : (i / (n - 1)) * 100);

      /* While dragging the knob follows the pointer; otherwise it sits on the
         committed rung. Both are percentages of the same track, so the two
         states cannot disagree about where a stop lives. */
      const knobPct = dragPct === null ? pctOf(indexOfValue()) : dragPct;
      const clampPct = (v) => Math.max(0, Math.min(100, v));

      /* Nearest stop, not which side we crossed: the two rules differ at the
         midpoint, and nearest is what the eye expects the knob to settle on. */
      const stopAt = (pct) => {
        if (n <= 1) return 0;
        const raw = Math.round((pct / 100) * (n - 1));
        return Math.max(0, Math.min(n - 1, raw));
      };

      const pctFromEvent = (ev) => {
        const el = railRef.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        const rect = el.getBoundingClientRect();
        if (!rect || !(rect.width > 0)) return null;
        return clampPct(((ev.clientX - rect.left) / rect.width) * 100);
      };

      const commit = (idx) => {
        const eff = list[idx];
        if (!eff || eff.id === value || disabled) return;
        onPick(eff.id);
      };

      const onPointerDown = (ev) => {
        if (disabled) return;
        if (typeof ev.button === 'number' && ev.button > 0) return;
        if (ev.preventDefault) ev.preventDefault();
        draggingRef.current = true;
        const pct = pctFromEvent(ev);
        if (pct !== null) setDragPct(pct);
        /* Pointer capture keeps the drag alive when the cursor leaves the 18px
           track, which it will on the first fast flick. Not every environment
           implements it and the test stub has no DOM at all, so it is optional. */
        const el = ev.currentTarget;
        if (el && typeof el.setPointerCapture === 'function' && typeof ev.pointerId === 'number') {
          try { el.setPointerCapture(ev.pointerId); } catch (e) { /* keep going */ }
        }
      };

      const onPointerMove = (ev) => {
        if (!draggingRef.current) return;
        const pct = pctFromEvent(ev);
        if (pct === null) return;
        setDragPct(pct);
        /* Velocity in %/s, then mapped to a small angle. The clamp is 7deg and
           not 20: at 28px tall, 7deg already moves the leading edge ~1.7px,
           which is the most a surface can lean and still read as a surface
           rather than as the whole bar rotating. */
        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const t = tiltTrack.current;
        if (t.ts > 0) {
          const dt = Math.max(16, now - t.ts) / 1000;
          const v = (pct - t.pct) / dt;
          setTilt(Math.max(-7, Math.min(7, v * 0.42)));
        }
        t.pct = pct;
        t.ts = now;
        /* Coming to rest levels the surface even if the pointer is still down
           and merely hovering — a permanently tilted level would read as a
           bug on a control that is standing still. */
        if (t.timer) clearTimeout(t.timer);
        t.timer = setTimeout(() => { setTilt(0); }, 90);
      };

      const endDrag = (ev) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        const tt = tiltTrack.current;
        if (tt.timer) { clearTimeout(tt.timer); tt.timer = 0; }
        tt.ts = 0;
        setTilt(0);
        const fromEvent = ev ? pctFromEvent(ev) : null;
        const pct = fromEvent === null ? dragPct : fromEvent;
        setDragPct(null);
        if (pct !== null) commit(stopAt(pct));
      };

      /* A cancelled pointer (the system took over) still settles the knob but
         must NOT commit: the user never chose a stop. */
      const onPointerCancel = () => { draggingRef.current = false; setDragPct(null); };

      const onKeyDown = (ev) => {
        if (disabled) return;
        const at = indexOfValue();
        let next = null;
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(n - 1, at + 1);
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(0, at - 1);
        else if (ev.key === 'Home') next = 0;
        else if (ev.key === 'End') next = n - 1;
        if (next === null) return;
        ev.preventDefault();
        ev.stopPropagation();
        commit(next);
      };
      const at = Math.min(indexOfValue(), Math.max(0, n - 1));
      const curLabel = n > 0 ? effortLabel(t, list[at].id, list[at].name) : '';

      /* ── The spring driver ────────────────────────────────────────────────
         Runs only when ALL of these hold, and falls back to the CSS transition
         otherwise. Every condition is a real environment, not a guess:
           motion      the plugin's own switch (NOT prefers-reduced-motion —
                       that reads a Windows-wide flag and would freeze this for
                       users who never asked);
           requestAnimationFrame exists  (absent under node, where the tests
                       render this component);
           knob element mounted, and a value to animate toward.
         When the fallback is taken the knob keeps left:x% and the CSS
         transition on .knob carries it, so the control is never worse than it
         was before this feature existed. */
      const springTarget = clampPct(pctOf(at));
      React.useEffect(() => {
        const knob = knobRef.current;
        const canAnimate = motion && !disabled && knob
          && typeof window !== 'undefined'
          && typeof window.requestAnimationFrame === 'function';
        if (!canAnimate) {
          /* Hand the knob back to CSS: clear any inline transform the spring
             left behind, or the frozen position would win over the new left%. */
          if (knob && knob.style) { knob.style.transform = ''; knob.style.scale = ''; }
          springRef.current = { p: springTarget, v: 0, ready: false };
          return undefined;
        }
        if (!springRef.current.ready) {
          /* First frame after mount or after a fallback: start AT the target
             rather than springing in from zero — the knob was already there. */
          springRef.current = { p: springTarget, v: 0, ready: true };
        }
        let cancelled = false;
        const step = (ts) => {
          if (cancelled) return;
          const last = lastTsRef.current || ts;
          /* Clamp dt: a background tab can hand back a multi-second gap, and
             integrating across it makes the spring jump rather than settle. */
          const dt = Math.min(0.05, Math.max(0.001, (ts - last) / 1000));
          lastTsRef.current = ts;
          const next = stepSpring(springRef.current, springTarget, dt, SPRING_RATE);
          springRef.current = next;

          const el = knobRef.current;
          if (el && el.style) {
            /* Offset from the resting spot, not an absolute position: left:%
               stays authoritative (so the stop is still where CSS says it is)
               and the spring only ever expresses the gap it still has to cover.
               Absolute positioning here would fight the layout on every resize. */
            const dx = next.p - springTarget;
            el.style.transform = dx === 0 ? '' : 'translate3d(' + dx.toFixed(2) + 'px,0,0)';
            /* Squash rides the same frame as the position, so the two can never
               desync: it is a scale about the knob's own centre, and it starts
               when the previous motion ends — i.e. on arrival, which is exactly
               when a body with weight would deform. */
            const sq = squashRef.current;
            if (sq.amp > 0) {
              if (sq.at < 0 && next.settled) { sq.at = ts; }
              if (sq.at >= 0) {
                const s = squashAt((ts - sq.at) / 1000, sq.amp);
                el.style.scale = s === 1 ? '' : s.toFixed(3);
                if (s === 1 && (ts - sq.at) > 900) { sq.at = -1; sq.amp = 0; }
              }
            }
          }

          /* Keep ticking while EITHER the position or the squash still has
             something to do — stopping on settled alone would cut the squash
             off one frame after it starts. */
          const sqActive = squashRef.current.at >= 0;
          if (!next.settled || sqActive) {
            rafRef.current = window.requestAnimationFrame(step);
          } else {
            rafRef.current = 0;
            lastTsRef.current = 0;
            if (el && el.style) { el.style.transform = ''; el.style.scale = ''; }
          }
        };
        rafRef.current = window.requestAnimationFrame(step);
        return () => {
          cancelled = true;
          if (rafRef.current && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(rafRef.current);
          }
          rafRef.current = 0;
          lastTsRef.current = 0;
        };
      }, [springTarget, motion, disabled]);

      /* Land squash is ARMED when the committed rung changes, then consumed by
         the frame loop above (which is the only place that knows when the knob
         actually arrived). Beyond the first render, so a panel opening does not
         make the knob bounce on mount. */
      const squashArmed = React.useRef(false);
      React.useEffect(() => {
        if (!squashArmed.current) { squashArmed.current = true; return; }
        squashRef.current = { at: -1, amp: motion ? 0.12 : 0 };
      }, [value]);

      /* Particle field. Deterministic hash rather than Math.random(): the same
         rung must produce the same constellation on every render, or the dust
         would reshuffle whenever an unrelated prop changed. The rung index
         feeds the count, the brightness and the tempo.

         Three depth bands, not one homogeneous field. A grain's band fixes its
         size, its travel and its sway together, because that is what depth
         looks like: near sand is bigger, faster and wanders further; far sand
         is a faint hairline that barely moves. One band alone reads as a sheet
         sliding up — the earlier version's flaw. */
      /* The rung, and how far up the ladder that is. Declared OUTSIDE the two
         builders below because the energy layer needs the same number the grain
         field uses — computing it twice invites the two halves of one effect to
         disagree, which is the failure this whole change is fixing. */
      const rung = stopAt(clampPct(knobPct));
      /* How far up the ladder we are, 0..1. Everything below scales off this
         ONE number so the layers cannot drift apart: a rung that doubles the
         grain count must also be the rung that brightens them, or the field
         gets busier without getting stronger — which is exactly how it read
         before (more dots, same presence).
         n <= 1 means the host gave us no ladder at all; then heat is 0 and the
         field stays at its calmest setting rather than dividing by zero. */
      const heat = n > 1 ? rung / (n - 1) : 0;

      const dust = (() => {
        /* Grain count climbs steeply — 8 at the floor, 32 at the ceiling. The
           old slope stopped at 26, which on a 5-stop ladder is only +4.5 grains
           per step: visible as a number, invisible as a feeling. */
        /* 52 grains at the ceiling, not 32.
           A starfield needs DENSITY: at 32 grains spread over 364px the mean
           gap is 11px, which the eye reads as "a few objects placed on a bar"
           rather than as a field. The count is now the largest single lever,
           because the other fix (speeding the grains up) makes each one spend
           less time in view, and thin AND fast is empty. */
        /* Count follows AREA, not the rung alone. The earlier version keyed
           only off heat, so going from the middle rung to the top doubled the
           filled length (50% -> 100% of 364px) while the grain count rose just
           1.6x — the field was measurably THINNER at the top rung than at the
           middle one, which is the opposite of what "stronger" means. Filling
           the bar is what has to keep up, so the count scales with the filled
           width and the rung only tints the slope.
           floor 12, ceiling 56 at full width. The area term is capped at 1 so
           a narrow fill cannot ask for more grains than it can hold. */
        /* Proportional, with the rung as a MULTIPLIER inside the share — not an
           additive term beside it. count = K + share*(...) cannot hold density:
           the constant K is spread over a widening fill, so density falls as
           the bar fills even while the count climbs. Measured: 0.220 grains/px
           at rung 1 versus 0.176 at rung 2, i.e. going UP the ladder made the
           field sparser — the exact complaint this pass started from.
           With count = share * (26 + heat*44) the density is (26+heat*44)/364,
           which rises with the rung by construction and cannot regress when
           the fill widens. 26/px-of-track floor, 70 grains at the ceiling
           (~5.5px mean gap on a 364px track). The max() only guarantees a
           non-empty field at the very bottom, where the fill is 0px wide and
           nothing is visible anyway. */
        const fillShare = Math.min(1, Math.max(0.12, clampPct(knobPct) / 100));
        const count = n <= 1 ? 12 : Math.max(4, Math.round(fillShare * (26 + heat * 44)));
        /* Band table: r = radius px, run = travel px (rightward, along the
           fill), bob = half-height px off the centreline, o = peak alpha,
           dur = seconds per traverse. baseDur shrinks with the rung so the
           whole field speeds up together. */
        /* Bands are the calm baseline; heat multiplies three of their four
           numbers. Size and brightness gain the most (+70% / +55% at the top)
           because those are what the eye reads as "強度"; travel gains least
           (+38%) because an 18px capsule cannot hold a much longer stroke
           before grains start leaving one edge as they arrive at the other.
           Only the count is additive — everything else is multiplicative, so
           the bottom rung still looks like the bottom rung. */
        const sizeGain = 1 + heat * 1.15;
        const glowGain = 1 + heat * 0.55;
        const runGain = 1 + heat * 0.38;
        const bobGain = 1 + heat * 0.45;
        /* Depth needs a RATIO, not three increments. The old bands were
           1.9-3.1 / 1.2-2.0 / 0.8-1.4 px — a 4x spread between the biggest and
           smallest grain, and with sizeGain topping out at +70% all three
           collapsed toward "about 2px". At that point nothing is in front of
           anything and the field reads as one flat plane of dots.
           The near band is now 4x the far band before any gain, and sizeGain
           goes to +115%, so the ceiling has ~10px bokeh next to hairline
           dust — the eye gets an actual depth cue instead of a density cue. */
        /* Most grains must be SMALL. The measured render had a 9.9px maximum
           against a 28px capsule — a third of the bar's height in one blob —
           and only 32 grains, so the picture was four soft balls drifting past
           a scattering of dots. Bokeh is only impressive when it is the
           exception; when it is 20% of the field it just looks out of focus.
           Band weights: near 1 in 6, mid 2 in 6, far 3 in 6. Sizes follow, and
           the near band's floor drops from 2.6 to 2.0 so even the softest
           grain still has a readable core.
           Travel is roughly doubled (run up, dur down): 41px over 1.15s was
           36px/s, i.e. eleven seconds to cross the bar — slow enough to read as
           floating dust. Plasma moves. */
        /* Alpha ceilings are deliberately LOW. Opaque is 1, and the per-grain
           opacity is clamped there — so a band whose base alpha is already 0.9
           has nowhere to rise to, and the top two rungs measure identical
           (observed: 0.79 at rung 2 and 0.78 at rung 3). Scaling a population
           that is already saturated does nothing. At 0.68 the near band still
           reaches 0.95 by the ceiling, so the gradient of intensity survives
           all the way up the ladder. */
        const bands = [
          { r: [2.0, 4.6], run: 52, bob: 5.5, o: [0.55, 0.68], dur: [0.42, 0.78] },
          { r: [1.0, 2.0], run: 40, bob: 2.8, o: [0.38, 0.52], dur: [0.55, 0.95] },
          { r: [0.5, 1.1], run: 30, bob: 1.4, o: [0.20, 0.36], dur: [0.70, 1.20] },
        ];
        const out = [];
        for (let i = 0; i < count; i += 1) {
          /* RUNG-FREE hashes. The rung term that used to be here
             (… + rung * 78.233) was the second half of the mid-drag stutter,
             and the worse half. rung = stopAt(knobPct) is QUANTISED, so
             crossing a stop boundary changed every one of these four draws at
             once — which moves x, y, radius, alpha, duration, delay AND the
             spark/core promotions in a single frame. The field did not merely
             hitch, it was re-dealt: same grains, different constellation.
             Nothing about a grain's identity may depend on the rung; the rung
             is only allowed to scale the field (count, gains, thresholds) and
             the promotions are decided against the SAME draw so the grains
             that were already burning keep burning. */
          const h1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
          const h2 = Math.sin((i + 1) * 39.3468) * 24634.6345;
          const h3 = Math.sin((i + 1) * 4.898) * 12345.6789;
          const h4 = Math.sin((i + 1) * 7.3127) * 19876.4321;
          const f1 = h1 - Math.floor(h1);
          const f2 = h2 - Math.floor(h2);
          const f3 = h3 - Math.floor(h3);
          const f4 = h4 - Math.floor(h4);
          /* Weighted pick, not round-robin. Round-robin gave every band exactly
             one third of the field, so a third of the grains were near-field
             bokeh — too many to read as depth. The weighting is 1:2:3
             (near:mid:far), so most grains are small and the few big ones have
             something to be big AGAINST.

             The band index comes from its OWN hash of the grain number, with NO
             rung term. That is load-bearing: when the pick used f4 (which is
             seeded with rung), changing the rung reshuffled which grains were
             near and which were far, so the mean grain size jittered instead of
             rising — measurably 1.96px at rung 0 versus 1.39px at rung 1. The
             sizeGain curve was correct; the population underneath it was not
             stable. Holding the population fixed and scaling it is the whole
             point: a rung must look stronger, never merely different. */
          /* Low-discrepancy sequence, not another hash. The weighted pick needs
             the bands to be spread evenly over the field, and a hash is only
             even in the LIMIT: at four grains it can clump, which showed up as
             the floor rung averaging a LARGER grain than the next rung (2.80px
             vs 2.27px) purely because the first four hashes happened to land in
             the near band. Multiplying i by the golden ratio conjugate gives a
             sequence where every prefix is already well spread, so a 4-grain
             field and a 70-grain field have the same composition and only
             sizeGain separates them. Still no rung term. */
          const bw = ((i * 0.6180339887) % 1) * 6;
          /* Rung-free draw for the SIZE interpolation, also low-discrepancy and
             offset by a different irrational so it does not track the band
             sequence (shared phases would make every large grain also be a near
             grain). Range mapped to 0..1 by the fractional part, which sin()'s
             output needs because it is signed. */
          const hs = (Math.abs(Math.sin((i + 1) * 2.7183) * 31415.9265) % 1);
          const band = bw < 1 ? bands[0] : (bw < 3 ? bands[1] : bands[2]);
          const mix = (range, t) => range[0] + (range[1] - range[0]) * t;
          /* Durations shorten as the rung rises: 1.0x at the bottom, ~0.62x at
             the top, so the top rung runs visibly faster and not merely denser.
             Delays are negative so the field is already mid-flight on mount
             instead of all grains starting together. */
          /* Tempo comes from the grain's OWN hash and NOTHING else.
             It used to be multiplied by (1 - heat*0.45) so the field sped up
             with the rung, and that single term was the 「滑到中间卡一下」
             stutter the user reported. rung = stopAt(knobPct), i.e. it is
             QUANTISED to the stops, so dragging across a midpoint flips it in
             one frame; every grain's animation-duration then changes at once,
             and a running CSS animation RESTARTS when its duration changes.
             Measured on the real component mid-drag: changing --dur moved 17 of
             70 grains BACKWARDS by more than 8px in a single frame (one went
             2.6 -> 37.1), which is precisely a one-frame hitch at the middle of
             the track. Speed is therefore no longer a ladder dimension. The top
             rung still reads faster because it holds more grains, brighter; what
             it must not do is rewind the ones already in flight. */
          const dur = mix(band.dur, f3);
          out.push({
            /* x starts in the left 85% so a grain has the whole capsule still
               ahead of it to cross; y is spread over the full height because
               the motion is horizontal now and nothing has to climb. */
            x: 3 + f1 * 82,
            y: 22 + f2 * 56,
            /* Near-band bokeh is clamped. Unclamped, sizeGain 2.15 pushed the
               top of the near band to 4.6 * 2.15 = 9.9px against a 28px
               capsule — a third of the bar in one soft ball. Three of those
               overlapping is what the isolation pass measured as a milky wash
               across the middle of the fill (saturation fell from 0.72 to
               0.48 at x=0.65 once the grains were hidden). Bokeh has to stay the
               exception: cap the near band at 6px so it reads as depth, not fog. */
            /* Size interpolation uses a RUNg-FREE draw. f2 is seeded with the
               rung, so every rung reshuffled which grains were large — with a
               4-grain floor field that alone flipped the mean size downward
               (measured 1.98px at rung 0 → 1.91px at rung 1 while sizeGain was
               rising). Holding the population fixed and scaling it is the whole
               point of the ladder: a rung must look STRONGER, not merely
               different, so the base draw cannot move. */
            r: Math.min(band === bands[0] ? 6 : 4, mix(band.r, hs) * sizeGain),
            /* Alpha is capped at 1: past that the browser clamps silently and
               the top two rungs would read identical again. */
            /* Scaled to 0.86: at 4x the near band was reaching full white under
               the bloom, and a disc of pure white has no colour to be a LIGHT.
               Overflow is where "bright" lives, not in the core. */
            o: Math.min(1, mix(band.o, f1) * glowGain * 0.86),
            dur: dur.toFixed(2) + 's',
            delay: (-f3 * dur * 1.7).toFixed(2) + 's',
            run: Math.round(band.run * runGain) + 'px',
            bob: (band.bob * bobGain).toFixed(1) + 'px',
            /* Per-grain bloom. A box-shadow on ~30 tiny spans is cheap.
               FLOOR OF 1.1, not 0 — this was wrong from the start and only
               visible at 4x: with glow 0 the grain is a flat grey disc with a
               hard edge, i.e. paper confetti. Measured on the 4x render, the
               low rungs' grains had a 1px alpha step from 0.85 to 0 across the
               silhouette. A light point needs falloff at EVERY rung; the ladder
               then adds to it rather than switching it on. 1.1px is small enough
               that a 2px grain still reads crisp. */
            glow: (1.1 + heat * (2.2 + f4 * 2.8)).toFixed(2),
            /* Each grain twinkles on its own period (0.7-1.9s), so the field
               never pulses in unison — a synchronised field reads as a CSS
               animation, an unsynchronised one as a light source. */
            twk: (0.7 + f2 * 1.2).toFixed(2) + 's',
            /* HOW each grain carries its light. Below the halfway mark a grain
               is a lit dot; above it, a core with a comet tail. Switching the
               SHAPE (not just the size) is what makes the top read as a
               different phenomenon rather than a denser one — the eye resolves
               "more dots" and "burning" as two separate things. */
            tail: heat > 0.5 ? (2 + f1 * 5) * heat : 0,
            /* A few grains are promoted to spark cores: bigger, whiter, with a
               ring. Kept sparse (roughly one in nine) because a field of cores
               is a field of nothing — contrast needs a majority of quiet dots
               underneath it. */
            core: heat > 0.55 && f4 > 0.89 ? (heat - 0.55) / 0.45 : 0,
            /* Hue, not just brightness. Every grain used to be the same white,
               so thirty of them still read as one material. The near band
               burns warm (277->spin toward magenta), the far band stays cold
               violet: that temperature split is the cheapest way to say
               "these are at different distances" without any perspective.
               A hue-rotate'd white dot looks like a tinted dot; keeping the
               core white and colouring only the bloom is what makes it read
               as a light source. */
            hue: band === bands[0] ? 285 : (band === bands[1] ? 275 : 260),
            /* Promoted sparks get a bigger, whiter, faster presence. They are
               the exclamation marks of the field — roughly one in nine, so
               most grains stay quiet and the bright ones have contrast to
               stand against. */
            spark: heat > 0.45 && f4 > 0.82 ? (heat - 0.45) / 0.55 : 0,
          });
        }
        return out;
      })();

      /* ── Energy layer ──────────────────────────────────────────────────────
         Everything below is 0 at the floor, so the calm end of the ladder keeps
         the exact look it had. They are separate DOM nodes rather than more
         keyframes on the grains because they are different KINDS of motion:
         grains flow along the bar, waves expand outward from the knob, and the
         sweep travels the length of the fill. Mixing them into one element
         would force one duration on all three.

         heat drives every one of them from the single number computed above —
         the field cannot get denser while the glow stays calm. */
      const energy = (() => {
        const hot = heat <= 0.35 ? 0 : (heat - 0.35) / 0.65; // 0 until mid-ladder
        return {
          hot,
          /* Rings expand from the knob and fade. Size and opacity both scale
             with heat; the count is fixed at 2 because overlapping rings read
             as a strobe rather than as power. */
          rings: hot <= 0 ? 0 : 2,
          ringSize: (10 + hot * 26).toFixed(0),
          ringDur: (1.9 - hot * 0.85).toFixed(2),
          /* The sweep is a single band of light crossing the capsule. Its alpha
             is what sells "energised" — a fast, dim sweep reads as a glitch. */
          sweep: hot,
          /* Outer bloom on the whole rail. Kept well under the ring intensity so
             it reads as the bar being lit from within, not as a halo. */
          halo: (hot * hot * 14).toFixed(1),
          /* Aurora drift speeds up with the rung: 13s at the threshold down to
             5.5s at the ceiling. Slow enough at the bottom that the gas looks
             like it has weight; fast enough at the top that it churns. */
          auroraDur: (13 - hot * 7.5).toFixed(1) + 's',
          /* The caustic network churns faster as the bar heats up for the same
             reason the aurora does: slow gas reads as inertia, which is wrong
             at the top of a ladder that is supposed to feel like it is being
             pushed. 9s at the threshold down to 4s at the ceiling. */
          causticDur: (9 - hot * 5).toFixed(1) + 's',
          /* Spill grows with the rung: 130px at the threshold, 210px at the
             ceiling, and it is taller than the capsule on purpose — light that
             stops at the container's own height still reads as part of the
             container. */
          spillW: Math.round(130 + hot * 80),
          spillH: Math.round(46 + hot * 26),
        };
      })();

      return h('div', { className: 'mr-effort' },
        h('span', { className: 'lab' }, t('effort')),
        h('div', {
          ref: railRef,
          className: 'mr-rail' + (disabled ? ' dis' : '') + (dragPct === null ? '' : ' dragging')
            + (motion ? '' : ' still') + (energy.hot > 0 ? ' hot' : '')
            /* .spring disables the CSS transition on left. Both cannot own the
               knob's horizontal position: the spring writes a transform offset
               measured from the NEW stop, so a simultaneous left transition
               would animate the stop itself and the two would fight. */
            + (motion && !disabled ? ' spring' : ''),
          style: { '--knob-heat': (energy.hot * 9).toFixed(1) + 'px' },
          role: 'slider',
          tabIndex: disabled ? -1 : 0,
          'aria-label': t('effort'),
          'aria-valuemin': 0,
          'aria-valuemax': Math.max(0, n - 1),
          'aria-valuenow': indexOfValue(),
          'aria-valuetext': curLabel,
          'aria-disabled': disabled ? 'true' : undefined,
          onPointerDown,
          onPointerMove,
          onPointerUp: endDrag,
          onPointerCancel,
          onKeyDown,
        },
          h('div', { className: 'track' }),
          h('div', { className: 'fill' + (energy.hot > 0 ? ' hot' : ''),
              style: { width: clampPct(knobPct) + '%', '--halo': energy.halo,
                '--hot': energy.hot.toFixed(2),
                /* The tilt rides on the fill, not the caustic, so the level
                   angle and the liquid body always agree — two elements each
                   animating their own transform would drift apart on any frame
                   where one of them restarts. The caustic reads --tilt and
                   rotates by it. */
                '--tilt': tilt.toFixed(2) + 'deg',
                '--caustic-dur': energy.causticDur } },
            /* Shading first: everything else is light ON the body, this IS the
               body's own volume. */
            h('span', { className: 'volume' }),
            /* Light travelling THROUGH the liquid. First child so every grain,
               the meniscus and the sweep all paint on top of it — a caustic
               network is what you see behind what is floating in the water. */
            energy.hot > 0 ? h('span', { className: 'caustic' }) : null,
            /* The liquid level. Sits at the leading edge of the fill, which is
               where the surface would be if the capsule were a tube. */
            energy.hot > 0 ? h('span', { className: 'meniscus' }) : null,
            /* Particles ride inside the fill and are clipped by its own rounded
               edge, so they need no per-particle bounds math. Count and alpha
               rise with the rung: the ladder should look busier the harder the
               model is asked to think. */
            dust.map((pt, i) => h('span', {
              key: 'p' + i,
              className: 'p' + (pt.spark > 0 ? ' spark' : '') + (pt.core > 0 ? ' core' : ''),
              style: { left: pt.x + '%', top: pt.y + '%', width: pt.r + 'px',
                height: pt.r + 'px', opacity: pt.o,
                '--dur': pt.dur, '--delay': pt.delay, '--o-max': pt.o,
                '--run': pt.run, '--bob': pt.bob, '--glow': pt.glow,
                '--hue': pt.hue, '--twk': pt.twk,
                '--tail': pt.tail.toFixed(1) + 'px', '--core': pt.core.toFixed(2) },
            })),
            /* The sweep travels the length of the capsule. Kept as its own
               element inside .fill so the rounded clip trims it for free and it
               cannot bleed past the leading edge. */
            energy.hot > 0
              ? h('span', { className: 'sweep', style: {
                '--hot': energy.hot.toFixed(2),
                '--sweep-dur': (2.4 - energy.hot * 1.0).toFixed(2) + 's',
              } })
              : null,
            /* LAST child, deliberately: this is the only normal-blended layer
               in the fill, so it has to paint after every additive one or the
               trailing third gets lifted again. */
            energy.hot > 0 ? h('span', { className: 'veil' }) : null,
          ),
          /* Rings expand from the knob, so they live on the rail (outside the
             fill's overflow:hidden) and are centred on the knob's own position. */
          energy.rings > 0
            ? Array.from({ length: energy.rings }, (_, k) => h('span', {
              key: 'r' + k, className: 'ring',
              style: {
                left: clampPct(knobPct) + '%',
                '--ring-size': energy.ringSize + 'px',
                '--ring-dur': energy.ringDur + 's',
                '--ring-delay': (k * parseFloat(energy.ringDur) / energy.rings).toFixed(2) + 's',
                '--hot': energy.hot.toFixed(2),
              },
            }))
            : null,
          /* The source at the trailing edge. On the rail for the same reason
             the spill is: it has to be drawable outside the capsule. */
          /* --hot is REQUIRED here, not decorative. .nozzle is a child of
             .mr-rail, and the --hot custom property is set inline on the .fill
             child — custom properties inherit DOWN the tree, so a sibling of
             .fill does not see it. Without this the declaration falls back to
             var(--hot, 0) and the whole layer renders at opacity 0: present in
             the DOM, in the accessibility tree, costing a paint, and invisible.
             Measured before the fix: computed --hot "(empty->fallback 0)",
             computed opacity "0", while .spill and .ring two lines below — the
             same kind of rail-level child — read 1.00 and painted normally. */
          energy.hot > 0
            ? h('span', { className: 'nozzle', style: {
              '--edge-x': clampPct(knobPct) + '%',
              '--hot': energy.hot.toFixed(2),
            } })
            : null,
          /* Light escaping the capsule onto the popover. On the rail so it is
             not clipped by the fill, and NOT inside the energy layer's ring
             block because it is a different thing: rings expand and vanish,
             this one just sits there breathing. */
          energy.hot > 0
            ? h('span', { className: 'spill', style: {
              '--spill-x': clampPct(knobPct) + '%',
              '--spill-w': energy.spillW + 'px',
              '--spill-h': energy.spillH + 'px',
              '--hot': energy.hot.toFixed(2),
            } })
            : null,
          /* ref: the spring writes transform/scale straight onto this node.
             Both are additive to left:% (which still owns the stop), so the
             knob can never end up parked somewhere the ladder does not have a
             rung for. */
          h('div', { ref: knobRef, className: 'knob', style: { left: clampPct(knobPct) + '%' } }),
        ),
        /* The current rung, printed once on the right. While dragging it
           previews the stop the knob would settle on, so the number under the
           pointer and the word beside it never disagree. */
        h('span', { className: 'now' }, n > 0
          ? effortLabel(t, list[Math.min(stopAt(clampPct(knobPct)), n - 1)].id,
            list[Math.min(stopAt(clampPct(knobPct)), n - 1)].name)
          : ''),
        /* The switch that replaced the media query. It sits on the rail row
           because that is the only thing it affects, and it says what it is
           doing in its title (the visible label is a single glyph). */
        h('button', {
          type: 'button',
          className: 'mr-motion' + (motion ? '' : ' still'),
          title: motion ? t('motionOn') : t('motionOff'),
          'aria-label': motion ? t('motionOn') : t('motionOff'),
          'aria-pressed': motion ? 'true' : 'false',
          onClick: toggleMotion,
        }, motion ? '✳' : '·'),
      );
    }


    function fmtCtx(n) {
      if (typeof n !== 'number' || !(n > 0)) return '';
      /* Round at the unit boundary instead of truncating: 999_999 used to
         print "1000k" and 1_048_576 printed "1.048576M". One decimal is
         plenty for a context window. */
      const k = Math.round(n / 1000);
      if (k < 1000) return k + 'k';
      const m = n / 1000000;
      const rounded = m >= 10 ? Math.round(m) : Math.round(m * 10) / 10;
      return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + 'M';
    }

    async function api(command, payload) {
      const res = await fetch('/radar/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command, ...payload }),
      });
      const body = await res.json().catch(() => ({ ok: false, error: 'bad response' }));
      if (!body.ok) throw new Error(body.error || command + ' failed');
      return body;
    }

    /*
     * Same route, but an ok:false answer comes back as data instead of an
     * exception. The credits commands carry a user-facing recovery hint (the
     * exact node command to run by hand) on their failure body, and throwing
     * that away would leave the button with nothing to show.
     */
    async function apiSoft(command, payload) {
      try {
        const res = await fetch('/radar/api', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command, ...payload }),
        });
        return await res.json().catch(() => ({ ok: false, error: 'bad response' }));
      } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
      }
    }

    /*
     * DSH's shared per-session model directory (ctx.modelDirectories) is the
     * ONE state both shipped selectors render from: it subscribes to catalog
     * and selection-projection updates and serialises selections behind a
     * generation guard. Prefer it whenever the host offers it; older hosts (or
     * scopes without a binding) fall back to the /radar/api catalog below.
     */
    /* The shared directory is enabled again. The first attempt unmounted the
       radar slot in the real host after a wheel scroll; local React 19 / jsdom
       never reproduced it. This version pins the directory instance, subscribes
       with a plain effect instead of useSyncExternalStore, degrades to
       /radar/api on any bad snapshot, and is wrapped in RadarBoundary so an
       error can never take the pill off screen again. */
    const USE_SHARED_DIRECTORY = true;

    function directoryFrom(hostCtx, sessionId) {
      if (!USE_SHARED_DIRECTORY) return null;
      if (!hostCtx || !sessionId) return null;
      try {
        const service = typeof hostCtx.get === 'function' ? hostCtx.get('modelDirectories') : hostCtx.modelDirectories;
        if (!service || typeof service.directoryFor !== 'function') return null;
        return service.directoryFor(sessionId) || null;
      } catch {
        return null;
      }
    }

    /*
     * One pinned directory per (hostCtx, sessionId). Resolving through the
     * resolver on every render meant a cache miss produced a fresh object on
     * every render; the load effect keyed on that identity then re-ran after
     * each render (load -> store.set -> render -> new identity -> load ...),
     * which ends in React unmounting the slot. Pinning makes the identity
     * stable for the life of the session; null (service absent / session not
     * bound yet) is retried lazily on later renders.
     */
    function useOfficialDirectory(hostCtx, sessionId) {
      const pin = React.useRef({ ctx: null, key: null, dir: null });
      const key = sessionId || '';
      if (pin.current.ctx !== hostCtx || pin.current.key !== key || pin.current.dir === null) {
        pin.current = { ctx: hostCtx, key, dir: directoryFrom(hostCtx, sessionId) };
      }
      const dir = pin.current.dir;
      const [entry, setEntry] = React.useState(null);
      React.useEffect(() => {
        if (!dir || !dir.store || typeof dir.store.subscribe !== 'function') { setEntry(null); return undefined; }
        let alive = true;
        const read = () => {
          if (!alive) return;
          try {
            const next = { dir, value: dir.store.getSnapshot() };
            setEntry(prev => (prev && prev.dir === dir && prev.value === next.value ? prev : next));
          } catch { /* a broken store must not take the slot down */ }
        };
        read();
        let off;
        try { off = dir.store.subscribe(read); } catch { off = undefined; }
        return () => {
          alive = false;
          try { if (typeof off === 'function') off(); } catch { /* already detached */ }
        };
      }, [dir]);
      const state = entry && entry.dir === dir ? entry.value : null;
      return { dir, state: state || null };
    }

    /*
     * Official catalog text is a LocalizedText: a plain string OR a map like
     * { en, zh }. The host's /radar/api catalog already flattens badges to
     * literal strings, but the shared ModelDirectory carries the raw models —
     * and React refuses an object as a child (error #31, keys {en, zh}).
     * Resolve through the host's locale service when present; otherwise pick
     * the document language, then Chinese, then English.
     */
    function localizerOf(hostCtx) {
      try {
        const locale = hostCtx && (typeof hostCtx.get === 'function' ? hostCtx.get('locale') : hostCtx.locale);
        if (locale && typeof locale.resolveText === 'function') {
          return (text) => {
            if (typeof text === 'string') return text;
            try { return String(locale.resolveText(text) || ''); } catch { return ''; }
          };
        }
      } catch { /* fall through to the local picker */ }
      return (text) => {
        if (typeof text === 'string') return text;
        if (!text || typeof text !== 'object') return '';
        const lang = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang)
          ? String(document.documentElement.lang).toLowerCase().split('-')[0] : 'zh';
        for (const key of [lang, 'zh', 'en']) {
          if (typeof text[key] === 'string') return text[key];
        }
        for (const value of Object.values(text)) { if (typeof value === 'string') return value; }
        return '';
      };
    }

    function plainText(value, resolve) {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object') return resolve(value) || '';
      return '';
    }

    /*
     * Overlay the official directory (membership, order, current/pending
     * selection, failures) on top of the radar's own catalog (context window,
     * input modalities, recent routes). The official snapshot wins wherever
     * both carry a field; the host-only fields fill the gaps. Every text field
     * is flattened to a string before it can reach React (badge.text is a
     * LocalizedText in the raw catalog).
     */
    function mergeDirectory(official, host, resolveText) {
      if (!official) return host;
      const resolve = typeof resolveText === 'function' ? resolveText : (v => (typeof v === 'string' ? v : ''));
      const extras = new Map();
      if (host && Array.isArray(host.providers)) {
        for (const p of host.providers) {
          for (const m of (p.models || [])) extras.set(p.provider + '/' + m.id, m);
        }
      }
      const groups = Array.isArray(official.groups) ? official.groups : [];
      const providers = groups.map(g => ({
        provider: g.id,
        name: plainText(g.name, resolve) || g.id,
        models: (g.models || []).map(m => {
          const extra = extras.get(g.id + '/' + m.id) || {};
          const out = { ...extra, ...m, id: m.id, name: plainText(m.name, resolve) || extra.name || m.id };
          if (m.description !== undefined) out.description = plainText(m.description, resolve);
          if (m.badge && typeof m.badge === 'object') {
            const text = plainText(m.badge.text, resolve);
            if (text !== '') out.badge = { ...m.badge, text };
            else if (extra.badge) out.badge = extra.badge;
            else delete out.badge;
          }
          return out;
        }),
      }));
      const globalWarnings = host && Array.isArray(host.failures)
        ? host.failures.filter(f => f && typeof f.id === 'string' && f.id.charAt(0) === '*')
        : [];
      const failures = (Array.isArray(official.failures) ? official.failures : []).map(f => ({
        ...f,
        name: plainText(f && f.name, resolve),
        message: plainText(f && f.message, resolve),
      }));
      return {
        ...(host || {}),
        providers,
        failures: [...failures, ...globalWarnings],
        recent: host && Array.isArray(host.recent) ? host.recent : [],
        current: official.pending || official.current || null,
        error: typeof official.error === 'string' ? official.error : (official.error ? plainText(official.error, resolve) : null),
      };
    }

    function remoteErrorText(result) {
      const error = result && result.error;
      if (!error) return 'select failed';
      if (typeof error === 'string') return error;
      return error.code ? error.code + ': ' + (error.message || '') : String(error.message || error);
    }

    function modelReasoningOf(data, cur) {
      if (!data || !cur || !Array.isArray(data.providers)) return null;
      const group = data.providers.find(p => p.provider === cur.provider);
      const model = group && Array.isArray(group.models) ? group.models.find(m => m.id === cur.model) : null;
      return model && model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning : null;
    }

    function useRadar(sessionId) {
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const generation = React.useRef(0);
      const sid = sessionId || '';
      const load = React.useCallback(async () => {
        const mine = ++generation.current;
        try {
          const body = await api('catalog', { sessionId: sid });
          /* Latest request wins: a slower earlier response must not overwrite it. */
          if (mine !== generation.current) return;
          setData({ ...body, __sid: sid });
          setError('');
        } catch (e) {
          if (mine === generation.current) setError(String(e && e.message ? e.message : e));
        }
      }, [sid]);
      /* The payload is tagged with its session so a closed-panel session switch
         never shows the previous session's recent list or fallback selection. */
      const visible = data && data.__sid === sid ? data : null;
      return { data: visible, setData, error, setError, load };
    }

    /*
     * ── credits-expiry readout ───────────────────────────────────────────
     *
     * Sourced from a local snapshot file the host reads, never from the
     * upstream billing APIs. Those APIs are already polled every 60s by the
     * WorkBuddy and TRAE cards, and two WorkBuddy accounts on this machine are
     * flagged upstream as account-restricted for unusual traffic; a third
     * per-account consumer inside a model picker would be exactly the wrong
     * kind of pressure. So opening the radar costs one local file read, and the
     * only thing that reaches upstream is the explicit refresh button.
     */
    const DAY_MS = 86400000;

    /*
     * How far ahead the panel speaks. The report script defaults to the same
     * number; the clamp exists because the snapshot on disk may still be a
     * 15-day file written before that default changed, and a figure the panel
     * is not supposed to talk about must not leak into the badge.
     */
    const DISPLAY_WINDOW_DAYS = 2;

    /** Compact credit figure: whole numbers above 100, one decimal below. */
    function creditNum(value) {
      const n = Number(value);
      if (!Number.isFinite(n)) return '';
      return String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
    }

    function shortTime(ms) {
      const d = new Date(ms);
      const p = (v) => String(v).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    /*
     * Whole days until an expiry, rounded DOWN.
     *
     * Rounding up was a lie in the direction that hurts: 30.7h left rendered as
     * "2d". A warning that overstates the remaining time is the one error an
     * expiry warning must not make, so the figure now under-reports and the
     * tooltip carries the hours. The +60s epsilon absorbs the milliseconds
     * between seeding a value and rendering it, which would otherwise turn an
     * exact "3 days from now" into floor(2.9999) = 2.
     */
    function daysUntil(ms, now) {
      const diff = ms - now;
      if (!Number.isFinite(diff)) return '';
      return String(Math.max(0, Math.floor((diff + 60000) / DAY_MS)));
    }

    /*
     * The badge's time token: "2d" while days remain, "16h" once the nearest
     * drop is inside the last day.
     *
     * Floor-to-days is right for a countdown but wrong for the final day: a
     * drop 16 hours away floored to "0d", which reads as "already gone" — the
     * opposite of what a warning must say. Hours are floored for the same
     * reason days are: never claim more time than is left.
     */
    function untilToken(ms, now) {
      const diff = ms - now;
      if (!Number.isFinite(diff)) return '';
      if (diff + 60000 < DAY_MS) {
        return Math.max(0, Math.floor((diff + 60000) / 3600000)) + 'h';
      }
      return daysUntil(ms, now) + 'd';
    }

    /** Same instant as daysUntil, but spelled out: "1 天 4 小时", "6 小时". */
    function humanUntil(ms, now) {
      const diff = ms - now;
      if (!Number.isFinite(diff)) return '';
      if (diff <= 0) return '已过期';
      const days = Math.floor((diff + 60000) / DAY_MS);
      const hours = Math.floor((diff + 60000 - days * DAY_MS) / 3600000);
      if (days === 0) return Math.max(1, hours) + ' 小时';
      return hours === 0 ? days + ' 天' : days + ' 天 ' + hours + ' 小时';
    }

    /*
     * Sum the packages expiring inside the display window.
     *
     * Returns null when the detail is incomplete, because a partial total is
     * worse than none: the caller keeps using the stored figure in that case
     * rather than presenting a number that silently drops accounts. An entry
     * with no accounts at all is "known to be empty", not "unknown".
     */
    function expiringWithin(scope, now, windowDays) {
      if (!scope || typeof scope !== 'object') return null;
      const rows = Array.isArray(scope.accounts) ? scope.accounts
        : Array.isArray(scope.packages) ? [scope] : null;
      if (rows === null) return null;
      if (rows.length === 0) return { soon: 0, nearest: null };
      const cut = now + windowDays * DAY_MS;
      let soon = 0;
      let nearest = null;
      /* Did ANY row give us a number to stand on? A provider whose every row is
         detail-less has nothing to add up, and the caller must keep using the
         stored pair rather than report a confident zero. */
      let answered = false;
      /* Set when ANY row had to fall back to its stored expiringSoon. That
         number was summed by whatever window the SCRIPT used, so it cannot be
         captioned with this panel's window — see creditsView's title. */
      let fromStored = false;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const batches = expiringBatches(row, now, windowDays);
        if (batches === null) {
          /* No package detail for THIS account. Falling back per account rather
             than per provider is the whole point: the real WorkBuddy snapshot
             holds one account with three dated batches and one with an empty
             packages[], and a provider-wide fallback let the empty one veto the
             enumeration — the badge then quoted the stored 3-day total (300)
             while the card listed the 2-day batches (200), so the two halves of
             the same popover disagreed about the same balance. A row that knows
             its own total still contributes it; a row that knows nothing (no
             stored figure either) contributes nothing. */
          const stored = Number(row.expiringSoon) || 0;
          if (stored > 0) {
            soon += stored;
            answered = true;
            fromStored = true;
            const near = Number(row.nearestExpiryMs);
            if (Number.isFinite(near) && near > now && near <= cut
              && (nearest === null || near < nearest)) nearest = near;
          }
          continue;
        }
        /* Detail present is an answer even when the window is empty: it means
           "nothing drops here", which is a fact and not a missing number. */
        answered = true;
        for (const b of batches) {
          soon += b.amount;
          if (nearest === null || b.atMs < nearest) nearest = b.atMs;
        }
      }
      /* The extra key appears only when it is true: every existing caller and
         assertion reads {soon, nearest}, and a snapshot with full detail must
         keep answering in exactly that shape. */
      return answered ? { soon, nearest, ...(fromStored ? { fromStored: true } : {}) } : null;
    }

    /*
     * How much actually expires AT one instant.
     *
     * expiringSoon is the sum over the whole window (16 packages for trae),
     * while nearestExpiryMs is only the earliest one of them. Pairing the two
     * in one sentence claims the entire window total drops at the first
     * timestamp — for trae that read "1904 分将在 11-11 23:37 过期" when only
     * 404 did, and 1400 more were still weeks of runway. Sum the packages that
     * share that exact instant instead, and return null when the snapshot
     * carries no package detail so the caller can fall back to a statement
     * that does not make the false claim.
     */
    function expiringAtInstant(scope, instant) {
      if (!scope || typeof scope !== 'object') return null;
      /* Accept both shapes it is called with: a provider entry (accounts[],
         for the headline) and a single account row (packages[] directly, for
         the per-account line). Writing this for one shape only made the
         per-account amount silently vanish. */
      const rows = Array.isArray(scope.accounts) ? scope.accounts
        : Array.isArray(scope.packages) ? [scope] : null;
      if (rows === null) return null;
      /* haveDetail ≠ haveMatch. Detail present with no package at this instant
         is a known 0; only a complete absence of package detail is unknown
         (null), and that is what lets the caller suppress the amount instead
         of inventing one. */
      let haveDetail = false;
      let sum = 0;
      for (const row of rows) {
        /* An empty packages[] carries no information — it is the shape the
           snapshot uses when the upstream never returned package detail — so
           it must count as unknown, not as "nothing expires here". */
        if (!Array.isArray(row?.packages) || row.packages.length === 0) continue;
        haveDetail = true;
        for (const pkg of row.packages) {
          if (pkg?.expiresAtMs !== instant) continue;
          const remain = Number(pkg.remain);
          if (Number.isFinite(remain) && remain > 0) sum += remain;
        }
      }
      return haveDetail ? sum : null;
    }

    /*
     * The drop schedule, one row per instant a balance actually disappears.
     *
     * The panel used to lead with a single total ("604 分将在 3 天内陆续过期")
     * and then name only the FIRST drop. A total is not actionable: it cannot
     * tell you which day the balance leaves, and on a channel with a dozen
     * packages it hides the shape of the schedule entirely. What the reader
     * needs is the list — this instant, this much — so the total is no longer
     * computed at all; only these rows are.
     *
     * Instants are grouped and summed through expiringAtInstant so a row can
     * never quote a number that disagrees with the provider-level one.
     * Returns null when the row carries no package detail, because "no drop"
     * and "we cannot see the drops" are different answers and only the first
     * one may be rendered as an empty list.
     */
    function expiringBatches(row, now, windowDays) {
      if (!row || typeof row !== 'object') return null;
      if (!Array.isArray(row.packages) || row.packages.length === 0) return null;
      const cut = now + windowDays * DAY_MS;
      const instants = [];
      for (const pkg of row.packages) {
        const at = pkg?.expiresAtMs;
        const remain = Number(pkg?.remain);
        if (!Number.isFinite(at) || at <= now || at > cut) continue;
        if (!Number.isFinite(remain) || remain <= 0) continue;
        if (instants.indexOf(at) < 0) instants.push(at);
      }
      instants.sort((a, b) => a - b);
      return instants.map((at) => ({
        atMs: at,
        at: shortTime(at),
        runway: humanUntil(at, now),
        amount: expiringAtInstant(row, at),
      }));
    }

    /*
     * The periodic packages: balances that REFILL at a cycle boundary instead of
     * expiring. They are a separate list on purpose — folding them into the
     * schedule would put "500 分" under a "未来 2 天到期" heading, which claims a
     * loss that does not happen.
     *
     * Returns [] (not null) when there are none: unlike the batch list, an empty
     * periodic list is a real answer ("this channel has no monthly quota"), not
     * an unknown, so the card can stay silent about it without lying.
     */
    function periodicPackages(row) {
      if (!row || typeof row !== 'object' || !Array.isArray(row.packages)) return [];
      const out = [];
      for (const pkg of row.packages) {
        if (!pkg || pkg.monthly !== true) continue;
        const remain = Number(pkg.remain);
        if (!Number.isFinite(remain)) continue;
        out.push({
          name: (pkg.name || '') + '',
          remain,
          refreshAtMs: typeof pkg.refreshAtMs === 'number' ? pkg.refreshAtMs : null,
        });
      }
      return out;
    }

    /*
     * Fold a stored figure and its recomputed window into the pair to display.
     *
     * The recomputed value wins whenever it exists: the snapshot on disk may
     * have been written against a wider window than the panel now speaks, and
     * showing a 15-day total under a "3 天内" caption is exactly the class of
     * false claim this whole block exists to prevent. When the detail is
     * missing, fall back to the stored pair — that is what the old code used
     * unconditionally, so the degradation path is the known-good one.
     */
    function withinWindow(storedSoon, storedNearest, scope, now) {
      const computed = expiringWithin(scope, now, DISPLAY_WINDOW_DAYS);
      if (computed === null) {
        /* `fromStored` rides along because this number is no longer a statement
           about THIS window: it was summed by whatever window the script that
           wrote the file used. The caller must not caption it with our window —
           a 15-day total under a "2 天内" heading is a false claim even though
           every digit in it is real. */
        return {
          soon: Number(storedSoon) || 0,
          nearest: typeof storedNearest === 'number' ? storedNearest : null,
          ...(Number(storedSoon) > 0 ? { fromStored: true } : {}),
        };
      }
      return computed;
    }

    /*
     * Per-provider view model, or null when there is nothing honest to show.
     *
     * The card lists the drop SCHEDULE per account, one row per instant a
     * balance disappears, and deliberately carries no provider-level total:
     * "604 分将在 3 天内陆续过期" answers a question nobody asks — what you
     * need to know is which day the balance leaves and how much goes with it.
     * The one-token badge still shows a total, because that is all a 12px chip
     * can hold, but inside the card the accounts speak for themselves.
     *
     * The snapshot is an external file: written by an older script, hand
     * edited, or caught mid-write. Every array read is guarded — a throw in
     * render takes the whole panel down, and a missing number is a far smaller
     * bug than a white screen.
     */
    function creditsView(entry, now) {
      if (!entry) return null;
      const overdue = Number(entry.overdueRemain) || 0;
      const win = withinWindow(entry.expiringSoon, entry.nearestExpiryMs, entry, now);
      const soon = win.soon;
      const nearest = win.nearest;
      const errors = Array.isArray(entry.errors) ? entry.errors : [];
      const rows = Array.isArray(entry.accounts) ? entry.accounts : [];
      const failed = errors.length;
      /* A channel can have a periodic quota and nothing expiring at all — that
         is exactly what a monthly refill looks like on a quiet day. Bailing out
         on "nothing expires" before the account loop runs threw that away, and
         it is why a 500-point monthly balance could be invisible in the card. */
      const anyPeriodic = rows.some((row) => periodicPackages(row).length > 0);
      if (soon <= 0 && overdue <= 0 && failed <= 0 && !anyPeriodic) return null;
      const failedNames = errors.slice(0, 3)
        .map((row) => (row && typeof row === 'object' ? row.nickname || row.scope : '') || '')
        .filter(Boolean);

      const accounts = [];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rowOverdue = Number(row.overdueRemain) || 0;
        /* The batch list is the whole card, so it is also the filter: a row
           with nothing dropping inside the window and no overdue balance has
           nothing to say and would only add a heading with no rows under it.
           A row WITH package detail that yields no batch is a real "nothing
           drops" and is dropped; a row with NO detail is kept as unknown so
           the card can say so instead of implying the balance is safe. */
        const batches = expiringBatches(row, now, DISPLAY_WINDOW_DAYS);
        const unknown = batches === null;
        const periodic = periodicPackages(row);
        /* A channel whose only balance is a monthly refill has no expiring batch
           and no overdue figure — it would previously be dropped entirely, which
           is how "WorkBuddy 的基础积分查不出来" looked from the outside. */
        if (batches !== null && batches.length === 0 && rowOverdue <= 0 && periodic.length === 0) continue;
        if (batches === null && !(Number(row.expiringSoon) > 0) && rowOverdue <= 0 && periodic.length === 0) continue;
        /* The drawn list is capped (the card scrolls, but a 268px box cannot
           hold a hundred rows); the SPOKEN list is not. A screen reader user
           has no scroll gesture to discover the remainder with, so the title
           is built from the full list while the card draws the first six and
           counts the rest. */
        const name = (row.nickname || row.scope) + '';
        accounts.push({
          name,
          /* null detail is passed through rather than flattened to []: the
             card renders an explicit "看不到明细" line for it, which is the
             only honest thing to say. */
          batches: batches === null ? null : batches.slice(0, 6),
          more: batches !== null && batches.length > 6 ? batches.length - 6 : 0,
          unknown,
          overdue: rowOverdue,
          periodic,
          spoken: (unknown
            ? name + '：看不到到期明细'
            : name + '：' + (batches.map((b) => b.at + ' 到期 ' + creditNum(b.amount) + ' 分').join('，')
              || '窗口内没有到期批次'))
            + (periodic.length === 0 ? '' : '；' + periodic.map((p) =>
              p.name + ' ' + creditNum(p.remain) + ' 分'
              + (p.refreshAtMs === null ? '，周期重置' : '，' + shortTime(p.refreshAtMs) + ' 重置')).join('，')),
        });
        /* The card scrolls, so the cap is generous — it exists to bound the
           DOM on a snapshot with dozens of accounts, not to hide any. */
        if (accounts.length >= 12) break;
      }

      return {
        soon,
        overdue,
        failed,
        nearest,
        card: {
          windowDays: DISPLAY_WINDOW_DAYS,
          accounts,
          /* The card states the unreadable-account count, so it needs the count
             and not just the names: a bare name list reads as a warning about
             that account only. */
          failed,
          failedNames,
        },
        /* The badge is the "you are about to lose something" channel. A monthly
           refill is not that, so a channel whose ONLY balance is periodic gets
           no badge at all — same rule as a clean channel, and it keeps "?0"
           (which would read as "0 accounts unreadable") out of the corner. */
        label: soon > 0
          ? creditNum(soon) + (nearest === null ? '' : '·' + untilToken(nearest, now))
          : overdue > 0 ? '!' + creditNum(overdue)
            : failed > 0 ? '?' + failed : null,
        /* Rows are muted when the warning is only "some accounts could not be
           read" — that is stale information, not imminent loss. */
        kind: soon > 0 ? 'soon' : overdue > 0 ? 'dead' : 'quiet',
        /* The accessible name, assembled from the very rows the card draws, so
           a screen reader and the card can never quote different numbers. */
        title: [
          soon > 0
            ? win.fromStored === true
              /* The figure survives but its window does not: keep the amount and
                 drop the claim. "2 天内陆续过期" would caption a total summed over
                 an unknown window — the one sentence this badge must never say. */
              ? creditNum(soon) + ' 分已记录为临近过期，但这份快照没有逐笔明细，无法确认具体到期日'
              : creditNum(soon) + ' 分将在 ' + DISPLAY_WINDOW_DAYS + ' 天内陆续过期'
            : null,
          overdue > 0 ? creditNum(overdue) + ' 分已过到期时间但上游仍报余额，随时可能被回收' : null,
          /* Name the unreadable accounts: '?1' with no name gives the user
             nothing to act on, and a revoked credential is otherwise silent
             until it is re-logged-in. */
          failed > 0 ? failed + ' 个账号查不到积分（凭据失效或未登录）：'
            + failedNames.join('、') : null,
          /* Built from the full batch list, not the drawn slice: see the
             spoken/ batches split in the loop above. */
          accounts.map((row) => row.spoken).join('\n'),
        ].filter(Boolean).join('\n'),
      };
    }

    /** How old the snapshot is, in hours (rounded down) — the badge is a
     *  statement about a moment in the past, so the footer says which moment. */
    function creditsAgeHours(meta) {
      const at = meta && meta.snapshot ? Number(meta.snapshot.generatedAtMs) : NaN;
      if (!Number.isFinite(at)) return null;
      return Math.max(0, Math.floor((Date.now() - at) / 3600000));
    }

    /** Older than a day: warn, because the figures no longer describe today. */
    function creditsStale(meta) {
      const hours = creditsAgeHours(meta);
      return hours !== null && hours >= 24;
    }

    function creditsLabel(meta, note, t) {
      if (note) return note;
      if (!meta || meta.missing === true) return t('creditsNone');
      const hours = creditsAgeHours(meta);
      if (hours === null) return t('creditsUnknown');
      if (hours < 1) return t('creditsJustNow');
      if (hours < 24) return t('creditsAgo') + ' ' + hours + 'h';
      return t('creditsAgo') + ' ' + Math.floor(hours / 24) + 'd';
    }

    function creditsHint(meta, note, manual, t) {
      if (manual) return t('creditsManual') + '\n' + manual;
      if (note) return note;
      if (!meta || meta.missing === true) {
        return t('creditsNoneHint') + (meta && meta.registeredScript ? '\n' + meta.registeredScript : '');
      }
      /* Name the window the panel actually speaks in, not the one the file
         was written with: a wide-window snapshot shown under a "15 天窗口"
         footer while the numbers above it are 3-day would be two different
         claims in one popover. */
      return t('creditsHint') + ' · ' + DISPLAY_WINDOW_DAYS + t('creditsWindowSuffix');
    }

    /**
     * Snapshot read + the one manual refresh. Like the catalog, nothing is
     * fetched until the popover opens.
     */
    function useCredits() {
      const [meta, setMeta] = React.useState(null);
      const [note, setNote] = React.useState('');
      const [manual, setManual] = React.useState('');
      const [refreshing, setRefreshing] = React.useState(false);
      const loadCredits = React.useCallback(async () => {
        /* No force here: the host serves this from a 15s cache, so opening the
           panel repeatedly is free. Only refresh() forces a re-read. */
        const body = await apiSoft('credits', {});
        if (body.ok === false) {
          /* A read failure must not take the model list down with it: the badge
             just disappears and the reason sits in the footer. */
          setMeta(null);
          setNote(body.error || '');
          setManual(body.manual || '');
          return;
        }
        setMeta(body);
        setNote('');
        setManual('');
      }, []);
      const refresh = React.useCallback(async () => {
        setRefreshing(true);
        setNote('');
        setManual('');
        try {
          const body = await apiSoft('creditsRefresh', {});
          if (body.ok === false) {
            /* The host refused to run the script (or the script failed). Both
               come with the command that does the same thing by hand. */
            setNote(body.error || '刷新失败');
            setManual(body.manual || '');
            return;
          }
          const fresh = await apiSoft('credits', { force: true });
          if (fresh.ok !== false) setMeta(fresh);
        } finally { setRefreshing(false); }
      }, []);
      return { meta, note, manual, refreshing, loadCredits, refresh };
    }

    /** Reasoning ladder for the current route (host model info, never hardcoded). */
    function useEfforts(current, reasoning) {
      const [efforts, setEfforts] = React.useState({ list: [], currentEffort: null, defaultEffort: null });
      const provider = current ? current.provider : null;
      const model = current ? current.model : null;
      const selected = current && typeof current.reasoningEffort === 'string' && current.reasoningEffort !== ''
        ? current.reasoningEffort : null;
      const selectedRef = React.useRef(selected);
      selectedRef.current = selected;

      /*
       * The ladder belongs to the ROUTE: fetch it once per provider/model, or
       * read the reasoning metadata the official directory already carries.
       * The selected rung is NOT a fetch key — changing effort must not refetch
       * the same ladder, and the displayed rung must follow the host when it
       * changes without a route change (external switch, default, normalise).
       */
      React.useEffect(() => {
        if (!provider || !model) { setEfforts({ list: [], currentEffort: null, defaultEffort: null }); return; }
        let dead = false;
        setEfforts({ list: [], currentEffort: selectedRef.current || null, defaultEffort: null });
        const seed = (info) => {
          /* Wire shape is { id, name } — the visible chip text is the host's
             own label (e.g. 轻度/中度), resolved via effortLabel at render. */
          const list = Array.isArray(info?.efforts)
            ? info.efforts.filter(e => e && typeof e.id === 'string' && e.id !== '')
            : [];
          const def = typeof info?.defaultEffort === 'string' && info.defaultEffort !== '' ? info.defaultEffort : null;
          setEfforts({ list, defaultEffort: def, currentEffort: selectedRef.current || def || null });
        };
        if (reasoning !== null && reasoning !== undefined) { seed(reasoning); return; }
        api('modelInfo', { provider, model })
          .then(info => { if (!dead) seed(info); })
          .catch(() => { if (!dead) setEfforts(e => ({ ...e, list: [], currentEffort: selectedRef.current || e.defaultEffort || null })); });
        return () => { dead = true; };
      }, [provider, model, reasoning]);

      /* Follow the host's selection for this route so the rail never keeps an
         old rung just because provider/model stayed the same. */
      React.useEffect(() => {
        if (!provider || !model) return;
        setEfforts(e => {
          const next = selected || e.defaultEffort || null;
          return e.currentEffort === next ? e : { ...e, currentEffort: next };
        });
      }, [provider, model, selected]);
      return { efforts, setEfforts };
    }

    /**
     * The provider the right pane should open on: the current model's own
     * provider when it has models, else the first provider that advertises
     * any, else the first. Never a provider with an empty list — that was the
     * "右侧永远空" bug.
     */
    function pickDefaultProvider(providers, current) {
      if (current) {
        const own = providers.find(p => p.provider === current.provider && p.models.length > 0);
        if (own) return own.provider;
      }
      const stocked = providers.find(p => p.models.length > 0);
      return stocked ? stocked.provider : (providers[0] ? providers[0].provider : '');
    }

    /**
     * Popover placement: opens toward whichever side has room, right-aligned.
     *
     * Vertical anchoring is never a computed `top` when opening upward. The
     * popover does not exist yet on the very first place() call (it renders
     * only once `pos` is set), so a top computed from a measured height has to
     * guess on that first paint — with the old fallback it assumed 360px and
     * the panel visibly jumped to its real height once ResizeObserver fired.
     * Anchoring the bottom edge 8px above the trigger is height-independent:
     * the first paint is already correct, and a shorter or taller panel grows
     * upward instead of moving. Horizontal still needs the measured width,
     * because the panel is right-aligned to the trigger and 420px is only a
     * maximum.
     *
     * Flipping matters now that the entry also lives in the New Session row:
     * that row sits near the top of the viewport, where "always open upward"
     * has only ~32px to work with. The old `Math.max(160, above)` floor then
     * pinned a 160px panel whose bottom edge was 8px above a trigger 52px from
     * the top — 116px of it hung off the viewport. So: open upward when there
     * is at least MIN_PANEL above, otherwise downward, and let maxHeight be the
     * room actually available on the chosen side (still capped at 360).
     */
    const POPOVER_MIN = 160;
    const POPOVER_MAX = 360;
    const POPOVER_MARGIN = 12;
    const POPOVER_GAP = 8;

    function usePopoverPlacement(open, triggerRef, popRef) {
      const [pos, setPos] = React.useState(null);
      const place = React.useCallback(() => {
        const el = triggerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const menu = popRef.current;
        const lw = menu ? menu.offsetWidth : 0;
        const width = lw > 0 ? lw : Math.min(420, window.innerWidth - POPOVER_MARGIN * 2);
        let left = rect.right - width;
        left = Math.min(Math.max(left, POPOVER_MARGIN), window.innerWidth - width - POPOVER_MARGIN);
        /* Room on each side, measured against the viewport margins and the gap
           to the trigger. Upward is the default (it is what the composer row
           has always used); it is abandoned only when it cannot hold a usable
           panel and the other side can hold a bigger one. */
        const above = rect.top - POPOVER_GAP - POPOVER_MARGIN;
        const below = window.innerHeight - rect.bottom - POPOVER_GAP - POPOVER_MARGIN;
        const openUp = above >= POPOVER_MIN || above >= below;
        if (openUp) {
          setPos({
            left,
            bottom: window.innerHeight - rect.top + POPOVER_GAP,
            maxHeight: Math.min(POPOVER_MAX, Math.max(POPOVER_MIN, above)),
          });
        } else {
          setPos({
            left,
            top: rect.bottom + POPOVER_GAP,
            maxHeight: Math.min(POPOVER_MAX, Math.max(POPOVER_MIN, below)),
          });
        }
      }, [triggerRef, popRef]);
      return { pos, place };
    }

    /*
     * Routes that another plugin DERIVED from a real provider. Both wrappers
     * exist to unlock image input and both advertise themselves as a separate
     * provider, so the column listed the same brand two or three times:
     *
     *   dsh-vision-router  registers "<id>-vision" and names it
     *                      "<source name> + 自动识图"
     *   @liustack/modlens  registers "modlens-<id>" (legacy "deepseek-modlens")
     *                      and names it "<source name> (modlens vision)"
     *
     * They stay registered and selectable through the official selector and
     * the recent rail; the column only lists the sources themselves. Matching
     * is on the published label first, because that is the part both wrappers
     * document, and falls back to the id convention for a modlens instance
     * whose custom providerId skips the label — never on a bare "-vision"
     * suffix alone, which a real provider may legitimately carry.
     */
    const DERIVED_LABEL = /(?:\+\s*自动识图|\(\s*modlens vision\s*\))\s*$/i;
    const DERIVED_ID = /^(?:modlens-|deepseek-modlens$)/;

    function isDerivedProvider(entry) {
      const label = entry && typeof entry.name === 'string' ? entry.name : '';
      const id = entry && typeof entry.provider === 'string' ? entry.provider : '';
      if (DERIVED_LABEL.test(label)) return true;
      if (DERIVED_ID.test(id)) return true;
      return /-vision$/.test(id) && label.indexOf('自动识图') >= 0;
    }

    /** Radar body: search box + provider column + flying model column. */
    function RadarPanel({ data, error, t, onDone, onPick, effortBar, credits, creditsFoot }) {
      const cur = data.current;
      const now = Date.now();
      /*
       * Providers that advertise zero models are dropped entirely: they can
       * never produce a selection, they only lengthen the column and push the
       * real entries out of sight. Filtering happens before search so an empty
       * provider can never "match" and re-enter the list.
       *
       * Derived routes are dropped by the same rule, with one exception: the
       * route the session is ALREADY on. Hiding that one would leave the panel
       * with no row to highlight and no way to see which route is live — it
       * would look like the panel opened on some unrelated provider.
       */
      const stocked = data.providers.filter(p => p.models.length > 0
        && (!isDerivedProvider(p) || (cur && cur.provider === p.provider)));

      const [query, setQuery] = React.useState('');
      const [active, setActive] = React.useState(() => pickDefaultProvider(stocked, cur));
      const [hl, setHl] = React.useState(0);
      const inputRef = React.useRef(null);
      const listRef = React.useRef(null);
      const provColRef = React.useRef(null);

      /* The left column must follow the session's current provider when it
         changes outside the panel (official selector, another window, host
         normalisation). Seeded once on mount before this, it stayed on
         whichever provider the panel opened with. */
      const currentProvider = cur ? cur.provider : '';
      React.useEffect(() => {
        if (!currentProvider) return;
        if (stocked.some(p => p.provider === currentProvider)) setActive(currentProvider);
      }, [currentProvider, data.providers]);

      /*
       * Edge fades, driven by measurement rather than by a blanket mask.
       *
       * A mask that always fades both ends lies twice on a short list: it dims
       * the only row while hinting at content that does not exist. So each
       * column states its own overflow — fade-t only when there are pixels
       * hidden ABOVE, fade-b only when some are hidden BELOW — and a column
       * that fits gets neither class and renders crisp.
       *
       * Runs on every render (cheap: two reads of three numbers) because the
       * lists change on search, on provider switch and on a catalog refresh,
       * and a scroll listener alone would miss all three.
       */
      const syncEdges = React.useCallback(() => {
        for (const el of [provColRef.current, listRef.current]) {
          if (!el) continue;
          const top = el.scrollTop > 1;
          const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
          el.classList.toggle('fade-t', top);
          el.classList.toggle('fade-b', bottom);
        }
      });

      React.useEffect(() => { const el = inputRef.current; if (el) el.focus(); }, []);

      const q = query.trim().toLowerCase();
      const hit = (text) => !q || String(text).toLowerCase().includes(q);
      const providers = stocked.filter(p =>
        hit(p.provider + ' ' + p.name) || p.models.some(m => hit(m.id + ' ' + m.name)));
      const shown = providers.find(p => p.provider === active) || providers[0] || null;
      const models = shown ? shown.models.filter(m => hit(m.id + ' ' + m.name)) : [];
      const recent = (data.recent || []).filter(r => hit(r.provider + '/' + r.model));
      const shownKey = shown ? shown.provider : '';

      /*
       * Snapshot channels are keyed by region too (workbuddy / workbuddy-global,
       * trae / trae-global) which is exactly how the catalog names its providers,
       * so the join is a name match — nothing is inferred across regions.
       */
      const creditsFor = {};
      const snap = credits && credits.missing !== true ? credits.snapshot : null;
      if (snap && snap.providers) {
        for (const p of stocked) {
          const view = creditsView(snap.providers[p.provider], now);
          if (view) creditsFor[p.provider] = view;
        }
      }

      /* Reset the keyboard highlight whenever the visible model list changes. */
      React.useEffect(() => { setHl(models.length > 0 ? 0 : -1); }, [shownKey, q]);

      /* Re-measure the edges after anything that changes either column's
         content: a search narrows both lists, a provider switch refills the
         model column. onScroll alone would leave a stale fade on whichever
         column just became short. */
      React.useEffect(() => { syncEdges(); }, [shownKey, q, providers.length, models.length, syncEdges]);

      /*
       * Keep the highlighted row visible inside the scrolling column — and
       * ONLY that column. scrollIntoView() walks every scrollable ancestor,
       * the document among them, so arrowing past the last visible row could
       * scroll the chat behind the popover. Doing the arithmetic by hand keeps
       * the movement local to `.mr-models`.
       */
      React.useEffect(() => {
        const box = listRef.current;
        if (!box) return;
        const el = box.querySelector('.mr-model.hl');
        if (!el) return;
        /* rect deltas, not offsetTop: the nearest positioned ancestor here is
           the popover (.mr-pop is position:fixed), not the scrolling column,
           so offsetTop would be measured against the wrong box. */
        const b = box.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        if (r.top < b.top) box.scrollTop -= b.top - r.top;
        else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
      }, [hl]);

      const onKeyDown = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onDone(); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (models.length === 0) return;
          setHl(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + models.length) % models.length);
          return;
        }
        if (e.key === 'Enter' && models[hl]) { e.preventDefault(); onPick(shown.provider, models[hl].id); }
      };

      const emptyText = q ? t('noMatch') : t('noModels');

      /* Footer text describes whatever row the keyboard is on. */
      const nf = models[hl];
      const focusMeta = nf
        ? [
          nf.id,
          fmtCtx(nf.contextWindow) ? fmtCtx(nf.contextWindow) + ' ctx' : '',
          nf.inputModalities && nf.inputModalities.indexOf('image') >= 0 ? t('vision') : '',
        ].filter(Boolean).join(' · ')
        : '';

      /*
       * One row per provider that threw. The host's own selector renders these
       * and a plugin that silently drops the group leaves an unexplained hole;
       * the text names the group so the row is actionable without opening the
       * failure diary. id '*' marks a failed provider LIST, which has no name.
       */
      const failures = Array.isArray(data.failures) ? data.failures : [];

      return h(React.Fragment, null,
        h('div', { className: 'mr-search' },
          h('input', {
            ref: inputRef, type: 'search', value: query, placeholder: t('search'),
            spellCheck: false, autoComplete: 'off',
            onChange: e => setQuery(e.target.value),
            onKeyDown,
          }),
        ),
        failures.length === 0 ? null : h('div', { className: 'mr-fails' },
          failures.map(f => h('div', { className: 'mr-fail', key: 'f:' + f.id, title: f.message },
            f.id === '*'
              ? t('groupLoadFailedAll', { message: f.message })
              : f.id === '*trimmed'
                ? t('groupTrimmed', { names: f.message })
                : t('groupLoadFailed', { name: f.name || f.id, message: f.message }),
          )),
        ),
        h('div', { className: 'mr-cols' },
          h('div', { className: 'mr-provs', ref: provColRef, onScroll: syncEdges },
            !q && recent.length > 0 ? h(React.Fragment, null,
              h('div', { className: 'mr-sec' }, t('recent')),
              recent.slice(0, 3).map(r => {
                const isCur = cur && cur.provider === r.provider && cur.model === r.model;
                return h('button', {
                  key: 'rec:' + r.provider + '/' + r.model, type: 'button',
                  className: 'mr-model' + (isCur ? ' cur' : ''),
                  title: r.provider + '/' + r.model,
                  onClick: () => onPick(r.provider, r.model),
                }, h('span', { className: 'n' }, r.provider + '/' + r.model));
              }),
            ) : null,
            h('div', { className: 'mr-sec' }, t('providers')),
            providers.length === 0
              ? h('div', { className: 'mr-empty' }, t('noMatch'))
              : providers.map(p => {
                /* One compact warning per provider: credits about to be lost.
                   Absent (not "0") when there is nothing to warn about. */
                const warn = creditsFor[p.provider] || null;
                return h('button', {
                  key: p.provider, type: 'button',
                  className: 'mr-prov' + (shownKey === p.provider ? ' on' : ''),
                  title: p.name,
                  onMouseEnter: () => setActive(p.provider),
                  onFocus: () => setActive(p.provider),
                  onClick: () => setActive(p.provider),
                },
                  h('span', { className: 'n' }, p.name),
                  /* A real hover card instead of title=…: the badge is one
                     token wide, so the explanation has to live in something
                     that can be laid out. See CreditsBadge. */
                  warn ? h(CreditsBadge, { view: warn, t }) : null,
                  h('span', { className: 'c' + (p.models.length === 0 ? ' zero' : '') },
                    String(p.models.length)));
              }),
          ),
          h('div', { className: 'mr-models', ref: listRef, onScroll: syncEdges },
            !shown
              ? h('div', { className: 'mr-empty' }, t('pickProvider'))
              : h(React.Fragment, null,
                /*
                 * The header names the provider, nothing else. The earlier
                 * "name · models (open at right)" wording wrapped onto two
                 * lines inside the 190px column and read as a broken label.
                 */
                h('div', { className: 'mr-sec' }, shown.name),
                h('div', { className: 'mr-sec sub' }, t('modelsIn')),
                models.length === 0
                  ? h('div', { className: 'mr-empty' }, emptyText)
                  : models.map((m, i) => {
                    const isCur = cur && cur.provider === shown.provider && cur.model === m.id;
                    /*
                     * Metadata lives in ONE row at the bottom (see the footer
                     * below) instead of trailing every model id. Two chips per
                     * row inside a ~190px column truncated the id itself to
                     * "deepseek-…", which is the one thing the row must say.
                     */
                    return h('button', {
                      key: shown.provider + '/' + m.id, type: 'button',
                      className: 'mr-model' + (isCur ? ' cur' : '') + (i === hl ? ' hl' : ''),
                      title: shown.provider + '/' + m.id,
                      onMouseEnter: () => setHl(i),
                      onClick: () => onPick(shown.provider, m.id),
                    },
                      h('span', { className: 'n' }, m.name === m.id ? m.id : m.name),
                      /* Badge before the checkmark: the host's own trigger puts
                         it ahead of the name, and a row that already ends in ✓
                         must not end in two competing marks. tone is an open
                         string on the wire; unknown tones fall back to neutral. */
                      m.badge && m.badge.text
                        ? h('span', {
                          className: 'bg' + (BADGE_TONES[m.badge.tone] ? ' ' + BADGE_TONES[m.badge.tone] : ''),
                          title: m.badge.text,
                        }, m.badge.text)
                        : null,
                      isCur ? h('span', { className: 'b' }, '✓') : null,
                    );
                  }),
              ),
          ),
        ),
        effortBar || null,
        h('div', { className: 'mr-foot' },
          error
            ? h('span', { className: 'err' }, error)
            : h('span', { className: 'meta' }, focusMeta || t('footHint')),
          creditsFoot || null,
          h('span', null, '↑↓ Enter · Esc'),
        ),
      );
    }

    /*
     * The credits card, opened by hovering the badge.
     *
     * It replaces a native `title` tooltip, which was the whole problem: a
     * tooltip cannot be laid out. The old string put "300 分将在 3 天内陆续过期，
     * 最早 11-13 09:02（剩 17 小时）到期 100 分" on line one and "182****5914：
     * 窗口内 300 分，最早 11-13 09:02 到期 100 分" on line two, so the window
     * total and the first drop each appeared twice in a paragraph with no
     * column to compare them in, and the browser re-wrapped the whole thing at
     * its own width.
     *
     * This card answers a different question: not "how much in total" but
     * "which day does it leave, and how much goes". So it is a schedule, not a
     * summary — one block per account, one row per instant a balance drops,
     * time on the left, amount on the right, amounts on tabular numerals so
     * they stack into a column the eye can scan without re-reading a sentence.
     *
     * The list scrolls (an account can hold many batches, and a snapshot can
     * hold many accounts). That is why .mr-cred takes pointer events and the
     * badge delays its close: the pointer has to survive the trip from the
     * badge into the card, and a card that vanished on the way would be
     * unreachable by mouse.
     *
     * Positioning mirrors usePopoverPlacement (same GAP/MARGIN constants, same
     * flip test) because the badge can sit anywhere in a scrolling popover; a
     * card that ran off the bottom edge would be as unreadable as the tooltip.
     */
    function CreditsCard({ view, anchor, t, onStay, onLeave }) {
      const card = view.card;
      const body = [];
      for (const row of card.accounts) {
        const lines = [];
        if (row.batches === null) {
          /* No package detail: say so. An empty list here would read as "nothing
             expires", which is the one claim this row cannot support. */
          lines.push(h('div', { className: 'mr-cred-row', key: 'u' },
            h('span', { className: 't' }, t('creditsNoDetail'))));
        } else {
          for (const b of row.batches) {
            lines.push(h('div', { className: 'mr-cred-row', key: 'b:' + b.atMs },
              h('span', { className: 't' },
                b.at,
                b.runway === null ? null : h('span', { className: 'r' }, b.runway)),
              h('span', { className: 'a' }, creditNum(b.amount) + ' 分'),
            ));
          }
          if (row.batches.length === 0) {
            lines.push(h('div', { className: 'mr-cred-row', key: 'e' },
              h('span', { className: 't' }, t('creditsNoBatch'))));
          }
        }
        if (row.overdue > 0) {
          lines.push(h('div', { className: 'mr-cred-row over', key: 'o' },
            h('span', { className: 't' }, t('creditsOverdueRow')),
            h('span', { className: 'a' }, creditNum(row.overdue) + ' 分'),
          ));
        }
        /* Periodic quota, last and visually distinct. It is NOT a drop, so it
           must not sit among the dated rows; and it is not "unknown" either, so
           it is not a note. One row per package, amount left and when it
           refills. */
        for (const p of row.periodic || []) {
          lines.push(h('div', { className: 'mr-cred-row periodic', key: 'p:' + p.name + ':' + p.remain },
            h('span', { className: 't' },
              /* The package name is long ("CodeBuddy个人体验版") and the reset
                 time is the actionable half, so the NAME is what gets
                 ellipsised — nesting it here leaves .r at its natural width. */
              h('span', { className: 'nm' }, p.name),
              p.refreshAtMs === null ? null
                : h('span', { className: 'r' }, shortTime(p.refreshAtMs) + ' 重置')),
            h('span', { className: 'a' }, creditNum(p.remain) + ' 分'),
          ));
        }
        if (row.more > 0) {
          lines.push(h('div', { className: 'mr-cred-more', key: 'm' },
            t('creditsMore', { n: row.more })));
        }
        body.push(h('div', { className: 'mr-cred-acct', key: 'a:' + row.name },
          h('div', { className: 'n' }, row.name),
          lines,
        ));
      }
      return h('div', { className: 'mr-cred', style: anchor, role: 'tooltip',
          onMouseEnter: onStay, onMouseLeave: onLeave },
        h('div', { className: 'mr-cred-hd' },
          /* No total on the right: the badge this card hangs off already shows
             it three pixels away, and repeating it here made the same token
             appear twice in one glance — which reads as two different figures
             when the eye compares them against the rows below. */
          h('span', { className: 'n' }, t('creditsCardTitle', { days: card.windowDays })),
        ),
        h('div', { className: 'mr-cred-list' }, body),
        /* An empty list is not an error, but it is not self-explanatory either:
           an old snapshot with no package detail still yields a badge total and
           nothing to enumerate here. Say that rather than showing a blank box. */
        body.length === 0 ? h('div', { className: 'mr-cred-note' }, t('creditsEmptyCard')) : null,
        card.failed > 0 ? h('div', { className: 'mr-cred-note' },
          card.failed + ' 个账号查不到积分（凭据失效或未登录）'
          + (card.failedNames.length ? '：' + card.failedNames.join('、') : '')) : null,
      );
    }

    /* The card is 268px wide (CSS) and must stay inside the viewport no matter
       where the badge sits, so it is anchored like the popover: right edges
       aligned, opening upward unless there is no room there. */
    const CARD_W = 268;
    const CARD_GAP = 6;

    function cardAnchor(rect) {
      const left = Math.min(
        Math.max(rect.right - CARD_W, POPOVER_MARGIN),
        window.innerWidth - CARD_W - POPOVER_MARGIN,
      );
      const above = rect.top - CARD_GAP - POPOVER_MARGIN;
      const below = window.innerHeight - rect.bottom - CARD_GAP - POPOVER_MARGIN;
      /* Upward by default (the badge sits low in a composer popover); flip only
         when the upper side cannot hold the card and the lower one can. */
      const openUp = above >= 150 || above >= below;
      return openUp
        ? { left, bottom: window.innerHeight - rect.top + CARD_GAP }
        : { left, top: rect.bottom + CARD_GAP };
    }

    /**
     * The expiring-credits badge plus its hover card.
     *
     * The badge itself must stay one token wide — the provider row has ~190px
     * for name, badge and model count — so the card is what carries the
     * explanation. Hover and focus both open it, because a `title` tooltip was
     * the only way to reach the text before and keyboards could reach that.
     */
    function CreditsBadge({ view, t }) {
      const [rect, setRect] = React.useState(null);
      /* The card is interactive (its list scrolls), so the pointer has to cross
         the few pixels of gap between badge and card without the card closing
         under it. A plain onMouseLeave would slam it shut on the first pixel of
         that gap. The timer is cancelled by entering either element, and it is
         a no-op when the card was opened by keyboard. */
      const timer = React.useRef(null);
      const cancel = () => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; } };
      const open = (el) => { cancel(); if (el) setRect(cardAnchor(el.getBoundingClientRect())); };
      const close = () => {
        cancel();
        timer.current = setTimeout(() => { timer.current = null; setRect(null); }, 160);
      };
      React.useEffect(() => cancel, []);
      return h(React.Fragment, null,
        h('span', {
          className: 'x' + (view.kind === 'soon' ? '' : view.kind === 'dead' ? ' dead' : ' quiet'),
          /* Kept as the accessible name: a screen reader has no hover. */
          'aria-label': view.title,
          tabIndex: 0,
          onMouseEnter: e => open(e.currentTarget),
          onMouseLeave: close,
          onFocus: e => open(e.currentTarget),
          onBlur: close,
        }, view.label),
        rect ? ReactDOM.createPortal(h(CreditsCard, { view, anchor: rect, t, onStay: cancel, onLeave: close }), document.body) : null,
      );
    }

    /** The radar icon: concentric arcs plus a sweep, drawn in currentColor. */
    function RadarIcon() {
      return h('svg', { className: 'ico', viewBox: '0 0 16 16', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 6.4 }),
        h('circle', { cx: 8, cy: 8, r: 3.6 }),
        h('circle', { cx: 8, cy: 8, r: 1.1, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M8 8 L12.6 3.4' }),
      );
    }

    /**
     * The bypass entry point: a pill in the composer dock that opens the radar
     * card. It owns its own open/close state — nothing else on the page has to
     * mount first, so it cannot self-collapse the way the old seat-watching
     * fallback did.
     */
    /*
     * Last line of defence: a render error inside RadarDock used to unmount the
     * whole slot entry, leaving a hole in the dock row with nothing to click.
     * The boundary keeps a minimal pill on screen, shows the error on click,
     * and writes the stack to the host diary through /radar/api clientLog.
     */
    class RadarBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null, show: false };
      }
      static getDerivedStateFromError(error) {
        return { error: error || new Error('radar render failed') };
      }
      componentDidCatch(error, info) {
        const text = 'RadarDock: ' + (error && error.stack ? error.stack : String(error))
          + (info && info.componentStack ? '\ncomponentStack:' + String(info.componentStack).slice(0, 1200) : '');
        try { api('clientLog', { where: 'boundary', message: text.slice(0, 4000) }).catch(() => {}); } catch { /* never throw from reporting */ }
      }
      render() {
        if (!this.state.error) return this.props.children;
        const cls = this.props.surface === 'hero' ? 'mr-pill mr-hero' : 'mr-pill';
        const message = String(this.state.error && this.state.error.message ? this.state.error.message : this.state.error);
        return h('div', { className: 'mr-root' },
          h('style', null, CSS),
          h('button', {
            type: 'button', className: cls, title: '模型列表加载失败：' + message,
            onClick: () => this.setState(s => ({ show: !s.show })),
          }, h('span', { className: 'txt' }, '模型列表')),
          this.state.show ? h('div', {
            className: 'mr-pop', role: 'alert',
            style: { left: 12, bottom: 48, maxHeight: 240, padding: 12, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap' },
          }, message) : null,
        );
      }
    }

    function RadarDock({ sessionId, t, surface, hostCtx }) {
      const [open, setOpen] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const triggerRef = React.useRef(null);
      const popRef = React.useRef(null);
      const { data: hostData, setData, error: hostError, setError, load } = useRadar(sessionId);
      const { dir, state: official } = useOfficialDirectory(hostCtx, sessionId);
      const data = React.useMemo(() => {
        /* A malformed official snapshot must degrade to the radar's own
           catalog, never throw inside render. */
        try { return mergeDirectory(official, hostData, localizerOf(hostCtx)); } catch { return hostData; }
      }, [official, hostData]);
      const error = hostError || (official && official.error) || '';
      const { pos, place } = usePopoverPlacement(open, triggerRef, popRef);
      const cur = data ? data.current : null;
      const { efforts, setEfforts } = useEfforts(cur, modelReasoningOf(data, cur));
      /* Credits badge: appended after the existing hooks so the shipped
         open/busy/refs/data/error/pos/efforts slots keep their order. */
      const { meta: credits, note: creditsNote, manual: creditsManual, refreshing, loadCredits, refresh } = useCredits();
      /* 'hero' means the New Session row, whose baseline is 28px (workspace
         chip), not the composer dock row's 22px. Geometry only — see CSS. */
      const pillClass = surface === 'hero' ? 'mr-pill mr-hero' : 'mr-pill';

      /* Same lazy rule as the catalog: read the snapshot on first open only.
         This is one local file read on the host, not an upstream call. */
      React.useEffect(() => {
        if (!open) return;
        loadCredits();
      }, [open, loadCredits]);

      const officialGroupsKey = official && Array.isArray(official.groups)
        ? official.groups.map(g => g.id + ':' + (g.models || []).map(m => m.id).join(',')).join('|')
        : '';
      /* Nothing is fetched on mount. The pill always reads "模型列表"; the route
         only appears in its title attribute, and the effort chips only exist
         inside the panel. Reading the catalog plus model info here cost two
         round trips per mounted session to populate a tooltip nobody had
         opened — so the first read happens on first open instead. Opening (or
         the official catalog changing while open) refreshes both layers: the
         shared directory for membership/selection, and the radar's own
         catalog for the extras it alone carries (context window, recent). */
      React.useEffect(() => {
        if (!open) return;
        load();
        if (dir && typeof dir.load === 'function') Promise.resolve(dir.load()).catch(() => {});
      }, [open, load, dir, officialGroupsKey]);

      React.useEffect(() => {
        if (!open) return;
        place();
        const away = (e) => {
          if (e.target.closest && (e.target.closest('.mr-pop') || e.target.closest('.mr-pill'))) return;
          setOpen(false);
        };
        /* Esc closes AND hands focus back. Before this the panel's only
           focus() call was the one on open, so dismissing with a keyboard
           dropped the caret onto body and the user had to re-tab from the top
           of the page to get back where they were. Pointer dismissal (the
           away handler above) deliberately does NOT do this: the user just
           clicked something else and focus belongs where they clicked. */
        const key = (e) => {
          if (e.key !== 'Escape') return;
          setOpen(false);
          const back = triggerRef.current;
          if (back && typeof back.focus === 'function') back.focus();
        };
        const reflow = () => place();
        document.addEventListener('mousedown', away, true);
        document.addEventListener('keydown', key, true);
        window.addEventListener('resize', reflow);
        window.addEventListener('scroll', reflow, true);
        const menu = popRef.current;
        const watcher = typeof ResizeObserver !== 'undefined' && menu ? new ResizeObserver(reflow) : null;
        if (watcher && menu) watcher.observe(menu);
        /* The popover is fixed, so it does not follow the trigger on its own.
           A multi-line composer grows the card and pushes the dock row down
           without firing resize or scroll — watch the trigger box itself. */
        const anchor = triggerRef.current;
        const anchorWatcher = typeof ResizeObserver !== 'undefined' && anchor
          ? new ResizeObserver(reflow) : null;
        if (anchorWatcher && anchor) anchorWatcher.observe(anchor);
        return () => {
          document.removeEventListener('mousedown', away, true);
          document.removeEventListener('keydown', key, true);
          window.removeEventListener('resize', reflow);
          window.removeEventListener('scroll', reflow, true);
          if (watcher) watcher.disconnect();
          if (anchorWatcher) anchorWatcher.disconnect();
        };
      }, [open, place]);

      const close = () => setOpen(false);
      const confirm = (selection) => {
        /* Only the fallback path owns data.current; with the official
           directory the shared snapshot is the source of truth. */
        if (!dir) setData(d => (d ? { ...d, current: selection } : d));
        close();
      };

      const pick = async (provider, model) => {
        setBusy(true); setError('');
        try {
          if (dir) {
            const result = await dir.select({ provider, model });
            if (!result || result.ok !== true) throw new Error(remoteErrorText(result));
            confirm(null);
          } else {
            const body = await api('select', { sessionId, provider, model });
            confirm(body.selection);
          }
        } catch (e) { setError(String(e && e.message ? e.message : e)); }
        finally { setBusy(false); }
      };

      /*
       * The knob settles the instant the pointer is released, then the host is
       * told. It used to be the other way round: setEfforts only ran AFTER
       * `await api('select')` came back, so a pick sat on the old rung for one
       * host round trip (1-2s on a cold channel) and — because the write also
       * set `busy` — the whole rail dimmed and went inert while it waited. A
       * slider that lags its own thumb reads as broken even when the write
       * eventually lands, so the local rung is optimistic, `busy` is not
       * touched by effort writes at all, and a rejection rolls back only if no
       * newer pick has been made in the meantime.
       */
      const pickEffort = async (effort) => {
        if (!cur) return;
        const was = efforts.currentEffort;
        setEfforts(e => ({ ...e, currentEffort: effort }));
        setError('');
        try {
          if (dir) {
            const result = await dir.select({ provider: cur.provider, model: cur.model, reasoningEffort: effort });
            if (!result || result.ok !== true) throw new Error(remoteErrorText(result));
          } else {
            const body = await api('select', {
              sessionId, provider: cur.provider, model: cur.model, reasoningEffort: effort,
            });
            setData(d => (d ? { ...d, current: body.selection } : d));
          }
        } catch (e) {
          /* Roll back only if the knob is still where this failed pick left it.
             A stale rejection must not undo a newer, successful pick. Comparing
             the value needs no extra hook, which matters: RadarDock's hook
             order is seeded positionally by verify-client.mjs. */
          setEfforts(e2 => (e2.currentEffort === effort ? { ...e2, currentEffort: was } : e2));
          setError(String(e && e.message ? e.message : e));
        }
      };

      /*
       * Keep the pill short: icon + "模型列表" + chevron.
       *
       * It used to also echo the current route ("… deepseek-v4.1-flash-free"),
       * which measured 318px — nearly half of the 743px dock row. The shipped
       * trigger sits in the same row and already names the model and effort, so
       * repeating it bought nothing and left the row crowded. The route is still
       * one keystroke away: it is on the pill's title attribute, and the panel
       * marks the current model with a check plus the provider heading.
       */
      const route = busy ? t('switching')
        : cur
          ? cur.model + (cur.reasoningEffort ? ' · ' + effortLabel(t, cur.reasoningEffort) : '')
          : '';
      const loading = official !== null && official !== undefined
        && (official.status === 'idle' || official.status === 'loading')
        && (!Array.isArray(official.groups) || official.groups.length === 0);

      return h('div', { className: 'mr-root' },
        h('style', null, CSS),
        h('button', {
          ref: triggerRef, className: pillClass, type: 'button',
          'aria-expanded': open, 'aria-haspopup': 'dialog',
          title: route ? t('dockTitle') + ' — ' + route : t('dockTitle'),
          onClick: () => setOpen(o => !o),
        },
          h(RadarIcon),
          h('span', { className: 'txt' }, t('dockIdle')),
          h('svg', { className: 'chev', viewBox: '0 0 16 16', 'aria-hidden': true },
            h('path', { d: 'M4 6l4 4 4-4' })),
        ),
        open && pos ? ReactDOM.createPortal(h('div', {
          className: 'mr-pop',
          ref: popRef,
          role: 'dialog',
          /* pos carries either `bottom` (opened upward) or `top` (flipped down
             for a trigger near the top of the viewport); exactly one is set, so
             pass both through and let the absent one stay undefined. */
          style: { left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight },
        },
          data && !loading
            ? h(RadarPanel, {
              data, error, t, onDone: close, onPick: pick,
              credits,
              /* The only control in this panel that can reach upstream, so it is
                 a deliberate button and never automatic. */
              creditsFoot: h('span', { className: 'x' },
                h('span', {
                  className: 'lab' + (creditsStale(credits) ? ' warn' : ''),
                  title: creditsHint(credits, creditsNote, creditsManual, t),
                }, creditsLabel(credits, creditsNote, t)),
                h('button', {
                  type: 'button', className: 'mr-refresh', disabled: refreshing,
                  title: creditsManual || t('creditsRefreshTitle'),
                  onClick: () => { refresh(); },
                }, refreshing ? t('creditsRefreshing') : t('creditsRefresh')),
              ),
              /* Same props, same hook order: the rail owns its own hooks because
                 RadarDock's slots are seeded by verify-client.mjs positionally. */
              effortBar: cur && efforts.list.length > 0 ? h(EffortBar, {
                t: t,
                list: efforts.list,
                value: efforts.currentEffort,
                onPick: pickEffort,
                disabled: busy,
              }) : null,
            })
            : h('div', { className: 'mr-empty' }, error || t('loading')),
        ), document.body) : null,
      );
    }

    /**
     * Seat: replaces the stock model trigger + popup.
     * ONLY mounted when REGISTER_SEAT is true — see the switch note at the top.
     */
    function ModelSeat({ sessionId, t, hostCtx }) {
      const [open, setOpen] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const triggerRef = React.useRef(null);
      const popRef = React.useRef(null);
      const { data: hostData, setData, error: hostError, setError, load } = useRadar(sessionId);
      const { dir, state: official } = useOfficialDirectory(hostCtx, sessionId);
      const data = React.useMemo(() => {
        /* A malformed official snapshot must degrade to the radar's own
           catalog, never throw inside render. */
        try { return mergeDirectory(official, hostData, localizerOf(hostCtx)); } catch { return hostData; }
      }, [official, hostData]);
      const error = hostError || (official && official.error) || '';
      const { pos, place } = usePopoverPlacement(open, triggerRef, popRef);
      const cur = data ? data.current : null;
      const { efforts, setEfforts } = useEfforts(cur, modelReasoningOf(data, cur));

      const officialGroupsKey = official && Array.isArray(official.groups)
        ? official.groups.map(g => g.id + ':' + (g.models || []).map(m => m.id).join(',')).join('|')
        : '';
      React.useEffect(() => {
        if (!open) return;
        load();
        if (dir && typeof dir.load === 'function') Promise.resolve(dir.load()).catch(() => {});
      }, [open, load, dir, officialGroupsKey]);

      React.useEffect(() => {
        if (!open) return;
        place();
        const away = (e) => {
          if (e.target.closest && (e.target.closest('.mr-pop') || e.target.closest('.mr-trigger'))) return;
          setOpen(false);
        };
        /* Same focus contract as the dock entry: Esc returns focus to the
           control that opened the panel, pointer dismissal does not. */
        const key = (e) => {
          if (e.key !== 'Escape') return;
          setOpen(false);
          const back = triggerRef.current;
          if (back && typeof back.focus === 'function') back.focus();
        };
        const reflow = () => place();
        document.addEventListener('mousedown', away, true);
        document.addEventListener('keydown', key, true);
        window.addEventListener('resize', reflow);
        window.addEventListener('scroll', reflow, true);
        const menu = popRef.current;
        const watcher = typeof ResizeObserver !== 'undefined' && menu ? new ResizeObserver(reflow) : null;
        if (watcher && menu) watcher.observe(menu);
        return () => {
          document.removeEventListener('mousedown', away, true);
          document.removeEventListener('keydown', key, true);
          window.removeEventListener('resize', reflow);
          window.removeEventListener('scroll', reflow, true);
          if (watcher) watcher.disconnect();
        };
      }, [open, place]);

      const close = () => setOpen(false);
      const pick = async (provider, model) => {
        setBusy(true); setError('');
        try {
          if (dir) {
            const result = await dir.select({ provider, model });
            if (!result || result.ok !== true) throw new Error(remoteErrorText(result));
            close();
          } else {
            const body = await api('select', { sessionId, provider, model });
            setData(d => (d ? { ...d, current: body.selection } : d));
            close();
          }
        } catch (e) { setError(String(e && e.message ? e.message : e)); }
        finally { setBusy(false); }
      };
      /*
       * The knob settles the instant the pointer is released, then the host is
       * told. It used to be the other way round: setEfforts only ran AFTER
       * `await api('select')` came back, so a pick sat on the old rung for one
       * host round trip (1-2s on a cold channel) and — because the write also
       * set `busy` — the whole rail dimmed and went inert while it waited. A
       * slider that lags its own thumb reads as broken even when the write
       * eventually lands, so the local rung is optimistic, `busy` is not
       * touched by effort writes at all, and a rejection rolls back only if no
       * newer pick has been made in the meantime.
       */
      const pickEffort = async (effort) => {
        if (!cur) return;
        const was = efforts.currentEffort;
        setEfforts(e => ({ ...e, currentEffort: effort }));
        setError('');
        try {
          if (dir) {
            const result = await dir.select({ provider: cur.provider, model: cur.model, reasoningEffort: effort });
            if (!result || result.ok !== true) throw new Error(remoteErrorText(result));
          } else {
            const body = await api('select', {
              sessionId, provider: cur.provider, model: cur.model, reasoningEffort: effort,
            });
            setData(d => (d ? { ...d, current: body.selection } : d));
          }
        } catch (e) {
          /* Roll back only if the knob is still where this failed pick left it.
             A stale rejection must not undo a newer, successful pick. Comparing
             the value needs no extra hook, which matters: RadarDock's hook
             order is seeded positionally by verify-client.mjs. */
          setEfforts(e2 => (e2.currentEffort === effort ? { ...e2, currentEffort: was } : e2));
          setError(String(e && e.message ? e.message : e));
        }
      };

      const loading = official !== null && official !== undefined
        && (official.status === 'idle' || official.status === 'loading')
        && (!Array.isArray(official.groups) || official.groups.length === 0);
      const label = busy ? t('switching')
        : cur
          ? cur.model + (cur.reasoningEffort ? ' · ' + effortLabel(t, cur.reasoningEffort) : '')
          : t('noSelection');

      return h('div', { className: 'mr-root' },
        h('style', null, CSS),
        h('button', {
          ref: triggerRef, className: 'mr-trigger', type: 'button',
          'aria-expanded': open, 'aria-haspopup': 'dialog',
          title: cur ? cur.provider + '/' + cur.model : label,
          onClick: () => setOpen(o => !o),
        },
          h('span', { className: 'txt' }, label),
          h('svg', { className: 'chev', viewBox: '0 0 16 16', 'aria-hidden': true },
            h('path', { d: 'M4 6l4 4 4-4' })),
        ),
        open && pos ? ReactDOM.createPortal(h('div', {
          className: 'mr-pop',
          ref: popRef,
          role: 'dialog',
          /* pos carries either `bottom` (opened upward) or `top` (flipped down
             for a trigger near the top of the viewport); exactly one is set, so
             pass both through and let the absent one stay undefined. */
          style: { left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight },
        },
          data && !loading
            ? h(RadarPanel, {
              data, error, t, onDone: close, onPick: pick,
              /* Same props, same hook order: the rail owns its own hooks because
                 RadarDock's slots are seeded by verify-client.mjs positionally. */
              effortBar: cur && efforts.list.length > 0 ? h(EffortBar, {
                t: t,
                list: efforts.list,
                value: efforts.currentEffort,
                onPick: pickEffort,
                disabled: busy,
              }) : null,
            })
            : h('div', { className: 'mr-empty' }, error || t('loading')),
        ), document.body) : null,
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const dicts = {
          zh: {
            noSelection: '未选择模型', loading: '加载模型目录…',
            search: '搜索模型 / 提供方…', recent: '最近使用', providers: '提供方',
            modelsIn: '选择模型', pickProvider: '把鼠标移到左侧提供方上，它的模型在右边展开',
            noMatch: '没有匹配项', noModels: '该提供方没有暴露任何模型',
            groupLoadFailed: '{name} 加载失败：{message}',
            groupLoadFailedAll: '提供方列表加载失败：{message}',
            groupTrimmed: '提供方太多，这一列放不下全部；没显示的：{names}',
            retry: '重试',
            switching: '切换中…', footHint: '点击模型即切换本会话模型',
            vision: '视觉', effort: '推理等级',
            effortMinimal: '最低', effortLow: '低', effortMedium: '中',
            effortHigh: '高', effortXhigh: '极高',
            dockIdle: '模型列表', dockTitle: '模型列表：按提供方分组浏览全部模型（不替换输入框里的官方选择器）',
            creditsNone: '无积分快照', creditsUnknown: '快照不可用',
            creditsJustNow: '刚刷新', creditsAgo: '快照', creditsWindowSuffix: '天窗口',
            creditsCardTitle: '到期明细 · 未来 {days} 天',
            creditsNoDetail: '看不到到期明细',
            creditsNoBatch: '窗口内没有到期批次',
            creditsOverdueRow: '已过期仍在账上',
            creditsMore: '另有 {n} 个批次，滚动查看',
            creditsEmptyCard: '这份快照没有逐笔到期明细',
            creditsRefresh: '刷新', creditsRefreshing: '查询中…',
            creditsRefreshTitle: '跑一次报告脚本，向三家各查一轮（这是唯一会打到上游的按钮）',
            creditsHint: '只读本地快照，不向上游发请求；要最新数字点右侧刷新',
            creditsNoneHint: '还没有快照。手动跑一次：node report.mjs --snapshot=<目录>/latest.json，之后这里就有数据',
            creditsManual: '本机宿主不让插件起子进程，请手动跑这一条：',
            motionOn: '粒子在动（点一下静止）',
            motionOff: '粒子已静止（点一下恢复）',
          },
          en: {
            noSelection: 'No model', loading: 'Loading catalog…',
            search: 'Search models / providers…', recent: 'Recent', providers: 'Providers',
            modelsIn: 'pick a model', pickProvider: 'Hover a provider to open its models at right',
            noMatch: 'No matches', noModels: 'This provider advertises no models',
            groupLoadFailed: '{name} failed to load: {message}',
            groupLoadFailedAll: 'Provider list failed to load: {message}',
            groupTrimmed: 'Too many providers for one column. Hidden: {names}',
            retry: 'Retry',
            switching: 'Switching…', footHint: 'Click a model to switch this session',
            vision: 'vision', effort: 'Effort',
            effortMinimal: 'Minimal', effortLow: 'Low', effortMedium: 'Medium',
            effortHigh: 'High', effortXhigh: 'Extra high',
            dockIdle: 'Model List', dockTitle: 'Model List: browse every model grouped by provider (the shipped composer selector stays in place)',
            creditsNone: 'no credits snapshot', creditsUnknown: 'credits snapshot unavailable',
            creditsJustNow: 'credits just refreshed', creditsAgo: 'credits snapshot', creditsWindowSuffix: 'd window',
            creditsCardTitle: 'Expiring · next {days} days',
            creditsNoDetail: 'no batch detail',
            creditsNoBatch: 'nothing expires in window',
            creditsOverdueRow: 'overdue, still on the books',
            creditsMore: '{n} more batches, scroll',
            creditsEmptyCard: 'this snapshot carries no per-batch detail',
            creditsRefresh: 'Refresh', creditsRefreshing: 'querying…',
            creditsRefreshTitle: 'Run the report script once — one round per channel upstream (the only button here that reaches them)',
            creditsHint: 'Reads a local snapshot only, no upstream calls; press Refresh for current figures',
            creditsNoneHint: 'No snapshot yet. Run it once by hand: node report.mjs --snapshot=<dir>/latest.json',
            creditsManual: 'This host forbids spawning the report script; run it by hand:',
            motionOn: 'Particles are moving (click to freeze)',
            motionOff: 'Particles are frozen (click to animate)',
          },
        };
        ctx.effect(() => ctx.locale.register(NS, dicts), 'dsh-model-radar: dictionaries');
        const t = ctx.locale.bind(NS);

        /*
         * The bypass entry point. `conversation.composer.dock` is kind:list and
         * replaceRisk:'none' — a fresh id is ADDED beside the shipped entries
         * (activity / usage), it replaces nothing.
         *
         * `sessionId` arrives through inject: it is the first argument the slot
         * passes for session-scoped slots. Do not move it into the returned
         * object as a literal — see contract note 1 at the top of this file.
         */
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-model-radar',
          order: 40,
          registrant: 'dsh-model-radar',
          locale: NS,
          inject: (sessionId) => ({ sessionId }),
        }, (props) => h(RadarBoundary, { surface: 'dock' }, h(RadarDock, { ...props, surface: 'dock', t, hostCtx: ctx })))), 'dsh-model-radar: composer dock entry');

        /*
         * New Session (hero) entry. The host does NOT render composer.dock in
         * that phase — conversation-client.js gates it on
         *   variant === "composer" && input !== undefined && sessionId !== undefined
         * and the hero passes variant:"hero", so the whole dock row (activity,
         * usage and us alike) disappears until the first message lands. The
         * hero row has its own list slot, conversation.hero.options
         * (replaceRisk:'none', declared by conversation.content / Kb), whose
         * own gate is only `sessionId !== undefined` — i.e. it shows for a
         * freshly created session, which is exactly the state the user was
         * missing us in. It is empty today, so a fresh id adds beside nothing.
         *
         * The two slots are mutually exclusive by construction (hero phase vs
         * composer phase), so this is never double-mounted; open state and the
         * catalog cache live per mounted instance either way.
         */
        ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'dsh-model-radar',
          order: 40,
          registrant: 'dsh-model-radar',
          locale: NS,
          inject: (sessionId) => ({ sessionId }),
        }, (props) => h(RadarBoundary, { surface: 'hero' }, h(RadarDock, { ...props, surface: 'hero', t, hostCtx: ctx })))), 'dsh-model-radar: new session entry');

        /*
         * Off by default. Flipping REGISTER_SEAT to true puts the radar INTO the
         * composer's model seat and shadows the shipped selector — read the
         * switch note at the top before doing that.
         */
        if (REGISTER_SEAT) {
          ctx.effect(() => ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
            name: 'conversation.input.model',
            id: 'dsh-model-radar',
            registrant: 'dsh-model-radar',
            locale: NS,
            inject: (sessionId) => ({ sessionId }),
          }, (props) => h(RadarBoundary, { surface: 'seat' }, h(ModelSeat, { ...props, t, hostCtx: ctx })))), 'dsh-model-radar: model seat');
        }
        /* Uncaught errors from scroll/pointer handlers (React boundaries do not
           see those) also leave a line in the host diary. */
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          ctx.effect(() => {
            const report = (kind, ev) => {
              try {
                const err = ev && (ev.error || ev.reason || ev.message);
                const text = err && err.stack ? err.stack : String(err);
                api('clientLog', { where: kind, message: text.slice(0, 4000) }).catch(() => {});
              } catch { /* diagnostics must never throw */ }
            };
            const onError = (ev) => report('window.error', ev);
            const onRejection = (ev) => report('unhandledrejection', ev);
            window.addEventListener('error', onError);
            window.addEventListener('unhandledrejection', onRejection);
            return () => {
              window.removeEventListener('error', onError);
              window.removeEventListener('unhandledrejection', onRejection);
            };
          }, 'dsh-model-radar: client error reporter');
        }
      },
    };
  },
});
