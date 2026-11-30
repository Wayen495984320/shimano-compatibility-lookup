import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fitLabels, productUrl, sourceUrl, validate, validateProducts } from '../src/lookup.mjs';

const get = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const e = str => String(str).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const [index, reviewed, catalog] = await Promise.all([
  get('chart-index.json').then(JSON.parse),
  get('data/reviewed-pairs.json').then(JSON.parse),
  get('data/store-products.json').then(JSON.parse),
]);
validate(index, reviewed);
validateProducts(catalog);
const [template, css, lookup, app] = await Promise.all([
  get('src/page.template'), get('src/style.css'), get('src/lookup.mjs'), get('src/app.js'),
]);

const renderChart = chart => {
  const sections = chart.contents.filter(part => part.id !== chart.id).map(part =>
    '<li><a href="' + sourceUrl(index, chart, part.id) + '">' + e(part.label) + '</a> <small>' + part.id + '</small></li>').join('');
  const search = [chart.category, ...chart.contents.flatMap(part => [part.id, part.label, ...part.topics])]
    .join(' ').toLowerCase();
  return '<li data-chart-label="' + e(search) + '"><div class="chart-title"><a href="' + sourceUrl(index, chart) +
    '"><strong>' + e(chart.label) + '</strong></a><small>' + chart.id + '</small></div>' +
    (sections ? '<ul class="subcharts">' + sections + '</ul>' : '') + '</li>';
};
const groups = new Map();
for (const chart of index.charts) {
  if (!groups.has(chart.category)) groups.set(chart.category, []);
  groups.get(chart.category).push(chart);
}
const charts = [...groups].map(([name, items]) => '<details class="chart-group" data-chart-group><summary>' +
  e(name) + ' <span>' + items.length + '</span></summary><ul class="chart-list">' +
  items.map(renderChart).join('\n') + '</ul></details>').join('\n');

const pairRows = reviewed.pairs.map(pair => '<tr><td>' + pair.models.map(x => '<code>' + e(x) + '</code>').join(' + ') +
  '</td><td><strong>' + (pair.result === 'listed' ? 'Listed' : 'Different charging systems') + '</strong> · ' +
  e(pair.note) + ' <a href="' + e(pair.source) + '">Shimano reference</a>' +
  (pair.secondarySource ? ' · <a href="' + e(pair.secondarySource) + '">Second source</a>' : '') + '</td></tr>').join('\n');

const products = catalog.products.map(product => {
  const fits = product.fit.map(rule => {
    const source = rule.source ?? product.source;
    return '<li><strong>' + fitLabels[rule.status] + '</strong> · <span>' + e(rule.codes.join(', ')) +
      '</span><p>' + e(rule.note) + '</p>' +
      (source ? '<a href="' + e(source) + '">Shimano reference</a>' : '') + '</li>';
  }).join('');
  const store = product.fit.some(rule => ['listed', 'check'].includes(rule.status))
    ? '<a href="' + productUrl(product) + '">View store product</a>' : '';
  return '<details><summary>' + e(product.name) + '</summary><p class="muted">SKU · ' +
    e(product.skus.join(' / ')) + '</p><ul>' + fits + '</ul>' + store + '</details>';
}).join('\n');

const models = new Set(index.charts.flatMap(chart => chart.models));
const sections = index.charts.reduce((total, chart) => total + chart.sections.length, 0);
const matrixSections = new Set(index.matrix.map(row => row[3]));
const matrixCoverage = index.charts.filter(chart => chart.contents.some(part => matrixSections.has(part.id))).length;
const stats = index.charts.length + ' chart pages · ' + sections + ' subsections';
const coverage = models.size.toLocaleString('en') + ' indexed model identifiers. Direct table lookup covers ' +
  matrixCoverage + ' charts. Snapshot checked ' + index.checked + '.';

const content = {
  STYLE: css,
  STATS: e(stats),
  COVERAGE: e(coverage),
  CHARTS: charts,
  PAIRS: pairRows,
  PRODUCTS: products,
  STOREDATE: e(catalog.checked),
  DATA: JSON.stringify({ index, reviewed, catalog }).replaceAll('<', '\\u003c'),
  JS: lookup + '\n' + app,
};
const output = template.replace(/\{\{([A-Z]+)\}\}/g, (_, key) => content[key]);
const release = createHash('sha256').update(output).digest('hex').slice(0, 12);
const shopifyEmbed = [
  '(() => {',
  '  const mount = document.getElementById("alltoo-shimano-checker");',
  '  if (!mount || mount.querySelector("iframe")) return;',
  '  const frame = document.createElement("iframe");',
  '  frame.title = "Shimano compatibility checker";',
  '  frame.dataset.release = ' + JSON.stringify(release) + ';',
  '  frame.style.cssText = "display:block;width:100%;height:680px;border:0";',
  '  frame.srcdoc = ' + JSON.stringify(output) + ';',
  '  frame.addEventListener("load", () => {',
  '    const doc = frame.contentDocument;',
  '    if (!doc?.body) return;',
  '    const update = () => { frame.style.height = Math.ceil(doc.body.getBoundingClientRect().height + 12) + "px"; };',
  '    new ResizeObserver(update).observe(doc.body);',
  '    doc.addEventListener("click", event => {',
  '      const anchor = event.target.closest?.("a[href^=\\"https://\\"]");',
  '      if (anchor) { anchor.target = "_blank"; anchor.rel = "noopener"; }',
  '    });',
  '    update();',
  '  }, { once: true });',
  '  mount.append(frame);',
  '})();',
].join('\n');
const dst = new URL('../dist/', import.meta.url);
await mkdir(dst, { recursive: true });
await Promise.all([
  writeFile(new URL('index.html', dst), output),
  writeFile(new URL('shopify-embed.js', dst), shopifyEmbed),
  writeFile(new URL('release.txt', dst), release + '\n'),
]);
console.log('Built dist/index.html · ' + stats + ' · ' + index.matrix.length + ' table entries · ' + reviewed.pairs.length +
  ' reviewed combinations · ' + catalog.products.length + ' store products');
