import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buildLookup, buildStoreLookup, buildSuggestions, compatibleOptions, matrixVerdict,
  productUrl, validate, validateProducts } from '../src/lookup.mjs';

const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url)));
const [index, reviewed, catalog] = await Promise.all([
  json('chart-index.json'), json('data/reviewed-pairs.json'), json('data/store-products.json'),
]);
const lookup = buildLookup(index, reviewed);
const storeLookup = buildStoreLookup(catalog);
const suggest = buildSuggestions(index, reviewed, catalog);

test('validates the source snapshots and rejects unexpected fit sources', () => {
  validate(index, reviewed);
  validateProducts(catalog);
  const modified = structuredClone(catalog);
  modified.products[0].fit[0].source = 'https://example.com/parts';
  assert.throws(() => validateProducts(modified), /Invalid fit rule/);
});

test('looks up the supplied English chart and links nested sections to their parent', () => {
  const requested = lookup('c–806');
  assert.equal(requested.kind, 'chart');
  assert.equal(index.source + '/' + requested.chart.id, 'https://productinfo.shimano.com/en/compatibility/C-806');
  assert.deepEqual(requested.section.references, ['C-454', 'C-649', 'C-731']);
  const nested = lookup('C-653');
  assert.equal(nested.chart.id, 'C-192');
  assert.equal(nested.id, 'C-653');
});

test('covers every published category, chart page and subsection in the verified snapshot', () => {
  assert.ok(new Set(index.charts.map(chart => chart.category)).size >= 15);
  assert.ok(index.charts.length >= 54);
  assert.ok(index.charts.reduce((total, chart) => total + chart.sections.length, 0) >= 43);
  for (const chart of index.charts) {
    assert.equal(lookup(chart.id).section.id, chart.id);
    for (const id of chart.sections) assert.equal(lookup(id).chart.id, chart.id);
  }
});

test('distinguishes Shimano standard, optional and dash marks in the pad tables', () => {
  for (const [model, status] of [['D03S-RX', 'standard'], ['D02S-MX', 'option'], ['H03A-RF', 'dash']]) {
    const result = lookup('BR-M7120', model);
    assert.equal(result.kind, 'matrix');
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].mark, status);
    assert.equal(result.entries[0].id, 'C-652');
  }
});

test('matches cassette ranges and preserves cage and chainring conditions', () => {
  const result = lookup('10-45T', 'RD-RX822');
  assert.deepEqual(result.entries.map(row => [row.mark, row.condition]), [
    ['dash', 'SGS · Front single'], ['listed', 'GS · Front single'],
  ]);
  assert.deepEqual(lookup('RD-RX822-GS', '10-45T').entries.map(row => row.mark), ['listed']);
  assert.deepEqual(lookup('RD-RX822-SGS', '10-45T').entries.map(row => row.mark), ['dash']);
});

test('keeps rotor diameter, thickness and pad material in each matching row', () => {
  const rows = lookup('BR-M8120', 'RT-CL800').entries;
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => /^\d+ mm · Standard thickness rotor · Metal \/ Resin pads$/.test(row.condition)));
});

test('finds partial codes, shows part types and scopes suffix suggestions to indexed variants', () => {
  assert.ok(suggest('r8150').some(x => x.label === 'RD-R8150' && x.type === 'Rear derailleur'));
  assert.equal(suggest('ＲＤ ＲＸ８２２ ＧＳ')[0].query, 'RD-RX822-GS');
  assert.equal(suggest('D03S-RX')[0].query, 'BP-D03S-RX');
  assert.equal(suggest('10773')[0].query, '10773');
  assert.deepEqual(suggest('QZZ879'), []);
});

test('shows official options from one model before the store lookup', () => {
  const charging = compatibleOptions(lookup('RD-R8150'), 'RD-R8150');
  assert.deepEqual(charging.get('Di2 charging cable').map(option => option.model), ['EW-EC300']);
  const caliper = compatibleOptions(lookup('BR-M7120'), 'BR-M7120');
  const pads = caliper.get('Brake pads');
  assert.ok(pads[0].marks.has('standard'));
  assert.ok(!pads.some(option => option.model === 'BP-H03A-RF'));
  const ranges = compatibleOptions(lookup('RD-RX822-GS'), 'RD-RX822-GS');
  assert.ok(ranges.get('Cassette tooth range').some(option => option.model === '10-45T'));
  const battery = compatibleOptions(lookup('BT-DN320'), 'BT-DN320');
  assert.deepEqual(battery.get('Charger').map(option => option.model), ['EC-DN100']);
});

test('gives a conditional verdict for mixed chart marks', () => {
  assert.equal(matrixVerdict(lookup('RD-RX822', '10-45T').entries), 'Check the setup conditions');
  assert.equal(matrixVerdict(lookup('BR-M7120', 'D03S-RX').entries), 'Listed by Shimano');
  assert.equal(matrixVerdict(lookup('BR-M7120', 'H03A-RF').entries), 'This pair has a dash in the Shimano chart');
});

test('recognizes official pairs regardless of input order, punctuation or known aliases', () => {
  assert.equal(lookup('ｅｗ－ｅｃ３００', 'rd r8150').match.result, 'listed');
  assert.equal(lookup('N04C-MF', 'BR-M8120').match.result, 'listed');
  assert.equal(lookup('EW-EC300', 'BT-DN320').match.result, 'different-system');
});

test('a shared chart does not produce a compatibility verdict or store recommendation', () => {
  const result = lookup('RD-R8150', 'RD-R9250');
  assert.equal(result.kind, 'unknown-pair');
  assert.ok(result.common.length);
  assert.deepEqual(storeLookup('RD-R8150', 'RD-R9250', result.match), []);
});

test('shows the relevant accessories for an official road Di2 pairing and supports SKU lookup', () => {
  const result = lookup('RD-R8150', 'EW-EC300');
  assert.deepEqual(storeLookup('RD-R8150', 'EW-EC300', result.match).map(row => row.product.skus[0]), ['10720', '10721']);
  const [dock] = storeLookup('10773', 'sm-btr1');
  assert.equal(dock.rules[0].status, 'listed');
  assert.equal(productUrl(dock.product), 'https://alltoo.cc/products/godlol-sm-btr1-di2-battery-charging-dock');
  assert.deepEqual(storeLookup('SM-BTR2', '10773')[0].rules, []);
});

test('keeps conflicting charging listings and exact battery suffixes under review', () => {
  const [ambiguous] = storeLookup('BT-DN110');
  assert.equal(ambiguous.product.skus[0], '10751');
  assert.ok(ambiguous.rules.every(rule => rule.status === 'hold'));
  assert.equal(storeLookup('BT-E8036-L', '10758')[0].rules[0].status, 'hold');
  assert.equal(storeLookup('BT-E8036', '10758')[0].rules[0].status, 'listed');
  assert.deepEqual(storeLookup('BT-E8035-A', '10758')[0].rules, []);
  assert.deepEqual(storeLookup('EW-EC300', 'BT-DN320', lookup('EW-EC300', 'BT-DN320').match), []);
});

test('keeps SPD and SPD-SL separate and allows exact store variant SKUs', () => {
  assert.equal(storeLookup('SPD')[0].rules[0].status, 'listed');
  assert.equal(storeLookup('SPD-SL')[0].rules[0].status, 'different-interface');
  assert.equal(storeLookup('10608-red outside', 'FC-M9100-2')[0].rules[0].status, 'check');
});
