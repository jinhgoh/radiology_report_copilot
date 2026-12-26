const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EchoCore = require('../core');
const REFERENCE_DATA = require('../reference-data');

function setupEditor() {
  function element() {
    return {
      value: '', dataset: {}, validity: { valid: true }, listeners: {}, children: [],
      classList: { toggle() {} },
      append(...children) { this.children.push(...children); }, replaceChildren() { this.children = []; },
      querySelectorAll() { return []; }, setAttribute() {}, removeAttribute() {},
      setCustomValidity() {}, checkValidity() { return true; },
      addEventListener(type, listener) { this.listeners[type] = listener; },
    };
  }
  const nodes = new Map();
  const getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const checkbox = element();
  checkbox.value = '- 이첨판막의 비후 및 prolapse';
  checkbox.matches = selector => selector === 'input[type="checkbox"]';
  const group = element();
  group.dataset.findingSection = '1. B mode 평가';
  group.querySelectorAll = () => [checkbox];
  const dr = element();
  dr.dataset.reportChoice = 'dr';
  const abdomen = element();
  abdomen.dataset.drRegion = '복부';
  const selectors = { '[data-finding-section]': [group], '[data-report-choice]': [dr], '[data-dr-region]': [abdomen] };
  const document = {
    getElementById, createElement: element,
    querySelectorAll: selector => selectors[selector] ?? [],
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8'), {
    document, EchoCore, EchoEvaluations: require('../evaluations'), REFERENCE_DATA,
  });
  return { getElementById, editor: getElementById('report'), checkbox, group, dr, abdomen };
}

test('checkbox input followed by change adds and removes the sentence', () => {
  const { getElementById, editor, checkbox, group } = setupEditor();
  const draft = editor.value;
  for (const checked of [true, false, true]) {
    checkbox.checked = checked;
    // Browsers dispatch input before change when a checkbox is activated.
    getElementById('form').listeners.input({ target: checkbox });
    assert.equal(checkbox.checked, checked, 'input must preserve the pending choice');
    group.listeners.change({ target: checkbox });
    assert.equal(checkbox.checked, checked);
    assert.equal(editor.value.includes(checkbox.value), checked);
    if (!checked) assert.equal(editor.value, draft);
  }
});

test('DR liver checkbox adds both lines, follows preview edits and restores hidden abdominal findings', () => {
  const { getElementById, editor, dr, abdomen } = setupEditor();
  dr.listeners.click();
  const liver = getElementById('dr-liver');
  const finding = '- 늑골궁을 벗어난 둔성 간 변연';
  const ddx = '- vacuolar hepatopathy';
  const toggle = input => {
    input.checked = !input.checked;
    getElementById('form').listeners.input({ target: input });
    input.listeners.change();
  };
  const edit = value => {
    editor.value = value;
    editor.listeners.input();
  };
  const initial = editor.value;
  toggle(liver);
  assert.equal(abdomen.checked, true);
  const paired = initial.replace('DX and DDX)\n- ', '복부\n' + finding + '\n\nDX and DDX)\n' + ddx);
  assert.equal(editor.value, paired);
  toggle(abdomen);
  assert.equal(liver.checked, false);
  assert.equal(editor.value, initial);
  toggle(abdomen);
  assert.equal(liver.checked, true);
  assert.equal(editor.value, paired);
  toggle(liver);
  assert.equal(editor.value, initial.replace('DX and DDX)', '복부\n- \n\nDX and DDX)'));

  const custom = '복부\n- Clinical note\n\n후지\n- Other finding\n\nDX and DDX)\n- Other diagnosis\n\nby Author';
  edit(custom);
  toggle(liver);
  const filled = custom.replace('note', 'note\n' + finding).replace('diagnosis', 'diagnosis\n' + ddx);
  assert.equal(editor.value, filled);
  for (const line of [finding, ddx]) {
    edit(filled.replace('\n' + line, ''));
    assert.equal(liver.checked, false);
    toggle(liver);
    assert.equal(editor.value, filled);
  }
  toggle(liver);
  assert.equal(editor.value, custom);
  for (const invalid of ['Edited report', '복부\n' + custom, custom + '\nDX and DDX)']) {
    edit(invalid);
    toggle(liver);
    assert.equal(liver.checked, false);
    assert.equal(editor.value, invalid);
    assert.match(getElementById('feedback').textContent, /DX and DDX/);
  }
});
