const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EchoCore = require('../core');

test('abdominal report defaults to standard regions and can include Other explicitly', () => {
  const expected = '복부 초음파\n간담도계\n- 특이소견 확인되지 않음\n소화기\n- 특이소견 확인되지 않음\n비뇨기\n- 특이소견 확인되지 않음\n비장, 내분비, 림프절 \n- 특이소견 확인되지 않음\n생식기\n- 특이소견 확인되지 않음\n\nDX and DDX)\n- \n\nby GJH';
  assert.equal(EchoCore.generateAbdominalReport(), `----------------------------------------------------------\n${expected}\n----------------------------------------------------------`);
});

test('adrenal updates preserve findings, reject ambiguous lines, and clear optional measurements', () => {
  const original = EchoCore.generateAbdominalReport().replace('비장, 내분비, 림프절 \n- 특이소견 확인되지 않음', '비장, 내분비, 림프절 \n- 좌측 부신 전극 및 후극 비후');
  let report = EchoCore.updateAdrenalMeasurement(original, 'ltCd', '6.50');
  report = EchoCore.updateAdrenalMeasurement(report, 'rtCr', '6.8');
  assert.match(report, /- 좌측 부신 전극 및 후극 비후\n- 부신 크기\n  \* Rt\.\) Cr\. = 6\.8mm, Cd = mm\n  \* Lt\.\) Cr\. = mm, Cd = 6\.50mm/);
  assert.equal(EchoCore.readAdrenalMeasurements(report).ltCd, '6.50');
  assert.equal(EchoCore.updateAdrenalMeasurement(report, 'rtCr', '-2'), report);
  const malformed = report.replace('6.8mm', 'unknown');
  assert.equal(EchoCore.readAdrenalMeasurements(malformed).rtCr, null);
  assert.equal(EchoCore.updateAdrenalMeasurement(malformed, 'rtCr', '7'), malformed);
  const duplicate = report.replace('생식기', '  * Rt.) Cr. = 8mm, Cd = 9mm\n생식기');
  assert.equal(EchoCore.readAdrenalMeasurements(duplicate).rtCr, null);
  assert.equal(EchoCore.updateAdrenalMeasurement(duplicate, 'rtCr', '7'), duplicate);
  const missing = original.replace('비장, 내분비, 림프절', 'Edited heading');
  assert.equal(EchoCore.updateAdrenalMeasurement(missing, 'rtCr', '7'), missing);
  report = EchoCore.updateAdrenalMeasurement(report, 'rtCr', '');
  report = EchoCore.updateAdrenalMeasurement(report, 'ltCd', '');
  assert.equal(report, original);
  const crlf = EchoCore.updateAdrenalMeasurement(original.replace(/\n/g, '\r\n'), 'rtCr', '6.8');
  assert.equal(crlf.replace(/\r\n/g, '' ).includes('\n'), false);
});

test('ADG entries add one size heading and clearing all values restores the findings', () => {
  for (const newline of ['\n', '\r\n']) {
    const original = EchoCore.generateAbdominalReport().replace(/\n/g, newline);
    let report = original;
    for (const key of ['ltCd', 'rtCd', 'ltCr', 'rtCr']) report = EchoCore.updateAdrenalMeasurement(report, key, '1');
    const expected = ['비장, 내분비, 림프절 ', '- 특이소견 확인되지 않음', '- 부신 크기', '  * Rt.) Cr. = 1mm, Cd = 1mm', '  * Lt.) Cr. = 1mm, Cd = 1mm', '생식기'].join(newline);
    assert.ok(report.includes(expected));
    assert.deepEqual(EchoCore.readAdrenalMeasurements(report), { rtCr: '1', rtCd: '1', ltCr: '1', ltCd: '1' });
    for (const key of ['rtCr', 'rtCd', 'ltCr', 'ltCd']) report = EchoCore.updateAdrenalMeasurement(report, key, '');
    assert.equal(report, original);
  }
});

test('DR kidney ratios share criteria and can be edited independently', () => {
  for (const species of ['dog', 'cat']) {
    const fields = EchoCore.drMeasurementFields(species);
    const left = fields.find(field => field.key === 'kidney');
    const right = fields.find(field => field.key === 'rightKidney');
    assert.deepEqual(right.range, left.range);
    assert.equal(right.reference, left.reference.replaceAll('LK/L2', 'RK/L2'));
    const original = EchoCore.generateDrSection('복부', species);
    const one = EchoCore.updateDrMeasurement(original, left.key, '2.6', species);
    const both = EchoCore.updateDrMeasurement(one, right.key, '2.8', species);
    const edited = EchoCore.readDrMeasurements(both.replace('2.8', '3.1'), species);
    assert.equal(edited.rightKidney, '3.1');
    assert.equal(edited.kidney, '2.6');
    assert.equal(EchoCore.updateDrMeasurement(both, right.key, '', species), one);
  }
});

test('all six report modes preserve species drafts, isolate cardiac controls, export and reset', async () => {
  const nodes = new Map();
  let copied, exported, downloaded;
  const document = { activeElement: null };
  function element() {
    return {
      value: '', dataset: {}, children: [], listeners: {}, attributes: {}, validity: { valid: true },
      selectionStart: 0, selectionEnd: 0,
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); },
      classList: { toggle() {} },
      get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      get childElementCount() { return this.children.length; },
      set id(value) { this._id = value; nodes.set(value, this); }, get id() { return this._id; },
      append(...children) { this.children.push(...children); }, replaceChildren() { this.children = []; },
      setAttribute(key, value) { this.attributes[key] = value; }, removeAttribute(key) { delete this[key]; },
      setCustomValidity(message) { this.customError = message; },
      checkValidity() {
        const weight = get('weight');
        if (weight.disabled) return true;
        if (weight.customError) return false;
        if (weight.value === '') return !weight.required;
        return weight.valueAsNumber >= Number(weight.min) && (!weight.max || weight.valueAsNumber <= Number(weight.max));
      },
      querySelectorAll() { return []; },
      addEventListener(type, listener) { this.listeners[type] = listener; },
      focus() { document.activeElement = this; }, click() { downloaded = this.download; }, remove() {},
    };
  }
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const buttons = (key, values) => values.map(value => {
    const button = element(); button.dataset[key] = value; return button;
  });
  const types = buttons('reportChoice', ['echo', 'abdominal', 'dr', 'ct', 'mri', 'fluoroscopy']);
  const species = buttons('speciesChoice', ['dog', 'cat']);
  const regions = buttons('drRegion', ['흉부', '복부', '전지', '후지', '두부', '기타']);
  const abdominalRegions = buttons('abdominalRegion', ['전체', '간담도계', '소화기', '비뇨기', '비장, 내분비, 림프절', '생식기', '기타']);
  const sections = buttons('reportType', ['echo', 'abdominal']);
  Object.assign(document, { body: element(), getElementById: get, createElement: element,
    querySelectorAll: selector => ({ '[data-abdominal-region]': abdominalRegions, '[data-dr-region]': regions, '[data-report-choice]': types, '[data-species-choice]': species, '[data-report-type]': sections }[selector] || []) });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), {
    document, EchoCore, EchoEvaluations: require('../evaluations'), REFERENCE_DATA: require('../reference-data'), Blob,
    navigator: { clipboard: { async writeText(value) { copied = value; } } },
    URL: { createObjectURL(blob) { exported = blob; return 'blob:test'; }, revokeObjectURL() {} },
    setTimeout(callback) { callback(); },
  });
  const editor = get('report');
  const setWeight = value => { get('weight').value = value; get('form').listeners.input({ target: get('weight') }); };
  const edit = value => { editor.value = value; editor.listeners.input(); editor.listeners.blur(); };
  const layer = get('report-colors');
  const highlights = () => layer.children.filter(node => node.dataset).map(node => [node.textContent, node.dataset.rangeStatus]);
  const blank = editor.value;
  setWeight('8.6');
  get('measurement-LVDs').value = '18';
  get('form').listeners.input({ target: get('measurement-LVDs') });
  assert.deepEqual(highlights(), [['LVDs: 18 mm', 'high']]);
  edit(editor.value + '\n<note>18 mm</note>');
  assert.equal(layer.children.map(node => node.textContent ?? node).join(''), editor.value);
  await get('copy').listeners.click();
  assert.equal(copied, editor.value);
  get('download').listeners.click();
  assert.equal(await exported.text(), editor.value);
  editor.scrollTop = 42;
  editor.listeners.scroll();
  assert.equal(layer.scrollTop, 42);
  setWeight('30');
  assert.deepEqual(highlights(), [['LVDs: 18 mm', 'low']]);
  get('m-mode-unit-cm').listeners.click();
  assert.deepEqual(highlights(), [['LVDs: 1.8 cm', 'low']]);
  get('m-mode-unit-mm').listeners.click();
  edit(editor.value.replace('18 mm', '28 mm'));
  assert.deepEqual(highlights(), [['LVDs: 28 mm', 'high']]);
  setWeight('');
  assert.equal(layer.hidden, true);
  edit(blank);
  const checkDrStatuses = (key, cases) => {
    const original = editor.value;
    for (const [value, expected] of cases) {
      const input = get(`dr-${key}`);
      input.value = value;
      get('form').listeners.input({ target: input });
      assert.equal(get(`dr-row-${key}`).dataset.rangeStatus, expected);
      assert.equal(get(`dr-status-${key}`).textContent, expected ? `(${expected})` : '');
      assert.equal(get(`dr-status-${key}`).hidden, !expected);
    }
    edit(original);
  };
  edit(editor.value + '\nEcho dog notes');
  const dogEcho = editor.value;
  assert.equal(get('copy').disabled, true, 'Canine echo still requires weight');
  assert.equal(get('weight').disabled, false);
  types[1].listeners.click();
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  assert.equal(types[1].attributes['aria-pressed'], 'true');
  for (const field of EchoCore.adrenalFields) {
    const tooltip = get(`adrenal-reference-${field.key}`);
    assert.match(tooltip.children[0].textContent, /^Dog: 3-6mm\n/);
    assert.match(tooltip.children[0].textContent, /쿠싱 환자중 23%는 부신크기 정상/);
    assert.equal(get(`adrenal-${field.key}`).attributes['aria-describedby'], tooltip.id);
    assert.equal(tooltip.attributes.role, 'tooltip');
  }
  assert.equal(sections[0].hidden, true);
  assert.equal(sections[1].hidden, false);
  assert.equal(get('weight').disabled, true);
  assert.deepEqual(get('measurements').children.map(card => card.children[0].textContent), [
    'Kidney measurements', 'Adrenal gland measurements',
  ]);
  assert.equal(get('evaluations').children.length, 0);
  assert.equal(get('copy').disabled, false, 'Abdominal export accepts blank weight');
  const enterKidney = (key, value) => {
    const input = get(`kidney-${key}`);
    assert.equal(input.attributes['aria-describedby'], `kidney-reference-${key}`);
    input.value = value;
    get('form').listeners.input({ target: input });
  };
  const kidneyReference = key => get('kidney-reference-' + key).children[0].textContent;
  assert.ok(kidneyReference('rkSize').startsWith('Dog KD/Ao (RK/Ao, LK/Ao): 5.5-9.1'));
  assert.ok(kidneyReference('ao').includes('5.5-9.1'));
  assert.ok(kidneyReference('lkPelvis').startsWith('Dog renal pelvis: <2mm(개만?)'));
  assert.ok(kidneyReference('rkPelvis').includes('Ureter: 2.0-2.5mm / 0.3-0.4mm'));
  enterKidney('rkSize', '29.7');
  enterKidney('lkSize', '34.8');
  enterKidney('ao', '5.0');
  const checkRatio = (key, value, status) => {
    assert.equal(get('kidney-' + key).value, value);
    assert.equal(get('kidney-row-' + key).dataset.rangeStatus, status);
    assert.equal(get('kidney-status-' + key).textContent, status ? `(${status})` : '');
  };
  checkRatio('rkRatio', '5.94', 'normal');
  checkRatio('lkRatio', '6.96', 'normal');
  const dogKidneys = editor.value;
  assert.match(dogKidneys, /^- 양측 신장 크기 정상 범위$/m);
  assert.match(dogKidneys, /^  \* RK\/Ao= 5\.94, LK\/Ao= 6\.96$/m);
  assert.doesNotMatch(dogKidneys, /[RL]K length|Ao diameter/);
  edit(dogKidneys.replace('5.94', '5.49'));
  assert.deepEqual(highlights(), [['RK/Ao= 5.49', 'low']]);
  assert.match(editor.value, /^- 신장 크기$/m);
  edit(editor.value.replace('5.49', '5.94'));
  assert.equal(editor.value, dogKidneys);
  await get('copy').listeners.click();
  assert.equal(copied, dogKidneys);
  get('download').listeners.click();
  assert.equal(await exported.text(), dogKidneys);
  get('abdominal-uncheck-all').listeners.click();
  abdominalRegions[0].checked = true;
  abdominalRegions[0].listeners.change();
  assert.equal(editor.value, dogKidneys);
  species[1].listeners.click();
  const catGrid = get('measurements').children[0].children[1];
  assert.ok(kidneyReference('lkSize').startsWith('Cat kidney length: 3.2-4.1cm(-4.4cm)<4.5cm(vf)'));
  assert.ok(kidneyReference('rkSize').includes('Cat renal pelvis: <1-3mm'));
  assert.ok(kidneyReference('rkSize').includes('Ureter: 2.0-2.5mm / 0.3-0.4mm'));
  assert.deepEqual(catGrid.children.map(label => label.children[1].id), ['kidney-rkSize', 'kidney-lkSize']);
  enterKidney('rkSize', '32.0');
  enterKidney('lkSize', '34.8');
  assert.match(editor.value, /^- 양측 신장 크기 정상 범위$/m);
  edit(editor.value.replace('RK length= 32.0mm', 'RK length= 31.5mm'));
  assert.match(editor.value, /^- 신장 크기$/m);
  assert.equal(get('kidney-rkSize').value, '31.5');
  assert.match(editor.value, /^  \* RK length= 31\.5mm, LK length= 34\.8mm$/m);
  assert.doesNotMatch(editor.value, /\/Ao|Ao diameter|pelvis/);
  get('download').listeners.click();
  assert.equal(await exported.text(), editor.value);
  enterKidney('rkSize', '');
  enterKidney('lkSize', '');
  types[0].listeners.click();
  species[0].listeners.click();
  types[1].listeners.click();
  assert.equal(get('kidney-rkSize').value, '29.7');
  assert.equal(get('kidney-lkSize').value, '34.8');
  assert.equal(get('kidney-ao').value, '5.0');
  enterKidney('ao', '10');
  assert.match(editor.value, /RK\/Ao= 2\.97, LK\/Ao= 3\.48/);
  checkRatio('rkRatio', '2.97', 'low');
  enterKidney('rkSize', '55');
  enterKidney('lkSize', '91');
  checkRatio('rkRatio', '5.50', 'normal');
  checkRatio('lkRatio', '9.10', 'normal');
  assert.match(editor.value, /^- 양측 신장 크기 정상 범위$/m);
  enterKidney('lkSize', '91.1');
  assert.match(editor.value, /^- 신장 크기$/m);
  enterKidney('rkSize', '');
  checkRatio('rkRatio', '', '');
  checkRatio('lkRatio', '9.11', 'high');
  enterKidney('ao', '0');
  checkRatio('lkRatio', '', '');
  for (const field of EchoCore.kidneyFields('dog')) {
    enterKidney(field.key, '');
  }
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  for (const [key, value] of Object.entries({ rtCr: '6.8', rtCd: '6.5', ltCr: '6.8', ltCd: '6.5' })) {
    const input = get(`adrenal-${key}`);
    input.value = value;
    get('form').listeners.input({ target: input });
  }
  assert.match(editor.value, /  \* Rt\.\) Cr\. = 6\.8mm, Cd = 6\.5mm\n  \* Lt\.\) Cr\. = 6\.8mm, Cd = 6\.5mm/);
  edit(editor.value.replace('Rt.) Cr. = 6.8mm', 'Rt.) Cr. = 7.1mm'));
  assert.equal(get('adrenal-rtCr').value, '7.1');
  const abdominal = editor.value.replace('by GJH', 'by Test') + '\n- LVDd: 2.2 (1-3)\n  * LVIDDN: untouched';
  edit(abdominal);
  setWeight('50');
  assert.equal(editor.value, abdominal, 'Abdominal prose is never passed through echo calculations');
  assert.equal(get('copy').disabled, false, 'Abdominal reports ignore retained echo weight');
  setWeight('');
  await get('copy').listeners.click();
  assert.equal(copied, abdominal);
  get('download').listeners.click();
  assert.equal(downloaded, 'abdominal_ultrasound_dog.txt');
  assert.equal(await exported.text(), abdominal);
  assert.deepEqual(Array.from(new Uint8Array(await exported.arrayBuffer()).slice(0, 3)), [239, 187, 191]);
  setWeight('-1');
  assert.equal(get('copy').disabled, false, 'Hidden weight cannot block abdominal export');
  setWeight('');
  species[1].listeners.click();
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  edit(editor.value + '\nCat abdominal notes');
  const catAbdominal = editor.value;
  types[0].listeners.click();
  assert.match(editor.value, /심장 초음파/);
  assert.equal(sections[0].hidden, false);
  assert.ok(get('measurements').children.length > 0);
  edit(editor.value + '\nEcho cat notes');
  const catEcho = editor.value;
  species[0].listeners.click();
  assert.equal(editor.value, dogEcho);
  assert.equal(get('weight').required, true);
  assert.equal(get('weight').disabled, false);
  assert.equal(get('weight').max, '40');
  types[1].listeners.click();
  assert.equal(editor.value, abdominal);
  assert.equal(get('adrenal-rtCr').value, '7.1');
  enterKidney('rkSize', '29.7');
  assert.equal(editor.value, abdominal);
  species[1].listeners.click();
  assert.equal(editor.value, catAbdominal);
  types[0].listeners.click();
  assert.equal(editor.value, catEcho);
  types[1].listeners.click();
  get('history-dialog').showModal = function () { this.open = true; };
  get('reset').listeners.click();
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  assert.equal(get('adrenal-rtCr').value, '');
  assert.equal(get('history').disabled, false);
  get('history').listeners.click();
  assert.equal(get('history-dialog').open, true);
  const historyList = get('history-list');
  const previousReport = get('history-report');
  assert.equal(historyList.children.length, 4);
  assert.match(historyList.children[0].textContent, /^Patient 1 · Cat · Abdominal ultrasound · /);
  assert.equal(previousReport.value, catAbdominal);
  const selectPrevious = label => {
    historyList.selectedIndex = historyList.children.findIndex(option => option.textContent.startsWith(label));
    assert.notEqual(historyList.selectedIndex, -1, label);
    historyList.listeners.change();
    return previousReport.value;
  };
  assert.equal(selectPrevious('Patient 1 · Dog · Abdominal ultrasound'), abdominal);
  assert.equal(selectPrevious('Patient 1 · Dog · Echocardiography'), dogEcho);
  assert.equal(selectPrevious('Patient 1 · Cat · Echocardiography'), catEcho);
  await get('history-copy').listeners.click();
  assert.equal(copied, catEcho);
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  types[0].listeners.click();
  assert.doesNotMatch(editor.value, /Echo cat notes/);
  species[0].listeners.click();
  assert.doesNotMatch(editor.value, /Echo dog notes/);
  types[1].listeners.click();
  assert.equal(editor.value, EchoCore.generateAbdominalReport());
  assert.equal(get('kidney-rkSize').value, '');
  const imagingDrafts = {};
  for (const button of types.slice(2)) {
    const type = button.dataset.reportChoice;
    button.listeners.click();
    assert.equal(editor.value, EchoCore.generateImagingReport(type));
    assert.equal(button.attributes['aria-pressed'], 'true');
    assert.equal(editor.attributes.lang, type === 'dr' ? 'ko' : 'en');
    assert.equal(sections[0].hidden, true);
    assert.equal(sections[1].hidden, true);
    assert.equal(get('imaging-guide').hidden, false);
    assert.equal(get('measurements').children.length, type === 'dr' ? 2 : 0);
    if (type === 'dr') {
      const card = get('measurements').children[0];
      assert.deepEqual(Array.from(card.children.slice(0, -1), child => child.textContent), [
        'Heart measurements',
      ]);
      const additional = get('measurements').children[1];
      assert.equal(additional.children[0].textContent, 'More measurements');
      assert.equal(additional.open, true);
      const chest = additional.children.find(panel => panel.dataset.region === '흉부');
      assert.equal(chest.open, true);
      chest.open = false;
      additional.open = false;
      edit(editor.value);
      assert.equal(chest.open, false);
      assert.equal(additional.open, false);
      assert.equal(additional.children.length, 5);
      assert.equal(get('imaging-reference').hidden, false);
      assert.equal(get('imaging-reference').textContent,
        'Dog normal ranges\nVHS [vertebral heart scale]: 8.7-10.7v\nICS [intercostal space]: 2.5-3.5\nVLAS [vertebral left atrial score]: < 2.3v\nCTR [Cardio-thoracic ratio]: 0.5-0.66\n\nVHS breed references\nShi-tzu: 8.3-10.7v\nPomeranian: 9.6-11.4v\nPoodle: 9.1-11.1v');
      assert.equal(get('dr-reference-VHS').textContent,
        'Dog normal ranges\nVHS [vertebral heart scale]: 8.7-10.7v\nVHS breed references\nShi-tzu: 8.3-10.7v\nPomeranian: 9.6-11.4v\nPoodle: 9.1-11.1v');
      assert.equal(get('dr-reference-VLAS').textContent, 'Dog normal ranges\nVLAS [vertebral left atrial score]: < 2.3v');
      checkDrStatuses('VHS', [['8.69', 'low'], ['8.7', 'normal'], ['10.7', 'normal'], ['10.71', 'high'], ['', '']]);
      checkDrStatuses('VLAS', [['2.29', 'normal'], ['2.3', 'high'], ['2.31', 'high'], ['', '']]);
      for (const [key, value] of [['VHS', '10.2'], ['VLAS', '2.1']]) {
        const input = get(`dr-${key}`);
        assert.equal(input.attributes['aria-describedby'], `dr-status-${key} dr-reference-${key}`);
        input.value = value;
        get('form').listeners.input({ target: input });
      }
      assert.match(editor.value, /  \* VHS: 10.2v, VLAS: 2.1v/);
      assert.ok(editor.value.includes('- 심음영 크기 정상범위'));
      edit(editor.value.replace('10.2v', '10.4v'));
      assert.equal(get('dr-VHS').value, '10.4');
      edit(editor.value.replace('10.4v', '10.8v'));
      assert.deepEqual(highlights(), [['VHS: 10.8v', 'high']]);
      assert.ok(!editor.value.includes('- 심음영 크기 정상범위'));
      assert.equal(get('dr-status-VHS').textContent, '(high)');
      edit(editor.value.replace('10.8v', 'unknown'));
      assert.equal(layer.hidden, true);
      assert.equal(get('dr-VHS').disabled, true);
      assert.equal(get('dr-status-VHS').hidden, true);
      edit(EchoCore.generateImagingReport('dr'));
      assert.equal(get('dr-status-VHS').hidden, true);
      const optional = get('dr-PA4');
      assert.equal(optional.disabled, false);
      assert.ok(!editor.value.includes('PA / proximal 1/3 4th rib width'));
      optional.value = '0.8';
      get('form').listeners.input({ target: optional });
      assert.ok(editor.value.includes('- PA / proximal 1/3 4th rib width: 0.8'));
      edit(editor.value.replace('width: 0.8', 'width: 0.9'));
      assert.equal(optional.value, '0.9');
      optional.value = '';
      get('form').listeners.input({ target: optional });
      assert.ok(!editor.value.includes('PA / proximal 1/3 4th rib width'));
      assert.equal(optional.disabled, false);
      assert.match(editor.value, /  \* VHS: v, VLAS: v/);
      const plain = editor.value.replace('복부\n', '복부\n- 신장 크기\n  * RK/L2 length: 3, LK/L2 length: 3\n');
      edit(plain);
      assert.equal(editor.value, plain.replace('신장 크기', '양측 신장 크기 정상 범위'));
      edit(editor.value.replace('LK/L2 length: 3', 'LK/L2 length: 4'));
      assert.equal(editor.value, plain.replace('LK/L2 length: 3', 'LK/L2 length: 4'));
    }
    assert.equal(get('evaluations').children.length, 0);
    assert.equal(get('copy').disabled, false);
    const report = editor.value + `\n${type} dog notes\n- LVDd: 2.2 (1-3)\n  * LVIDDN: untouched`;
    edit(report);
    setWeight('50');
    assert.equal(editor.value, report, 'Non-echo reports bypass cardiac calculations');
    assert.equal(get('download').disabled, false);
    get('download').listeners.click();
    assert.equal(downloaded, `${type}_dog.txt`);
    assert.equal(await exported.text(), report);
    setWeight('-1');
    assert.equal(get('download').disabled, false, 'Hidden weight cannot block imaging export');
    setWeight('');
    await get('copy').listeners.click();
    assert.equal(copied, report);
    get('download').listeners.click();
    assert.equal(downloaded, `${type}_dog.txt`);
    species[1].listeners.click();
    assert.equal(editor.value, EchoCore.generateImagingReport(type, 'cat'));
    if (type === 'dr') {
      const card = get('measurements').children[0];
      assert.deepEqual(Array.from(card.children.slice(0, -1), child => child.textContent), [
        'Heart measurements',
      ]);
      assert.equal(get('imaging-reference').textContent,
        'Cat normal ranges\nVHS [vertebral heart score]: 6.8-8.1v\nICS [intercostal space]: 2-2.5\nVHW [vertebral heart width]: 2.9-4.1v');
      assert.equal(get('dr-reference-VHS').textContent, 'Cat normal ranges\nVHS [vertebral heart score]: 6.8-8.1v');
      assert.equal(get('dr-reference-VHW').textContent, 'Cat normal ranges\nVHW [vertebral heart width]: 2.9-4.1v');
      checkDrStatuses('VHS', [['6.79', 'low'], ['6.8', 'normal'], ['8.1', 'normal'], ['8.11', 'high'], ['', '']]);
      checkDrStatuses('VHW', [['2.89', 'low'], ['2.9', 'normal'], ['4.1', 'normal'], ['4.11', 'high'], ['', '']]);
      assert.ok(card.children.slice(0, -1).every(child => child.children.length === 0));
      assert.match(editor.value, /  \* VHS: v, VHW: v/);
      assert.doesNotMatch(editor.value, /VLAS/);
      assert.match(report, /  \* VHS: v, VLAS: v/);
      assert.doesNotMatch(report, /VHW/);
      const input = get('dr-VHW');
      input.value = '3.5';
      get('form').listeners.input({ target: input });
      assert.match(editor.value, /  \* VHS: v, VHW: 3.5v/);
    }
    edit(editor.value + `\n${type} cat notes`);
    imagingDrafts[type] = { dog: report, cat: editor.value };
    species[0].listeners.click();
    assert.equal(editor.value, report);
  }
  for (const button of types.slice(2)) {
    button.listeners.click();
    assert.equal(editor.value, imagingDrafts[button.dataset.reportChoice].dog);
    species[1].listeners.click();
    assert.equal(editor.value, imagingDrafts[button.dataset.reportChoice].cat);
    species[0].listeners.click();
  }
  types[2].listeners.click();
  assert.deepEqual(regions.map(input => input.checked), [true, false, false, false, false, false]);
  for (const input of regions.slice(1)) {
    input.checked = true;
    input.listeners.change();
    assert.ok(editor.value.includes(`\n${input.dataset.drRegion}\n`));
  }
  edit(editor.value.replace('복부\n', '복부\nAbdominal notes\n'));
  const allRegions = editor.value;
  regions[1].checked = false;
  regions[1].listeners.change();
  assert.doesNotMatch(editor.value, /복부|Abdominal notes/);
  assert.match(editor.value, /dr dog notes/);
  regions[1].checked = true;
  regions[1].listeners.change();
  assert.equal(editor.value, allRegions);
  species[1].listeners.click();
  assert.deepEqual(regions.map(input => input.checked), [true, false, false, false, false, false]);
  species[0].listeners.click();
  assert.equal(editor.value, allRegions);
  assert.ok(regions.every(input => input.checked));
  get('dr-uncheck-all').listeners.click();
  assert.ok(regions.every(input => !input.checked));
  assert.doesNotMatch(editor.value, /^(흉부|복부|전지|후지|두부|기타)$/m);
  assert.match(editor.value, /DX and DDX\)/);
  assert.match(editor.value, /dr dog notes/);
  get('dr-check-all').listeners.click();
  assert.ok(regions.every(input => input.checked));
  assert.equal(editor.value, allRegions, 'Check all restores edited sections');
  get('dr-check-all').listeners.click();
  assert.equal(editor.value, allRegions, 'Repeated Check all does not duplicate sections');
  for (const field of EchoCore.drMeasurementFields('dog')) {
    get('dr-uncheck-all').listeners.click();
    const input = get('dr-' + field.key);
    assert.equal(input.disabled, false, field.key);
    input.value = '2.5';
    get('form').listeners.input({ target: input });
    assert.deepEqual(regions.filter(item => item.checked).map(item => item.dataset.drRegion), [field.region]);
    assert.equal(EchoCore.readDrMeasurements(editor.value, 'dog')[field.key], '2.5');
    input.value = '';
    get('form').listeners.input({ target: input });
    assert.equal(EchoCore.readDrMeasurements(editor.value, 'dog')[field.key], '');
    assert.ok(regions.find(item => item.dataset.drRegion === field.region).checked);
  }
  const lastDrReport = editor.value;
  get('reset').listeners.click();
  assert.deepEqual(regions.map(input => input.checked), [true, false, false, false, false, false]);
  get('history').listeners.click();
  assert.match(historyList.children[0].textContent, /^Patient 2 · Dog · DR · /);
  assert.equal(previousReport.value, lastDrReport);
  assert.equal(selectPrevious('Patient 1 · Cat · Abdominal ultrasound'), catAbdominal);
  assert.ok(!historyList.children.some(option => option.textContent.startsWith('Patient 2 · Dog · Abdominal ultrasound')),
    'Visiting an unchanged template does not archive an extra report');
  for (const button of types.slice(2)) {
    button.listeners.click();
    for (const speciesButton of species) {
      speciesButton.listeners.click();
      assert.equal(editor.value, EchoCore.generateImagingReport(button.dataset.reportChoice, speciesButton.dataset.speciesChoice));
    }
  }
  types[2].listeners.click();
  for (const speciesButton of species) {
    speciesButton.listeners.click();
    const section = region => EchoCore.generateDrSection(region, speciesButton.dataset.speciesChoice);
    const wrap = sections => `${'-'.repeat(58)}\n방사선 검사\n${sections}DX and DDX)\n- \n\nby GJH\n${'-'.repeat(58)}`;
    get('dr-check-all').listeners.click();
    assert.equal(editor.value, wrap(['흉부', '복부', '전지', '후지', '두부', '기타'].map(section).join('')));
    for (const input of regions) {
      get('dr-uncheck-all').listeners.click();
      input.checked = true;
      input.listeners.change();
      const region = input.dataset.drRegion;
      assert.equal(editor.value, wrap(section(region)));
      const additional = get('measurements').children[1];
      for (const panel of additional.children.slice(1)) {
        assert.equal(panel.open, panel.dataset.region === region);
        if (panel.open) assert.equal(additional.open, true);
      }
    }
  }
  species[0].listeners.click();
  types[1].listeners.click();
  assert.equal(get('imaging-guide').hidden, true);
  assert.equal(editor.attributes.lang, 'ko');
  get('reset').listeners.click();
  const checkedAbdominal = () => abdominalRegions.filter(input => input.checked).map(input => input.dataset.abdominalRegion);
  assert.deepEqual(checkedAbdominal(), ['전체']);
  const toggleAbdominal = (name, checked = true) => {
    const input = abdominalRegions.find(input => input.dataset.abdominalRegion === name);
    input.checked = checked;
    input.listeners.change();
  };
  for (const field of EchoCore.adrenalFields) {
    get('abdominal-uncheck-all').listeners.click();
    const input = get('adrenal-' + field.key);
    assert.equal(input.disabled, false);
    input.value = '6.2';
    get('form').listeners.input({ target: input });
    assert.deepEqual(checkedAbdominal(), ['비장, 내분비, 림프절']);
    assert.equal(EchoCore.readAdrenalMeasurements(editor.value)[field.key], '6.2');
    input.value = '';
    get('form').listeners.input({ target: input });
    assert.ok(checkedAbdominal().includes('비장, 내분비, 림프절'));
  }
  get('reset').listeners.click();
  const fullDefault = EchoCore.generateAbdominalReport({ includeOther: true });
  toggleAbdominal('기타', false);
  assert.deepEqual(checkedAbdominal(), ['전체']);
  assert.doesNotMatch(editor.value, /^기타$/m);
  const standardDefault = editor.value;
  toggleAbdominal('전체', false);
  assert.deepEqual(checkedAbdominal(), []);
  toggleAbdominal('전체');
  assert.equal(editor.value, standardDefault, '전체 does not add 기타');
  toggleAbdominal('기타');
  assert.deepEqual(checkedAbdominal(), ['전체', '기타']);
  assert.equal(editor.value, fullDefault);
  toggleAbdominal('전체', false);
  assert.deepEqual(checkedAbdominal(), ['기타']);
  toggleAbdominal('전체');
  assert.equal(editor.value, fullDefault, '전체 preserves independent 기타');
  toggleAbdominal('생식기');
  assert.deepEqual(checkedAbdominal(), ['생식기', '기타']);
  toggleAbdominal('전체');
  toggleAbdominal('기타', false);
  const annotated = EchoCore.updateAdrenalMeasurement(
    editor.value.replace('간담도계\n', '간담도계\n- Liver notes\n').replace('by GJH', 'by Author\nPatient notes'), 'rtCr', '5.5');
  edit(annotated);
  toggleAbdominal('생식기');
  assert.deepEqual(checkedAbdominal(), ['생식기'], 'One click from 전체 selects only the requested region');
  assert.match(editor.value, /^생식기$/m);
  for (const name of ['간담도계', '소화기', '비뇨기', '비장, 내분비, 림프절', '기타', '전체']) {
    assert.ok(!editor.value.includes(name));
  }
  assert.doesNotMatch(editor.value, /비장, 내분비, 림프절|5\.5mm/);
  assert.equal(get('adrenal-rtCr').disabled, false);
  const dogWithoutAdrenal = editor.value;
  species[1].listeners.click();
  assert.deepEqual(checkedAbdominal(), ['전체']);
  toggleAbdominal('생식기');
  toggleAbdominal('전체');
  assert.doesNotMatch(editor.value, /5\.5mm/);
  species[0].listeners.click();
  assert.equal(editor.value, dogWithoutAdrenal);
  assert.deepEqual(checkedAbdominal(), ['생식기']);
  types[2].listeners.click();
  types[1].listeners.click();
  assert.equal(editor.value, dogWithoutAdrenal);
  toggleAbdominal('비장, 내분비, 림프절');
  assert.deepEqual(checkedAbdominal(), ['비장, 내분비, 림프절', '생식기'], 'Specific regions support multi-selection');
  assert.equal(get('adrenal-rtCr').value, '5.5');
  toggleAbdominal('생식기', false);
  assert.deepEqual(checkedAbdominal(), ['비장, 내분비, 림프절']);
  toggleAbdominal('전체');
  assert.equal(editor.value, annotated);
  assert.equal(get('adrenal-rtCr').value, '5.5');
  assert.equal(get('adrenal-rtCr').disabled, false);
  get('abdominal-uncheck-all').listeners.click();
  assert.ok(abdominalRegions.every(input => !input.checked));
  assert.doesNotMatch(editor.value, /Liver notes|5\.5mm/);
  assert.match(editor.value, /DX and DDX\)/);
  assert.match(editor.value, /by Author\nPatient notes/);
  await get('copy').listeners.click();
  assert.equal(copied, editor.value);
  get('abdominal-check-all').listeners.click();
  const annotatedWithOther = annotated.replace('\n\nDX and DDX)', '\n기타\n- 특이소견 확인되지 않음\n\nDX and DDX)');
  assert.equal(editor.value, annotatedWithOther);
  assert.deepEqual(checkedAbdominal(), ['전체', '기타']);
  get('abdominal-check-all').listeners.click();
  assert.equal(editor.value, annotatedWithOther, 'Repeated Check all must not duplicate sections');
  toggleAbdominal('기타', false);
  for (const region of abdominalRegions.slice(1).filter(input => input.dataset.abdominalRegion !== '기타')) {
    toggleAbdominal('전체');
    region.checked = true;
    region.listeners.change();
    assert.deepEqual(abdominalRegions.map(input => input.checked), abdominalRegions.map(input => input === region));
    assert.ok(editor.value.includes(region.dataset.abdominalRegion));
    assert.match(editor.value, /\n\nDX and DDX\)/, 'Each individual region retains a blank line before diagnosis');
  }
  get('abdominal-check-all').listeners.click();
  assert.equal(editor.value, annotatedWithOther);
  edit(annotated.replace('소화기\n- 특이소견 확인되지 않음\n', ''));
  assert.deepEqual(checkedAbdominal(), ['간담도계', '비뇨기', '비장, 내분비, 림프절', '생식기'], 'Checkboxes track direct report edits');
  toggleAbdominal('소화기');
  assert.equal(editor.value, annotated);
  edit(annotated.replace(/\n/g, '\r\n'));
  toggleAbdominal('간담도계');
  toggleAbdominal('전체');
  assert.equal(editor.value, annotated.replace(/\n/g, '\r\n'));
  edit(annotated.replace('소화기\n', '소화기\n소화기\n'));
  const duplicate = editor.value;
  toggleAbdominal('소화기');
  assert.equal(editor.value, duplicate, 'Ambiguous headings must not remove prose');
  assert.match(get('feedback').textContent, /duplicate/);
  edit(annotated);
  get('abdominal-uncheck-all').listeners.click();
  get('reset').listeners.click();
  assert.deepEqual(checkedAbdominal(), ['전체']);
  get('abdominal-uncheck-all').listeners.click();
  get('abdominal-check-all').listeners.click();
  assert.equal(editor.value, EchoCore.generateAbdominalReport({ includeOther: true }), 'New patient clears saved sections');
  get('abdominal-uncheck-all').listeners.click();
  toggleAbdominal('소화기');
  assert.equal(editor.value, '----------------------------------------------------------\n복부 초음파\n소화기\n- 특이소견 확인되지 않음\n\nDX and DDX)\n- \n\nby GJH\n----------------------------------------------------------');
  edit(editor.value.replace('\n\nDX and DDX)', '\nDX and DDX)'));
  assert.match(editor.value, /\n\nDX and DDX\)/);
  edit(editor.value.replace(/\n/g, '\r\n'));
  toggleAbdominal('기타');
  toggleAbdominal('기타', false);
  assert.match(editor.value, /\r\n\r\nDX and DDX\)/);
});
