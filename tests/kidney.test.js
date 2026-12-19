const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core');

for (const newline of ['\n', '\r\n']) {
  const original = core.generateAbdominalReport().replace(/\n/g, newline);
  const withMeasurements = (...lines) => original.replace('비장, 내분비, 림프절', [
    '- 신장 크기', ...lines, '비장, 내분비, 림프절',
  ].join(newline));
  const withNormalKidneys = (...lines) => withMeasurements(...lines).replace('- 신장 크기', '- 양측 신장 크기 정상 범위');

  test(`dog kidney dimensions produce only the available ratios (${JSON.stringify(newline)})`, () => {
    const dimensions = {};
    let report = original;
    const enter = (key, raw) => { report = core.updateKidneyMeasurement(report, key, raw, 'dog', dimensions); };
    enter('rkSize', '29.7');
    enter('lkSize', '34.8');
    assert.equal(report, original);
    enter('ao', '5.0');
    const ratios = '  * RK/Ao= 5.94, LK/Ao= 6.96';
    assert.equal(report, withNormalKidneys(ratios));
    assert.deepEqual(core.readKidneyMeasurements(report, 'dog', dimensions), {
      rkSize: '29.7', lkSize: '34.8', ao: '5.0', rkPelvis: '', lkPelvis: '',
    });
    enter('lkPelvis', '3.50');
    const pelvis = '  * RK pelvis= mm, LK pelvis= 3.50mm';
    enter('rkSize', '');
    assert.equal(report, withMeasurements('  * LK/Ao= 6.96', pelvis));
    enter('ao', '0');
    assert.equal(report, withMeasurements(pelvis));
    enter('ao', '5');
    enter('rkSize', '29.7');
    assert.equal(report, withNormalKidneys(ratios, pelvis));
    enter('ao', '');
    enter('lkPelvis', '');
    assert.equal(report, original);

    report = withMeasurements('  * RK length= 29.7mm, LK length= 34.8mm', '  * Ao diameter= 5.0mm', ratios);
    const imported = {};
    assert.equal(core.syncKidneyRatios(report, imported), withNormalKidneys(ratios));
    assert.deepEqual(imported, { rkSize: '29.7', lkSize: '34.8', ao: '5.0' });
    for (const unsafe of [withMeasurements(ratios, ratios), withMeasurements('  * RK/Ao= see notes'), report.replace('비뇨기', 'Edited heading')]) {
      assert.equal(core.readKidneyMeasurements(unsafe, 'dog', imported).rkSize, null);
      assert.equal(core.updateKidneyMeasurement(unsafe, 'rkSize', '40', 'dog', imported), unsafe);
      assert.equal(imported.rkSize, '29.7');
    }
  });

  test(`cat kidney fields synchronize just the two lengths (${JSON.stringify(newline)})`, () => {
    assert.deepEqual(core.kidneyFields('cat').map(field => field.key), ['rkSize', 'lkSize']);
    let report = core.updateKidneyMeasurement(original, 'lkSize', '34.8', 'cat');
    report = core.updateKidneyMeasurement(report, 'rkSize', '29.7', 'cat');
    assert.equal(report, withMeasurements('  * RK length= 29.7mm, LK length= 34.8mm'));
    assert.deepEqual(core.readKidneyMeasurements(report.replace('29.7mm', '30mm'), 'cat'), { rkSize: '30', lkSize: '34.8' });
    assert.equal(core.updateKidneyMeasurement(report, 'ao', '5', 'cat'), report);
    assert.equal(core.updateKidneyMeasurement(report, 'rkSize', '-1', 'cat'), report);
    for (const unsafe of [
      report.replace('29.7mm', 'unknown'), report.replace('- 신장 크기', `- 신장 크기${newline}  * RK length= mm, LK length= mm`),
      report.replace('비뇨기', 'Edited heading'),
    ]) {
      assert.equal(core.readKidneyMeasurements(unsafe, 'cat').rkSize, null);
      assert.equal(core.updateKidneyMeasurement(unsafe, 'rkSize', '5', 'cat'), unsafe);
    }
    report = core.updateKidneyMeasurement(report, 'rkSize', '', 'cat');
    assert.equal(core.updateKidneyMeasurement(report, 'lkSize', '', 'cat'), original);
  });

  test(`cat kidney heading requires two lengths in the primary range (${JSON.stringify(newline)})`, () => {
    let report = core.updateKidneyMeasurement(original, 'rkSize', '32', 'cat');
    assert.equal(report, withMeasurements('  * RK length= 32mm, LK length= mm'));
    report = core.updateKidneyMeasurement(report, 'lkSize', '41', 'cat');
    assert.equal(report, withNormalKidneys('  * RK length= 32mm, LK length= 41mm'));
    for (const value of ['41.1', '31.9', '']) {
      assert.equal(core.updateKidneyMeasurement(report, 'lkSize', value, 'cat'),
        withMeasurements('  * RK length= 32mm, LK length= ' + value + 'mm'));
    }
  });
}
