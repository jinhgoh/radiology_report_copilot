const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EchoCore = require('../core');

test('evaluation panel updates on input, direct edits, units, species, invalid input and new patient', () => {
  const nodes = new Map();
  const document = { activeElement: null };
  function element(tag = '') {
    return {
      tag, value: '', dataset: {}, validity: { valid: true }, children: [], listeners: {},
      classList: { toggle() {} },
      set id(value) { this._id = value; nodes.set(value, this); }, get id() { return this._id; },
      append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
      attributes: {}, setAttribute(key, value) { this.attributes[key] = value; },
      removeAttribute() {}, setCustomValidity() {}, checkValidity() { return true; },
      addEventListener(type, listener) { this.listeners[type] = listener; },
      focus() { document.activeElement = this; },
      querySelectorAll() {
        return this.children.flatMap(child => [...(child.tag === 'details' && child.open ? [child] : []), ...child.querySelectorAll()]);
      },
    };
  }
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const species = ['dog', 'cat'].map(value => {
    const button = element(); button.dataset.speciesChoice = value; return button;
  });
  Object.assign(document, { getElementById: get, createElement: element,
    querySelectorAll: selector => selector === '[data-species-choice]' ? species : [] });
  const host = {
    sent: [],
    addEventListener(type, listener) { this[type] = listener; },
    postMessage(message) { this.sent.push(message); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), {
    chrome: { webview: host }, innerWidth: 1000, innerHeight: 800,
    document, EchoCore, EchoEvaluations: require('../evaluations'), REFERENCE_DATA: require('../reference-data'),
  });
  const text = node => (node.textContent || '') + '\n' + node.children.map(text).join('\n');
  const tabs = () => get('evaluation-tabs').children;
  const activePanel = () => {
    const visible = get('evaluations').children.filter(section => !section.hidden);
    assert.equal(visible.length, 1);
    const selected = tabs().filter(tab => tab.attributes['aria-selected'] === 'true');
    assert.equal(selected.length, 1);
    assert.equal(selected[0].attributes['aria-controls'], visible[0].id);
    assert.equal(visible[0].attributes['aria-labelledby'], selected[0].id);
    assert.deepEqual(tabs().filter(tab => tab.tabIndex === 0), selected);
    return visible[0];
  };
  const panel = () => text(activePanel());
  const enter = (key, value) => {
    const input = get('measurement-' + key); input.value = value; input.focus();
    get('form').listeners.input({ target: input }); document.activeElement = null;
  };
  const edit = (key, value, animal) => {
    get('report').value = EchoCore.updateReportMeasurement(get('report').value, key, value, animal);
    get('report').listeners.input();
  };
  assert.deepEqual(tabs().map(tab => tab.textContent), ['MMVD', 'PH', 'Diastolic dysfunction']);
  assert.match(panel(), /MMVD severity/);
  assert.match(panel(), /Enter measurements to evaluate/);
  get('weight').value = '4.2'; get('weight').valueAsNumber = 4.2;
  enter('laao', '1.7'); enter('LVDd', '26');
  assert.match(panel(), /2\/2 available B2 echo criteria met/);
  const details = get('evaluations').children[0].children.find(child => child.tag === 'details');
  details.open = true;
  enter('e', '1.3');
  assert.equal(get('evaluations').children[0].children.find(child => child.tag === 'details').open, true);
  const visible = node => node.tag === 'details' ? '' : (node.textContent || '') + '\n' + node.children.map(visible).join('\n');
  const visiblePanel = () => visible(activePanel());
  assert.match(visiblePanel(), /E peak velocity: 1.3 m\/s/);
  assert.match(visiblePanel(), /Severe/);
  assert.doesNotMatch(visiblePanel(), /Mild <1/);
  enter('e', '0.8');
  assert.match(visiblePanel(), /E peak velocity: 0.8 m\/s/);
  assert.match(visiblePanel(), /Mild/);
  enter('e', '');
  assert.match(visiblePanel(), /E peak velocity: Missing \/ unavailable/);
  assert.doesNotMatch(visiblePanel(), /E peak velocity: 0.8/);
  enter('e', '1.3');
  const previous = panel();
  get('m-mode-unit-cm').listeners.click();
  assert.equal(panel(), previous);
  edit('laao', '1.2', 'dog');
  assert.match(panel(), /1\/2 available B2 echo criteria met/);
  const dogDraft = get('report').value;
  const chartButton = () => activePanel().children[0].children.find(child => child.tag === 'button');
  const dialog = get('chart-dialog');
  Object.assign(dialog, {
    offsetWidth: 400, offsetHeight: 300, style: {},
    getBoundingClientRect() { return { left: 10, top: 54 }; },
    show() { assert.equal(this.open, undefined); this.open = true; },
    close() { this.open = false; },
  });
  const zoom = get('chart-zoom');
  const view = get('chart-view');
  const choices = get('chart-choices');
  const checkImage = file => {
    assert.equal(view.children.length, 1);
    assert.equal(view.children[0].src, 'assets/' + file);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', file)));
    assert.equal(view.dataset.zoomed, 'false');
    assert.equal(view.scrollLeft, 0);
  };
  const checkChart = (label, file) => {
    const draft = get('report').value;
    const button = chartButton();
    assert.equal(button.textContent, label);
    assert.equal(button.type, 'button');
    assert.equal(button.attributes['aria-controls'], 'chart-dialog');
    button.listeners.click();
    assert.equal(dialog.open, true);
    assert.equal(choices.hidden, file !== 'hcm-stages.png');
    checkImage(file);
    assert.equal(get('report').value, draft);
  };
  checkChart('View staging chart', 'mmvd-staging.png');
  const title = get('chart-title');
  title.setPointerCapture = id => { title.captured = id; };
  title.listeners.pointerdown({ pointerId: 1, isPrimary: true, button: 0, clientX: 30, clientY: 60 });
  assert.equal(title.captured, 1);
  title.listeners.pointermove({ pointerId: 1, clientX: 240, clientY: 120 });
  assert.deepEqual(dialog.style, { left: '220px', top: '114px' });
  title.listeners.pointermove({ pointerId: 1, clientX: 999, clientY: -20 });
  assert.deepEqual(dialog.style, { left: '600px', top: '0px' });
  title.listeners.lostpointercapture();
  zoom.listeners.click();
  assert.equal(view.dataset.zoomed, 'true');
  assert.equal(zoom.textContent, 'Fit to window');
  zoom.listeners.click();
  assert.equal(view.dataset.zoomed, 'false');
  assert.equal(zoom.textContent, 'Zoom in');
  assert.equal(get('report').value, dogDraft);
  const chartTabs = () => get('chart-tabs').children;
  const switchChart = (index, file) => {
    const tab = chartTabs()[index];
    tab.listeners.click();
    assert.equal(tab.attributes['aria-selected'], 'true');
    assert.equal(chartTabs().filter(item => item.tabIndex === 0).length, 1);
    assert.equal(view.attributes['aria-labelledby'], tab.id);
    assert.equal(dialog.open, true);
    checkImage(file);
  };
  assert.deepEqual(chartTabs().map(tab => tab.textContent), ['MMVD', 'PH', 'Diastolic dysfunction']);
  zoom.listeners.click();
  switchChart(1, 'ph-assessment.png');
  switchChart(2, 'diastolic-dog.png');
  switchChart(0, 'mmvd-staging.png');
  assert.deepEqual(dialog.style, { left: '600px', top: '0px' });
  assert.equal(get('report').value, dogDraft);
  assert.match(panel(), /MMVD severity/);
  tabs()[1].listeners.click();
  assert.match(panel(), /PH severity/);
  checkChart('View assessment chart', 'ph-assessment.png');
  assert.doesNotMatch(panel(), /MMVD severity/);
  assert.equal(get('report').value, dogDraft);
  const press = (tab, key) => tab.listeners.keydown({ key, preventDefault() {} });
  press(tabs()[1], 'ArrowRight');
  assert.equal(document.activeElement, tabs()[2]);
  assert.match(panel(), /Diastolic dysfunction/);
  checkChart('View criteria table', 'diastolic-dog.png');
  press(tabs()[2], 'ArrowRight');
  assert.match(panel(), /MMVD severity/);
  assert.equal(activePanel().children.find(child => child.tag === 'details').open, true);
  species[1].listeners.click();
  assert.deepEqual(tabs().map(tab => tab.textContent), ['HCM', 'Diastolic dysfunction', 'SEC']);
  checkChart('View staging charts', 'hcm-stages.png');
  assert.deepEqual(choices.children.map(button => button.textContent), ['Stages', 'Wall thickness']);
  zoom.listeners.click();
  view.scrollLeft = 80;
  choices.children[1].listeners.click();
  checkImage('hcm-wall-thickness.png');
  assert.deepEqual(choices.children.map(button => button.attributes['aria-pressed']), ['false', 'true']);
  assert.deepEqual(chartTabs().map(tab => tab.textContent), ['HCM', 'Diastolic dysfunction']);
  switchChart(1, 'diastolic-cat.png');
  assert.equal(choices.hidden, true);
  press(chartTabs()[1], 'ArrowLeft');
  assert.equal(document.activeElement, chartTabs()[0]);
  assert.equal(choices.hidden, false);
  checkImage('hcm-stages.png');
  choices.children[0].listeners.click();
  checkImage('hcm-stages.png');
  assert.match(panel(), /HCM severity/);
  assert.doesNotMatch(panel(), /MMVD severity/);
  enter('laao', '1.6'); enter('laDiameter', '16'); enter('ea', '1'); enter('ivrt', '45'); enter('eem', '9');
  assert.equal(dialog.open, true);
  checkImage('hcm-stages.png');
  assert.match(panel(), /2\/2 available B2 LA criteria met/);
  tabs()[2].listeners.click();
  assert.match(panel(), /Cats with \/ without SEC/);
  assert.equal(chartButton(), undefined);
  press(tabs()[2], 'ArrowLeft');
  assert.match(panel(), /Matches the source pattern: Normal/);
  checkChart('View criteria table', 'diastolic-cat.png');
  assert.equal(choices.children.length, 0);
  const input = get('measurement-eem'); input.validity.badInput = true;
  get('form').listeners.input({ target: input });
  assert.match(panel(), /Incomplete: E\/Em/);
  assert.doesNotMatch(panel(), /Matches the source pattern: Normal/);
  input.validity.badInput = false;
  edit('eem', '11', 'cat');
  assert.match(panel(), /Matches the source pattern: Pseudonormal/);
  assert.equal(dialog.open, true);
  checkImage('diastolic-cat.png');
  dialog.listeners.keydown({ key: 'Escape' });
  assert.equal(dialog.open, false);
  assert.deepEqual(host.sent, []);
  host.message({ data: 'charts:ready' });
  chartButton().listeners.click();
  assert.deepEqual(host.sent, ['chart:cat:diastolic']);
  assert.equal(dialog.open, false, 'Desktop charts do not also open a floating panel');
  const catDraft = get('report').value;
  species[0].listeners.click();
  assert.equal(get('report').value, dogDraft);
  assert.match(panel(), /1\/2 available B2 echo criteria met/);
  species[1].listeners.click();
  assert.equal(get('report').value, catDraft);
  assert.match(panel(), /Diastolic dysfunction/);
  get('reset').listeners.click();
  assert.match(panel(), /HCM severity/);
  assert.match(panel(), /Enter measurements to evaluate/);
  assert.doesNotMatch(panel(), /Matches the source pattern:/);
});
