const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core');
const rows = require('../reference-data');

function colors(report, type, species, weight) {
  const row = core.selectReference(weight, rows);
  let cursor = 0;
  return core.reportRangeHighlights(report, type, species, row).map(({ start, end, status }) => {
    assert.ok(start >= cursor && end > start && end <= report.length);
    cursor = end;
    return [report.slice(start, end), status];
  });
}

test('dog echo highlights follow BW and displayed units without coloring ranges or notes', () => {
  const report = '- LVDs: 18 mm (14.8-16.51)\r\n- Note: LVDs: 18 mm\r\n- FS: 80%';
  const dog = (text, weight) => colors(text, 'echo', 'dog', weight);
  assert.deepEqual(dog(report, 8.6), [['LVDs: 18 mm', 'high']]);
  assert.deepEqual(dog(core.convertReportMModeUnit(report, 'cm'), 8.6), [['LVDs: 1.8 cm', 'high']]);
  assert.deepEqual(dog(report, 30), [['LVDs: 18 mm', 'low']]);
  for (const weight of [undefined, 0.5, 0.9, 41]) assert.deepEqual(dog(report, weight), []);
  for (const value of ['14.8', '16.51', '0', '-1', 'unknown', '']) {
    assert.deepEqual(dog(report.replace('18', value), 8.6), []);
  }
  assert.deepEqual(dog(report + '\n- LVDs: 25 mm (14.8-16.51)', 8.6), []);
});

test('echo B-mode, M-mode and Doppler use the active species and isolate shared lines', () => {
  const cat = core.generateReport({ species: 'cat', laao: 1.5, laFs: 15, IVSd: 0.2, LVDs: 1.13, e: 1.2, eem: 10 });
  assert.deepEqual(colors(cat, 'echo', 'cat'), [
    ['LA/Ao ratio : 1.5', 'high'], ['LA FS 15 %', 'low'], ['IVSd: 0.2', 'low'],
    ['LVDs: 1.13', 'high'], ['E peak velocity : 1.2 m/s', 'high'],
  ]);
  const dog = core.generateReport({ species: 'dog', rpad: 40, laao: 1.3, mpaao: 1.1, tr: 2.6 });
  assert.deepEqual(colors(dog, 'echo', 'dog'), [
    ['LA/Ao ratio : 1.3', 'high'], ['MPA/Ao ratio : 1.1', 'high'], ['삼첨판 역류 peak velocity : 약 2.6 m/s', 'high'],
  ]);
  for (const type of ['ct', 'mri', 'fluoroscopy']) assert.deepEqual(colors(dog, type, 'dog'), []);
});

test('DR colors each validated measurement independently, including optional and paired fields', () => {
  for (const species of ['cat', 'dog']) {
    for (const field of core.drMeasurementFields(species)) {
      const low = field.range?.max === undefined && field.range?.min !== undefined;
      const raw = low ? '1' : '120';
      const report = core.updateDrMeasurement(core.generateDrSection(field.region, species), field.key, raw, species);
      const label = field.label.replace(/^Kidney ([RL]K\/L2)$/, '$1 length');
      const unit = field.unit === 'ratio' ? '' : field.unit;
      assert.deepEqual(colors(report, 'dr', species), [[label + ': ' + raw + unit, low ? 'low' : 'high']]);
    }
  }
  const paired = '흉부\r\n  * VHS: 8v, VLAS: 2.3v\r\n복부\r\n  * VHS: 14v\r\n';
  assert.deepEqual(colors(paired, 'dr', 'dog'), [['VHS: 8v', 'low'], ['VLAS: 2.3v', 'high']]);
  assert.deepEqual(colors(paired.replace('8v', '8v, VHS: 9v'), 'dr', 'dog'), [['VLAS: 2.3v', 'high']]);
  const kidney = '복부\n- 신장 크기\n  * RK/L2 length: 3, LK/L2 length: 1.8\n';
  assert.deepEqual(colors(kidney, 'dr', 'cat'), [['LK/L2 length: 1.8', 'low']]);
});

test('abdominal colors use displayed kidney and adrenal measurements and skip ambiguous lines', () => {
  const report = ['비뇨기', '  * LK/Ao= 9.20', '  * RK pelvis= 2mm, LK pelvis= mm',
    '비장, 내분비, 림프절', '  * Rt.) Cr. = 2mm, Cd = 8mm', '  * Lt.) Cr. = mm, Cd = 4mm'].join('\r\n');
  assert.deepEqual(colors(report, 'abdominal', 'dog'), [
    ['LK/Ao= 9.20', 'high'], ['RK pelvis= 2mm', 'high'], ['Cr. = 2mm', 'low'], ['Cd = 8mm', 'high'],
  ]);
  const cat = report.replace('LK/Ao= 9.20', 'RK length= 31mm, LK length= 42mm') + '\n  * Rt.) Cr. = 1mm, Cd = 6mm';
  assert.deepEqual(colors(cat, 'abdominal', 'cat'), [['RK length= 31mm', 'low'], ['LK length= 42mm', 'high']]);
});
