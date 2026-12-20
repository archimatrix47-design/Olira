// A stand-in for the browser page, just big enough to run the staff figure screens
// (dashboard, report, pipeline, team performance, insights) in Node and read what they
// wrote. Elements asked for by selector exist from the first time they are asked for.
// Used by test/figures.test.js and test/product-figures.test.js; holds no test itself.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

// the build lets a script import a .json file as it is; Node asks for more, so it is told here
registerHooks({ load: (url, context, next) => (/\/src\/.*\.json$/.test(url) ? { format: 'module', source: `export default ${readFileSync(new URL(url), 'utf8')}`, shortCircuit: true } : next(url, context)) });

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.kids = []; this.attrs = {}; this.dataset = {}; this.value = ''; this.hidden = false; this.checked = false;
    this.style = { setProperty() {} }; this.className = ''; this.clientWidth = 900; this.scrollWidth = 900; this.scrollLeft = 0; this.found = new Map();
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  append(...c) { this.kids.push(...c); }
  replaceChildren(...c) { this.kids = c; }
  remove() {} focus() {} click() {} scrollIntoView() {}
  addEventListener() {} removeEventListener() {}
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  toggleAttribute() {} closest() { return null; } matches() { return false; }
  get children() { return this.kids.filter((k) => k instanceof FakeElement); }
  get firstElementChild() { return this.children[0] || null; }
  querySelector(sel) { if (!this.found.has(sel)) this.found.set(sel, new FakeElement()); return this.found.get(sel); }
  querySelectorAll() { return []; }
  get textContent() { return this.kids.map((k) => (k instanceof FakeElement ? k.textContent : String(k))).join(' '); }
  set textContent(v) { this.kids = [String(v)]; }
}

/** Put the stand-in in place. `answers`: what the server says, by path (without its query). */
export function fakePage(answers = {}) {
  const page = new FakeElement('html');
  page.createElement = (t) => new FakeElement(t);
  page.createElementNS = (_, t) => new FakeElement(t);
  page.body = new FakeElement('body'); page.documentElement = new FakeElement('html');
  const missing = [];
  Object.assign(globalThis, {
    document: page, location: { hash: '', reload() {} }, history: { replaceState() {} }, innerWidth: 1366, addEventListener() {}, removeEventListener() {},
    CSS: { escape: (s) => String(s) }, ResizeObserver: class { observe() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => 'token', setItem() {}, removeItem() {} },
    fetch: async (url) => {
      const path = String(url).split('?')[0];
      if (!(path in answers)) missing.push(path);
      const body = typeof answers[path] === 'function' ? answers[path](url) : answers[path];
      return { ok: path in answers, status: path in answers ? 200 : 404, json: async () => body ?? {} };
    },
  });
  return {
    missing,
    at: (hash) => { globalThis.location.hash = hash; },
    set: (sel, value) => { page.querySelector(sel).value = value; },
    /** The words in one element, spaces made single. */
    text: (sel) => page.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(),
    /** The table rows in one element, each as its cells' words. */
    rows: (sel) => {
      const out = [];
      const walk = (n) => { for (const k of n.children) { if (k.tagName === 'TR') out.push(k.children.map((c) => c.textContent.replace(/\s+/g, ' ').trim())); else walk(k); } };
      walk(page.querySelector(sel));
      return out;
    },
  };
}
