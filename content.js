// =============================================================================
// Onyx AI Agent — Content Script (v3.2)
// Smart DOM extraction (Set-of-Mark), action execution and agent visuals.
// Runs in the page's isolated world. Injected on demand by background.js.
// =============================================================================

(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Instance guard. After the extension is reloaded/updated, the old content
  // script is orphaned (its chrome.runtime is dead) but its globals remain, so
  // v1's simple "already loaded" flag blocked re-injection until a page reload.
  // Here a dead previous instance is torn down and replaced.
  // ---------------------------------------------------------------------------
  const INSTANCE_KEY = '__ONYX_AGENT_CS__';
  const previous = window[INSTANCE_KEY];
  if (previous) {
    let alive = false;
    try { alive = previous.isAlive(); } catch (e) { alive = false; }
    if (alive) return;
    try { previous.teardown(); } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  // Ids are stable: an element keeps its number for as long as this page lives,
  // so the model can keep using ids it saw earlier and we can send only changes.
  let elementMap = new Map();   // markId -> Element (everything ever listed)
  let elementMeta = new Map();  // markId -> { tag, text, ctx, card, href } (to re-find / verify elements)
  let idOf = new WeakMap();     // Element -> markId
  let nextId = 1;
  let listedIds = [];           // ids in the latest list (for screenshot badges)
  const DOC_ID = Math.random().toString(36).slice(2, 10);
  let visualEnabled = true;
  // v3 speed: cosmetic waits (cursor glide, click pulse) scale with `motion`,
  // functional waits (letting frameworks react) scale more gently with `beatF`.
  const SPEEDS = {
    deliberate: { motion: 1, beat: 1, glide: 0.35 },
    balanced: { motion: 0.45, beat: 0.6, glide: 0.18 },
    fast: { motion: 0, beat: 0.35, glide: 0.08 }
  };
  let speed = SPEEDS.balanced;
  function setSpeed(name) {
    if (!name || !SPEEDS[name]) return;
    speed = SPEEDS[name];
    if (agentCursor) agentCursor.style.transitionDuration = `${speed.glide}s, ${speed.glide}s, 0.1s, 0.3s`;
  }
  const motion = (ms) => (speed.motion ? sleep(Math.round(ms * speed.motion)) : Promise.resolve());
  const beat = (ms) => sleep(Math.max(10, Math.round(ms * speed.beat)));
  let agentAura = null;
  let agentCursor = null;
  let marksContainer = null;

  // ---------------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------------
  const INTERACTIVE_SELECTORS = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="combobox"]',
    '[role="searchbox"]', '[role="textbox"]', '[role="option"]', '[role="treeitem"]', '[role="slider"]',
    '[role="spinbutton"]', '[aria-haspopup]:not([aria-haspopup="false"])', '[onclick]',
    '[tabindex]:not([tabindex="-1"])', 'summary', '[contenteditable="true"]', '[contenteditable=""]',
    '[contenteditable="plaintext-only"]', 'label[for]', 'video', 'audio'
  ];
  const SELECTOR = INTERACTIVE_SELECTORS.join(', ');
  const CLICKABLE_ANCESTOR = 'a[href], button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], label, summary, [onclick]';

  const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'META', 'LINK', 'BR', 'HR', 'PATH', 'TEMPLATE']);
  const SKIP_READ_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'HEAD', 'META', 'LINK', 'INPUT', 'TEXTAREA']);
  const OWN_UI_IDS = new Set(['ai-agent-aura', 'ai-agent-phantom-cursor', 'ai-agent-marks', 'ai-agent-custom-styles', 'onyx-bar-host', 'onyx-annot-host']);

  const MAX_ELEMENTS = 200;     // classic mode
  const SMART_LIMIT = 60;       // smart mode: usual list size...
  const SMART_LIMIT_MAX = 90;   // ...stretched when the screen itself is dense
  const SAME_NAME_OFFSCREEN = 5;
  const MAX_TEXT_LENGTH = 80;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function norm(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function truncate(text, max = MAX_TEXT_LENGTH) {
    if (!text) return '';
    let t = String(text);
    if (t.length > max * 10) t = t.slice(0, max * 10); // avoid regex work on huge strings
    t = t.trim().replace(/\s+/g, ' ');
    return t.length > max ? t.slice(0, max) + '…' : t;
  }

  // Bounding rect in TOP-window viewport coordinates (handles same-origin iframes).
  function topRect(el) {
    const r = el.getBoundingClientRect();
    let x = r.left, y = r.top;
    try {
      let win = el.ownerDocument.defaultView;
      while (win && win !== window && win.frameElement) {
        const fe = win.frameElement;
        const fr = fe.getBoundingClientRect();
        x += fr.left + fe.clientLeft;
        y += fr.top + fe.clientTop;
        win = win.parent;
      }
    } catch (e) { /* cross-origin parent */ }
    return { x, y, w: r.width, h: r.height };
  }

  function isOwnUi(el) {
    return OWN_UI_IDS.has(el.id) || (el.closest && el.closest('#ai-agent-marks'));
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    if (typeof el.checkVisibility === 'function') {
      try {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      } catch (e) { /* older Chrome */ }
    }
    const style = (el.ownerDocument.defaultView || window).getComputedStyle(el);
    return !(style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0');
  }

  function isInViewport(el) {
    const r = topRect(el);
    return r.y < window.innerHeight && r.y + r.h > 0 && r.x < window.innerWidth && r.x + r.w > 0;
  }

  function accessibleName(el) {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const t = labelledBy.split(/\s+/).map(id => el.ownerDocument.getElementById(id)?.textContent || '').join(' ').trim();
      if (t) return t;
    }
    const tag = el.tagName;
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map(l => l.innerText || l.textContent || '').join(' ').trim();
      if (t) return t;
    }
    if (tag === 'INPUT') {
      const type = (el.type || '').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') return el.value || type;
      if (type === 'image') return el.alt || 'image button';
    }
    if (tag === 'IMG') return el.alt || el.title || '';
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      const t = (el.innerText || el.textContent || '').trim();
      if (t) return t;
    }
    const title = el.getAttribute('title');
    if (title) return title;
    // Icon-only buttons: look for an inner image alt / svg title / labelled child.
    const inner = el.querySelector && el.querySelector('img[alt], svg title, [aria-label]');
    if (inner) {
      const t = inner.getAttribute('alt') || inner.getAttribute('aria-label') || inner.textContent || '';
      if (t.trim()) return t;
    }
    return el.getAttribute('placeholder') || el.getAttribute('name') || '';
  }

  function isSensitiveField(el) {
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
    const type = (el.type || '').toLowerCase();
    if (type === 'password' || type === 'hidden') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/cc-|one-time-code|current-password|new-password/.test(ac)) return true;
    const hint = `${el.name || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
    return /(card.?num|cardnumber|cc-?num|cvv|cvc|security.?code|\bssn\b|social.?security|\botp\b|one.?time|\bpin\b|passcode|\biban\b|routing)/.test(hint);
  }

  // Stable CSS selector (computed on demand, used for macro replay).
  function cssPath(el) {
    if (!(el instanceof Element) || el.getRootNode() !== document) return null;
    const esc = CSS.escape;
    const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
    const goodId = (id) => id && id.length < 60 && !/\d{4,}|^[0-9]|[:]/.test(id);
    const tag = el.tagName.toLowerCase();
    if (goodId(el.id) && unique(`#${esc(el.id)}`)) return `#${esc(el.id)}`;
    for (const attr of ['data-testid', 'data-test', 'data-qa', 'name', 'aria-label']) {
      const v = el.getAttribute(attr);
      if (v && v.length < 80) {
        const s = `${tag}[${attr}="${esc(v)}"]`;
        if (unique(s)) return s;
      }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && parts.length < 10) {
      if (cur !== el && goodId(cur.id) && unique(`#${esc(cur.id)}`)) {
        parts.unshift(`#${esc(cur.id)}`);
        break;
      }
      let part = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const same = [...parent.children].filter(c => c.tagName === cur.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      if (unique(parts.join(' > '))) return parts.join(' > ');
      cur = parent;
    }
    const sel = parts.join(' > ');
    return unique(sel) ? sel : null;
  }

  // Finds the main scrollable thing: the window, or (for app-like pages such
  // as Gmail) the largest scrollable container.
  function findScroller(within) {
    const se = document.scrollingElement || document.documentElement;
    if (!within && se.scrollHeight > se.clientHeight + 5) return null; // null = window
    let best = null, bestArea = 0, checked = 0;
    const candidates = (within || document).querySelectorAll('*');
    for (const el of candidates) {
      if (++checked > 4000) break;
      if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight < 50) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') continue;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { best = el; bestArea = area; }
    }
    return best;
  }

  function scrollMetrics(scroller) {
    if (!scroller) {
      const se = document.scrollingElement || document.documentElement;
      return { top: window.scrollY, left: window.scrollX, height: se.scrollHeight, client: window.innerHeight };
    }
    return { top: scroller.scrollTop, left: scroller.scrollLeft, height: scroller.scrollHeight, client: scroller.clientHeight };
  }

  // ---------------------------------------------------------------------------
  // Visuals: aura, phantom cursor, highlight, Set-of-Mark badges
  // ---------------------------------------------------------------------------
  function injectAgentUI() {
    if (document.getElementById('ai-agent-custom-styles')) return;
    const style = document.createElement('style');
    style.id = 'ai-agent-custom-styles';
    style.textContent = `
      @keyframes ai-aura-pulse {
        0%, 100% { box-shadow: inset 0 0 50px 10px rgba(0, 150, 255, 0.35); }
        50% { box-shadow: inset 0 0 90px 24px rgba(0, 180, 255, 0.6); }
      }
      @keyframes ai-cursor-float { 0%, 100% { margin-top: -2px; } 50% { margin-top: -7px; } }
      #ai-agent-aura {
        position: fixed; inset: 0; pointer-events: none; z-index: 2147483646;
        opacity: 0; transition: opacity 0.5s ease; animation: ai-aura-pulse 4s infinite ease-in-out;
      }
      #ai-agent-aura.active { opacity: 1; }
      #ai-agent-phantom-cursor {
        position: fixed; width: 32px; height: 32px; pointer-events: none; z-index: 2147483647; opacity: 0;
        transition: top 0.35s cubic-bezier(0.25, 1, 0.5, 1), left 0.35s cubic-bezier(0.25, 1, 0.5, 1), transform 0.1s, opacity 0.3s;
        background-image: url('data:image/svg+xml;utf8,<svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12.27 28L10 11L26.54 18.06L18 19L12.27 28Z" fill="%230096FF" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>');
        background-size: contain; background-repeat: no-repeat;
        top: 100vh; left: 100vw; margin-top: -2px; margin-left: -10px;
      }
      #ai-agent-phantom-cursor.active { opacity: 1; animation: ai-cursor-float 3s infinite ease-in-out; }
      #ai-agent-phantom-cursor.clicking { transform: scale(0.85); }
      #ai-agent-marks { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
      #ai-agent-marks > div {
        position: fixed; min-width: 16px; height: 16px; padding: 0 3px; border-radius: 8px;
        color: #fff; font: 700 10px/16px system-ui, sans-serif; text-align: center;
        box-shadow: 0 1px 3px rgba(0,0,0,.5); outline: 1px solid rgba(255,255,255,.8);
      }
    `;
    (document.head || document.documentElement).appendChild(style);

    agentAura = document.createElement('div');
    agentAura.id = 'ai-agent-aura';
    document.documentElement.appendChild(agentAura);

    agentCursor = document.createElement('div');
    agentCursor.id = 'ai-agent-phantom-cursor';
    document.documentElement.appendChild(agentCursor);
  }

  function showAgentUI() {
    if (!visualEnabled) return;
    injectAgentUI();
    if (agentAura && !agentAura.isConnected) document.documentElement.appendChild(agentAura);
    if (agentCursor && !agentCursor.isConnected) document.documentElement.appendChild(agentCursor);
    agentAura?.classList.add('active');
    if (agentCursor && !agentCursor.classList.contains('active')) {
      agentCursor.classList.add('active');
      agentCursor.style.top = (window.innerHeight - 50) + 'px';
      agentCursor.style.left = (window.innerWidth - 50) + 'px';
    }
  }

  function hideAgentUI() {
    agentAura?.classList.remove('active');
    if (agentCursor) {
      agentCursor.classList.remove('active');
      agentCursor.style.top = '100vh';
      agentCursor.style.left = '100vw';
    }
  }

  async function animateCursorTo(el) {
    if (!visualEnabled || !el) return;
    showAgentUI();
    if (!agentCursor) return;
    const r = topRect(el);
    agentCursor.style.top = Math.max(0, Math.min(r.y + r.h / 2, window.innerHeight - 20)) + 'px';
    agentCursor.style.left = Math.max(0, Math.min(r.x + r.w / 2, window.innerWidth - 20)) + 'px';
    await motion(350);
  }

  async function animateCursorToPoint(x, y) {
    if (!visualEnabled) return;
    showAgentUI();
    if (!agentCursor) return;
    agentCursor.style.top = y + 'px';
    agentCursor.style.left = x + 'px';
    await motion(350);
  }

  async function cursorClickPulse() {
    if (!visualEnabled || !agentCursor) return;
    agentCursor.classList.add('clicking');
    await motion(90);
    agentCursor.classList.remove('clicking');
  }

  // Outline-based highlight. v1 forced `position: relative; z-index` on the
  // target, which broke absolutely-positioned elements (menus, dropdowns).
  function flashElement(el) {
    if (!visualEnabled || !el || !el.style) return;
    const prevOutline = el.style.outline;
    const prevOffset = el.style.outlineOffset;
    el.style.outline = '3px solid rgba(0, 150, 255, 0.9)';
    el.style.outlineOffset = '2px';
    setTimeout(() => {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOffset;
    }, 900);
  }

  function showMarks() {
    hideMarks();
    marksContainer = document.createElement('div');
    marksContainer.id = 'ai-agent-marks';
    for (const id of listedIds) {
      const el = elementMap.get(id);
      if (!el || !el.isConnected || !isInViewport(el)) continue;
      const r = topRect(el);
      const m = document.createElement('div');
      m.textContent = id;
      const tag = el.tagName;
      m.style.background = tag === 'A' ? '#0284C7' : (tag === 'BUTTON' || el.getAttribute('role') === 'button') ? '#16A34A' : ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) ? '#D97706' : '#4F46E5';
      m.style.top = Math.max(0, r.y - 6) + 'px';
      m.style.left = Math.max(0, r.x - 6) + 'px';
      marksContainer.appendChild(m);
    }
    document.documentElement.appendChild(marksContainer);
  }

  function hideMarks() {
    if (marksContainer) marksContainer.remove();
    marksContainer = null;
    document.getElementById('ai-agent-marks')?.remove();
  }

  // ---------------------------------------------------------------------------
  // Smart DOM extraction
  // ---------------------------------------------------------------------------
  function collectCandidates() {
    const seen = new Set();
    const out = [];
    const add = (el, inFrame) => {
      if (seen.has(el) || IGNORED_TAGS.has(el.tagName.toUpperCase()) || isOwnUi(el)) return;
      seen.add(el);
      // A <label for> whose control is itself visible is redundant noise (the
      // control already carries the label text as its name). Keep it only when the
      // real control is hidden, e.g. custom-styled checkboxes.
      if (el.tagName === 'LABEL' && el.control && isVisible(el.control)) return;
      if (isVisible(el)) out.push({ el, inFrame });
    };

    const visitRoot = (root, inFrame, depth) => {
      let list;
      try { list = root.querySelectorAll(SELECTOR); } catch (e) { return; }
      list.forEach(el => add(el, inFrame));
      let all;
      try { all = root.querySelectorAll('*'); } catch (e) { return; }
      for (const el of all) {
        if (el.shadowRoot && depth < 8) visitRoot(el.shadowRoot, inFrame, depth + 1);
        if ((el.tagName === 'IFRAME' || el.tagName === 'FRAME') && depth < 3) {
          try {
            const doc = el.contentDocument; // same-origin frames only
            if (doc && doc.body && isVisible(el)) visitRoot(doc, true, depth + 1);
          } catch (e) { /* cross-origin */ }
        }
      }
    };
    visitRoot(document, false, 0);

    // SPA "div buttons": visible elements with cursor:pointer that aren't
    // inside an already-interactive ancestor.
    let checked = 0;
    const vh = window.innerHeight;
    for (const el of document.querySelectorAll('div, span, li, img, svg, i, td, p')) {
      if (checked > 4000) break;
      if (seen.has(el) || isOwnUi(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < -vh || r.top > vh * 2) continue;
      checked++;
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      const parent = el.parentElement;
      if (parent && getComputedStyle(parent).cursor === 'pointer') continue;
      if (parent && parent.closest(CLICKABLE_ANCESTOR)) continue;
      add(el, false);
    }
    return out;
  }

  function getElementDescriptor(el, markId, inFrame) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const type = (el.getAttribute('type') || '').toLowerCase();
    const sensitive = isSensitiveField(el);
    const r = topRect(el);
    const d = {
      id: markId,
      tag,
      role: role || undefined,
      type: type || undefined,
      text: truncate(accessibleName(el)) || undefined,
      visible: r.y < window.innerHeight && r.y + r.h > 0 && r.x < window.innerWidth && r.x + r.w > 0,
      cx: Math.round(r.x + r.w / 2),
      cy: Math.round(r.y + r.h / 2)
    };
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) d.placeholder = truncate(placeholder, 60);
    if (tag === 'a' && el.href && !/^javascript:/i.test(el.getAttribute('href') || '')) {
      try {
        const u = new URL(el.href);
        d.href = truncate(u.origin === location.origin ? (u.pathname + u.search + u.hash) : u.href, 100);
      } catch (e) { /* ignore */ }
    }
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const name = el.getAttribute('name');
      if (name) d.name = truncate(name, 40);
      // SECURITY: never send password / payment / OTP values to the model.
      if (sensitive) {
        d.sensitive = true;
        if (el.value) d.value = '[hidden]';
      } else if (tag === 'select') {
        const opt = el.options[el.selectedIndex];
        if (opt) d.value = truncate(opt.text, 40);
        const opts = [...el.options].slice(0, 10).map(o => truncate(o.text, 30)).filter(Boolean);
        if (opts.length) d.options = opts.join(' | ') + (el.options.length > 10 ? ` | …(+${el.options.length - 10})` : '');
      } else if (type !== 'checkbox' && type !== 'radio' && el.value) {
        d.value = truncate(el.value, 40);
      }
    } else if (el.isContentEditable) {
      d.editable = true; // rich text box (used by the "review before sending" check)
      const t = (el.innerText || '').trim();
      if (t) d.value = truncate(t, 40);
    }
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) d.checked = el.checked;
    else if (el.hasAttribute('aria-checked')) d.checked = el.getAttribute('aria-checked') === 'true';
    if (el.hasAttribute('aria-expanded')) d.expanded = el.getAttribute('aria-expanded') === 'true';
    if (el.getAttribute('aria-selected') === 'true' || (el.hasAttribute('aria-current') && el.getAttribute('aria-current') !== 'false')) d.selected = true;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') d.disabled = true;
    if (inFrame) d.inFrame = true;
    return d;
  }

  function idFor(el) {
    let id = idOf.get(el);
    if (!id) { id = nextId++; idOf.set(el, id); }
    elementMap.set(id, el);
    return id;
  }

  // Describe an element and remember enough to recognise it later.
  function register(el, inFrame, extra = {}) {
    const id = idFor(el);
    const d = getElementDescriptor(el, id, inFrame);
    if (extra.ctx) d.ctx = extra.ctx;
    elementMeta.set(id, { tag: d.tag, text: d.text || '', ctx: extra.ctx || '', card: extra.card || null, href: el.tagName === 'A' ? el.href : '' });
    return d;
  }

  function pruneElementMap() {
    if (elementMap.size < 1500) return;
    for (const [id, el] of elementMap) if (!el.isConnected) { elementMap.delete(id); elementMeta.delete(id); }
  }

  const wordsOf = (v) => String(v || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const stem = (w) => (w.length > 3 && /^[a-z]+s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w);
  const STOP = new Set('a an the to of in on at for from and or with this that these it its is are be me my i you your please can could will then now do'.split(' '));
  function keywords(text) {
    return [...new Set(wordsOf(text).filter(w => !STOP.has(w)).map(stem))].slice(0, 40);
  }

  // Cheap label for scoring (innerText is far too slow for thousands of elements).
  function quickName(el) {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim().slice(0, 160);
    if (!/^(INPUT|TEXTAREA|SELECT|IMG)$/.test(el.tagName)) {
      const t = (el.textContent || '').slice(0, 400).replace(/\s+/g, ' ').trim();
      if (t) return t.slice(0, 160);
    }
    return accessibleName(el).replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  const parentOf = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null; // crosses shadow roots
  function composedContains(a, b) {
    for (let n = b; n; n = parentOf(n)) if (n === a) return true;
    return false;
  }

  // The text that identifies a card/row: its heading, else a title-like bit, else its first words.
  function cardLabel(card, ownName) {
    const own = norm(ownName);
    const pick = (e) => {
      const t = (e && (e.textContent || '').replace(/\s+/g, ' ').trim()) || '';
      return t && norm(t) !== own ? t.slice(0, 60) : '';
    };
    try {
      if (/^(TR)$/.test(card.tagName) || card.getAttribute('role') === 'row') {
        for (const c of card.children) { const t = pick(c); if (t) return t; }
      }
      const h = pick(card.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]'));
      if (h) return h;
      const t = pick(card.querySelector('[id*="title" i],[class*="title" i],strong,b'));
      if (t) return t;
      for (const link of [...card.querySelectorAll('a[href]')].slice(0, 4)) { const l = pick(link); if (l) return l; }
    } catch (e) { /* ignore */ }
    const text = (card.textContent || '').slice(0, 300).replace(/\s+/g, ' ').trim();
    return text && norm(text) !== own ? text.slice(0, 60) : '';
  }

  // "Add to cart" ×500 is useless on its own. For every repeated name, climb to
  // the largest ancestor that still contains just ONE control with that name —
  // that's its card/row — and use the card's label as context.
  function addContext(items) {
    const byName = new Map();
    for (const it of items) { if (!it.name) continue; const l = byName.get(it.name); l ? l.push(it) : byName.set(it.name, [it]); }
    const labels = new Map();
    // A whole section isn't a card: labelling its controls with the first heading
    // inside it would be misleading.
    const sized = new Map();
    const cardSized = (n) => {
      if (!sized.has(n)) sized.set(n, n.querySelectorAll('a[href],button,[role="button"],input').length <= 14);
      return sized.get(n);
    };
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      const seen = new Map(); // ancestor -> how many of this name it contains
      const paths = group.map(it => {
        const path = [];
        for (let n = parentOf(it.el), k = 0; n && k < 14 && n !== document.body; n = parentOf(n), k++) { path.push(n); seen.set(n, (seen.get(n) || 0) + 1); }
        return path;
      });
      group.forEach((it, i) => {
        it.repeated = true;
        let card = null;
        for (const n of paths[i]) { if (seen.get(n) !== 1 || !cardSized(n)) break; card = n; }
        if (!card) return;
        const key = labels.get(card) || labels.set(card, new Map()).get(card);
        if (!key.has(it.name)) key.set(it.name, cardLabel(card, it.name));
        it.card = card;
        it.ctx = key.get(it.name);
      });
    }
    return byName;
  }

  // Topmost element at a point, looking inside shadow roots.
  function hitTest(x, y) {
    let root = document, found = null;
    for (let i = 0; i < 12; i++) {
      const h = root.elementFromPoint(x, y);
      if (!h || h === found) break;
      found = h;
      if (!h.shadowRoot) break;
      root = h.shadowRoot;
    }
    return found;
  }

  // Is a dialog/overlay covering the page? Judged by what is really on top, not
  // by markup alone. Returns the covered candidates, or null when nothing is.
  function findOverlay(items) {
    const vw = window.innerWidth, vh = window.innerHeight;
    const visible = items.filter(it => it.vis && !it.inFrame);
    const covered = new Set(), covers = new Map();
    for (const it of visible) {
      const r = it.r;
      const x = (Math.max(0, r.x) + Math.min(vw, r.x + r.w)) / 2, y = (Math.max(0, r.y) + Math.min(vh, r.y + r.h)) / 2;
      const hit = hitTest(x, y);
      if (!hit || isOwnNode(hit) || composedContains(it.el, hit) || composedContains(hit, it.el)) continue;
      let layer = null;
      for (let n = hit; n; n = parentOf(n)) {
        if (n === document.body || n === document.documentElement) break;
        if (covers.has(n)) { layer = n; break; }
        const pos = getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'absolute') {
          const b = n.getBoundingClientRect();
          const big = b.width * b.height >= vw * vh * 0.5;
          if ((big || n.matches('dialog,[aria-modal="true"]')) && !composedContains(n, it.el)) { layer = n; break; }
        }
      }
      if (layer) { covered.add(it); covers.set(layer, (covers.get(layer) || 0) + 1); }
    }
    if (!covered.size) return null;
    const layers = [...covers.keys()];
    const inLayer = (it) => layers.some(l => composedContains(l, it.el))
      || !!(it.el.closest && it.el.closest('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"]'));
    const outside = visible.filter(it => !inLayer(it)).length;
    if (covered.size < outside * 0.6) return null;
    // Reachable: whatever is on top on screen, plus the rest of the dialog's own (scrolled) content.
    const reachable = items.filter(it => !covered.has(it) && (it.vis || inLayer(it)));
    return reachable.length ? { reachable, hidden: items.length - reachable.length } : null;
  }

  // One card often exposes the same thing three times (thumbnail, title, and a
  // clickable wrapper). Keep the best-labelled one; the others stay findable.
  function dropDuplicates(items) {
    const drop = new Set();
    const wrappers = new Set();
    for (const it of items) {
      for (let n = parentOf(it.el), k = 0; n && k < 8; n = parentOf(n), k++) wrappers.add(n);
    }
    const recent = []; // last few links, in document order
    const here = location.href.split('#')[0];
    const quality = (it) => (/^[\d:.,\s]*$/.test(it.name) ? 0 : Math.min(it.name.length, 60)) + (it.el.closest('h1,h2,h3,h4,h5,h6') ? 40 : 0) + (it.vis ? 100 : 0);
    for (const it of items) {
      const el = it.el, tag = el.tagName;
      if (/^(DIV|SPAN|LI|P|TD|SECTION|ARTICLE|IMG|I)$/.test(tag) && !el.getAttribute('role') && !el.isContentEditable && !el.hasAttribute('onclick') && wrappers.has(el)) { drop.add(it); continue; }
      if (tag !== 'A') continue;
      const href = el.href || '';
      if (href && !href.endsWith('#') && href.split('#')[0] !== here && !/^javascript:/i.test(href)) {
        const same = recent.find(o => o.href === href && !drop.has(o.it));
        if (same) {
          if (quality(it) > quality(same.it)) { drop.add(same.it); same.it = it; } else drop.add(it);
          continue;
        }
        recent.push({ href, it });
        if (recent.length > 6) recent.shift();
      }
    }
    return items.filter(it => !drop.has(it));
  }

  function scoreItems(items, kws) {
    const N = items.length;
    const df = new Map(kws.map(k => [k, 0]));
    for (const it of items) {
      const own = new Set(wordsOf(it.name).map(stem));
      const around = it.ctx ? new Set(wordsOf(it.ctx).map(stem)) : null;
      const text = `${it.name} ${it.ctx || ''}`.toLowerCase();
      it.hits = [];
      for (const k of kws) {
        // Languages without spaces: fall back to substring matching.
        const inOwn = own.has(k) || (/[^\x00-\x7f]/.test(k) && text.includes(k));
        if (inOwn || (around && around.has(k))) { it.hits.push([k, inOwn]); df.set(k, df.get(k) + 1); }
      }
    }
    const idf = (k) => Math.log((N + 1) / (df.get(k) + 1)) / Math.log(N + 1); // rare words count most
    const vh = window.innerHeight;
    for (const it of items) {
      const tag = it.el.tagName;
      let s = 0;
      if (it.vis) s += 10;
      else if (it.r.y > -vh && it.r.y < vh * 2) s += 3;
      it.match = 0;
      for (const [k, own] of it.hits) it.match += 16 * idf(k) + (own ? 4 * idf(k) : 0);
      s += it.match;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || it.el.isContentEditable) s += 5;
      else if (tag === 'BUTTON' || tag === 'A') s += 2;
      if (it.name) s += 2;
      if (it.name && !it.repeated) s += 5;
      if (it.el.disabled) s -= 3;
      it.score = s;
    }
  }

  function toItems(candidates) {
    const vw = window.innerWidth, vh = window.innerHeight;
    return candidates.map(({ el, inFrame }) => {
      const r = topRect(el);
      return { el, inFrame, r, name: quickName(el), vis: r.y < vh && r.y + r.h > 0 && r.x < vw && r.x + r.w > 0 };
    });
  }

  // options: { smart, task, known } — `known` are ids the model already has.
  function extractInteractiveElements({ smart = true, task = '', known = [] } = {}) {
    hideMarks();
    pruneElementMap();
    const candidates = collectCandidates();
    const items = toItems(candidates);
    const byReading = (a, b) => (Math.abs(a.r.y - b.r.y) < 8 ? a.r.x - b.r.x : a.r.y - b.r.y);
    let pool = items, overlay = null, omitted = null, limit;
    if (smart) {
      const byName = addContext(items);
      overlay = findOverlay(items);
      if (overlay) pool = overlay.reachable;
      pool = dropDuplicates(pool);
      scoreItems(pool, keywords(task));
      limit = Math.min(SMART_LIMIT_MAX, Math.max(SMART_LIMIT, pool.filter(it => it.vis).length + 15));
      pool.sort((a, b) => b.score - a.score);
      const perName = new Map(), top = [];
      for (const it of pool) {
        if (top.length >= limit) break;
        if (!it.vis && it.repeated && it.match < 8 && pool.length > limit) {
          const n = (perName.get(it.name) || 0) + 1;
          perName.set(it.name, n);
          if (n > SAME_NAME_OFFSCREEN) continue;
        }
        top.push(it);
      }
      if (pool.length > top.length) {
        const shown = new Map();
        top.forEach(it => shown.set(it.name, (shown.get(it.name) || 0) + 1));
        omitted = {
          count: pool.length - top.length,
          names: [...byName].map(([n, l]) => [truncate(n, 40), l.length - (shown.get(n) || 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 6)
        };
      }
      pool = top;
    } else {
      for (const it of items) {
        const tag = it.el.tagName.toLowerCase();
        it.score = (it.vis ? 10 : 0) + (['button', 'a', 'input', 'textarea', 'select'].includes(tag) ? 5 : 0)
          + (it.el.getAttribute('role') ? 3 : 0) + (it.el.getAttribute('aria-label') ? 2 : 0) + (it.name ? 2 : 0) - (it.el.disabled ? 3 : 0);
      }
      pool = items.slice().sort((a, b) => b.score - a.score).slice(0, MAX_ELEMENTS);
    }
    pool.sort(byReading);
    const descriptors = pool.map(it => register(it.el, it.inFrame, it));
    listedIds = descriptors.map(d => d.id);

    // Things the model saw earlier: report what vanished, and re-describe the
    // rest so any change (state, label, reused row) is noticed.
    const gone = [], also = [];
    const listed = new Set(listedIds);
    const itemOf = known.length ? new Map(items.map(it => [it.el, it])) : null;
    for (const id of known) {
      if (listed.has(id)) continue;
      const it = itemOf.get(elementMap.get(id));
      if (!it) gone.push(id); // removed or no longer visible
      else also.push(register(it.el, it.inFrame, it));
    }
    return { descriptors, totalCandidates: candidates.length, also, gone, omitted, overlay: overlay ? { hidden: overlay.hidden } : null };
  }

  // find: search EVERY control on the page (and plain text), not just the list.
  function findOnPage(query, max = 15) {
    const items = toItems(collectCandidates());
    addContext(items);
    const q = norm(query);
    const kws = keywords(query);
    const N = items.length;
    const df = new Map();
    for (const it of items) {
      const text = norm(`${it.name} ${it.ctx || ''}`);
      const set = new Set(wordsOf(text).map(stem));
      it.kw = kws.filter(k => set.has(k) || (k.length > 3 && text.includes(k)));
      it.kw.forEach(k => df.set(k, (df.get(k) || 0) + 1));
      it.phrase = !!q && text.includes(q);
      it.exact = norm(it.name) === q;
    }
    for (const it of items) {
      it.score = (it.exact ? 60 : 0) + (it.phrase ? 30 : 0) + (it.vis ? 2 : 0);
      for (const k of it.kw) it.score += 4 + 16 * Math.log((N + 1) / (df.get(k) + 1)) / Math.log(N + 1);
      if (kws.length && it.kw.length === kws.length) it.score += 20;
    }
    const hits = items.filter(it => it.phrase || it.kw.length).sort((a, b) => b.score - a.score);
    const best = dropDuplicates(hits.slice(0, max * 3)).slice(0, max);
    const texts = [];
    if (q && document.body) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while (texts.length < 3 && (node = walker.nextNode())) {
        if (!norm(node.nodeValue).includes(q)) continue;
        const p = node.parentElement;
        if (!p || SKIP_READ_TAGS.has(p.tagName) || isOwnUi(p) || p.closest(CLICKABLE_ANCESTOR) || !isVisible(p)) continue;
        texts.push(truncate((p.textContent || '').replace(/\s+/g, ' ').trim(), 160));
      }
    }
    return { elements: best.map(it => register(it.el, it.inFrame, it)), total: hits.length, texts };
  }

  // Is some text (or aria-label) currently visible on the page?
  function textIsVisible(text) {
    const q = norm(text);
    if (!q || !document.body) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!norm(node.nodeValue).includes(q)) continue;
      const p = node.parentElement;
      if (p && !SKIP_READ_TAGS.has(p.tagName) && !isOwnUi(p) && isVisible(p)) return true;
    }
    for (const el of document.querySelectorAll('[aria-label]')) {
      if (norm(el.getAttribute('aria-label')).includes(q) && isVisible(el)) return true;
    }
    // Text split over several inline elements ("<b>1</b> item in cart").
    return document.getElementsByTagName('*').length < 15000 && norm(document.body.innerText || '').includes(q);
  }
  function checkExpectation(x) {
    if (x.url && !location.href.toLowerCase().includes(String(x.url).toLowerCase())) return false;
    if (x.text && !textIsVisible(x.text)) return false;
    if (x.gone && textIsVisible(x.gone)) return false;
    return !!(x.url || x.text || x.gone);
  }

  function visibleTextExcerpt(max = 1500) {
    let root = document.querySelector('main, [role="main"], article');
    if (!root || (root.innerText || '').trim().length < 200) root = document.body;
    if (!root) return '';
    const lines = (root.innerText || '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const out = [];
    let len = 0;
    let prev = '';
    for (const l of lines) {
      if (l === prev) continue;
      prev = l;
      out.push(l);
      len += l.length + 1;
      if (len > max) break;
    }
    const text = out.join('\n');
    return text.length > max ? text.slice(0, max) + '…' : text;
  }

  // Readable page content (headings, paragraphs, lists, tables) for read_page.
  function extractReadable(root, max, includeLinks) {
    const out = [];
    let len = 0;
    const push = (s) => {
      if (len >= max || !s) return;
      out.push(s);
      len += s.length;
    };
    const cellText = (c) => (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim().replace(/\|/g, '/');
    const tableToMd = (table) => {
      const rows = [...table.querySelectorAll('tr')].slice(0, 60);
      if (!rows.length) return '';
      const md = rows.map(tr => '| ' + [...tr.children].map(cellText).join(' | ') + ' |');
      const cols = rows[0].children.length;
      md.splice(1, 0, '|' + ' --- |'.repeat(Math.max(1, cols)));
      return '\n' + md.join('\n') + '\n';
    };
    const walk = (node) => {
      if (len >= max) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue.replace(/\s+/g, ' ');
        // Keep whitespace-only nodes as a single space so adjacent inline
        // elements don't get glued together ("0Color").
        if (t) push(t.trim() ? t : ' ');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      const tag = el.tagName;
      if (SKIP_READ_TAGS.has(tag) || isOwnUi(el)) return;
      if (el.getAttribute('aria-hidden') === 'true') return;
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return;
      if (tag === 'TABLE') { push(tableToMd(el)); return; }
      if (/^H[1-6]$/.test(tag)) {
        push(`\n\n${'#'.repeat(Number(tag[1]))} ${(el.innerText || '').replace(/\s+/g, ' ').trim()}\n`);
        return;
      }
      if (tag === 'BUTTON') {
        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (t) push(` [${truncate(t, 60)}] `);
        return;
      }
      if (tag === 'SELECT') {
        const opt = el.selectedOptions && el.selectedOptions[0];
        push(` [${opt ? truncate(opt.textContent.trim(), 60) : 'select'} ▾] `);
        return;
      }
      if (tag === 'IMG') {
        if (el.alt && el.alt.trim()) push(` [image: ${el.alt.trim()}] `);
        return;
      }
      const block = /^(P|DIV|SECTION|ARTICLE|HEADER|FOOTER|NAV|ASIDE|MAIN|UL|OL|DL|DT|DD|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION|FORM|FIELDSET|TR|BR)$/.test(tag);
      if (tag === 'LI') push('\n- ');
      else if (block) push('\n');
      const kids = el.shadowRoot ? [...el.shadowRoot.childNodes, ...el.childNodes] : el.childNodes;
      for (const c of kids) walk(c);
      if (tag === 'A' && includeLinks && el.href && !/^javascript:/i.test(el.getAttribute('href') || '')) push(` (${el.href})`);
      if (block) push('\n');
    };
    walk(root);
    let text = out.join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text.length > max) text = text.slice(0, max) + '\n…[truncated]';
    return text;
  }

  // ---------------------------------------------------------------------------
  // Element resolution
  // ---------------------------------------------------------------------------
  function findByText(text, tagHint) {
    const q = norm(text);
    if (!q) return null;
    let best = null, bestScore = -Infinity;
    const pool = document.querySelectorAll(SELECTOR + ', [class*="btn"], [class*="button"]');
    for (const el of pool) {
      if (isOwnUi(el) || !isVisible(el)) continue;
      const t = norm(accessibleName(el));
      if (!t) continue;
      let s;
      if (t === q) s = 100;
      else if (t.startsWith(q)) s = 60;
      else if (t.includes(q)) s = 40;
      else continue;
      if (tagHint && el.tagName.toLowerCase() === tagHint) s += 10;
      if (isInViewport(el)) s += 5;
      s -= Math.min(20, t.length / 20); // prefer tight matches over big containers
      if (s > bestScore) { best = el; bestScore = s; }
    }
    if (best) return best;
    // Fallback: the smallest visible element whose own text contains the query.
    if (!document.body) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!norm(node.nodeValue).includes(q)) continue;
      const parent = node.parentElement;
      if (!parent || isOwnUi(parent) || !isVisible(parent)) continue;
      return parent.closest(CLICKABLE_ANCESTOR) || parent;
    }
    return null;
  }

  // Virtualised lists (YouTube, feeds, big tables) reuse the same DOM node for a
  // different item. Then the id would silently point at the wrong thing.
  function wasReused(el, meta) {
    if (meta.card && meta.ctx) {
      if (!meta.card.isConnected || !composedContains(meta.card, el)) return cardLabelNow(el, meta) !== meta.ctx;
      if (cardLabel(meta.card, quickName(el)) !== meta.ctx) return true;
    }
    return !!(meta.href && el.href !== meta.href && meta.text && norm(truncate(accessibleName(el))) !== norm(meta.text));
  }
  function cardLabelNow(el, meta) {
    for (let n = parentOf(el), k = 0; n && k < 14; n = parentOf(n), k++) {
      if (cardLabel(n, quickName(el)) === meta.ctx) return meta.ctx;
    }
    return '';
  }
  // Find the same control again after a re-render: same label AND same card.
  // Returns null when that is ambiguous — better to re-read than click wrong.
  function refind(meta) {
    const want = norm(meta.text);
    if (!want) return null;
    const hits = [];
    for (const el of document.querySelectorAll(SELECTOR)) {
      if (el.tagName.toLowerCase() !== meta.tag || isOwnUi(el)) continue;
      if (norm(truncate(accessibleName(el))) !== want || !isVisible(el)) continue;
      if (meta.ctx && cardLabelNow(el, meta) !== meta.ctx) continue;
      hits.push(el);
      if (hits.length > 1 && !meta.href) return null;
    }
    if (hits.length > 1) return hits.find(h => h.href === meta.href) || null;
    return hits[0] || null;
  }

  function byId(id) {
    const markId = parseInt(id, 10);
    const el = elementMap.get(markId);
    const meta = elementMeta.get(markId);
    // isConnected (not document.contains) so shadow-DOM / iframe elements
    // resolve: v1's document.contains() is always false for them.
    if (el && el.isConnected && !(meta && wasReused(el, meta))) return el;
    if (meta) {
      const again = refind(meta);
      if (again) {
        elementMap.set(markId, again);
        idOf.set(again, markId);
        return again;
      }
    }
    return null;
  }

  function resolveElement(target) {
    if (target == null) throw new Error('No target element given (expected id, selector or text).');
    if (typeof target === 'number' || (typeof target === 'string' && /^\d+$/.test(target))) {
      const el = byId(target);
      if (el) return el;
      throw new Error(`Element #${target} not found — it was removed or now shows something else. Use a current id, or find.`);
    }
    if (target.selector && typeof target.selector === 'string') {
      try {
        const el = document.querySelector(target.selector);
        if (el) return el;
      } catch (e) { /* invalid selector — fall through */ }
    }
    if (target.id !== undefined && target.id !== null && target.id !== '') {
      const el = byId(target.id);
      if (el) return el;
      // Known id whose element is gone/reused: don't guess by label.
      if (elementMeta.has(parseInt(target.id, 10))) throw new Error(`Element #${target.id} not found — it was removed or now shows something else. Use a current id, or find.`);
    }
    const textTarget = target.text && typeof target.text === 'string' && !target.__typing ? target.text : (target.label || target.name);
    if (textTarget && typeof textTarget === 'string') {
      const el = findByText(textTarget);
      if (el) return el;
    }
    const desc = target.selector || (target.id != null ? `#${target.id}` : textTarget || JSON.stringify(target));
    throw new Error(`Element (${truncate(desc, 60)}) not found — the page may have changed. Use an id from the latest element list.`);
  }

  function describeEl(el) {
    const name = truncate(accessibleName(el), 40);
    return name ? `${el.tagName.toLowerCase()} "${name}"` : el.tagName.toLowerCase();
  }

  // Bring the element on screen (instant scroll is reliable to measure) and play visuals.
  async function prepare(el) {
    if (!isInViewport(el)) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await beat(80);
    }
    flashElement(el);
    await animateCursorTo(el);
  }

  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  function dispatchClick(el) {
    const view = el.ownerDocument.defaultView || window;
    const { x, y } = centerOf(el);
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view, button: 0 };
    const PE = view.PointerEvent || PointerEvent;
    const ptr = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PE('pointerover', ptr));
    el.dispatchEvent(new MouseEvent('mouseover', base));
    el.dispatchEvent(new PE('pointerdown', { ...ptr, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
    if (typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    el.dispatchEvent(new PE('pointerup', ptr));
    el.dispatchEvent(new MouseEvent('mouseup', base));
    // SVG elements have no .click() (v1 threw on SVG icons).
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new MouseEvent('click', base));
  }

  const KEY_INFO = {
    Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46],
    ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
    Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], ' ': ['Space', 32]
  };
  const KEY_ALIASES = { esc: 'Escape', return: 'Enter', space: ' ', del: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ctrl: 'Control', cmd: 'Meta', command: 'Meta', option: 'Alt' };

  function normalizeKey(k) {
    const s = String(k);
    if (s.length === 1) return s;
    return KEY_ALIASES[s.toLowerCase()] || (s[0].toUpperCase() + s.slice(1));
  }

  function keyEventInit(key, modifiers) {
    let code = key, keyCode = 0;
    if (KEY_INFO[key]) [code, keyCode] = KEY_INFO[key];
    else if (key.length === 1) {
      const up = key.toUpperCase();
      if (/[a-z]/i.test(key)) { code = `Key${up}`; keyCode = up.charCodeAt(0); }
      else if (/[0-9]/.test(key)) { code = `Digit${key}`; keyCode = key.charCodeAt(0); }
      else { code = ''; keyCode = key.charCodeAt(0); }
    }
    return { key, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true, ...modifiers };
  }

  function focusableElements() {
    return [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')]
      .filter(el => !el.disabled && isVisible(el));
  }

  async function pressEnterOn(el, isContentEditable) {
    const init = keyEventInit('Enter', {});
    const keydown = new KeyboardEvent('keydown', init);
    el.dispatchEvent(keydown);
    await sleep(30);
    el.dispatchEvent(new KeyboardEvent('keypress', init));
    await sleep(30);
    el.dispatchEvent(new KeyboardEvent('keyup', init));
    // Submit the form only if the page didn't handle Enter itself.
    if (!isContentEditable && !keydown.defaultPrevented) {
      const form = el.closest && el.closest('form');
      if (form) {
        if (form.requestSubmit) form.requestSubmit();
        else form.submit();
      }
    }
  }

  function selectOption(el, value) {
    if (el.tagName !== 'SELECT') {
      const inner = el.querySelector && el.querySelector('select');
      if (inner) el = inner;
      else return { success: false, error: 'Element is not a <select>. For custom dropdowns, click it to open, then click the option.' };
    }
    const want = String(value ?? '').trim();
    const opts = [...el.options];
    const opt = opts.find(o => o.value === want)
      || opts.find(o => norm(o.text) === norm(want))
      || opts.find(o => norm(o.value) === norm(want))
      || opts.find(o => norm(o.text).includes(norm(want)) && norm(want));
    if (!opt) {
      return { success: false, error: `Option "${truncate(want, 40)}" not found. Available: ${opts.slice(0, 15).map(o => truncate(o.text, 25)).join(' | ')}` };
    }
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(el, opt.value);
    else el.value = opt.value;
    opt.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { success: true, message: `Selected "${truncate(opt.text, 40)}"`, selector: cssPath(el) };
  }

  // ---------------------------------------------------------------------------
  // Action executor
  // ---------------------------------------------------------------------------
  async function executeAction(action, options = {}) {
    const { type } = action;
    const params = action.params || {};
    if (typeof options.visual === 'boolean') visualEnabled = options.visual;
    if (options.speed) setSpeed(options.speed);
    navPending = false;
    busyBefore = busyCount();
    watchChanges();

    switch (type) {
      case 'find': {
        const query = String(params.query ?? params.text ?? '').trim();
        if (!query) return { success: false, error: 'find needs a "query".' };
        const r = findOnPage(query);
        return { success: true, message: r.elements.length ? `${r.total} match(es)` : 'No matching control', elements: r.elements, texts: r.texts, total: r.total };
      }

      case 'annotate': {
        const shape = String(params.shape || 'circle').toLowerCase();
        const label = params.label || params.note || params.description || '';
        let el = null;
        if (params.id != null || params.selector || params.text) el = resolveElement(params);
        const x = Number(params.x), y = Number(params.y);
        if (!el && !(Number.isFinite(x) && Number.isFinite(y))) {
          return { success: false, error: 'annotate needs an element id/selector/text or x,y coordinates.' };
        }
        if (el && !isInViewport(el)) {
          el.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'instant' : 'smooth' });
          await sleep(reducedMotion ? 50 : 350);
        }
        annot.draw({ el, x, y, label, shape });
        return { success: true, message: `Drew a ${shape} ${el ? `around ${describeEl(el)}` : `at (${x}, ${y})`}${label ? ` labelled "${truncate(label, 40)}"` : ''}. It stays visible until cleared.` };
      }

      case 'clear_annotations': {
        const n = annot.count();
        annot.clear();
        return { success: true, message: `Cleared ${n} annotation(s).` };
      }

      case 'click': {
        let el = resolveElement(params);
        if (el.tagName === 'OPTION') {
          const sel = el.closest('select');
          if (sel) return selectOption(sel, el.value);
        }
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
          return { success: false, error: `${describeEl(el)} is disabled.` };
        }
        await prepare(el);
        await cursorClickPulse();
        dispatchClick(el);
        return { success: true, message: `Clicked ${params.description ? `"${params.description}"` : describeEl(el)}`, selector: cssPath(el) };
      }

      case 'type': {
        let el = resolveElement({ ...params, __typing: true });
        // Models sometimes target the <label> — type into its control instead.
        if (el.tagName === 'LABEL' && el.control) el = el.control;
        if ((el.type || '').toLowerCase() === 'password') {
          return { success: false, error: 'Refused: typing into password fields is not allowed. Ask the user to enter it.' };
        }
        const text = String(params.text ?? '');
        if (el.tagName === 'SELECT') return selectOption(el, text);
        if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes((el.type || '').toLowerCase())) {
          return { success: false, error: 'This is a checkbox/radio — use click instead of type.' };
        }
        const clear = params.clear !== false;
        await prepare(el);
        await cursorClickPulse();
        el.focus();
        el.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
        el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        await beat(60);

        const isContentEditable = el.isContentEditable || el.getAttribute('contenteditable') === 'true';
        const isInput = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';

        if (isContentEditable) {
          // Rich text editors (Slate — Discord, ProseMirror, Draft.js, Lexical)
          // keep their own model, so text must go in through events they handle.
          // v3.0 fired BOTH a beforeinput(insertFromPaste) and a paste event;
          // Slate handles both, so Discord got "yoyo". Now exactly one insertion
          // method is used at a time, and we stop as soon as the text appears.
          const norm = (v) => String(v || '').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
          const current = () => norm(el.innerText ?? el.textContent);
          const count = (hay, needle) => {
            if (!needle) return 0;
            let n = 0, i = 0;
            while ((i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
            return n;
          };
          const waitFor = async (cond, ms = 250) => {
            const t0 = performance.now();
            while (performance.now() - t0 < ms) {
              if (cond()) return true;
              await sleep(15);
            }
            return cond();
          };
          const selectAll = (collapseToEnd) => {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            if (collapseToEnd) range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          };

          selectAll(!clear);
          await sleep(40); // editors like Slate sync their selection on 'selectionchange'

          if (clear && current()) {
            const del = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' });
            el.dispatchEvent(del);
            if (!del.defaultPrevented) document.execCommand('delete', false, null);
            if (!(await waitFor(() => !current(), 200))) {
              // Some editors need a fresh selection after re-rendering.
              selectAll(false);
              await sleep(30);
              document.execCommand('delete', false, null);
              await waitFor(() => !current(), 200);
            }
            selectAll(true);
            await sleep(20);
          }

          const want = norm(text);
          const baseline = count(current(), want);
          const landed = () => count(current(), want) > baseline;
          let inserted = !want; // nothing to type

          // 1) beforeinput(insertFromPaste) — Slate, Draft and others act on it.
          if (!inserted) {
            try {
              const dt = new DataTransfer();
              dt.setData('text/plain', text);
              const bi = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertFromPaste', dataTransfer: dt });
              el.dispatchEvent(bi);
              if (bi.defaultPrevented) inserted = await waitFor(landed, 300);
            } catch (e) { /* not supported */ }
          }
          // 2) paste event — ProseMirror, Lexical, Quill...
          if (!inserted) {
            try {
              const dt = new DataTransfer();
              dt.setData('text/plain', text);
              const pe = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
              el.dispatchEvent(pe);
              if (pe.defaultPrevented) inserted = await waitFor(landed, 300);
            } catch (e) { /* not supported */ }
          }
          // 3) execCommand — plain contenteditable and editors that listen to input events.
          if (!inserted) {
            document.execCommand('insertText', false, text);
            inserted = await waitFor(landed, 200);
          }
          // 4) last resort: character by character.
          if (!inserted) {
            for (const ch of text) {
              el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: ch }));
              document.execCommand('insertText', false, ch);
              await sleep(10);
            }
            inserted = landed();
          }
          if (!inserted) {
            return { success: false, error: `Could not type into ${describeEl(el)} — the editor did not accept the text. Try click then press_keys, or a different field.` };
          }
        } else if (isInput) {
          // Native setter bypasses React/Vue/Angular value tracking.
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          const newValue = clear ? text : (el.value || '') + text;
          if (setter) {
            if (clear) {
              setter.call(el, '');
              el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
              await beat(30);
            }
            setter.call(el, newValue);
          } else {
            el.value = newValue;
          }
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          return { success: false, error: `${describeEl(el)} is not a text field. Pick an input, textarea or editable element.` };
        }

        const result = { success: true, message: `Typed "${truncate(text, 30)}" into ${describeEl(el)}`, selector: cssPath(el) };
        if (params.pressEnter) {
          await beat(200);
          if (options.nativeEnter) {
            result.needsNativeEnter = true; // background sends a trusted Enter via CDP
          } else {
            await pressEnterOn(el, isContentEditable);
            result.message += ' and pressed Enter';
          }
        }
        return result;
      }

      case 'select': {
        const el = resolveElement({ ...params, text: undefined });
        if (el.tagName === 'SELECT') {
          await prepare(el);
        }
        return selectOption(el, params.value ?? params.text ?? params.option);
      }

      case 'scroll': {
        const dir = (params.direction || '').toLowerCase();
        const to = (params.to || '').toLowerCase();
        let target = null;
        if (params.id != null || params.selector) target = resolveElement({ id: params.id, selector: params.selector });
        if (target && !dir && !to) {
          target.scrollIntoView({ block: 'center', behavior: 'instant' });
          flashElement(target);
          return { success: true, message: `Scrolled ${describeEl(target)} into view` };
        }
        let scroller = null;
        if (target) {
          scroller = target.scrollHeight > target.clientHeight + 5 || target.scrollWidth > target.clientWidth + 5 ? target : findScroller(target);
        } else {
          scroller = findScroller(null);
        }
        const before = scrollMetrics(scroller);
        const amount = Number(params.amount) > 0 ? Number(params.amount) : Math.round(before.client * 0.8);
        const opts = { behavior: 'instant' };
        if (to === 'top' || to === 'bottom') {
          opts.top = to === 'top' ? 0 : before.height;
          scroller ? scroller.scrollTo(opts) : window.scrollTo(opts);
        } else {
          const map = { down: [0, amount], up: [0, -amount], left: [-amount, 0], right: [amount, 0] };
          const [x, y] = map[dir] || [0, amount];
          opts.left = x;
          opts.top = y;
          scroller ? scroller.scrollBy(opts) : window.scrollBy(opts);
        }
        await beat(120);
        const after = scrollMetrics(scroller);
        const moved = Math.round(Math.abs(after.top - before.top) + Math.abs(after.left - before.left));
        const pct = after.height > after.client ? Math.round((after.top / (after.height - after.client)) * 100) : 100;
        const where = scroller ? 'inner container' : 'page';
        if (!moved) {
          return { success: true, message: `Could not scroll the ${where} ${to || dir || 'down'} — already at the ${(to === 'top' || dir === 'up') ? 'top' : 'end'}.` };
        }
        return { success: true, message: `Scrolled the ${where} ${to ? 'to the ' + to : dir || 'down'} by ${moved}px (now at ${Math.min(100, Math.max(0, pct))}%).` };
      }

      case 'navigate': {
        const url = params.url;
        if (!url) return { success: false, error: 'No URL provided' };
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { success: false, error: `Refused to navigate to a ${parsed.protocol} URL. Only http/https are allowed.` };
          }
        } catch (e) {
          return { success: false, error: `Invalid URL: ${url}` };
        }
        window.location.href = url;
        return { success: true, message: `Navigating to ${url}` };
      }

      case 'read': {
        const maxChars = Math.min(Math.max(Number(params.maxChars) || 6000, 200), 20000);
        let target;
        if (params.id != null || params.text) {
          target = resolveElement({ id: params.id, text: params.text, selector: params.selector });
        } else {
          const selector = params.selector || 'body';
          try {
            target = document.querySelector(selector);
          } catch (e) {
            return { success: false, error: `Invalid selector: ${selector}` };
          }
          if (!target) return { success: false, error: `Element "${selector}" not found` };
        }
        let text;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
          text = isSensitiveField(target) ? '[hidden sensitive value]' : (target.value || '');
        } else {
          text = (target.innerText || target.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        }
        if (text.length > maxChars) text = text.slice(0, maxChars) + '…[truncated]';
        return { success: true, message: `Read ${text.length} characters from ${describeEl(target)}`, data: text || '(empty)' };
      }

      case 'read_page': {
        const maxChars = Math.min(Math.max(Number(params.maxChars) || 12000, 500), 30000);
        const root = document.body;
        if (!root) return { success: false, error: 'The page has no body yet.' };
        const text = extractReadable(root, maxChars, !!params.includeLinks);
        return { success: true, message: `Extracted ${text.length} characters of readable content from "${truncate(document.title, 60)}"`, data: text || '(no readable text found)' };
      }

      case 'hover': {
        const el = resolveElement(params);
        await prepare(el);
        const view = el.ownerDocument.defaultView || window;
        const { x, y } = centerOf(el);
        const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view };
        const PE = view.PointerEvent || PointerEvent;
        el.dispatchEvent(new PE('pointerover', { ...base, pointerType: 'mouse' }));
        el.dispatchEvent(new PE('pointerenter', { ...base, bubbles: false, pointerType: 'mouse' }));
        el.dispatchEvent(new MouseEvent('mouseover', base));
        el.dispatchEvent(new MouseEvent('mouseenter', { ...base, bubbles: false }));
        el.dispatchEvent(new MouseEvent('mousemove', base));
        return { success: true, message: `Hovered over ${describeEl(el)}`, selector: cssPath(el) };
      }

      case 'wait': {
        const ms = Math.min(Number(params.ms) || 1000, 10000);
        await sleep(ms);
        return { success: true, message: `Waited ${ms}ms` };
      }

      case 'wait_for': {
        const timeout = Math.min(Math.max(Number(params.timeoutMs) || 8000, 250), 15000);
        const gone = params.gone === true;
        const want = params.text ? norm(params.text) : null;
        const check = () => {
          if (params.selector) {
            let el = null;
            try { el = document.querySelector(params.selector); } catch (e) { return null; }
            return !!(el && isVisible(el));
          }
          if (want) return norm(document.body?.innerText || '').includes(want);
          return null;
        };
        if (check() === null) return { success: false, error: 'wait_for needs a valid "text" or "selector".' };
        const start = Date.now();
        while (Date.now() - start < timeout) {
          if (check() !== gone) {
            return { success: true, message: `${params.selector || `"${params.text}"`} ${gone ? 'disappeared' : 'appeared'} after ${Date.now() - start}ms` };
          }
          await sleep(250);
        }
        return { success: false, error: `Timed out after ${timeout}ms waiting for ${params.selector || `"${params.text}"`} to ${gone ? 'disappear' : 'appear'}.` };
      }

      case 'copy_to_clipboard': {
        const textToCopy = String(params.text ?? '');
        if (!textToCopy) return { success: false, error: 'No text provided to copy' };
        try {
          await navigator.clipboard.writeText(textToCopy);
          return { success: true, message: `Copied to clipboard: "${truncate(textToCopy, 50)}"` };
        } catch (e) {
          if (!document.body) return { success: false, error: 'Clipboard is not available on this page.' };
          const ta = document.createElement('textarea');
          ta.value = textToCopy;
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return ok
            ? { success: true, message: `Copied to clipboard: "${truncate(textToCopy, 50)}"` }
            : { success: false, error: 'The browser blocked clipboard access (the page is not focused).' };
        }
      }

      // Fallback when CDP is unavailable. Coordinates are CSS viewport pixels.
      case 'click_coordinate': {
        const x = Number(params.x), y = Number(params.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return { success: false, error: 'x and y coordinates are required' };
        const targetEl = document.elementFromPoint(x, y);
        if (!targetEl) return { success: false, error: `No element at (${x}, ${y})` };
        await animateCursorToPoint(x, y);
        await cursorClickPulse();
        const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
        targetEl.dispatchEvent(new PointerEvent('pointerdown', { ...base, pointerType: 'mouse', isPrimary: true }));
        targetEl.dispatchEvent(new MouseEvent('mousedown', base));
        targetEl.dispatchEvent(new PointerEvent('pointerup', { ...base, pointerType: 'mouse', isPrimary: true }));
        targetEl.dispatchEvent(new MouseEvent('mouseup', base));
        targetEl.dispatchEvent(new MouseEvent('click', base));
        return { success: true, message: `Clicked at (${x}, ${y}) on ${describeEl(targetEl)}` };
      }

      // Fallback keyboard dispatch when CDP is unavailable.
      case 'press_keys': {
        const keys = (Array.isArray(params.keys) ? params.keys : []).map(normalizeKey);
        if (!keys.length) return { success: false, error: 'press_keys requires a non-empty keys array' };
        const active = document.activeElement || document.body;
        const modMap = { Control: 'ctrlKey', Alt: 'altKey', Shift: 'shiftKey', Meta: 'metaKey' };
        const mods = {};
        const regular = [];
        for (const k of keys) {
          if (modMap[k]) mods[modMap[k]] = true;
          else regular.push(k);
        }
        for (const key of regular) {
          if (key === 'Enter' && !mods.ctrlKey && !mods.metaKey && active && active !== document.body) {
            await pressEnterOn(active, active.isContentEditable);
            continue;
          }
          const init = keyEventInit(key, mods);
          const down = new KeyboardEvent('keydown', init);
          active.dispatchEvent(down);
          if (key.length === 1) active.dispatchEvent(new KeyboardEvent('keypress', init));
          await sleep(30);
          active.dispatchEvent(new KeyboardEvent('keyup', init));
          // Synthetic Tab doesn't move focus; emulate it.
          if (key === 'Tab' && !down.defaultPrevented) {
            const list = focusableElements();
            const idx = list.indexOf(active);
            const next = list[(idx + (mods.shiftKey ? -1 : 1) + list.length) % list.length];
            if (next) next.focus();
          }
        }
        return { success: true, message: `Pressed keys: ${keys.join('+')} (synthetic events)` };
      }

      default:
        return { success: false, error: `Unknown or unsupported action type: ${type}` };
    }
  }

  // ---------------------------------------------------------------------------
  // Page info & sensitive-page detection
  // ---------------------------------------------------------------------------
  function getPageInfo() {
    return { url: window.location.href, title: document.title, domain: window.location.hostname };
  }

  const SENSITIVE_PATTERNS = [
    /\bbank/i, /\bpay(ment|pal)?\b/i, /checkout/i, /billing/i, /account.*settings/i,
    /\bpassword/i, /credit.?card/i, /\bwallet/i, /\btransfer/i
  ];

  function isSensitivePage() {
    const url = window.location.href;
    const title = document.title;
    if (SENSITIVE_PATTERNS.some(p => p.test(url) || p.test(title))) return true;
    return !!document.querySelector('input[autocomplete^="cc-"], input[autocomplete="one-time-code"]');
  }

  function viewportInfo() {
    const scroller = findScroller(null);
    const m = scrollMetrics(scroller);
    return { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1, scrollY: Math.round(m.top), scrollHeight: Math.round(m.height) };
  }

  // ---------------------------------------------------------------------------
  // Message handler
  // ---------------------------------------------------------------------------
  const onMessage = (request, sender, sendResponse) => {
    (async () => {
      try {
        switch (request.action) {
          case 'ping':
            sendResponse({ success: true, message: 'Content script is active' });
            break;

          case 'agent_started':
            if (typeof request.visual === 'boolean') visualEnabled = request.visual;
            if (request.speed) setSpeed(request.speed);
            agentActiveHere = true;
            showAgentUI();
            sendResponse({ success: true });
            break;

          case 'extractDOM': {
            if (typeof request.visual === 'boolean') visualEnabled = request.visual;
            if (request.speed) setSpeed(request.speed);
            if (request.agentActive) { agentActiveHere = true; showAgentUI(); }
            const { descriptors, totalCandidates, also, gone, omitted, overlay } = extractInteractiveElements({ smart: request.smart !== false, task: request.task || '', known: request.known || [] });
            sendResponse({
              success: true,
              data: {
                elements: descriptors,
                totalCandidates,
                docId: DOC_ID,
                also,
                gone,
                omitted,
                overlay,
                changedText: takeChangedText(),
                pageInfo: getPageInfo(),
                sensitive: isSensitivePage(),
                elementCount: descriptors.length,
                viewport: viewportInfo(),
                text: request.includeText ? visibleTextExcerpt(1500) : undefined
              }
            });
            break;
          }

          case 'ensureIndexed':
            if (!elementMap.size) extractInteractiveElements({ smart: false }); // saved loops may use plain reading-order ids
            sendResponse({ success: true, data: { count: elementMap.size } });
            break;

          case 'executeAction': {
            const result = await executeAction(request.actionData || {}, request.options || {});
            sendResponse({ success: result.success !== false, data: result, error: result.error });
            break;
          }

          case 'prepareNative': {
            if (typeof request.visual === 'boolean') visualEnabled = request.visual;
            if (request.speed) setSpeed(request.speed);
            const el = resolveElement(request.params || {});
            await prepare(el);
            const r = topRect(el);
            sendResponse({
              success: true,
              data: { x: Math.round(r.x + r.w / 2), y: Math.round(r.y + r.h / 2), label: describeEl(el), selector: cssPath(el) }
            });
            break;
          }

          case 'showMarks':
            showMarks();
            sendResponse({ success: true });
            break;

          case 'hideMarks':
            hideMarks();
            sendResponse({ success: true });
            break;

          case 'cleanup':
          case 'clearMarks':
            hideAgentUI();
            hideMarks();
            if (request.action === 'cleanup') { agentActiveHere = false; bar.finish(); }
            sendResponse({ success: true });
            break;

          case 'describe': {
            const elements = [];
            for (const id of (request.ids || []).slice(0, 20)) {
              const el = byId(id);
              if (el) elements.push(getElementDescriptor(el, Number(id), el.ownerDocument !== document));
            }
            sendResponse({ success: true, data: { elements } });
            break;
          }

          case 'checkExpect':
            sendResponse({ success: true, data: { met: checkExpectation(request.expect || {}) } });
            break;

          case 'waitForSettle':
            sendResponse({ success: true, ...(await waitForSettle(request.quietMs, request.maxMs)) });
            break;

          case 'bar':
            bar.update(request);
            sendResponse({ success: true });
            break;

          case 'getPageInfo':
            sendResponse({ success: true, data: getPageInfo() });
            break;

          case 'highlightElement':
            try {
              flashElement(resolveElement(request.selector ? { selector: request.selector, id: request.elementId } : request.elementId));
            } catch (e) { /* visual only */ }
            sendResponse({ success: true });
            break;

          case 'getElementCoords': {
            const src = resolveElement(request.sourceId);
            const tgt = resolveElement(request.targetId);
            if (!isInViewport(src)) src.scrollIntoView({ block: 'center', behavior: 'instant' });
            await sleep(60);
            const s = topRect(src), t = topRect(tgt);
            sendResponse({
              success: true,
              data: {
                sx: Math.round(s.x + s.w / 2), sy: Math.round(s.y + s.h / 2),
                tx: Math.round(t.x + t.w / 2), ty: Math.round(t.y + t.h / 2),
                html5: src.draggable === true || src.getAttribute('draggable') === 'true'
              }
            });
            break;
          }

          case 'html5DragDrop': {
            const src = resolveElement(request.sourceId);
            const tgt = resolveElement(request.targetId);
            const dt = new DataTransfer();
            const fire = (el, type) => {
              const { x, y } = centerOf(el);
              return el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, clientX: x, clientY: y }));
            };
            fire(src, 'dragstart');
            await sleep(50);
            fire(tgt, 'dragenter');
            fire(tgt, 'dragover');
            await sleep(50);
            fire(tgt, 'drop');
            fire(src, 'dragend');
            sendResponse({ success: true, data: { success: true, message: `Dragged ${describeEl(src)} onto ${describeEl(tgt)} (HTML5 drag events)` } });
            break;
          }

          default:
            sendResponse({ success: false, error: `Unknown action: ${request.action}` });
        }
      } catch (error) {
        sendResponse({ success: false, error: error.message, data: { success: false, error: error.message } });
      }
    })();
    return true; // keep the channel open for the async response
  };

  // ===========================================================================
  // v3 "Flow": settle detection, user takeover, on-page command bar, annotations
  // ===========================================================================
  let navPending = false;      // a navigation started (beforeunload/pagehide fired)
  let agentActiveHere = false; // the agent is working in this tab
  const markNav = () => { navPending = true; };
  window.addEventListener('beforeunload', markNav, true);
  window.addEventListener('pagehide', markNav, true);

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function isOwnNode(n) {
    const el = n && (n.nodeType === 1 ? n : n.parentElement);
    if (!el) return false;
    return el.id === 'onyx-bar-host' || el.id === 'onyx-annot-host' || isOwnUi(el) || !!(el.closest && el.closest('#onyx-bar-host, #onyx-annot-host, #ai-agent-marks'));
  }

  // Resolve when the page stops changing: no DOM mutations for quietMs (or
  // maxMs elapsed). Reports early if a navigation started.
  // Remember what an action changed, wherever it is on the page (a cart counter in
  // the header, a toast...), so the next view can report it.
  let watch = null; // { mo, hits: Map(node -> count) }
  function watchChanges() {
    if (watch) watch.mo.disconnect();
    const hits = new Map();
    const mo = new MutationObserver(muts => {
      for (const m of muts) {
        if (hits.size > 300 && !hits.has(m.target)) continue;
        if (!isOwnNode(m.target)) hits.set(m.target, (hits.get(m.target) || 0) + 1);
      }
    });
    try { mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true }); } catch (e) { return; }
    watch = { mo, hits };
  }
  function takeChangedText() {
    if (!watch) return [];
    watch.mo.disconnect();
    const hits = watch.hits;
    watch = null;
    const out = [];
    for (const [node, count] of hits) {
      if (out.length >= 6) break;
      const el = node.nodeType === 1 ? node : node.parentElement;
      if (count > 6 || !el || !el.isConnected || SKIP_READ_TAGS.has(el.tagName) || !isVisible(el)) continue; // tickers aren't results
      const t = (el.textContent || '').slice(0, 400).replace(/\s+/g, ' ').trim();
      if (t.length < 2 || t.length > 160 || out.includes(t)) continue; // big containers show up in the list/text instead
      out.push(t);
    }
    return out;
  }

  let busyBefore = 0; // visible loading indicators before the latest action
  function busyCount() {
    let n = 0;
    for (const el of document.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="spinner" i],[class*="skeleton" i],[class*="loading" i]')) {
      if (n > 20) break;
      if (!isOwnNode(el) && isVisible(el) && isInViewport(el)) n++;
    }
    return n;
  }
  function waitForSettle(quietMs = 220, maxMs = 2000) {
    quietMs = Math.max(50, Math.min(Number(quietMs) || 220, 2000));
    maxMs = Math.max(quietMs, Math.min(Number(maxMs) || 2000, 10000));
    return new Promise(resolve => {
      if (navPending) return resolve({ navigating: true });
      const start = performance.now();
      const startUrl = location.href;
      let last = start, done = false;
      // Counters, players and animations change the same node over and over; that
      // isn't "still loading". Only a node's first few changes reset the clock.
      const changes = new Map();
      const mo = new MutationObserver(muts => {
        const batch = new Set();
        for (const m of muts) if (!isOwnNode(m.target)) batch.add(m.target);
        for (const n of batch) {
          const c = (changes.get(n) || 0) + 1;
          changes.set(n, c);
          if (c <= 2) last = performance.now();
        }
      });
      try {
        mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      } catch (e) { /* ignore */ }
      const finish = (r) => {
        if (done) return;
        done = true;
        mo.disconnect();
        clearInterval(t);
        resolve(r);
      };
      const t = setInterval(() => {
        const now = performance.now();
        if (navPending) return finish({ navigating: true });
        if (document.readyState === 'loading' && now - start < maxMs) return;
        // A loading indicator that wasn't there before the action: keep waiting.
        if (now - last >= quietMs && now - start < maxMs && busyCount() > busyBefore) return;
        if (now - last >= quietMs) finish({ settled: true, waitedMs: Math.round(now - start), urlChanged: location.href !== startUrl });
        else if (now - start >= maxMs) finish({ settled: false, waitedMs: Math.round(now - start), urlChanged: location.href !== startUrl });
      }, 30);
    });
  }

  function sendBg(msg) {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* orphaned script */ }
  }

  // ---------------------------------------------------------------------------
  // Command bar (closed shadow DOM so page CSS can't touch it and the agent's
  // own element extraction can't see it)
  // ---------------------------------------------------------------------------
  const bar = (() => {
    let host = null, root = null, els = {}, state = 'idle', dismissed = false, hideTimer = null, cdTimer = null;
    const CSS = `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      .wrap { position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 24px) scale(.96); opacity: 0; z-index: 2147483647;
        transition: transform .38s cubic-bezier(.2,.9,.25,1.2), opacity .25s ease; pointer-events: none; }
      .wrap.on { transform: translate(-50%, 0) scale(1); opacity: 1; pointer-events: auto; }
      .bar { display: flex; align-items: center; gap: 10px; min-width: 320px; max-width: min(640px, 92vw); padding: 8px 8px 8px 12px;
        border-radius: 999px; color: #E8F1FF; background: rgba(12, 16, 26, .82); backdrop-filter: blur(16px) saturate(1.4);
        -webkit-backdrop-filter: blur(16px) saturate(1.4); border: 1px solid rgba(120, 170, 255, .22);
        box-shadow: 0 10px 40px rgba(0, 0, 0, .45), 0 0 0 1px rgba(0,0,0,.2), 0 0 30px rgba(0, 150, 255, .18); position: relative; overflow: hidden; }
      .bar::before { content: ""; position: absolute; inset: -1px; border-radius: inherit; padding: 1px; pointer-events: none;
        background: linear-gradient(90deg, transparent, rgba(0,180,255,.9), rgba(140,90,255,.9), transparent); background-size: 200% 100%;
        -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude;
        animation: sweep 2.4s linear infinite; opacity: .0; transition: opacity .3s; }
      .wrap[data-state="thinking"] .bar::before, .wrap[data-state="acting"] .bar::before, .wrap[data-state="working"] .bar::before { opacity: 1; }
      @keyframes sweep { from { background-position: 200% 0; } to { background-position: -200% 0; } }
      .orb { width: 22px; height: 22px; border-radius: 50%; flex: none; position: relative;
        background: conic-gradient(from 0deg, #00C2FF, #7B5CFF, #00E0B8, #00C2FF); animation: spin 1.1s linear infinite;
        box-shadow: 0 0 14px rgba(0, 190, 255, .7); }
      .orb::after { content: ""; position: absolute; inset: 4px; border-radius: 50%; background: #0C101A; }
      .wrap[data-state="acting"] .orb { animation: spin .55s linear infinite, pulse .9s ease-in-out infinite; }
      .wrap[data-state="paused"] .orb, .wrap[data-state="waiting"] .orb, .wrap[data-state="countdown"] .orb { animation: breathe 1.6s ease-in-out infinite; background: conic-gradient(#FFB020, #FF7A00, #FFB020); box-shadow: 0 0 14px rgba(255,160,0,.7); }
      .wrap[data-state="done"] .orb { animation: pop .45s cubic-bezier(.2,.9,.3,1.4); background: #10D07A; box-shadow: 0 0 16px rgba(16,208,122,.8); }
      .wrap[data-state="done"] .orb::after { content: "✓"; inset: 0; background: none; color: #04170D; font: 800 13px/22px system-ui; text-align: center; }
      .wrap[data-state="error"] .orb, .wrap[data-state="stopped"] .orb { animation: none; background: #FF4D6A; box-shadow: 0 0 14px rgba(255,77,106,.7); }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes pulse { 0%,100% { box-shadow: 0 0 10px rgba(0,190,255,.6); } 50% { box-shadow: 0 0 22px rgba(0,230,255,1); } }
      @keyframes breathe { 0%,100% { transform: scale(.9); } 50% { transform: scale(1.05); } }
      @keyframes pop { 0% { transform: scale(.3); } 70% { transform: scale(1.2); } 100% { transform: scale(1); } }
      .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
      .task { font-size: 10.5px; letter-spacing: .02em; color: #8FA3C0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .status { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; animation: in .28s ease; }
      @keyframes in { from { opacity: 0; transform: translateY(6px); filter: blur(2px); } to { opacity: 1; transform: none; filter: none; } }
      .chip { font-size: 10.5px; font-weight: 700; color: #9CC8FF; background: rgba(0,150,255,.14); border: 1px solid rgba(0,150,255,.3); padding: 2px 7px; border-radius: 999px; flex: none; }
      button { all: unset; cursor: pointer; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; color: #CFE0FF; flex: none;
        background: rgba(255,255,255,.06); transition: background .15s, transform .15s; }
      button:hover { background: rgba(255,255,255,.14); transform: translateY(-1px); }
      button:active { transform: scale(.92); }
      button.stop { background: rgba(255,77,106,.18); color: #FF8FA2; }
      button.stop:hover { background: rgba(255,77,106,.32); }
      button.pill { width: auto; padding: 0 12px; height: 28px; border-radius: 999px; font-size: 12px; font-weight: 700; }
      button.go { background: #FFB020; color: #1A1000; }
      .steer { display: none; flex: 1; }
      .steer input { all: unset; width: 100%; font-size: 13px; color: #fff; padding: 6px 10px; border-radius: 999px; background: rgba(255,255,255,.08); }
      .wrap.steering .steer { display: flex; }
      .wrap.steering .txt { display: none; }
      .cd { position: absolute; left: 0; bottom: 0; height: 3px; background: linear-gradient(90deg, #FFB020, #FF7A00); width: 0; }
      .cdrow { display: none; gap: 6px; }
      .wrap[data-state="countdown"] .cdrow { display: flex; }
      .wrap[data-state="countdown"] .ctl { display: none; }
      .ctl { display: flex; gap: 6px; }
      .wrap[data-state="done"] .ctl .pause, .wrap[data-state="done"] .ctl .steerbtn, .wrap[data-state="done"] .ctl .stop,
      .wrap[data-state="error"] .ctl .pause, .wrap[data-state="stopped"] .ctl .pause { display: none; }
      .x { width: 22px; height: 22px; font-size: 13px; background: transparent; color: #6F819C; }
      .hint { position: absolute; left: 50%; bottom: calc(100% + 8px); transform: translateX(-50%); font-size: 11px; color: #fff; background: rgba(0,0,0,.75); padding: 4px 10px; border-radius: 999px; white-space: nowrap; opacity: 0; transition: opacity .2s; pointer-events: none; }
      .hint.on { opacity: 1; }
      @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
    `;
    const ICON = {
      pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
      play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
      stop: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
      steer: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>'
    };
    function build() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.id = 'onyx-bar-host';
      root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>${CSS}</style>
        <div class="wrap" data-state="idle">
          <div class="hint">Press Esc again to stop</div>
          <div class="bar">
            <div class="orb"></div>
            <div class="txt"><div class="task"></div><div class="status">Starting…</div></div>
            <div class="steer"><input type="text" placeholder="Tell Onyx what to change… (Enter)" maxlength="500"></div>
            <span class="chip" hidden></span>
            <div class="ctl">
              <button class="steerbtn" title="Steer">${ICON.steer}</button>
              <button class="pause" title="Pause">${ICON.pause}</button>
              <button class="stop" title="Stop (Esc Esc)">${ICON.stop}</button>
            </div>
            <div class="cdrow"><button class="pill cancel">Cancel</button><button class="pill go">Do it now</button></div>
            <button class="x" title="Hide">✕</button>
            <div class="cd"></div>
          </div>
        </div>`;
      const q = (sel) => root.querySelector(sel);
      els = { wrap: q('.wrap'), task: q('.task'), status: q('.status'), chip: q('.chip'), pause: q('.pause'), stop: q('.stop'), steerBtn: q('.steerbtn'),
        steer: q('.steer input'), cancel: q('.cancel'), go: q('.go'), x: q('.x'), cd: q('.cd'), hint: q('.hint') };
      els.pause.addEventListener('click', () => sendBg({ type: 'onyx_bar', cmd: state === 'paused' ? 'resume' : 'pause' }));
      els.stop.addEventListener('click', () => sendBg({ type: 'onyx_bar', cmd: 'stop' }));
      els.cancel.addEventListener('click', () => sendBg({ type: 'onyx_bar', cmd: 'cancel_countdown' }));
      els.go.addEventListener('click', () => sendBg({ type: 'onyx_bar', cmd: 'go_countdown' }));
      els.x.addEventListener('click', () => { dismissed = true; hide(); });
      els.steerBtn.addEventListener('click', () => { els.wrap.classList.add('steering'); els.steer.focus(); });
      els.steer.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && els.steer.value.trim()) {
          sendBg({ type: 'onyx_bar', cmd: 'steer', text: els.steer.value.trim() });
          els.steer.value = '';
          els.wrap.classList.remove('steering');
          setStatus('Got it — adjusting…');
        } else if (e.key === 'Escape') {
          els.wrap.classList.remove('steering');
        }
      });
      els.steer.addEventListener('blur', () => setTimeout(() => els.wrap?.classList.remove('steering'), 150));
      document.documentElement.appendChild(host);
    }
    function setStatus(text) {
      if (!els.status || !text || els.status.textContent === text) return;
      const fresh = els.status.cloneNode(false);
      fresh.textContent = text;
      els.status.replaceWith(fresh);
      els.status = fresh;
    }
    function show() {
      if (dismissed) return;
      build();
      clearTimeout(hideTimer);
      requestAnimationFrame(() => els.wrap.classList.add('on'));
    }
    function hide() {
      clearTimeout(hideTimer);
      if (els.wrap) els.wrap.classList.remove('on');
    }
    function setState(st) {
      state = st;
      if (!els.wrap) return;
      els.wrap.dataset.state = st;
      els.pause.innerHTML = st === 'paused' ? ICON.play : ICON.pause;
      els.pause.title = st === 'paused' ? 'Resume' : 'Pause';
    }
    function countdown(cd) {
      clearInterval(cdTimer);
      if (!cd) {
        if (state === 'countdown') setState('working');
        els.cd && (els.cd.style.transition = 'none', els.cd.style.width = '0');
        return;
      }
      setState('countdown');
      const end = Date.now() + cd.ms;
      setStatus(`Sending soon: ${cd.description}`);
      els.cd.style.transition = 'none';
      els.cd.style.width = '100%';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        els.cd.style.transition = `width ${cd.ms}ms linear`;
        els.cd.style.width = '0';
      }));
      const tick = () => {
        const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
        els.go.textContent = left ? `Do it now (${left})` : 'Do it now';
      };
      tick();
      cdTimer = setInterval(tick, 200);
    }
    return {
      get host() { return host; },
      update(r) {
        if (r.show) dismissed = false;
        if (!agentActiveHere && !r.show && !['done', 'error', 'stopped'].includes(r.state)) return;
        show();
        if (!els.wrap) return;
        if (r.task) els.task.textContent = r.task;
        if (r.state) setState(r.state);
        if (r.text) setStatus(r.text);
        if (r.summary && r.state === 'done') setStatus(`Done — ${r.summary}`);
        if (r.step) { els.chip.hidden = false; els.chip.textContent = `Step ${r.step}`; }
        if ('countdown' in r) countdown(r.countdown);
        if (['done', 'error', 'stopped'].includes(r.state)) {
          clearTimeout(hideTimer);
          hideTimer = setTimeout(hide, r.state === 'done' ? 4500 : 3000);
        }
      },
      finish() {
        countdown(null);
        if (['done', 'error', 'stopped'].includes(state)) return; // linger, auto-hides
        hide();
      },
      escHint() {
        if (!els.hint) return;
        els.hint.classList.add('on');
        setTimeout(() => els.hint && els.hint.classList.remove('on'), 1000);
      },
      remove() { clearInterval(cdTimer); clearTimeout(hideTimer); host?.remove(); host = null; els = {}; }
    };
  })();

  // ---------------------------------------------------------------------------
  // User takeover: real (trusted) input on the page pauses the agent; Esc twice stops it.
  // ---------------------------------------------------------------------------
  let lastActivitySent = 0, lastEsc = 0, moveAccum = 0, moveStart = 0, lastMove = null;
  function fromOwnUi(e) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    return (bar.host && path.includes(bar.host)) || (annot.host && path.includes(annot.host));
  }
  function reportActivity(kind) {
    if (!agentActiveHere) return;
    const now = Date.now();
    if (now - lastActivitySent < 350) return;
    lastActivitySent = now;
    sendBg({ type: 'onyx_user_activity', kind });
  }
  const onKeyActivity = (e) => {
    if (!e.isTrusted || !agentActiveHere || fromOwnUi(e)) return;
    if (e.key === 'Escape') {
      const now = Date.now();
      if (now - lastEsc < 1000) { lastEsc = 0; sendBg({ type: 'onyx_stop' }); return; }
      lastEsc = now;
      bar.escHint();
      return;
    }
    reportActivity('key');
  };
  const onPointerActivity = (e) => { if (e.isTrusted && agentActiveHere && !fromOwnUi(e)) reportActivity('pointer'); };
  const onWheelActivity = (e) => { if (e.isTrusted && agentActiveHere && !fromOwnUi(e)) reportActivity('wheel'); };
  const onMoveActivity = (e) => {
    if (!e.isTrusted || !agentActiveHere || fromOwnUi(e)) return;
    const now = performance.now();
    if (!lastMove || now - moveStart > 300) { moveStart = now; moveAccum = 0; }
    else moveAccum += Math.hypot(e.clientX - lastMove.x, e.clientY - lastMove.y);
    lastMove = { x: e.clientX, y: e.clientY };
    if (moveAccum > 40) { moveAccum = 0; reportActivity('mouse'); }
  };
  window.addEventListener('keydown', onKeyActivity, true);
  window.addEventListener('pointerdown', onPointerActivity, true);
  window.addEventListener('wheel', onWheelActivity, { capture: true, passive: true });
  window.addEventListener('mousemove', onMoveActivity, { capture: true, passive: true });

  // ---------------------------------------------------------------------------
  // Annotations: circles, boxes and arrows drawn over the page to SHOW the user
  // something. They follow their element while scrolling and stay until cleared.
  // ---------------------------------------------------------------------------
  const annot = (() => {
    let host = null, root = null, layer = null, raf = 0;
    const items = [];
    const CSS = `
      :host { all: initial; }
      .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
      .a { position: fixed; pointer-events: none; }
      svg { position: absolute; inset: 0; overflow: visible; filter: drop-shadow(0 0 6px rgba(255, 64, 129, .55)); }
      .stroke { fill: none; stroke: #FF4081; stroke-width: 3.5; stroke-linecap: round; stroke-linejoin: round;
        stroke-dasharray: var(--len); stroke-dashoffset: var(--len); animation: draw .7s cubic-bezier(.6,.1,.3,1) forwards; }
      @keyframes draw { to { stroke-dashoffset: 0; } }
      .label { position: absolute; left: 0; top: 100%; margin-top: 8px; pointer-events: auto; display: flex; align-items: center; gap: 6px;
        font: 600 13px/1.3 ui-sans-serif, system-ui, sans-serif; color: #fff; background: #FF4081; padding: 6px 8px 6px 10px; border-radius: 10px;
        box-shadow: 0 6px 20px rgba(255, 64, 129, .45); width: max-content; max-width: min(280px, 80vw); opacity: 0; transform: translateY(-4px);
        animation: lab .3s .45s ease forwards; }
      .label.up { top: auto; bottom: 100%; margin: 0 0 8px; }
      @keyframes lab { to { opacity: 1; transform: none; } }
      .label button { all: unset; cursor: pointer; font-size: 12px; opacity: .8; padding: 0 2px; }
      .label button:hover { opacity: 1; }
      @media (prefers-reduced-motion: reduce) { .stroke { animation: none; stroke-dashoffset: 0; } .label { animation: none; opacity: 1; transform: none; } }
    `;
    function build() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.id = 'onyx-annot-host';
      root = host.attachShadow({ mode: 'closed' });
      root.innerHTML = `<style>${CSS}</style><div class="layer"></div>`;
      layer = root.querySelector('.layer');
      document.documentElement.appendChild(host);
    }
    function rectOf(item) {
      if (item.el) {
        if (!item.el.isConnected) return null;
        const r = topRect(item.el);
        return { x: r.x, y: r.y, w: r.w, h: r.h };
      }
      return { x: item.x - 20, y: item.y - 20, w: 40, h: 40 };
    }
    function place(item) {
      const r = rectOf(item);
      if (!r) { item.node.style.display = 'none'; return; }
      item.node.style.display = '';
      const pad = item.shape === 'arrow' ? 0 : 10;
      item.node.style.left = (r.x - pad) + 'px';
      item.node.style.top = (r.y - pad) + 'px';
      item.node.style.width = (r.w + pad * 2) + 'px';
      item.node.style.height = (r.h + pad * 2) + 'px';
      const lab = item.node.querySelector('.label');
      if (lab) lab.classList.toggle('up', r.y + r.h + 60 > window.innerHeight);
    }
    function loop() {
      items.forEach(place);
      raf = items.length ? requestAnimationFrame(loop) : 0;
    }
    function draw({ el, x, y, label, shape }) {
      build();
      shape = ['circle', 'box', 'arrow'].includes(shape) ? shape : 'circle';
      const node = document.createElement('div');
      node.className = 'a';
      const item = { el, x, y, shape, node };
      items.push(item);
      layer.appendChild(node);
      place(item);
      const w = parseFloat(node.style.width) || 40, h = parseFloat(node.style.height) || 40;
      let path, len;
      if (shape === 'box') {
        path = `<rect class="stroke" x="0" y="0" width="${w}" height="${h}" rx="10"/>`;
        len = 2 * (w + h);
      } else if (shape === 'arrow') {
        // Arrow coming in from the upper-left (or lower-left near the top edge).
        const fromTop = (parseFloat(node.style.top) || 0) > 90;
        const sx = -70, sy = fromTop ? -60 : h + 60, ex = Math.min(w / 2, 18), ey = fromTop ? -4 : h + 4;
        path = `<path class="stroke" d="M${sx},${sy} Q${sx + 10},${(sy + ey) / 2} ${ex},${ey} M${ex - 12},${ey + (fromTop ? -4 : 4)} L${ex},${ey} L${ex - 3},${ey + (fromTop ? -14 : 14)}"/>`;
        len = Math.hypot(ex - sx, ey - sy) * 1.3 + 40;
      } else {
        path = `<ellipse class="stroke" cx="${w / 2}" cy="${h / 2}" rx="${w / 2 + 4}" ry="${h / 2 + 4}" transform="rotate(-2 ${w / 2} ${h / 2})"/>`;
        len = Math.PI * (w + h) * 0.55 + 20;
      }
      node.innerHTML = `<svg width="${w}" height="${h}" style="--len:${Math.ceil(len)}">${path}</svg>`;
      node.querySelector('.stroke').style.setProperty('--len', Math.ceil(len));
      if (label) {
        const lab = document.createElement('div');
        lab.className = 'label';
        lab.textContent = String(label).slice(0, 200);
        const close = document.createElement('button');
        close.textContent = '✕';
        close.title = 'Dismiss';
        close.addEventListener('click', () => remove(item));
        lab.appendChild(close);
        node.appendChild(lab);
      }
      if (!raf) raf = requestAnimationFrame(loop);
      return item;
    }
    function remove(item) {
      const i = items.indexOf(item);
      if (i > -1) items.splice(i, 1);
      item.node.remove();
    }
    function clear() {
      items.splice(0).forEach(it => it.node.remove());
    }
    return { get host() { return host; }, draw, clear, count: () => items.length, removeAll() { clear(); host?.remove(); host = null; } };
  })();

  chrome.runtime.onMessage.addListener(onMessage);

  window[INSTANCE_KEY] = {
    isAlive: () => {
      try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; }
    },
    teardown: () => {
      try { chrome.runtime.onMessage.removeListener(onMessage); } catch (e) { /* orphaned */ }
      hideMarks();
      agentAura?.remove();
      agentCursor?.remove();
      document.getElementById('ai-agent-custom-styles')?.remove();
      try { watch?.mo.disconnect(); bar.remove(); annot.removeAll(); } catch (e) { /* ignore */ }
      window.removeEventListener('beforeunload', markNav, true);
      window.removeEventListener('pagehide', markNav, true);
      window.removeEventListener('keydown', onKeyActivity, true);
      window.removeEventListener('pointerdown', onPointerActivity, true);
      window.removeEventListener('wheel', onWheelActivity, true);
      window.removeEventListener('mousemove', onMoveActivity, true);
    }
  };
})();
