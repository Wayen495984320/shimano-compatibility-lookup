# Shimano Compatibility Lookup

[Open the live ALLTOO checker](https://alltoo.cc/pages/shimano-compatibility-checker) · [Report a fit or correction](https://github.com/Wayen495984320/shimano-compatibility-lookup/issues/new/choose)

Open `dist/index.html` in a browser. The search works offline. Shimano and store links open their original pages online.

- Start with the part you have. Type a full model such as `RD-R8150` or a partial code such as `R8150` and select the exact model from the suggestions. Official options appear first, with related store products below. Select an option to check its fit with your part.
- Enter `C-806` to go to Shimano's English 9-, 10-, and 11-speed rear drivetrain chart, or enter a subsection ID such as `C-648` for a direct link. Search the directory by chart number or English topic.
- Select **Check a specific second part** to enter another model or specification. For example, compare `RD-RX822-GS` and `10-45T` to read the cassette range and setup condition from Shimano's table.
- Enter a store SKU such as `10773`, alone to see the product's fit notes or with a Shimano model such as `SM-BTR1` to check that product and model.

## Sources and coverage

- [Shimano English compatibility directory](https://productinfo.shimano.com/en/compatibility) is the primary source. The index follows all 15 categories, 54 chart pages and 43 subsections in the reviewed snapshot. It indexes model links and model identifiers found in readable chart text.
- Direct table lookup reads six charts covering brake pads and rotors, cassette range, I-SPEC shifters, shift switches and e-bike controls. It preserves the chart's distinction between a standard part, an option, and a dash, plus relevant conditions and footnote markers. Diagram-based combinations and charts with other table layouts have links to the exact original page or subsection.
- `data/reviewed-pairs.json` holds exact Shimano pairings reviewed against English charts, specifications, or dealer manuals. A shared chart is a pointer to the place to verify a configuration. Review all conditions on the original source.
- `data/store-products.json` holds fit notes for relevant accessories from the [ALLTOO store](https://alltoo.cc/). A store listing can establish intended fit. Shimano references establish the OEM configuration or interface. If a model or listing requires review, the fit label explains the gap. SKU `10751` is on hold pending confirmation of the physical connector.
- The tool stores chart IDs, titles, model references and short original fit summaries. Shimano hosts its diagrams and manuals.

## Maintaining the lookup

Build and verify with Node.js 22 or later.

```sh
npm test
npm run build
```

When Shimano revises its charts, generate a candidate snapshot with Python 3.9 or later in a local environment.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements.txt
.venv/bin/python scripts/refresh_index.py --output chart-index.next.json
```

Review the diff for removed pages, renamed sections, changed model coverage and table-row changes before replacing `chart-index.json`. For changes to the source layout, check the affected cells, span alignment and conditions on the original page. Recheck reviewed pairs and update store data when a listing, SKU, connector or variant changes. Mark conflicting product information pending review and rebuild after updating either data source.

Run `node scripts/check_store.mjs` to check new listings and changes to relevant titles, descriptions, or variants. The script uses the public catalog. It identifies items to review. Review the exact store evidence and Shimano model or connector before adding a fit result. Once changes have been triaged, update the baseline with `node scripts/check_store.mjs --write-baseline`.

Run tests and rebuild before publishing a release. The ALLTOO deployment uses the generated `dist/shopify-embed.js` on the same checker page and retains the previous release for rollback. Verify a known model, a conditional combination, and a held store SKU on the live page after updating.

The MIT license covers the original tool code. Shimano trademarks and referenced manufacturer materials belong to their owners. The project links to original charts and documentation.
