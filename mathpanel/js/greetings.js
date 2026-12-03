/* Ganita welcome-screen greetings and starter chips.
 * Pure, synchronous selection logic: it never touches the network and never throws.
 * Pool entries: { t: "text with optional {name}", when?: "morning|afternoon|evening|night", name?: true }
 */
(function (root) {
  'use strict';
  const G = root.Ganita = root.Ganita || {};
  const RECENT_MAX = 10;

  // Tiny fallback so the welcome screen works even if the JSON file cannot be read.
  const FALLBACK = [
    { t: 'What are we solving today?' }, { t: 'Ready when you are.' },
    { t: "Stuck on a problem? Let's untangle it." }, { t: 'What shall we figure out?' },
    { t: 'Pick a problem, any problem.' }, { t: 'Numbers ready. Are you?' },
    { t: "Let's make maths make sense." }, { t: 'What would you like to learn?' },
    { t: 'Bring me your trickiest question.' }, { t: 'One step at a time. Where do we start?' },
    { t: 'Got an equation on your mind?' }, { t: 'Show me what you are working on.' }
  ];
  const FALLBACK_CHIPS = [
    { topic: 'Algebra', level: 'all', text: 'Solve 2x + 5 = 17 step by step' },
    { topic: 'Calculus', level: 'all', text: 'Explain what a derivative really means' },
    { topic: 'Geometry', level: 'all', text: 'Why is the angle sum of a triangle 180°?' },
    { topic: 'Probability', level: 'all', text: 'What is the chance of two sixes with two dice?' }
  ];

  function period(hour) {
    if (hour >= 5 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 22) return 'evening';
    return 'night';
  }
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /**
   * Pick a greeting.
   * @returns {{text:string, key:string, recent:string[]}} recent is the updated last-10 list (keys).
   */
  function pickGreeting({ pool, extra = [], recent = [], name = '', hour = 12, rand = Math.random } = {}) {
    try {
      const all = (pool && pool.length ? pool : FALLBACK).concat((extra || []).map(t => (typeof t === 'string' ? { t } : t)));
      const now = period(hour);
      const hasName = !!String(name || '').trim();
      const recentSet = new Set((recent || []).map(norm));
      const fits = g => g && g.t && (!g.when || g.when === now) && (!g.name || hasName);
      let cands = all.filter(g => fits(g) && !recentSet.has(norm(g.t)));
      if (!cands.length) cands = all.filter(g => g && g.t && !g.name && !recentSet.has(norm(g.t)));
      if (!cands.length) cands = FALLBACK.filter(g => !recentSet.has(norm(g.t)));
      if (!cands.length) cands = FALLBACK;
      const g = cands[Math.floor(rand() * cands.length) % cands.length];
      const text = g.t.replace(/\{name\}/g, String(name).trim().split(/\s+/)[0] || '');
      const next = [g.t].concat((recent || []).filter(r => norm(r) !== norm(g.t))).slice(0, RECENT_MAX);
      return { text, key: g.t, recent: next };
    } catch {
      return { text: 'What are we solving today?', key: 'What are we solving today?', recent: recent || [] };
    }
  }

  /** Pick n starter chips for the level, no duplicates, avoiding the previously shown ones when possible. */
  function pickStarters({ pool, level = 'all', n = 4, previous = [], rand = Math.random } = {}) {
    try {
      const all = pool && pool.length ? pool : FALLBACK_CHIPS;
      const prev = new Set(previous || []);
      let cands = all.filter(c => c.level === 'all' || !level || level === 'all' || c.level === level || (Array.isArray(c.level) && c.level.includes(level)));
      if (cands.length < n) cands = all.slice();
      const fresh = cands.filter(c => !prev.has(c.text));
      const src = fresh.length >= n ? fresh : cands;
      const copy = src.slice();
      for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
      // Prefer topic variety: one per topic first.
      const out = [], topics = new Set();
      for (const c of copy) { if (out.length >= n) break; if (!topics.has(c.topic)) { out.push(c); topics.add(c.topic); } }
      for (const c of copy) { if (out.length >= n) break; if (!out.includes(c)) out.push(c); }
      return out;
    } catch { return FALLBACK_CHIPS.slice(0, n); }
  }

  /** Strictly validate AI-generated greetings. Returns only the valid, new ones. */
  function validateAiGreetings(raw, existing = []) {
    let arr;
    try {
      let s = String(raw || '').trim();
      s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      arr = JSON.parse(s);
    } catch { return []; }
    if (!Array.isArray(arr)) return [];
    const seen = new Set(existing.map(e => norm(typeof e === 'string' ? e : e.t)));
    const out = [];
    const emojiRe = /\p{Extended_Pictographic}/gu;
    for (const item of arr) {
      if (typeof item !== 'string') continue;
      const t = item.trim().replace(/\s+/g, ' ');
      if (t.length < 4 || t.length >= 60) continue;
      if (/[*_`#<>\[\]{}|\\]|https?:|www\.|\.com\b/i.test(t)) continue;
      if ((t.match(emojiRe) || []).length > 1) continue;
      if (/\b(as an ai|language model|i cannot)\b/i.test(t)) continue;
      const k = norm(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out;
  }

  const AI_PROMPT = 'Write 20 new, short, friendly greetings for the empty start screen of a maths tutoring app. ' +
    'Each must be under 60 characters, plain text, no markdown, no links, no emoji, no names. Vary the tone ' +
    '(encouraging, curious, calm, playful). Reply with ONLY a JSON array of strings.';

  G.greetings = { pickGreeting, pickStarters, validateAiGreetings, period, FALLBACK, FALLBACK_CHIPS, AI_PROMPT, RECENT_MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = G.greetings;
})(typeof globalThis !== 'undefined' ? globalThis : this);
