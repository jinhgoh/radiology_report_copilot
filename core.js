(function (root) {
  'use strict';

  const keys = ['IVSd', 'LVDd', 'LVPWd', 'IVSs', 'LVDs', 'LVPWs'];
  const reportSeparator = '----------------------------------------------------------';

  // Stable keys and explicit units keep measurements usable by future calculations.
  const measurementFields = [
    ['wall', 'LV wall thickness', 'mm', 'B mode', 'cat'],
    ['laao', 'LA/Ao', '', 'B mode'],
    ['mpaao', 'MPA/Ao', '', 'B mode', 'dog'],
    ['rpad', 'RPAD index', '%', 'B mode', 'dog'],
    ['laDiameter', 'LA diameter max.', 'mm', 'B mode', 'cat'],
    ['laFs', 'LA FS', '%', 'B mode', 'cat'],
    ...keys.map(key => [key, key, 'cm', 'M mode']),
    ['fs', 'FS', '%', 'M mode'],
    ['jet', 'LA jet / LA ratio', '%', 'Doppler'],
    ['mr', 'MR peak velocity', 'm/s', 'Doppler'],
    ['tr', 'TR peak velocity', 'm/s', 'Doppler'],
    ['e', 'E peak velocity', 'm/s', 'Doppler'],
    ['eem', 'E/Em', '', 'Doppler'],
    ['eivrt', 'E/IVRT', '', 'Doppler', 'dog'],
    ['actet', 'PV flow AcT/ET', '', 'Doppler', 'dog'],
    ['ea', 'E/A', '', 'Doppler', 'cat'],
    ['ivrt', 'IVRT', 'ms', 'Doppler', 'cat'],
    ['aortic', 'Aortic outflow velocity', 'm/s', 'Doppler', 'cat'],
    ['appendage', 'LA appendage peak velocity', 'm/s', 'Doppler', 'cat'],
  ].map(([key, label, unit, group, species]) => ({ key, label, unit, group, species, optional: key === 'actet' || key === 'appendage' }));

  function optionalSlotAvailable(report, field) {
    return field?.optional && !report.includes(field.label) && /^3\. Doppler 평가\r?$/m.test(report);
  }

  const numericSlot = '(?:[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)?';
  const slotPatterns = {};

  function convertMModeValue(raw, from, to) {
    if (raw === null || raw === '' || from === to) return raw ?? '';
    const [value, exponent = '0'] = String(raw).toLowerCase().split('e');
    return String(Number(`${value}e${Number(exponent) + (to === 'mm' ? 1 : -1)}`));
  }

  function convertRange(range, from, to) {
    if (from === to) return range;
    return range.replace(/\d+(?:\.\d+)?/g, value => convertMModeValue(value, from, to));
  }

  function convertReportMModeUnit(report, unit) {
    const pattern = new RegExp(`^([ \\t]*-[ \\t]*(?:${keys.join('|')})[ \\t]*:)[ \\t]*(${numericSlot})[ \\t]*(mm|cm)?[ \\t]*\\(([\\d.]+-[\\d.]+|참고범위 없음|원본 확인 필요)\\)`, 'gm');
    return report.replace(pattern, (_, prefix, raw, previous = 'cm', range) =>
      `${prefix} ${convertMModeValue(raw, previous, unit)} ${unit} (${convertRange(range, previous, unit)})`);
  }

  function measurementUnit(report, match) {
    return /^[ \t]*mm\b/.test(report.slice(match.index + match[0].length)) ? 'mm' : 'cm';
  }

  function measurementPattern(key, species) {
    const cacheKey = `${species}:${key}`;
    if (slotPatterns[cacheKey]) return slotPatterns[cacheKey];
    // Derive labels from the original Korean template rather than duplicating them.
    const marker = '__MEASUREMENT__';
    const line = generateReport({ species, [key]: marker }).split('\n').find(line => line.includes(marker));
    if (!line) return null;
    let [prefix, suffix] = line.split(marker);
    // A second measurement on the same line starts after its comma.
    if (prefix.includes(',')) prefix = prefix.slice(prefix.lastIndexOf(',') + 1);
    const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ \t]+/g, '[ \\t]*');
    let end = suffix ? escape(suffix.split(',')[0]) : '[ \\t]*(?=\\r?$)';
    if (keys.includes(key)) end = '[ \\t]*(?:(?:cm|mm)[ \\t]*)?\\(';
    if (key === 'e') end = '[ \\t]*m/s,';
    if (key === 'ea') end = ',';
    if (key === 'appendage') end += '[ \\t]*\\r?$';
    return slotPatterns[cacheKey] = new RegExp(`(${prefix.startsWith(' ') && prefix.includes(':') && line.includes(',') ? ',' : '^'}${escape(prefix).replace('\\*', '[*>]')})(${numericSlot})(?=${end})`, 'gm');
  }

  function readReportMeasurements(report, species, onMatch) {
    const values = {};
    for (const field of measurementFields.filter(field => !field.species || field.species === species)) {
      const pattern = measurementPattern(field.key, species);
      pattern.lastIndex = 0;
      const matches = [...report.matchAll(pattern)];
      let raw = matches.length === 1 ? matches[0][2] : matches.length === 0 && optionalSlotAvailable(report, field) ? '' : null;
      // Core measurement values remain in cm for calculations, regardless of report display units.
      if (matches.length === 1 && keys.includes(field.key)) raw = convertMModeValue(raw, measurementUnit(report, matches[0]), 'cm');
      values[field.key] = { raw, value: raw === null || raw === '' ? null : Number(raw) };
      if (matches.length === 1 && raw) onMatch?.(field, matches[0], values[field.key].value);
    }
    return values;
  }

  function updateReportMeasurement(report, key, raw, species) {
    if (!new RegExp(`^${numericSlot}$`).test(raw) || (raw !== '' && !Number.isFinite(Number(raw)))) return report;
    const pattern = measurementPattern(key, species);
    if (!pattern) return report;
    pattern.lastIndex = 0;
    const matches = [...report.matchAll(pattern)];
    const field = measurementFields.find(field => field.key === key && (!field.species || field.species === species));
    if (matches.length === 0 && raw !== '' && optionalSlotAvailable(report, field)) {
      const line = generateReport({ species, [key]: raw }).split('\n').find(line => line.includes(field.label));
      return insertReportFinding(report, '3. Doppler 평가', line).report;
    }
    if (matches.length !== 1) return report;
    if (keys.includes(key)) raw = convertMModeValue(raw, 'cm', measurementUnit(report, matches[0]));
    if (field?.optional && raw === '') {
      const start = matches[0].index;
      const end = report.indexOf('\n', start);
      return report.slice(0, start) + (end < 0 ? '' : report.slice(end + 1));
    }
    return report.replace(pattern, (_, prefix) => prefix + raw);
  }

  // Fixed feline ranges supplied by the user; preserve their original precision.
  const catReference = {
    ranges: {
      IVSd: '0.3-0.6',
      LVDd: '1.08-2.14',
      LVPWd: '0.26-0.60',
      IVSs: '0.4-0.9',
      LVDs: '0.4-1.12',
      LVPWs: '0.43-0.98',
    },
  };

  function selectReference(weight, rows) {
    if (!Number.isFinite(weight) || weight < rows[0].weight || weight > rows.at(-1).weight) {
      return null;
    }

    return rows.reduce((best, row) => {
      const distance = Math.abs(row.weight - weight);
      const bestDistance = Math.abs(best.weight - weight);
      return distance < bestDistance - 1e-9 ? row : best;
    });
  }

  function validRange(raw) {
    const match = /^(\d+\.\d{3})-(\d+\.\d{3})$/.exec(raw);
    return !!match && Number(match[1]) > 0 && Number(match[2]) >= Number(match[1]);
  }

  function formatLviddn(lvdd, weight) {
    const diameter = Number(lvdd);
    const kg = Number(weight);
    if (!Number.isFinite(diameter) || diameter <= 0 || !Number.isFinite(kg) || kg < 0.5 || kg > 40) {
      return '';
    }

    return (diameter / kg ** 0.294).toFixed(3);
  }

  const reportTypes = {
    echo: { label: 'Echocardiography', filename: 'echocardiography', lang: 'ko' },
    abdominal: { label: 'Abdominal ultrasound', filename: 'abdominal_ultrasound', lang: 'ko' },
    dr: { label: 'DR', filename: 'dr', lang: 'ko', title: 'DR (Digital radiography)' },
    ct: { label: 'CT', filename: 'ct', lang: 'en', title: 'CT (Computed tomography)', technique: ['Acquisition / reconstructions', 'Contrast / phases', 'Image quality / limitations'] },
    mri: { label: 'MRI', filename: 'mri', lang: 'en', title: 'MRI (Magnetic resonance imaging)', technique: ['Sequences / planes', 'Contrast', 'Image quality / limitations'] },
    fluoroscopy: { label: 'Fluoroscopy', filename: 'fluoroscopy', lang: 'en', title: 'Fluoroscopy', technique: ['Procedure / positioning', 'Contrast', 'Dynamic assessment / maneuvers', 'Image quality / limitations'] },
  };

  const intactCatKidney = { min: 2.1, max: 3.2 };
  const neuteredCatKidney = { min: 1.9, max: 2.6 };

  function drMeasurementFields(species) {
    const cat = species === 'cat';
    const upper = max => ({ max, maxInclusive: false });
    const field = (key, label, region, unit, reference, range) => ({ key, label, region, unit, reference, range });
    return [
      field('VHS', 'VHS', '흉부', 'v', '', cat ? { min: 6.8, max: 8.1 } : { min: 8.7, max: 10.7 }),
      cat ? field('VHW', 'VHW', '흉부', 'v', '', { min: 2.9, max: 4.1 })
        : field('VLAS', 'VLAS', '흉부', 'v', '', upper(2.3)),
      ...(!cat ? ['PA', 'PV'].flatMap(vessel => [
        field(`${vessel}4`, `${vessel} / proximal 1/3 4th rib width`, '흉부', 'ratio', `${vessel} < proximal 1/3 4th rib width (ratio < 1.0).`, upper(1)),
        field(`${vessel}9`, `${vessel} / 9th rib width`, '흉부', 'ratio', `${vessel} < 9th rib width (ratio < 1.0).`, upper(1)),
      ]) : []),
      field('mediastinum', 'Vertebral body / mediastinum width', '흉부', 'ratio', `Vertebral body / mediastinum width < ${cat ? '1.0' : '2.0'}.`, upper(cat ? 1 : 2)),
      ...[['kidney', 'LK/L2'], ['rightKidney', 'RK/L2']].map(([key, ratio]) =>
        field(key, `Kidney ${ratio}`, '복부', 'ratio',
          cat ? `Intact cat ${ratio}: ${intactCatKidney.min}-${intactCatKidney.max}\nNeutered cat ${ratio}: ${neuteredCatKidney.min}-${neuteredCatKidney.max}` : `${ratio}: 2.5-3.5`,
          cat ? null : { min: 2.5, max: 3.5 })),
      field('smallIntestine', cat ? 'Small intestine / L2 end plate' : 'Small intestine / L5 width', '복부', 'ratio', cat ? 'Small intestine / L2 end plate ratio < 2.0 or diameter < 12mm.' : 'Small intestine / L5 width ratio < 1.6.', upper(cat ? 2 : 1.6)),
      ...(cat ? [field('smallIntestineMm', 'Small intestine diameter', '복부', 'mm', 'Diameter < 12mm or small intestine / L2 end plate ratio < 2.0.', upper(12))] : []),
      field('largeIntestine', cat ? 'Large intestine / L5 length' : 'Large intestine / L7 length', '복부', 'ratio', cat ? 'Large intestine / L5 length ratio < 1.5.' : 'Large intestine / L7 length ratio < 1.0.\nRanges vary between books (책마다 다름).', upper(cat ? 1.5 : 1)),
      ...(!cat ? [
        field('prostateLength', 'Prostate length / pelvic inlet', '복부', 'ratio', 'Prostate length or depth / pelvic inlet < 0.7.', upper(0.7)),
        field('prostateDepth', 'Prostate depth / pelvic inlet', '복부', 'ratio', 'Prostate length or depth / pelvic inlet < 0.7.', upper(0.7)),
        field('retropharyngeal', 'Retropharyngeal width / C3 length', '두부', 'ratio', 'Retropharyngeal space width < C3 length (ratio < 1.0).', upper(1)),
      ] : []),
      ...['Left', 'Right'].map(side => field(`norberg${side}`, `${side} Norberg angle`, '후지', '°', `Norberg angle ≥ ${cat ? 95 : 105}°.`, { min: cat ? 95 : 105 })),
    ];
  }

  function drMeasurementKeys(species) {
    return drMeasurementFields(species).map(field => field.key);
  }

  function generateDrSection(region, species) {
    const lines = [];
    if (region === '흉부') lines.push('- 심음영 크기', species === 'cat' ? '  * VHS: v, VHW: v' : '  * VHS: v, VLAS: v');
    return [region, ...lines, '- ', '', ''].join('\n');
  }

  const drKidneyKeys = ['rightKidney', 'kidney'];
  const kidneyRatioRange = { min: 5.5, max: 9.1, severity: 'normal' };
  const catKidneyLengthRange = { min: 32, max: 41 };
  const dogPelvisRange = { max: 2, maxInclusive: false };
  const adrenalRanges = { dog: { min: 3, max: 6 }, cat: { min: 4, max: 5.3 } };

  function kidneySizeTitle(values, range) {
    const normal = values?.length === 2 && values.every(value => value >= range.min && value <= range.max);
    return normal ? '- 양측 신장 크기 정상 범위' : '- 신장 크기';
  }

  function drKidneyBlock(body, start, key) {
    const headings = [...body.matchAll(/^- (?:양측 )?신장 크기(?: 정상 범위)?\r?\n/gm)];
    const mentions = body.match(/[RL]K\/L2/g) || [];
    if (headings.length !== 1) return null;
    const heading = headings[0];
    const line = body.slice(heading.index + heading[0].length).match(/^  \* ([^\r\n]*)(\r?\n|$)/);
    if (!line) return null;
    const values = { rightKidney: '', kidney: '' };
    const seen = new Set();
    for (const part of line[1].split(',')) {
      const match = part.trim().match(new RegExp('^([RL])K/L2 length:[ \\t]*(' + numericSlot + ')$'));
      if (!match || seen.has(match[1])) return null;
      seen.add(match[1]);
      values[match[1] === 'R' ? 'rightKidney' : 'kidney'] = match[2];
    }
    if (mentions.length !== seen.size) return null;
    return { raw: values[key], values, index: start + heading.index, title: heading[0].trimEnd(),
      length: heading[0].length + line[0].length, newline: line[2] };
  }

  function drKidneyTitle(values, species) {
    // Without neuter status, require both feline reference intervals to agree.
    const range = species === 'cat' ? { min: intactCatKidney.min, max: neuteredCatKidney.max }
      : drMeasurementFields(species).find(field => field.key === 'kidney').range;
    return kidneySizeTitle(drKidneyKeys.map(key => values[key]), range);
  }

  function syncDrKidneySize(report, species) {
    const slot = drMeasurementSlot(report, 'kidney', species);
    if (!slot?.values) return report;
    return report.slice(0, slot.index) + drKidneyTitle(slot.values, species) + report.slice(slot.index + slot.title.length);
  }

  const intestineTitles = {
    smallIntestine: '- 소장 직경', smallIntestineMm: '- 소장 직경', largeIntestine: '- 대장 직경',
  };

  function intestineFields(key, species) {
    return drMeasurementFields(species).filter(field => intestineTitles[field.key] === intestineTitles[key]);
  }

  function intestineBlock(body, start, key, species) {
    const fields = intestineFields(key, species);
    const headings = [...body.matchAll(new RegExp('^' + intestineTitles[key] + '( 정상 범위)?\\r?\\n', 'gm'))];
    if (headings.length !== 1) return null;
    const heading = headings[0];
    const line = body.slice(heading.index + heading[0].length).match(/^  \* ([^\r\n]*)(\r?\n|$)/);
    if (!line) return null;
    const values = {};
    for (const part of line[1].split(',')) {
      const field = fields.find(item => part.trim().startsWith(item.label + ':'));
      if (!field || field.key in values) return null;
      const unit = field.unit === 'ratio' ? '' : field.unit;
      const match = part.trim().slice(field.label.length + 1).trim().match(new RegExp('^(' + numericSlot + ') *' + unit + '$'));
      if (!match) return null;
      values[field.key] = match[1];
    }
    for (const field of fields) {
      if (body.split(field.label).length - 1 !== Number(field.key in values)) return null;
    }
    return { raw: values[key] ?? '', values, index: start + heading.index, title: heading[0].trimEnd(),
      length: heading[0].length + line[0].length, newline: line[2] };
  }

  function intestineTitle(key, species, values) {
    const entered = intestineFields(key, species).filter(field => values[field.key]);
    const normal = entered.length && entered.every(field =>
      measurementRangeStatus(Number(values[field.key]), { bands: [{ ...field.range, severity: 'normal' }] }) === 'normal');
    return intestineTitles[key] + (normal ? ' 정상 범위' : '');
  }

  function syncDrIntestineSize(report, species, key) {
    const slot = drMeasurementSlot(report, key, species);
    if (!slot?.values) return report;
    return report.slice(0, slot.index) + intestineTitle(key, species, slot.values) + report.slice(slot.index + slot.title.length);
  }

  function drMeasurementSlot(report, key, species) {
    const field = drMeasurementFields(species).find(field => field.key === key);
    if (!field) return null;
    const sections = [...report.matchAll(new RegExp(`^${field.region}\\r?\\n([\\s\\S]*?)(?=^(?:복부|전지|후지|두부|기타|흉부|DX and DDX\\)|-{10,})\\r?$|(?![\\s\\S]))`, 'gm'))];
    if (sections.length !== 1) return null;
    const section = sections[0];
    const label = field.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const unit = field.unit === 'ratio' ? '' : field.unit;
    const sectionStart = section.index + section[0].length - section[1].length;
    if (intestineTitles[key] && section[1].includes(intestineTitles[key])) {
      return intestineBlock(section[1], sectionStart, key, species);
    }
    if (drKidneyKeys.includes(key) && /신장 크기|[RL]K\/L2 length/.test(section[1])) {
      return drKidneyBlock(section[1], sectionStart, key);
    }
    if (!['VHS', 'VLAS', 'VHW'].includes(key)) {
      const mentions = [...section[1].matchAll(new RegExp(label, 'g'))];
      if (!mentions.length) return { raw: '', index: sectionStart, insert: true, field };
      const lines = [...section[1].matchAll(new RegExp(`^[ \\t]*-[ \\t]*${label}[ \\t]*:[ \\t]*(${numericSlot})[ \\t]*${unit}[ \\t]*(?:\\r?\\n|$)`, 'gm'))];
      if (mentions.length !== 1 || lines.length !== 1) return null;
      const line = lines[0];
      return { raw: line[1], index: sectionStart + line.index, length: line[0].length, field,
        newline: line[0].endsWith('\r\n') ? '\r\n' : line[0].endsWith('\n') ? '\n' : '' };
    }
    const pattern = new RegExp(`((?:^[ \\t]*[-*>][ \\t]*|,[ \\t]*)${label}[ \\t]*:[ \\t]*)(${numericSlot})(?=[ \\t]*${unit}[ \\t]*(?:,|\\r?$))`, 'gm');
    const matches = [...section[1].matchAll(pattern)];
    if (matches.length !== 1) return null;
    const match = matches[0];
    return { raw: match[2], index: section.index + section[0].length - section[1].length + match.index + match[1].length };
  }

  function readDrMeasurements(report, species) {
    return Object.fromEntries(drMeasurementKeys(species).map(key => [key, drMeasurementSlot(report, key, species)?.raw ?? null]));
  }

  function syncDrHeartSize(report, species) {
    const heading = [...report.matchAll(/^- 심음영 크기( 정상범위)?(?=\r?$(?:\r?\n)[ \t]*\*[ \t]*VHS:)/gm)];
    if (heading.length !== 1) return report;
    const match = heading[0];
    const lineStart = report.indexOf('\n', match.index) + 1;
    const lineEnd = report.indexOf('\n', lineStart);
    const normal = drMeasurementFields(species).filter(field => field.unit === 'v').every(field => {
      const slot = drMeasurementSlot(report, field.key, species);
      if (!slot || slot.index < lineStart || (lineEnd !== -1 && slot.index >= lineEnd)) return false;
      return measurementRangeStatus(Number(slot.raw), { bands: [{ ...field.range, severity: 'normal' }] }) === 'normal';
    });
    const title = normal ? '- 심음영 크기 정상범위' : '- 심음영 크기';
    return report.slice(0, match.index) + title + report.slice(match.index + match[0].length);
  }

  function updateDrMeasurement(report, key, raw, species) {
    if (!new RegExp(`^${numericSlot}$`).test(raw) || (raw !== '' && (!Number.isFinite(Number(raw)) || Number(raw) <= 0))) return report;
    const slot = drMeasurementSlot(report, key, species);
    if (!slot) return report;
    if (drKidneyKeys.includes(key) || intestineTitles[key]) {
      const newline = report.includes('\r\n') ? '\r\n' : '\n';
      const fields = intestineTitles[key] ? intestineFields(key, species) : null;
      let { index, values } = slot;
      if (values) {
        report = report.slice(0, index) + report.slice(index + slot.length);
      } else {
        // Fold older separate measurement lines into the group on the next input edit.
        const keys = fields ? fields.map(field => field.key) : drKidneyKeys;
        const slots = keys.map(side => drMeasurementSlot(report, side, species));
        if (slots.some(line => !line)) return report;
        values = Object.fromEntries(slots.map(line => [line.field.key, line.raw]));
        const lines = slots.filter(line => !line.insert).sort((a, b) => b.index - a.index);
        for (const line of lines) {
          index = line.index;
          report = report.slice(0, index) + report.slice(index + line.length);
        }
      }
      values[key] = raw;
      const parts = fields ? fields.filter(field => values[field.key]).map(field =>
        field.label + ': ' + values[field.key] + (field.unit === 'ratio' ? '' : field.unit)) : [];
      if (values.rightKidney) parts.push('RK/L2 length: ' + values.rightKidney);
      if (values.kidney) parts.push('LK/L2 length: ' + values.kidney);
      if (!parts.length) return report;
      const ending = index < report.length ? newline : slot.newline ?? newline;
      const title = fields ? intestineTitle(key, species, values) : drKidneyTitle(values, species);
      const block = title + newline + '  * ' + parts.join(', ') + ending;
      return report.slice(0, index) + block + report.slice(index);
    }
    if (slot.field) {
      if (slot.insert && raw === '') return report;
      const newline = slot.insert ? (report.includes('\r\n') ? '\r\n' : '\n') : slot.newline;
      const line = raw === '' ? '' : `- ${slot.field.label}: ${raw}${slot.field.unit === 'ratio' ? '' : slot.field.unit}${newline}`;
      return report.slice(0, slot.index) + line + report.slice(slot.index + (slot.length ?? 0));
    }
    return syncDrHeartSize(report.slice(0, slot.index) + raw + report.slice(slot.index + slot.raw.length), species);
  }

  function generateImagingReport(type, species = 'dog') {
    if (type === 'dr') {
      return [
        reportSeparator,
        '방사선 검사',
        generateDrSection('흉부', species).slice(0, -1),
        'DX and DDX)', '- ', '',
        'by GJH',
        reportSeparator,
      ].join('\n');
    }
    const modality = reportTypes[type];
    if (!modality?.technique) throw new Error(`No imaging template for report type: ${type}`);
    return [
      reportSeparator,
      modality.title, '',
      'Study region: ',
      'Clinical history / indication: ',
      'Comparison: ', '',
      'Technique',
      ...modality.technique.map(label => `- ${label}: `), '',
      'Findings', '- ', '',
      'Impression / differential diagnoses', '- ', '',
      'Recommendations', '- ', '',
      'by GJH',
      reportSeparator,
    ].join('\n');
  }

  const adrenalFields = [
    { key: 'rtCr', side: 'Rt', pole: 1, label: 'Right cranial (Cr.)' },
    { key: 'rtCd', side: 'Rt', pole: 2, label: 'Right caudal (Cd.)' },
    { key: 'ltCr', side: 'Lt', pole: 1, label: 'Left cranial (Cr.)' },
    { key: 'ltCd', side: 'Lt', pole: 2, label: 'Left caudal (Cd.)' },
  ];

  function adrenalSection(report) {
    const lines = report.split(/\r?\n/);
    const starts = lines.flatMap((line, index) => line.trim() === '비장, 내분비, 림프절' ? [index] : []);
    if (starts.length !== 1) return null;
    const start = starts[0] + 1;
    let end = start;
    while (end < lines.length && (!lines[end].trim() || /^[ \t]*[- *>]/.test(lines[end]))) end++;
    return { lines, start, end, newline: report.includes('\r\n') ? '\r\n' : '\n' };
  }

  function adrenalLine(section, side) {
    if (!section) return null;
    const candidates = section.lines.slice(section.start, section.end)
      .flatMap((line, offset) => new RegExp(`^[ \\t]*[*>][ \\t]*${side}\\.\\)`).test(line) ? [section.start + offset] : []);
    if (!candidates.length) return { index: -1, values: ['', ''] };
    if (candidates.length !== 1) return null;
    const number = '(\\d+(?:\\.\\d+)?|\\.\\d+)?';
    const match = new RegExp(`^[ \\t]*[*>][ \\t]*${side}\\.\\)[ \\t]*Cr\\.[ \\t]*=[ \\t]*${number}[ \\t]*mm,[ \\t]*Cd\\.?[ \\t]*=[ \\t]*${number}[ \\t]*mm[ \\t]*$`).exec(section.lines[candidates[0]]);
    return match ? { index: candidates[0], values: [match[1] || '', match[2] || ''] } : null;
  }

  function readAdrenalMeasurements(report) {
    const section = adrenalSection(report);
    return Object.fromEntries(adrenalFields.map(field => [field.key, adrenalLine(section, field.side)?.values[field.pole - 1] ?? null]));
  }

  function updateAdrenalMeasurement(report, key, raw) {
    const field = adrenalFields.find(field => field.key === key);
    if (!field || !/^(?:\d+(?:\.\d+)?|\.\d+)?$/.test(raw) || (raw !== '' && !Number.isFinite(Number(raw)))) return report;
    const section = adrenalSection(report);
    const line = adrenalLine(section, field.side);
    if (!line) return report;
    line.values[field.pole - 1] = raw;
    if (line.values.every(value => value === '')) {
      if (line.index >= 0) section.lines.splice(line.index, 1);
    } else {
      const text = `  * ${field.side}.) Cr. = ${line.values[0]}mm, Cd = ${line.values[1]}mm`;
      if (line.index >= 0) section.lines[line.index] = text;
      else {
        const left = field.side === 'Rt' ? adrenalLine(section, 'Lt') : null;
        let index = left?.index >= 0 ? left.index : section.end;
        while (index > section.start && !section.lines[index - 1].trim()) index--;
        section.lines.splice(index, 0, text);
      }
    }
    const updated = adrenalSection(section.lines.join(section.newline));
    const heading = updated.lines.findIndex((text, index) => index >= updated.start && index < updated.end && text.trim() === '- 부신 크기');
    const firstMeasurement = updated.lines.findIndex((text, index) => index >= updated.start && index < updated.end && /^[ \t]*[*>][ \t]*(?:Rt|Lt)\.\)/.test(text));
    if (firstMeasurement >= 0 && heading < 0) updated.lines.splice(firstMeasurement, 0, '- 부신 크기');
    else if (firstMeasurement < 0 && heading >= 0 && !/^[ \t]*[*>]/.test(updated.lines[heading + 1] || '')) updated.lines.splice(heading, 1);
    return updated.lines.join(updated.newline);
  }

  function kidneyFields(species = 'dog') {
    const lengths = [
      { key: 'rkSize', side: 'size', pole: 1, label: 'RK length' },
      { key: 'lkSize', side: 'size', pole: 2, label: 'LK length' },
    ];
    if (species === 'cat') return lengths;
    return [
      ...lengths,
      { key: 'ao', side: 'ao', pole: 1, label: 'Ao diameter' },
      { key: 'rkPelvis', side: 'pelvis', pole: 1, label: 'RK pelvis' },
      { key: 'lkPelvis', side: 'pelvis', pole: 2, label: 'LK pelvis' },
    ];
  }

  function kidneySection(report) {
    const lines = report.split(/\r?\n/);
    const starts = lines.flatMap((line, index) => line.trim() === '비뇨기' ? [index] : []);
    if (starts.length !== 1) return null;
    const start = starts[0] + 1;
    let end = start;
    while (end < lines.length && (!lines[end].trim() || /^[ \t]*[- *>]/.test(lines[end]))) end++;
    return { lines, start, end, newline: report.includes('\r\n') ? '\r\n' : '\n' };
  }

  function kidneyLine(section, side) {
    if (!section) return null;
    const label = { size: /\b[RL]K\s+length/, ao: /\bAo\s+diameter/, pelvis: /\b[RL]K\s+pelvis/, ratio: /\b[RL]K\s*\/\s*Ao/ }[side];
    const candidates = section.lines.slice(section.start, section.end)
      .flatMap((line, offset) => label.test(line) ? [section.start + offset] : []);
    if (!candidates.length) return { index: -1, values: ['', ''] };
    if (candidates.length !== 1) return null;
    if (side === 'ratio') {
      const ratio = /^[ \t]*[*>][ \t]*(?:RK\/Ao= (\d+(?:\.\d+)?)(?:, LK\/Ao= (\d+(?:\.\d+)?))?|LK\/Ao= (\d+(?:\.\d+)?))[ \t]*$/;
      const match = ratio.exec(section.lines[candidates[0]]);
      return match ? { index: candidates[0], values: [match[1], match[2] ?? match[3]] } : null;
    }
    if (side === 'ao') {
      const match = /^[ \t]*[*>][ \t]*Ao diameter= (\d+(?:\.\d+)?|\.\d+)?mm[ \t]*$/.exec(section.lines[candidates[0]]);
      return match ? { index: candidates[0], values: [match[1] || ''] } : null;
    }
    const suffix = side === 'pelvis' ? '\\s+pelvis' : '\\s+length';
    const number = '(\\d+(?:\\.\\d+)?|\\.\\d+)?';
    const match = new RegExp(`^[ \\t]*[*>][ \\t]*RK${suffix}[ \\t]*=[ \\t]*${number}[ \\t]*mm,[ \\t]*LK${suffix}[ \\t]*=[ \\t]*${number}[ \\t]*mm[ \\t]*$`).exec(section.lines[candidates[0]]);
    return match ? { index: candidates[0], values: [match[1] || '', match[2] || ''] } : null;
  }

  function readKidneyMeasurements(report, species = 'dog', dogDimensions = {}) {
    const section = kidneySection(report);
    const sizes = kidneyLine(section, 'size');
    const ao = kidneyLine(section, 'ao');
    const ratio = kidneyLine(section, 'ratio');
    return Object.fromEntries(kidneyFields(species).map(field => {
      const line = field.side === 'size' ? sizes : field.side === 'ao' ? ao : kidneyLine(section, 'pelvis');
      if (species === 'dog' && field.side !== 'pelvis') {
        if (!sizes || !ao || !ratio) return [field.key, null];
        if (line.index < 0) return [field.key, dogDimensions[field.key] ?? ''];
      }
      return [field.key, line?.values[field.pole - 1] ?? null];
    }));
  }

  function kidneyRatio(length, ao) {
    const value = Number(length) / Number(ao);
    return Number.isFinite(value) && value > 0 ? value.toFixed(2) : '';
  }

  // Keep the source dimensions in the dog draft. Older reports can also supply them as measurement lines.
  function syncKidneyRatios(report, dogDimensions = {}, change) {
    const section = kidneySection(report);
    const ao = kidneyLine(section, 'ao');
    const sizes = kidneyLine(section, 'size');
    const ratio = kidneyLine(section, 'ratio');
    if (!sizes || !ao || !ratio || (!change && sizes.index < 0 && ao.index < 0)) return report;
    if (sizes.index >= 0) [dogDimensions.rkSize, dogDimensions.lkSize] = sizes.values;
    if (ao.index >= 0) dogDimensions.ao = ao.values[0];
    if (change) dogDimensions[change.key] = change.raw;
    const ratios = [];
    for (const [key, side] of [['rkSize', 'RK'], ['lkSize', 'LK']]) {
      const value = kidneyRatio(dogDimensions[key], dogDimensions.ao);
      if (value) ratios.push(side + '/Ao= ' + value);
    }
    const existing = [sizes.index, ao.index, ratio.index].filter(index => index >= 0).sort((a, b) => b - a);
    const pelvis = kidneyLine(section, 'pelvis');
    let insert = existing.at(-1) ?? (pelvis?.index >= 0 ? pelvis.index : section.end);
    while (insert > section.start && !section.lines[insert - 1].trim()) insert--;
    for (const index of existing) section.lines.splice(index, 1);
    if (ratios.length) section.lines.splice(insert, 0, '  * ' + ratios.join(', '));
    return syncAbdominalKidneySize(section.lines.join(section.newline), 'dog', true);
  }

  function updateKidneyMeasurement(report, key, raw, species = 'dog', dogDimensions = {}) {
    const field = kidneyFields(species).find(field => field.key === key);
    if (!field || !/^(?:\d+(?:\.\d+)?|\.\d+)?$/.test(raw) || (raw !== '' && !Number.isFinite(Number(raw)))) return report;
    if (species === 'dog' && field.side !== 'pelvis') return syncKidneyRatios(report, dogDimensions, { key, raw });
    const section = kidneySection(report);
    const line = kidneyLine(section, field.side);
    if (!line) return report;
    line.values[field.pole - 1] = raw;
    if (line.values.every(value => value === '')) {
      if (line.index >= 0) section.lines.splice(line.index, 1);
    } else {
      const suffix = field.side === 'pelvis' ? ' pelvis' : ' length';
      const text = `  * RK${suffix}= ${line.values[0]}mm, LK${suffix}= ${line.values[1]}mm`;
      if (line.index >= 0) section.lines[line.index] = text;
      else {
        const left = field.side === 'size' ? kidneyLine(section, 'pelvis') : null;
        let index = left?.index >= 0 ? left.index : section.end;
        while (index > section.start && !section.lines[index - 1].trim()) index--;
        section.lines.splice(index, 0, text);
      }
    }
    return syncAbdominalKidneySize(section.lines.join(section.newline), species, true);
  }

  function syncAbdominalKidneySize(report, species, manageHeading = false) {
    const updated = kidneySection(report);
    if (!updated) return report;
    const headings = updated.lines.slice(updated.start, updated.end).flatMap((text, index) =>
      /^- (?:신장 크기|양측 신장 크기 정상 범위)$/.test(text.trim()) ? [updated.start + index] : []);
    if (headings.length > 1) return report;
    const heading = headings[0] ?? -1;
    const cat = species === 'cat';
    const line = kidneyLine(updated, cat ? 'size' : 'ratio');
    const title = kidneySizeTitle(line?.values, cat ? catKidneyLengthRange : kidneyRatioRange);
    if (heading >= 0) updated.lines[heading] = updated.lines[heading].replace(updated.lines[heading].trim(), title);
    if (!manageHeading) return updated.lines.join(updated.newline);
    const firstMeasurement = updated.lines.findIndex((text, index) => index >= updated.start && index < updated.end && /^[ \t]*[*>][ \t]*(?:Ao diameter|[RL]K(?:\s+length|\/Ao|\s+pelvis))/.test(text));
    if (firstMeasurement >= 0 && heading < 0) updated.lines.splice(firstMeasurement, 0, title);
    else if (firstMeasurement < 0 && heading >= 0 && !/^[ \t]*[*>]/.test(updated.lines[heading + 1] || '')) updated.lines.splice(heading, 1);
    return updated.lines.join(updated.newline);
  }

  function generateAbdominalReport({ includeOther = false } = {}) {
    return [
      reportSeparator,
      '복부 초음파',
      '간담도계',
      '- 특이소견 확인되지 않음',
      '소화기',
      '- 특이소견 확인되지 않음',
      '비뇨기',
      '- 특이소견 확인되지 않음',
      '비장, 내분비, 림프절 ',
      '- 특이소견 확인되지 않음',
      '생식기',
      '- 특이소견 확인되지 않음',
      ...(includeOther ? ['기타', '- 특이소견 확인되지 않음'] : []),
      '',
      'DX and DDX)',
      '- ',
      '',
      'by GJH',
      reportSeparator,
    ].join('\n');
  }

  function generateReport(values, row) {
    const getValue = key => String(values[key] ?? '').trim();
    const diagnosisLines = getValue('dx').split('\n').map(line => `- ${line.replace(/^[-]\s*/, '')}`);

    if (values.species === 'cat') {
      return [
        reportSeparator,
        '심장 초음파',
        '1. B mode 평가',
        `- 이완기말 좌심실벽 두께 : ${getValue('wall')} mm`,
        `- LA/Ao ratio : ${getValue('laao')}`,
        `  * LA diameter max. ${getValue('laDiameter')} mm`,
        `  * LA FS ${getValue('laFs')} %`,
        '',
        '2. M mode 평가',
        ...keys.map(key => `- ${key}: ${getValue(key)} (${catReference.ranges[key]})`),
        `- FS: ${getValue('fs')}%`,
        '',
        '3. Doppler 평가',
        `- 좌심방와류/좌심방비 : ${getValue('jet')} %`,
        `- 이첨판 역류 peak velocity : ${getValue('mr')} m/s`,
        `- 삼첨판 역류 peak velocity : ${getValue('tr')} m/s`,
        `- E peak velocity : ${getValue('e')} m/s, E/Em ratio : ${getValue('eem')}`,
        `- E/A : ${getValue('ea')}, IVRT : ${getValue('ivrt')} ms`,
        `- 수축기 대동맥 유출로 속도 : ${getValue('aortic')} m/s`,
        ...(getValue('appendage') ? [`- LA appendage peak velocity : ${getValue('appendage')} m/s`] : []),
        '',
        '',
        'DX and DDX)',
        ...diagnosisLines,
        '',
        `by ${getValue('author')}`,
        reportSeparator,
      ].join('\n');
    }

    const lines = [
      reportSeparator,
      '심장 초음파',
      '1. B mode 평가',
      `- LA/Ao ratio : ${getValue('laao')}`,
      `- MPA/Ao ratio : ${getValue('mpaao')}`,
      `- RPAD index : ${getValue('rpad')}`,
      '',
      '2. M mode 평가',
    ];

    for (const key of keys) {
      const raw = row?.ranges[key];
      const range = !raw ? '참고범위 없음' : validRange(raw) ? raw : '원본 확인 필요';
      lines.push(`- ${key}: ${getValue(key)} (${range})`);
      if (key === 'LVDd') lines.push(`  * LVIDDN: ${formatLviddn(values.LVDd, values.weight)}`);
    }

    lines.push(
      `- FS: ${getValue('fs')}%`,
      '',
      '',
      '3. Doppler 평가',
      `- 좌심방와류/좌심방비 : ${getValue('jet')} %`,
      `- 이첨판 역류 peak velocity : 약 ${getValue('mr')} m/s`,
      `- 삼첨판 역류 peak velocity : 약 ${getValue('tr')} m/s`,
      `- E peak velocity : ${getValue('e')} m/s, E/Em ratio : ${getValue('eem')}`,
      `- E/IVRT : ${getValue('eivrt')}`,
      ...(getValue('actet') ? [`- PV flow AcT/ET : ${getValue('actet')}`] : []),
      '',
      '',
      'DX and DDX)',
      ...diagnosisLines,
      '',
      `by ${getValue('author')}`,
      reportSeparator,
    );
    return lines.join('\n');
  }

  // Only replace template reference slots; leave measurements and other prose intact.

  function updateReportReferences(report, row, species) {
    const ranges = species === 'cat' ? catReference.ranges : row?.ranges;
    return report.replace(/^([ \t]*-[ \t]*(IVSd|LVDd|LVPWd|IVSs|LVDs|LVPWs)[ \t]*:[^\n(]*\()([\d.]+-[\d.]+|참고범위 없음|원본 확인 필요)(\))/gm,
      (match, prefix, key, previous, suffix) => {
        const raw = ranges?.[key];
        const range = !raw ? '참고범위 없음' : species === 'cat' || validRange(raw) ? raw : '원본 확인 필요';
        const unit = /\bmm[ \t]*\($/.test(prefix) ? 'mm' : 'cm';
        return prefix + convertRange(range, 'cm', unit) + suffix;
      });
  }

  function updateReportLviddn(report, weight, species) {
    if (species === 'cat') return report;
    const match = report.match(/^[ \t]*-[ \t]*LVDd[ \t]*:[ \t]*(\d+(?:\.\d+)?|\.\d+)[ \t]*(?:(cm|mm)[ \t]*)?(?:\(|$)/m);
    const diameter = match ? convertMModeValue(match[1], match[2] || 'cm', 'cm') : '';
    return report.replace(/^([ \t]*[*>][ \t]*LVIDDN:[ \t]*)[\d.]*[ \t]*$/gm,
      (_, prefix) => prefix + formatLviddn(diameter, weight));
  }

  // Insert into the existing draft, without regenerating measurements or prose.
  function insertReportFinding(report, heading, sentence) {
    const newline = report.includes('\r\n') ? '\r\n' : '\n';
    const lines = report.split(/\r?\n/);
    const start = lines.findIndex(line => line.trim() === heading);
    if (start < 0) return { report, status: 'missing-section' };
    const finding = sentence.trim();
    if (!finding) return { report, status: 'empty' };
    let end = start + 1;
    while (end < lines.length && !/^(?:\d+\.\s|DX and DDX\)|by\s)/.test(lines[end].trim())) end++;
    if (lines.slice(start + 1, end).some(line => line.trim() === finding)) {
      return { report, status: 'duplicate' };
    }
    while (end > start + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, finding);
    return { report: lines.join(newline), status: 'added' };
  }
  function removeReportFinding(report, heading, sentence) {
    const newline = report.includes('\r\n') ? '\r\n' : '\n';
    const lines = report.split(/\r?\n/);
    const start = lines.findIndex(line => line.trim() === heading);
    if (start < 0) return { report, status: 'missing-section' };
    let end = start + 1;
    while (end < lines.length && !/^(?:\d+\.\s|DX and DDX\)|by\s)/.test(lines[end].trim())) end++;
    const kept = lines.slice(start + 1, end).filter(line => line.trim() !== sentence.trim());
    if (kept.length === end - start - 1) return { report, status: 'absent' };
    lines.splice(start + 1, end - start - 1, ...kept);
    return { report: lines.join(newline), status: 'removed' };
  }

  // The supplied E peak reference has no species restriction. Color by the requested RR;
  // preserve the separate clinical thresholds as notes without inferring severity grades.
  const ePeakReference = {
    bands: [{ severity: 'normal', min: 0, minInclusive: false, max: 1.2, maxInclusive: false, text: '< 1.2 m/s (RR)' }],
    note: `RR:0.52-0.82m/s |
RR<1.2m/s<LAP증가(윤심초,vf)
>1.25m/s: 역류의 양이 유의적으로 多
>1.25m/s: LVFP증가
>1.3m/s: (위험)곧 CHF가 발생할 수 있음
>1.5m/s: 급사 가능(예후안좋음)

심장병있으면 E파가 커짐
정상: E peak <1.25m/s  // 1< E/A <2
1.3m/s 이상이면 위험. (Yoon)1.3이상이면 LAP가 높아져서 폐수종 가능성이 상당히 높아진다(Yoon) E peak 위험수치가 1.3m/s다 (Yoon). E peak이 1.2거나 낮아도  CPE 유발도 가능(다른요소에 의해서)( Yoon)

Range colors use the requested RR <1.2 m/s. The original supplied notes above are retained for reference, separately from MMVD severity grades.`,
  };

  const trReference = {
    bands: [{ severity: 'normal', min: 0, minInclusive: false, max: 2.6, maxInclusive: false, text: '< 2.6 m/s (RR)' }],
    note: 'RR<2.6m/s<Abnormal but meaningless<3.5m/s<의미있는 TR\nRange colors use RR <2.6 m/s. The supplied clinical descriptions are preserved separately from PH probability criteria.',
  };

  // Populate only with supplied clinical ranges, separately for each species.
  // Each band has severity, text, and optional min/max and minInclusive/maxInclusive.
  const measurementReferences = {
    dog: { e: ePeakReference, tr: trReference, rpad: {
      requireUniqueBand: true,
      bands: [
        { severity: 'normal', min: 30, text: '≥ 30%' },
        { severity: 'severe', min: 0, minInclusive: false, max: 22, maxInclusive: false, text: 'PH < 22%' },
        { severity: 'moderate', min: 23, minInclusive: false, max: 27, maxInclusive: false, text: '23% < PH < 27%' },
        { severity: 'mild', min: 35, minInclusive: false, max: 55, maxInclusive: false, text: '35% < PH < 55%' },
      ],
      note: 'normal≥30%\nSeverePH<22 | 23<moderatePH<27 | 35<mildPH<55\nPH = pulmonary hypertension. Supplied normal and mild PH ranges overlap at >35% and <55%; these values remain unclassified. Gaps and excluded boundaries also remain unclassified.',
    }, mpaao: {
      bands: [
        { severity: 'normal', min: 0, minInclusive: false, max: 1.0, text: '≤ 1.0' },
      ],
      note: 'normal≤1.0 | 1.0초과시 PH의심지표+\nPH = pulmonary hypertension. MPA/Ao > 1.0: indicator of suspected pulmonary hypertension.',
    }, laao: {
      bands: [
        { severity: 'normal', min: 0, minInclusive: false, max: 1.3, maxInclusive: false, text: '< 1.3' },
        { severity: 'mild', min: 1.3, max: 1.7, maxInclusive: false, text: '1.3 ≤ LA/Ao < 1.7' },
        { severity: 'moderate', min: 1.7, max: 2.4, maxInclusive: false, text: '1.7 ≤ LA/Ao < 2.4' },
        { severity: 'severe', min: 2.4, text: '≥ 2.4' },
      ],
      note: '(1.9초과시 심부전의심)',
    } },
    cat: { e: ePeakReference, tr: trReference, laFs: {
      bands: [
        { severity: 'low', min: 0, minInclusive: false, max: 15.9, text: '≤ 15.9%' },
        { severity: 'ambiguous', min: 15.9, minInclusive: false, max: 29.0, text: '> 15.9–29.0%' },
        { severity: 'normal', min: 29.0, minInclusive: false, text: '> 29.0%' },
      ],
      note: 'Supplied ranges: Healthy 15.9-36.1%; HCM(asym) 7.4-29.0%; HCM(chf) 6.4-26.6%.\nLabels follow the supplied interpretation, with 15.9% assigned to low. The group ranges overlap; these labels are not a diagnosis. Values above 36.1% exceed the supplied Healthy range.',
    }, laao: {
      bands: [
        { severity: 'normal', min: 0, minInclusive: false, max: 1.5, maxInclusive: false, text: '< 1.5' },
      ],
      note: 'LA size가 더 중요. 16mm 이상이면 안좋은\nLA/Ao ≥ 1.5: severity grades not supplied.',
    } },
  };

  function classifyMeasurement(value, reference) {
    if (!Number.isFinite(value)) return null;
    const matches = (reference?.bands || []).filter(band =>
      ['normal', 'mild', 'moderate', 'severe', 'low', 'ambiguous'].includes(band.severity) &&
      (band.min !== undefined || band.max !== undefined) &&
      (band.min === undefined || (band.minInclusive === false ? value > band.min : value >= band.min)) &&
      (band.max === undefined || (band.maxInclusive === false ? value < band.max : value <= band.max)));
    // Gaps and overlapping bands must never produce a guessed classification.
    return matches.length === 1 ? matches[0].severity : null;
  }

  function measurementReferenceText(reference, species) {
    const name = species === 'cat' ? 'Cat' : 'Dog';
    if (!reference?.bands?.length) return reference?.note || `${name}: reference ranges have not been supplied yet.`;
    return `${name} reference ranges\n` + reference.bands.map(band => `${band.severity}: ${band.text}`).join('\n') +
      (reference.note ? `\n${reference.note}` : '');
  }

  function measurementRangeStatus(value, reference) {
    if (!Number.isFinite(value) || value <= 0) return null;
    if (reference?.requireUniqueBand && classifyMeasurement(value, reference) === null) return null;
    if (reference?.bands?.some(band => ['low', 'ambiguous'].includes(band.severity))) {
      return classifyMeasurement(value, reference);
    }
    const normal = reference?.bands?.filter(band => band.severity === 'normal');
    if (normal?.length !== 1) return null;
    const band = normal[0];
    if (band.min !== undefined && (band.minInclusive === false ? value <= band.min : value < band.min)) return 'low';
    if (band.max !== undefined && (band.maxInclusive === false ? value >= band.max : value > band.max)) return 'high';
    return band.min !== undefined || band.max !== undefined ? 'normal' : null;
  }

  function mModeReference(key, species, row, unit = 'cm') {
    if (!keys.includes(key)) return null;
    const raw = (species === 'cat' ? catReference : row)?.ranges[key];
    if (!raw) return { bands: [], note: 'Enter a weight between 0.5 and 40 kg to select reference ranges.' };
    if (species !== 'cat' && !validRange(raw)) return { bands: [], note: 'Check source: this reference range is unavailable for classification.' };
    const [min, max] = raw.split('-').map(Number);
    return {
      bands: [{ severity: 'normal', min, max, text: `${convertRange(raw, 'cm', unit)} ${unit}` }],
      note: species === 'cat' ? 'Fixed feline reference range.' : `Reference weight: ${row.weight} kg.`,
    };
  }

  function abdominalHighlights(report, species, add) {
    const cat = species === 'cat';
    const kidneys = kidneySection(report);
    const adrenals = adrenalSection(report);
    const offsets = [0];
    for (const newline of report.matchAll(/\n/g)) offsets.push(newline.index + 1);

    // Only split lines already validated by the input parsers. A side may be absent.
    function markLine(line, range, pattern) {
      if (!line || line.index < 0) return;
      const offset = offsets[line.index];
      const text = report.slice(offset, offsets[line.index + 1]);
      for (const part of text.matchAll(pattern)) {
        const start = offset + part.index;
        const value = line.values[['RK', 'Cr'].includes(part[1]) ? 0 : 1];
        add(start, start + part[0].trimEnd().length, Number(value), { bands: [{ severity: 'normal', ...range }] });
      }
    }
    markLine(kidneyLine(kidneys, cat ? 'size' : 'ratio'), cat ? catKidneyLengthRange : kidneyRatioRange, /([RL]K)[^,\r\n]*/g);
    if (!cat) markLine(kidneyLine(kidneys, 'pelvis'), dogPelvisRange, /([RL]K)[^,\r\n]*/g);
    for (const side of ['Rt', 'Lt']) {
      markLine(adrenalLine(adrenals, side), adrenalRanges[species], /(Cr|Cd)[^,\r\n]*/g);
    }
  }

  // Use the same unambiguous slots and reference rules as the measurement inputs.
  // Offsets refer to the displayed text, even when calculations use another unit.
  function reportRangeHighlights(report, type, species, row) {
    const highlights = [];
    function add(start, end, value, reference) {
      const status = measurementRangeStatus(value, reference);
      if (status === 'high' || status === 'low') highlights.push({ start, end, status });
    }
    if (type === 'echo') {
      readReportMeasurements(report, species, ({ key, unit }, match, value) => {
        const reference = mModeReference(key, species, row) ?? measurementReferences[species][key];
        if (!reference) return;
        const start = match.index + match[1].match(/^[ \t]*[-*>,]?[ \t]*/)[0].length;
        let end = match.index + match[0].length;
        const suffix = report.slice(end).match(/^[ \t]*(mm|cm|m\/s|%|ms)/);
        if (suffix && (keys.includes(key) || suffix[1] === unit)) end += suffix[0].length;
        add(start, end, value, reference);
      });
    } else if (type === 'dr') {
      for (const field of drMeasurementFields(species)) {
        // Without neuter status, flag only values below both intervals or above both.
        const range = species === 'cat' && drKidneyKeys.includes(field.key)
          ? { min: neuteredCatKidney.min, max: intactCatKidney.max } : field.range;
        if (!range) continue;
        const slot = drMeasurementSlot(report, field.key, species);
        if (!slot?.raw) continue;
        // Heart slots point at the number. Other slots cover a line or a grouped block.
        const label = slot.values && drKidneyKeys.includes(field.key)
          ? (field.key === 'kidney' ? 'LK/L2' : 'RK/L2') : field.label;
        const start = field.unit === 'v' ? report.lastIndexOf(label, slot.index) : report.indexOf(label, slot.index);
        const text = report.slice(start).match(/^[^,\r\n]+/)[0].trimEnd();
        add(start, start + text.length, Number(slot.raw), { bands: [{ severity: 'normal', ...range }] });
      }
    } else if (type === 'abdominal') {
      abdominalHighlights(report, species, add);
    }
    return highlights.sort((a, b) => a.start - b.start);
  }

  const api = {
    reportRangeHighlights,
    dogPelvisRange,
    adrenalRanges,
    drMeasurementFields,
    generateDrSection,
    drMeasurementKeys,
    readDrMeasurements,
    updateDrMeasurement,
    syncDrHeartSize,
    syncDrKidneySize,
    syncDrIntestineSize,
    kidneyFields,
    readKidneyMeasurements,
    updateKidneyMeasurement,
    syncAbdominalKidneySize,
    syncKidneyRatios,
    kidneyRatio,
    kidneyRatioRange,
    catKidneyLengthRange,
    adrenalFields,
    readAdrenalMeasurements,
    updateAdrenalMeasurement,
    reportTypes,
    generateImagingReport,
    generateAbdominalReport,
    mModeReference,
    measurementRangeStatus,
    measurementReferences,
    classifyMeasurement,
    measurementReferenceText,
    convertMModeValue,
    convertReportMModeUnit,
    measurementFields,
    readReportMeasurements,
    updateReportMeasurement,
    keys,
    catReference,
    selectReference,
    validRange,
    formatLviddn,
    generateReport,
    updateReportReferences,
    updateReportLviddn,
    insertReportFinding,
    removeReportFinding,
  };

  if (typeof module !== 'undefined') module.exports = api;
  else root.EchoCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
