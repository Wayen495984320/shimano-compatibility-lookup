import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const store = 'https://alltoo.cc';
const data = new URL('../data/', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('store-products.json', data)));
const baselinePath = new URL('store-baseline.json', data);
const known = new Set(catalog.products.map(product => product.handle));
const fitWords = /\b(shimano|di2|steps|spd(?:-s[lr])?|i-spec|micro\s+spline|hollowtech(?:\s+ii)?|sm-btr[12]|ew-ec300|sm-bte(?:60|80))\b/i;
const normal = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pageSize = 250;
const products = new Map();
let finished = false;

for (let page = 1; page <= 20; page++) {
  const response = await fetch(store + '/products.json?limit=' + pageSize + '&page=' + page, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || new URL(response.url).origin !== store) throw new Error('Store catalog HTTP ' + response.status);
  const batch = (await response.json()).products;
  if (!Array.isArray(batch) || (page === 1 && !batch.length)) throw new Error('Could not read the store catalog');
  for (const item of batch) {
    const { handle, title } = item;
    if (!handle || !title || !Array.isArray(item.variants) || products.has(handle)) {
      throw new Error('Catalog changed while checking it. Retry the check.');
    }
    products.set(handle, item);
  }
  if (batch.length < pageSize) {
    finished = true;
    break;
  }
}
if (!finished) throw new Error('The store catalog exceeded the scan limit');

const review = {};
for (const [handle, item] of [...products].sort(([a], [b]) => a.localeCompare(b))) {
  const description = normal(item.body_html);
  if (!known.has(handle) && !fitWords.test(item.title + ' ' + description)) continue;
  const variants = item.variants.map(row => [normal(row.sku), normal(row.title)]).sort((a, b) => a.join('|').localeCompare(b.join('|')));
  review[handle] = { title: item.title, skus: variants.map(row => row[0]).filter(Boolean),
    fingerprint: sha([item.title, description, variants]) };
}

if (process.argv.includes('--write-baseline')) {
  await writeFile(baselinePath, JSON.stringify(review, null, 2) + '\n');
  console.log('Saved ' + Object.keys(review).length + ' candidate fingerprints.');
} else {
  const previous = JSON.parse(await readFile(baselinePath));
  const changes = [];
  for (const [handle, item] of Object.entries(review)) {
    if (item.fingerprint !== previous[handle]?.fingerprint) {
      changes.push({ change: previous[handle] ? 'changed' : 'new', handle,
        title: item.title, skus: item.skus, url: store + '/products/' + handle });
    }
  }
  for (const handle of Object.keys(previous)) {
    if (!review[handle]) changes.push({ change: 'removed or no longer relevant', handle, title: previous[handle].title });
  }
  console.log(JSON.stringify({ scanned: products.size, mapped: known.size, changes }, null, 2));
}
