const officialHostnames = new Set(['productinfo.shimano.com', 'bike.shimano.com', 'si.shimano.com']);

export const code = text => String(text).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function officialLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && officialHostnames.has(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validate(index, reviewed) {
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (index.source !== 'https://productinfo.shimano.com/en/compatibility' || !date(index.checked) ||
      !Array.isArray(index.charts) || index.charts.length < 40 || !date(reviewed.checked) ||
      !Array.isArray(index.matrix) || !index.matrix.length ||
      !Array.isArray(reviewed.pairs) || !reviewed.pairs.length) throw new Error('Incomplete data files');
  const ids = new Set();
  const sections = new Set();
  for (const chart of index.charts) {
    if (!/^C-\d+$/.test(chart.id) || ids.has(chart.id) || typeof chart.label !== 'string' ||
        typeof chart.category !== 'string' || !chart.category ||
        !chart.label.trim() || !Array.isArray(chart.models) || !Array.isArray(chart.sections) ||
        !chart.models.every(model => /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(model)) ||
        !chart.sections.every(section => /^C-\d+$/.test(section)) ||
        !Array.isArray(chart.contents) || !chart.contents.some(part => part.id === chart.id) ||
        !chart.sections.every(section => chart.contents.some(part => part.id === section)) ||
        chart.scan !== 'ok') throw new Error('Invalid chart: ' + chart.id);
    ids.add(chart.id);
    for (const part of chart.contents) {
      if (!/^C-\d+$/.test(part.id) || sections.has(part.id) ||
          !part.label || !Array.isArray(part.models) || !Array.isArray(part.topics) ||
          !Array.isArray(part.references) || !Number.isInteger(part.tables) ||
          !Number.isInteger(part.diagrams)) throw new Error('Invalid chart section: ' + part.id);
      sections.add(part.id);
    }
  }
  for (const [a, b, mark, section, table, condition] of index.matrix) {
    if (!code(a) || !code(b) || !Object.hasOwn(matrixLabels, mark) || !sections.has(section) ||
        !Number.isInteger(table) || table < 1 || typeof condition !== 'string') {
      throw new Error('Invalid chart entry: ' + section);
    }
  }
  const aliases = new Map(Object.entries(reviewed.aliases).map(([k, v]) => [code(k), code(v)]));
  if (aliases.size !== Object.keys(reviewed.aliases).length ||
      [...aliases].some(([k, v]) => !k || !v || k === v || aliases.has(v))) throw new Error('Invalid aliases');
  const key = model => aliases.get(code(model)) ?? code(model);
  const pairs = new Set();
  for (const pair of reviewed.pairs) {
    if (!Array.isArray(pair.models) || pair.models.length !== 2) throw new Error('Invalid pair');
    const keys = pair.models.map(key);
    const id = keys.sort().join('|');
    if (keys.some(model => !model) || keys[0] === keys[1] || pairs.has(id) ||
        !['listed', 'different-system'].includes(pair.result) ||
        typeof pair.note !== 'string' || !pair.note.trim() || !officialLink(pair.source) ||
        (pair.secondarySource && !officialLink(pair.secondarySource))) throw new Error('Invalid or duplicate pair: ' + id);
    pairs.add(id);
  }
}

export const matrixLabels = {
  listed: 'Listed',
  standard: 'Standard',
  option: 'Option',
  dash: 'Dash in Shimano table',
};

export const sourceUrl = (index, chart, id = chart.id) =>
  index.source + '/' + chart.id + (chart.id === id ? '' : '#' + id);

const partTypes = {
  RD: 'Rear derailleur', FD: 'Front derailleur', BR: 'Brake caliper', BP: 'Brake pads',
  BL: 'Brake lever', BT: 'Battery', BM: 'Battery mount', EC: 'Charger', EW: 'Di2 cable or port',
  CS: 'Cassette', CN: 'Chain', FC: 'Crankset', BB: 'Bottom bracket', FH: 'Rear hub',
  HB: 'Front hub', RT: 'Brake rotor', SL: 'Shifter', ST: 'Shift / brake lever',
  SW: 'Shift switch', SC: 'Display', PD: 'Pedal', DU: 'E-bike drive unit',
};

export function partType(model) {
  const number = model.toUpperCase();
  if (/^C-\d+$/.test(number)) return 'Shimano chart';
  if (/^(SM-RT|RT-)/.test(number)) return 'Brake rotor';
  if (/^SM-BH/.test(number)) return 'Brake hose';
  if (/^SM-BCR/.test(number)) return 'Charger';
  if (/^SM-BTE/.test(number)) return 'Charging adapter';
  if (/^SM-BTR/.test(number)) return 'Battery';
  if (/^SM-BB/.test(number)) return 'Bottom bracket';
  if (number === 'EW-EC300') return 'Di2 charging cable';
  if (/^\d{1,2}-\d{1,2}T$/.test(number)) return 'Cassette tooth range';
  if (number === 'MICRO SPLINE' || number.startsWith('HG SPLINE')) return 'Freehub interface';
  return partTypes[number.split('-')[0]] ?? 'Part';
}

export function buildSuggestions(index, reviewed, catalog) {
  const options = new Map();
  const register = (label, type = partType(label), query = label) => {
    if (!options.has(label)) options.set(label, { label, type, query, key: code(label) });
  };
  for (const chart of index.charts) {
    for (const model of chart.models) register(model);
    for (const part of chart.contents) register(part.id);
  }
  for (const pair of reviewed.pairs) for (const model of pair.models) register(model);
  for (const [a, b, , section, , condition] of index.matrix) {
    register(a);
    register(b);
    if (a.startsWith('BP-')) register(a.slice(3), 'Brake pads', a);
    if (b.startsWith('BP-')) register(b.slice(3), 'Brake pads', b);
    const cage = section.match(/^C-(648|25[5-9])$/) && /^(SS|GS|SGS)(?= |$)/.exec(condition)?.[1];
    if (cage && b.startsWith('RD-') && !/-(SS|GS|SGS)$/.test(b)) register(b + '-' + cage);
  }
  for (const product of catalog.products) {
    for (const sku of product.skus) register(sku, product.name);
    for (const rule of product.fit) for (const model of rule.codes) register(model);
  }
  return input => {
    const term = code(input);
    if (term.length < 2) return [];
    const ranked = [];
    for (const option of options.values()) {
      const position = option.key.indexOf(term);
      if (position < 0) continue;
      const rank = option.key === term ? 0 :
        option.key.startsWith(term) || option.key.slice(option.label.indexOf('-')).startsWith(term) ? 1 : 2;
      ranked.push({ ...option, rank, position });
    }
    return ranked.sort((a, b) => a.rank - b.rank || a.position - b.position ||
      a.key.length - b.key.length || a.label.localeCompare(b.label)).slice(0, 7);
  };
}

export function compatibleOptions(result, input) {
  const choices = new Map();
  const add = (model, evidence, mark) => {
    const id = code(model);
    if (!choices.has(id)) choices.set(id, { model, type: partType(model), marks: new Set(), evidence: [] });
    const option = choices.get(id);
    option.marks.add(mark);
    option.evidence.push(evidence);
  };
  for (const row of result.entries) {
    if (row.mark !== 'dash') add(row.other, row, row.mark);
  }
  for (const pair of result.related) {
    const model = pair.models.find(model => code(model) !== code(input) && code(model) !== 'BP' + code(input));
    if (model && pair.result === 'listed') add(model, pair, 'listed');
  }
  const sorted = [...choices.values()].sort((a, b) => b.marks.has('standard') - a.marks.has('standard') ||
    b.evidence.some(item => item.note) - a.evidence.some(item => item.note) ||
    a.type.localeCompare(b.type) || a.model.localeCompare(b.model, 'en', { numeric: true }));
  const groups = new Map();
  for (const option of sorted) {
    if (!groups.has(option.type)) groups.set(option.type, []);
    groups.get(option.type).push(option);
  }
  return groups;
}

export function matrixVerdict(entries) {
  const marked = entries.some(entry => entry.mark !== 'dash');
  if (marked && entries.some(entry => entry.mark === 'dash' || entry.condition)) return 'Check the setup conditions';
  return marked ? 'Listed by Shimano' : 'This pair has a dash in the Shimano chart';
}

export const productUrl = product => 'https://alltoo.cc/products/' + product.handle;
export const fitLabels = {
  listed: 'Store-listed fit',
  check: 'Check setup',
  hold: 'Fit pending review',
  'different-interface': 'Different interface',
};

export function validateProducts(catalog) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(catalog.checked) || !Array.isArray(catalog.products) ||
      !catalog.products.length) throw new Error('Missing store data');
  const handles = new Set();
  const skus = new Set();
  for (const product of catalog.products) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product.handle) || handles.has(product.handle) ||
        typeof product.name !== 'string' || !product.name.trim() ||
        !Array.isArray(product.skus) || !product.skus.length ||
        !Array.isArray(product.fit) || !product.fit.length ||
        (product.source && !officialLink(product.source))) throw new Error('Invalid store product: ' + product.handle);
    handles.add(product.handle);
    const fitCodes = new Set();
    for (const sku of product.skus) {
      if (typeof sku !== 'string' || !code(sku) || skus.has(code(sku))) throw new Error('Invalid or duplicate SKU: ' + sku);
      skus.add(code(sku));
    }
    for (const rule of product.fit) {
      if (!Object.hasOwn(fitLabels, rule.status) ||
          typeof rule.note !== 'string' || !rule.note.trim() ||
          !Array.isArray(rule.codes) || !rule.codes.length ||
          (rule.source && !officialLink(rule.source))) throw new Error('Invalid fit rule: ' + product.handle);
      for (const model of rule.codes) {
        if (typeof model !== 'string' || !code(model) || fitCodes.has(code(model))) {
          throw new Error('Invalid or duplicate fit code: ' + model);
        }
        fitCodes.add(code(model));
      }
    }
  }
}

export function buildLookup(index, reviewed) {
  const aliases = new Map(Object.entries(reviewed.aliases).map(([k, v]) => [code(k), code(v)]));
  const key = input => aliases.get(code(input)) ?? code(input);
  const pairKey = (a, b) => [key(a), key(b)].sort().join('|');
  const pairs = new Map(reviewed.pairs.map(pair => [pairKey(...pair.models), pair]));
  const chartById = new Map(index.charts.flatMap(chart =>
    chart.contents.map(section => [code(section.id), { chart, section, id: section.id }])));
  const matrixByPair = new Map();
  const matrixByModel = new Map();
  const variantCharts = new Map();
  for (const [a, b, mark, id, table, condition] of index.matrix) {
    const entry = { a, b, mark, table, condition, ...chartById.get(code(id)) };
    const modelCodes = [a, b];
    if (entry.chart.id === 'C-254' && !/-(SS|GS|SGS)$/.test(b)) {
      const cage = /^(SS|GS|SGS)(?= |$)/.exec(condition)?.[1];
      if (cage) {
        const variant = b + '-' + cage;
        const variantPair = pairKey(a, variant);
        if (!matrixByPair.has(variantPair)) matrixByPair.set(variantPair, []);
        matrixByPair.get(variantPair).push(entry);
        variantCharts.set(key(variant), key(b));
        modelCodes.push(variant);
      }
    }
    const idPair = pairKey(a, b);
    if (!matrixByPair.has(idPair)) matrixByPair.set(idPair, []);
    matrixByPair.get(idPair).push(entry);
    for (const model of modelCodes) {
      const normalized = key(model);
      if (!matrixByModel.has(normalized)) matrixByModel.set(normalized, []);
      matrixByModel.get(normalized).push(entry);
    }
  }
  const padCodes = new Set([...matrixByModel.keys()].filter(id => id.startsWith('BP')));
  const modelKey = input => {
    const normalized = key(input);
    return padCodes.has('BP' + normalized) ? 'BP' + normalized : normalized;
  };
  const chartByModel = new Map();
  for (const chart of index.charts) {
    for (const model of chart.models) {
      const id = key(model);
      if (!chartByModel.has(id)) chartByModel.set(id, new Set());
      chartByModel.get(id).add(chart);
    }
  }
  const charts = input => {
    const id = modelKey(input);
    return [...new Set([...(chartByModel.get(id) ?? []), ...(matrixByModel.get(id) ?? []).map(row => row.chart)])];
  };
  const sectionsFor = (chart, input) => {
    const id = modelKey(input);
    return chart.contents.filter(part => part.models.some(model => key(model) === id) ||
      (chart.id === 'C-254' && part.models.some(model => key(model) === variantCharts.get(id))));
  };
  const modelFacts = input => reviewed.pairs.filter(pair => pair.models.some(model => key(model) === key(input)));
  return (left, right = '') => {
    if (!key(left)) return { kind: 'empty' };
    const leftCharts = charts(left);
    if (!key(right)) {
      const chartMatch = chartById.get(code(left));
      if (chartMatch) return { kind: 'chart', ...chartMatch };
      const entries = (matrixByModel.get(modelKey(left)) ?? []).map(row => ({
        ...row, other: key(row.a) === modelKey(left) ? row.b : row.a,
      }));
      return { kind: 'single', leftCharts, related: modelFacts(left), entries, sectionsFor };
    }
    const rightCharts = charts(right);
    const match = pairs.get(pairKey(left, right));
    const entries = matrixByPair.get(pairKey(modelKey(left), modelKey(right))) ?? [];
    const common = leftCharts.filter(chart => rightCharts.includes(chart));
    return { kind: match ? 'reviewed' : entries.length ? 'matrix' : 'unknown-pair',
      match, entries, leftCharts, rightCharts, common, sectionsFor };
  };
}

export function buildStoreLookup(catalog) {
  const listings = catalog.products.map(product => ({
    product,
    skus: new Set(product.skus.map(code)),
    byModel: new Map(product.fit.flatMap(rule => rule.codes.map(model => [code(model), rule]))),
  }));
  return (a, b = '', official) => {
    const left = code(a);
    const right = code(b);
    if (!left) return [];
    const results = [];
    for (const { product, skus, byModel } of listings) {
      const sku = skus.has(left) ? left : skus.has(right) ? right : '';
      const leftFit = byModel.get(left);
      const rightFit = byModel.get(right);
      if (sku && !right) {
        results.push({ product, rules: product.fit });
      } else if (sku) {
        const fit = sku === left ? rightFit : leftFit;
        results.push({ product, rules: fit ? [fit] : [] });
      } else if (!right && leftFit) {
        results.push({ product, rules: [leftFit] });
      } else if (official?.result === 'listed' && leftFit && leftFit === rightFit) {
        results.push({ product, rules: [leftFit] });
      }
    }
    return results;
  };
}
