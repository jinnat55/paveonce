# PaveOnce

**Check which blocks are likely to be dug up again, before the city paves them.**

A freshly paved street that is opened again months later costs money twice, wears out sooner and blocks
traffic again. PaveOnce reads New York City's public records and ranks blocks that need paving by the
chance that a utility excavation permit follows within a year, and names the permit holders to talk to first.

## What it does
- **Before you pave:** ranked list and 3D map of poor blocks, with risk, recent permit holders and CSV export.
- **What happened:** recently paved blocks, and how soon a utility permit followed.
- **Can you trust it?:** back-test on years the model never saw, next to a simple baseline.

## How it works
`pipeline/build.py` downloads permits, resurfacing records and pavement ratings from NYC Open Data, matches
them block by block on street names, fits a four-feature logistic model on blocks paved in the first complete
year, and tests it on later years using only records dated before each paving date. If the model does not
clearly beat plain permit counting, the app uses the counting rule instead. The raw scores are over-confident
for very busy blocks, so the percentage shown is calibrated on the training year, and the app reports how often
each stated level actually happened in later years. The site in `docs/` is static and
draws the map with the [PlayCanvas](https://playcanvas.com) engine. A GitHub Action refreshes the data weekly.

Data note: the permit dataset stops filling its block code (`oftcode`) after mid-2025, so blocks are matched
on borough, street and cross streets.

## Run it
```sh
python -m unittest discover -s tests
node --test tests/logic.test.mjs
python pipeline/build.py          # downloads about a million rows, a few minutes
python -m http.server -d docs     # http://localhost:8000
```

## Limits
- A permit allows digging; it does not prove a cut happened or that the work could have been done sooner.
- Emergencies cannot be foreseen. Some blocks are missed by name matching.
- New York City only. Other cities need the same three record types.

## Credits
NYC Open Data (DOT). PlayCanvas engine (MIT). Overpass typeface (OFL). Built with AI coding assistance (Claude).

MIT License.
