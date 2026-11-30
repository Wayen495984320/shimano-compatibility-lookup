const { index, reviewed, catalog } = JSON.parse(document.getElementById('shimano-data').textContent);
const lookup = buildLookup(index, reviewed);
const storeLookup = buildStoreLookup(catalog);
const suggest = buildSuggestions(index, reviewed, catalog);
const chartParts = new Map(index.charts.flatMap(chart => chart.contents.map(part => [part.id, { chart, part }])));
const form = document.getElementById('lookup-form');
const first = document.getElementById('model-a');
const second = document.getElementById('model-b');
const compare = document.getElementById('compare');
const results = document.getElementById('lookup-results');
const liveSuggestions = [document.getElementById('suggestions-a'), document.getElementById('suggestions-b')];

function add(parent, tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  parent.append(element);
  return element;
}

function link(parent, caption, href) {
  add(parent, 'a', caption).href = href;
}

function showCharts(parent, charts, title, sections = () => [], open = false) {
  if (!charts.length) return;
  const disclosure = add(parent, 'details');
  disclosure.className = 'source-list';
  disclosure.open = open;
  add(disclosure, 'summary', title);
  const list = add(disclosure, 'ul');
  for (const chart of charts) {
    const parts = sections(chart);
    if (parts.length) {
      for (const part of parts) link(add(list, 'li'), part.id + ' · ' + part.label, sourceUrl(index, chart, part.id));
    } else {
      link(add(list, 'li'), chart.id + ' · ' + chart.label, sourceUrl(index, chart));
    }
  }
}

function showEntries(parent, entries) {
  if (!entries.length) return;
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.id)) groups.set(entry.id, []);
    groups.get(entry.id).push(entry);
  }
  for (const rows of groups.values()) {
    const { chart, section } = rows[0];
    const block = add(parent, 'details');
    block.className = 'matrix-result';
    block.open = rows.length <= 12;
    add(block, 'summary', section.label);
    const list = add(block, 'ul');
    for (const row of rows) {
      const condition = row.condition ? ' · ' + row.condition : '';
      add(list, 'li', matrixLabels[row.mark] + condition);
    }
    link(add(block, 'p'), 'Open original Shimano table and notes', sourceUrl(index, chart, section.id));
  }
}

function showOptions(parent, result, model) {
  const groups = compatibleOptions(result, model);
  if (!groups.size) return false;
  add(parent, 'h3', 'Options listed by Shimano');
  for (const [type, options] of groups) {
    const section = add(parent, 'div');
    section.className = 'option-group';
    add(section, 'h4', type);
    const appendOptions = (group, items) => {
      const list = add(group, 'ul');
      list.className = 'option-list';
      for (const option of items) {
        const item = add(list, 'li');
        const button = add(item, 'button', option.model);
        button.type = 'button';
        button.className = 'part-button';
        button.setAttribute('aria-label', 'Check ' + option.model + ' with ' + model);
        button.addEventListener('click', () => executeLookup(model, option.model));
        const badges = [...option.marks].filter(mark => mark !== 'listed');
        if (badges.length) add(item, 'span', badges.map(mark => matrixLabels[mark]).join(' / ')).className = 'fit-label';
        const note = option.evidence.find(evidence => evidence.note)?.note;
        const conditions = [...new Set(option.evidence.map(evidence => evidence.condition).filter(Boolean))];
        if (note) add(item, 'p', note);
        else if (conditions.length) add(item, 'p',
          conditions.length === 1 ? conditions[0] : 'Check ' + conditions.length + ' listed configurations');
      }
    };
    appendOptions(section, options.slice(0, 5));
    if (options.length > 5) {
      const more = add(section, 'details');
      add(more, 'summary', 'Show ' + (options.length - 5) + ' more');
      appendOptions(more, options.slice(5));
    }
  }
  return true;
}

function showPair(parent, pair, showIds = false) {
  if (showIds) add(parent, 'h3', pair.models.join(' + '));
  add(parent, 'p', pair.note);
  link(parent, 'Open Shimano reference', pair.source);
  if (pair.secondarySource) {
    parent.append(' · ');
    link(parent, 'Second Shimano reference', pair.secondarySource);
  }
}

function showStore(matches) {
  if (!matches.length) return;
  const group = add(results, 'div');
  group.className = 'store-results';
  add(group, 'h3', 'From ALLTOO & GodLOL');
  for (const { product, rules } of matches) {
    const card = add(group, 'article');
    add(card, 'h4', product.name);
    if (!rules.length) add(card, 'p', 'No store fit record for this exact combination.');
    for (const rule of rules) {
      const status = add(card, 'strong', fitLabels[rule.status]);
      status.className = 'fit-status';
      add(card, 'p', rule.note);
      const source = rule.source ?? product.source;
      if (source) link(card, 'Shimano reference', source);
    }
    if (rules.some(rule => ['listed', 'check'].includes(rule.status))) {
      link(add(card, 'p'), 'View store product', productUrl(product));
    }
  }
}

function showSuggestions(list, options, input) {
  list.replaceChildren();
  list.hidden = !options.length;
  for (const option of options) {
    const button = add(list, 'button');
    button.type = 'button';
    add(button, 'strong', option.label);
    add(button, 'span', option.type);
    button.addEventListener('click', () => {
      if (input === first) executeLookup(option.query, compare.open ? second.value : '');
      else executeLookup(first.value, option.query);
    });
  }
}

function showResult() {
  const a = first.value.trim();
  const b = compare.open ? second.value.trim() : '';
  const result = lookup(a, b);
  const store = storeLookup(a, b, result.match);
  results.replaceChildren();
  if (result.kind === 'empty') {
    add(results, 'h2', 'Enter an exact model number');
    return;
  }
  if (b) {
    const back = add(results, 'button', 'Back to options for ' + a);
    back.type = 'button';
    back.className = 'part-button back-to-options';
    back.addEventListener('click', () => executeLookup(a, ''));
  }
  if (result.kind === 'reviewed') {
    add(results, 'h2', result.match.result === 'listed' ? 'Listed by Shimano' : 'Different charging systems');
    showPair(results, result.match, true);
    showEntries(results, result.entries);
    showStore(store);
    return;
  }
  if (result.kind === 'matrix') {
    add(results, 'h2', matrixVerdict(result.entries));
    add(results, 'p', a + ' + ' + b);
    showEntries(results, result.entries);
    showStore(store);
    return;
  }
  if (result.kind === 'chart') {
    const { chart, section, id } = result;
    add(results, 'h2', section.label);
    link(results, 'Open full Shimano chart ' + id, sourceUrl(index, chart, id));
    const children = id === chart.id ? chart.contents.filter(part => part.id !== id) : [];
    if (children.length) {
      add(results, 'h3', 'Subsections');
      const list = add(results, 'ul');
      for (const part of children) link(add(list, 'li'), part.id + ' · ' + part.label, sourceUrl(index, chart, part.id));
    }
    const refs = section.references.map(ref => chartParts.get(ref)).filter(Boolean);
    if (refs.length) {
      add(results, 'h3', 'Related Shimano charts');
      const list = add(results, 'ul');
      for (const ref of refs) link(add(list, 'li'), ref.part.id + ' · ' + ref.part.label, sourceUrl(index, ref.chart, ref.part.id));
    }
    return;
  }
  if (result.kind === 'single') {
    add(results, 'h2', a.toUpperCase());
    if (!result.leftCharts.length && !result.related.length && !result.entries.length && !store.length) {
      const options = suggest(a);
      add(results, 'p', options.length ? 'Choose the model printed on your part.' : 'Check the full code printed on your part.');
      const list = add(results, 'div');
      list.className = 'model-suggestions';
      showSuggestions(list, options, first);
      link(results, 'Open Shimano’s directory', index.source);
      return;
    }
    const type = partType(a);
    if (type !== 'Part') add(results, 'p', type).className = 'muted';
    const hasOptions = showOptions(results, result, a);
    if (result.leftCharts.length && !hasOptions) {
      add(results, 'p', 'Open the Shimano chart to verify which parts match this model.');
    }
    showCharts(results, result.leftCharts, hasOptions ? 'View more in the original Shimano charts' : 'Find this model in Shimano charts',
      chart => result.sectionsFor(chart, a), !hasOptions);
    showStore(store);
    return;
  }
  if (store.length) {
    showStore(store);
    showCharts(results, result.leftCharts, 'Shimano charts for ' + a, chart => result.sectionsFor(chart, a));
    showCharts(results, result.rightCharts, 'Shimano charts for ' + b, chart => result.sectionsFor(chart, b));
    return;
  }
  add(results, 'h2', 'Fit still needs checking');
  add(results, 'p', a + ' + ' + b);
  if (result.common.length) {
    add(results, 'p', 'Both models appear in the same chart. Check the exact row and setup.');
    showCharts(results, result.common, 'Open shared Shimano charts', chart => {
      const right = result.sectionsFor(chart, b);
      return result.sectionsFor(chart, a).filter(part => right.includes(part));
    });
  } else {
    add(results, 'p', 'Confirm the full model codes and check the original specifications.');
    for (const [value, input, charts] of [[a, first, result.leftCharts], [b, second, result.rightCharts]]) {
      if (charts.length) continue;
      const options = suggest(value).filter(option => option.key !== code(value));
      if (!options.length) continue;
      add(results, 'h3', 'Possible models for ' + value);
      const choices = add(results, 'div');
      choices.className = 'model-suggestions';
      showSuggestions(choices, options, input);
    }
    showCharts(results, result.leftCharts, 'Chart pages for ' + a, chart => result.sectionsFor(chart, a));
    showCharts(results, result.rightCharts, 'Chart pages for ' + b, chart => result.sectionsFor(chart, b));
  }
  link(results, 'Open Shimano’s directory', index.source);
}

function executeLookup(a, b) {
  first.value = a;
  second.value = b;
  compare.open = Boolean(b);
  liveSuggestions.forEach(list => { list.hidden = true; });
  showResult();
  results.focus();
}

form.addEventListener('submit', event => {
  event.preventDefault();
  executeLookup(first.value.trim(), compare.open ? second.value.trim() : '');
});
document.querySelectorAll('[data-example]').forEach(button => {
  button.addEventListener('click', () => executeLookup(...button.dataset.example.split('|')));
});
[first, second].forEach((input, i) => {
  const list = liveSuggestions[i];
  input.addEventListener('input', () => showSuggestions(list, suggest(input.value), input));
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') list.hidden = true;
    if (event.key === 'ArrowDown' && !list.hidden) {
      event.preventDefault();
      list.querySelector('button')?.focus();
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      list.hidden = true;
      input.focus();
    }
  });
});

document.querySelector('.browse-link').addEventListener('click', () => {
  document.getElementById('chart-directory').open = true;
});
const query = document.getElementById('chart-search');
const groups = Array.from(document.querySelectorAll('[data-chart-group]'));
query.addEventListener('input', () => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let count = 0;
  for (const group of groups) {
    const items = Array.from(group.querySelectorAll('[data-chart-label]'));
    for (const item of items) {
      item.hidden = !words.every(word => item.dataset.chartLabel.includes(word));
      if (!item.hidden) count += 1;
    }
    group.hidden = items.every(item => item.hidden);
    group.open = Boolean(words.length && !group.hidden);
  }
  document.getElementById('chart-status').textContent = words.length
    ? count + (count === 1 ? ' chart page' : ' chart pages') : '';
});
