const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core');

test('kidney measurements use species wording, preserve findings, and clear optional lines', () => {
  for (const species of ['dog', 'cat']) {
    for (const newline of ['\n', '\r\n']) {
      const original = core.generateAbdominalReport().replace(/\n/g, newline);
      let report = original;
      for (const key of ['lkPelvis', 'rkPelvis', 'lkSize', 'rkSize']) {
        report = core.updateKidneyMeasurement(report, key, '3.50', species);
      }
      const suffix = species === 'cat' ? ' length' : '/Ao';
      assert.ok(report.includes(['- 신장 크기', `  * RK${suffix}= 3.50mm, LK${suffix}= 3.50mm`, '  * RK pelvis= 3.50mm, LK pelvis= 3.50mm'].join(newline)));
      assert.deepEqual(core.readKidneyMeasurements(report, species), { rkSize: '3.50', lkSize: '3.50', rkPelvis: '3.50', lkPelvis: '3.50' });
      assert.equal(core.readKidneyMeasurements(report.replace('3.50mm', '4mm'), species).rkSize, '4');
      const malformed = report.replace('3.50mm', 'unknown');
      const duplicate = report.replace('- 신장 크기', `- 신장 크기${newline}  * RK${suffix}= mm, LK${suffix}= mm`);
      const missing = report.replace('비뇨기', 'Edited heading');
      for (const unsafe of [malformed, duplicate, missing]) {
        assert.equal(core.readKidneyMeasurements(unsafe, species).rkSize, null);
        assert.equal(core.updateKidneyMeasurement(unsafe, 'rkSize', '5', species), unsafe);
      }
      assert.equal(core.updateKidneyMeasurement(report, 'rkSize', '-1', species), report);
      for (const field of core.kidneyFields(species)) report = core.updateKidneyMeasurement(report, field.key, '', species);
      assert.equal(report, original);
    }
  }
});
