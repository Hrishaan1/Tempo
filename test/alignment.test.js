/*  Checks that schedule blocks and time-axis ticks share the same position math.
 *  Run with: node --test
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const match = app.match(/function timeAxisPercent\(min,START,END\)\{[^}]*\}/);
assert.ok(match, 'timeAxisPercent helper must exist in app.js');
const timeAxisPercent = new Function(match[0] + '; return timeAxisPercent;')();

const MIN_BLOCK_PERCENT = 2.8;

function blockBox(start, end, START, END) {
  const top = timeAxisPercent(start, START, END);
  const height = Math.max(MIN_BLOCK_PERCENT, timeAxisPercent(end, START, END) - top);
  return { top, bottom: top + height };
}

test('blocks and hour ticks land on the same positions', () => {
  const cases = [
    [7 * 60, 22 * 60, 408],
    [0, 1440, 560],
    [9 * 60, 17 * 60, 690],
    [6 * 60 + 30, 23 * 60 + 30, 820],
  ];
  for (const [START, END, height] of cases) {
    for (let h = START; h < END; h += 60) {
      const tickTop = timeAxisPercent(h, START, END) / 100 * height;
      const tickBottom = timeAxisPercent(Math.min(h + 60, END), START, END) / 100 * height;
      const box = blockBox(h, Math.min(h + 60, END), START, END);
      assert.ok(Math.abs(box.top / 100 * height - tickTop) < 1e-9, `top at ${h} min`);
      assert.ok(Math.abs(box.bottom / 100 * height - tickBottom) < 1e-9, `bottom at ${h} min`);
    }
    const lastTick = timeAxisPercent(END, START, END) / 100 * height;
    assert.ok(Math.abs(lastTick - height) < 1e-9);
  }
});

test('half-hour blocks line up between ticks', () => {
  const START = 7 * 60, END = 22 * 60, height = 408;
  const halfHourTick = timeAxisPercent(START + 30, START, END) / 100 * height;
  const end = blockBox(START + 30, START + 60, START, END);
  assert.ok(Math.abs(end.top / 100 * height - halfHourTick) < 1e-9);
});

test('ticks and labels use absolute top percentages, not flex spacing', () => {
  assert.match(app, /<span style="top:\$\{top\}%">/);
  assert.match(app, /<i style="top:\$\{top\}%"><\/i>/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /\.hour-lines\{[^}]*display:flex/);
  assert.doesNotMatch(css, /\.time-labels\{[^}]*display:flex/);
});

test('very short blocks keep the readable minimum height', () => {
  const box = blockBox(600, 600.1, 7 * 60, 22 * 60);
  assert.ok(Math.abs((box.bottom - box.top) - MIN_BLOCK_PERCENT) < 1e-9);
});
