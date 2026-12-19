const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateImagingReport, generateDrSection, drMeasurementFields, readDrMeasurements, updateDrMeasurement } = require('../core');

for (const [species, other] of [['dog', 'VLAS'], ['cat', 'VHW']]) {
  test(`${species} optional DR measurements appear only with values`, () => {
    for (const newline of ['\n', '\r\n']) {
      for (const field of drMeasurementFields(species).filter(field => !['VHS', 'VLAS', 'VHW'].includes(field.key))) {
        const original = (generateDrSection(field.region, species) + 'DX and DDX)\n- Clinical note\n').replace(/\n/g, newline);
        assert.ok(!original.includes(field.label));
        assert.equal(readDrMeasurements(original, species)[field.key], '');
        const filled = updateDrMeasurement(original, field.key, '1.25', species);
        if (['kidney', 'rightKidney'].includes(field.key)) {
          assert.ok(filled.includes(`- 신장 크기${newline}  * ${field.label.slice(7)} length: 1.25`));
        } else if (field.key.includes('Intestine')) {
          assert.ok(filled.includes(`  * ${field.label}: 1.25${field.unit === 'ratio' ? '' : field.unit}`));
        } else {
          assert.ok(filled.includes(`- ${field.label}: 1.25${field.unit === 'ratio' ? '' : field.unit}`));
        }
        assert.equal(readDrMeasurements(filled, species)[field.key], '1.25');
        assert.equal(updateDrMeasurement(filled, field.key, '', species), original);
        assert.equal(readDrMeasurements(filled.replace('1.25', '2.5'), species)[field.key], '2.5');
        for (const malformed of [filled.replace('1.25', 'unknown'), filled.replace('DX and DDX)', `- ${field.label}: 2\nDX and DDX)`), filled.replace(field.region, 'Edited heading')]) {
          assert.equal(readDrMeasurements(malformed, species)[field.key], null);
          assert.equal(updateDrMeasurement(malformed, field.key, '3', species), malformed);
        }
      }
    }
  });
  test(`${species} DR measurements preserve prose, units, and line endings`, () => {
    const template = generateImagingReport('dr', species);
    assert.equal(template, `${'-'.repeat(58)}\n방사선 검사\n흉부\n- 심음영 크기\n  * VHS: v, ${other}: v\n- \n\nDX and DDX)\n- \n\nby GJH\n${'-'.repeat(58)}`);
    const legacy = template.replace('- 심음영 크기\n  * VHS:', '- VHS:');
    assert.equal(readDrMeasurements(updateDrMeasurement(legacy, 'VHS', '9.5', species), species).VHS, '9.5');
    const original = generateImagingReport('dr', species).replace('- \n', '- Clinical note\n').replace(/\n/g, '\r\n');
    let report = updateDrMeasurement(original, 'VHS', '9.50', species);
    report = updateDrMeasurement(report, other, '2.1', species);
    assert.equal(readDrMeasurements(report, species).VHS, '9.50');
    assert.equal(readDrMeasurements(report, species)[other], '2.1');
    report = updateDrMeasurement(report, 'VHS', '', species);
    report = updateDrMeasurement(report, other, '', species);
    assert.equal(report, original);
    for (const raw of ['-1', '0', 'Infinity', 'NaN', 'text']) {
      assert.equal(updateDrMeasurement(original, 'VHS', raw, species), original);
    }
    for (const malformed of [
      original.replace('흉부', 'Edited heading'),
      original.replace('VHS: v', 'VHS: unknown'),
      original.replace('VHS: v', 'VHS: 9v, VHS: 10v'),
    ]) {
      assert.equal(readDrMeasurements(malformed, species).VHS, null);
      assert.equal(updateDrMeasurement(malformed, 'VHS', '9.5', species), malformed);
    }
    const outside = original.replace('DX and DDX)', '복부\r\n- VHS: 12v\r\nDX and DDX)');
    assert.equal(readDrMeasurements(outside, species).VHS, '');
    assert.match(updateDrMeasurement(outside, 'VHS', '9', species), /복부\r\n- VHS: 12v/);
    const wrongKey = species === 'cat' ? 'VLAS' : 'VHW';
    assert.equal(updateDrMeasurement(original, wrongKey, '2', species), original);
  });
}

test('DR intestine headings follow direct edits and exclude upper bounds', () => {
  const { syncDrIntestineSize } = require('../core');
  for (const [species, key, title, label, value, limit] of [
    ['dog', 'smallIntestine', '소장', 'Small intestine / L5 width', '1.1', '1.6'],
    ['dog', 'largeIntestine', '대장', 'Large intestine / L7 length', '0.9', '1.0'],
    ['cat', 'smallIntestine', '소장', 'Small intestine / L2 end plate', '1.9', '2.0'],
    ['cat', 'smallIntestineMm', '소장', 'Small intestine diameter', '11', '12'],
    ['cat', 'largeIntestine', '대장', 'Large intestine / L5 length', '1.4', '1.5'],
  ]) {
    const unit = key.endsWith('Mm') ? 'mm' : '';
    const original = '복부\n- Note\n';
    const legacy = original + '- ' + label + ': ' + limit + unit + '\n';
    const normal = updateDrMeasurement(legacy, key, value, species);
    assert.equal(normal, original + `- ${title} 직경 정상 범위\n  * ${label}: ${value}${unit}\n`);
    const high = updateDrMeasurement(normal, key, limit, species);
    assert.equal(high, normal.replace(value, limit).replace(' 정상 범위', ''));
    assert.equal(syncDrIntestineSize(normal.replace(value, limit), species, key), high);
    assert.equal(syncDrIntestineSize(high.replace(limit, value), species, key), normal);
  }
});

test('cat small intestine groups both measurements and preserves the large intestine', () => {
  const large = updateDrMeasurement('복부\n', 'largeIntestine', '1', 'cat');
  const one = updateDrMeasurement(large, 'smallIntestineMm', '11', 'cat');
  const both = updateDrMeasurement(one, 'smallIntestine', '2', 'cat');
  assert.ok(both.includes('- 소장 직경\n  * Small intestine / L2 end plate: 2, Small intestine diameter: 11mm\n- 대장 직경 정상 범위'));
  assert.equal(updateDrMeasurement(both, 'smallIntestine', '', 'cat'), one);
  assert.equal(updateDrMeasurement(one, 'smallIntestineMm', '', 'cat'), large);
});

test('DR kidney size requires both ratios in range and follows report edits', () => {
  const { syncDrKidneySize } = require('../core');
  const original = '복부\n- Clinical note\n';
  const legacy = original.replace('복부\n', '복부\n- Kidney RK/L2: 3\n- Kidney LK/L2: 3\n');
  const both = updateDrMeasurement(legacy, 'kidney', '3', 'dog');
  assert.equal(both, '복부\n- 양측 신장 크기 정상 범위\n  * RK/L2 length: 3, LK/L2 length: 3\n- Clinical note\n');
  assert.equal(syncDrKidneySize(both.replace('양측 ', ''), 'dog'), both);
  assert.equal(updateDrMeasurement(both, 'kidney', '', 'dog'), '복부\n- 신장 크기\n  * RK/L2 length: 3\n- Clinical note\n');
  for (const [species, right, left, normal] of [
    ['dog', '2.5', '3.5', true], ['dog', '', '3', false], ['dog', '3', '3.51', false],
    ['cat', '2.1', '2.6', true], ['cat', '3', '3', false],
  ]) {
    const edited = both.replace('3,', right + ',').replace('3\n', left + '\n');
    const plain = edited.replace('양측 신장 크기 정상 범위', '신장 크기');
    assert.equal(syncDrKidneySize(plain, species), normal ? edited : plain);
    assert.equal(syncDrKidneySize(edited, species), normal ? edited : plain);
  }
});
