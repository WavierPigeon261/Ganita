const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Gr = require('../../mathpanel/js/greetings.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../../mathpanel/data/greetings.json'), 'utf8'));
const starters = JSON.parse(fs.readFileSync(path.join(__dirname, '../../mathpanel/data/starters.json'), 'utf8'));

test('pool sizes meet the spec (>=60 greetings, >=30 starters, all 7 topics)', () => {
  assert.ok(data.greetings.length >= 60, 'greetings: ' + data.greetings.length);
  assert.ok(starters.starters.length >= 30);
  const topics = new Set(starters.starters.map(s => s.topic));
  for (const t of ['Algebra', 'Calculus', 'Geometry', 'Trigonometry', 'Statistics', 'Probability', 'Number theory']) assert.ok(topics.has(t), t);
  for (const w of ['morning', 'afternoon', 'evening', 'night']) assert.ok(data.greetings.some(g => g.when === w), w);
  assert.ok(data.greetings.some(g => g.name));
});

test('never repeats within the last 10 (1000 picks, every hour, with and without name)', () => {
  for (const name of ['', 'Asha']) {
    for (let hour = 0; hour < 24; hour += 3) {
      let recent = [];
      const window = [];
      for (let i = 0; i < 1000; i++) {
        const r = Gr.pickGreeting({ pool: data.greetings, recent, name, hour });
        assert.ok(!window.slice(-10).includes(r.key), `repeat of "${r.key}" at pick ${i}, hour ${hour}`);
        window.push(r.key);
        recent = r.recent;
        assert.ok(recent.length <= 10);
        if (!name) assert.ok(!r.text.includes('{name}'));
        if (name && r.key.includes('{name}')) assert.ok(r.text.includes('Asha'));
      }
    }
  }
});

test('respects time of day', () => {
  for (let i = 0; i < 200; i++) {
    const r = Gr.pickGreeting({ pool: data.greetings, hour: 8 });
    const g = data.greetings.find(x => x.t === r.key);
    assert.ok(!g.when || g.when === 'morning');
  }
});

test('never throws or blocks with broken inputs (offline / empty store / corrupt data)', () => {
  const t0 = Date.now();
  for (const bad of [undefined, null, [], [null, {}], 'x']) {
    const r = Gr.pickGreeting({ pool: bad, recent: bad === 'x' ? undefined : bad });
    assert.equal(typeof r.text, 'string');
    assert.ok(r.text.length > 0);
  }
  const r = Gr.pickGreeting();
  assert.ok(r.text);
  assert.ok(Date.now() - t0 < 50, 'synchronous and fast');
});

test('starter chips: correct count, no duplicates, filtered by level, rotate', () => {
  let prev = [];
  for (let i = 0; i < 100; i++) {
    const chips = Gr.pickStarters({ pool: starters.starters, level: 'school', n: 4, previous: prev });
    assert.equal(chips.length, 4);
    assert.equal(new Set(chips.map(c => c.text)).size, 4);
    for (const c of chips) assert.ok(c.level === 'school' || c.level === 'all');
    prev = chips.map(c => c.text);
  }
});

test('AI greeting validation: strict JSON, <60 chars, no markdown/links/emoji spam, no duplicates', () => {
  const raw = JSON.stringify([
    'Fresh problems await.', 'What are we solving today?', 'fresh problems await!', '**Bold** move',
    'Visit https://x.com', 'x'.repeat(60), 'Ready for a challenge? 🎯', 'Party 🎉🎉🎉', 42, 'Let us count on it.'
  ]);
  const out = Gr.validateAiGreetings(raw, data.greetings);
  assert.deepEqual(out, ['Fresh problems await.', 'Ready for a challenge? 🎯', 'Let us count on it.']);
  assert.deepEqual(Gr.validateAiGreetings('Sure! Here are some: ["a"]', []), []);
  assert.deepEqual(Gr.validateAiGreetings('{"a":1}', []), []);
  assert.deepEqual(Gr.validateAiGreetings('```json\n["Hello there friend"]\n```', []), ['Hello there friend']);
});
