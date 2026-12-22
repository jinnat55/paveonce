# Claims and where they come from

After the first pipeline run, `docs/data/summary.json` is the source for every number on screen, in the
video and on Devpost. The figures below are a preliminary check (23 Dec 2026, a JavaScript port of the
same logic run on live NYC Open Data) and must be replaced by the pipeline's output.

| Claim (preliminary) | Value |
|---|---|
| Blocks paved in 2024 with a utility permit within a year | 996 of 4,812 (20.7%) |
| Blocks paved in 2025 (complete year only) | 919 of 4,594 (20.0%) |
| Model AUC, 2024 / 2025 (trained on 2023) | 0.74 / 0.72 |
| Counting past permits only, AUC | 0.68 / 0.66 |
| Hit rate in the top 10% flagged, 2024 / 2025 | 50% / 49% |

## External sources
- NY State Comptroller audit of NYC DOT: https://www.osc.ny.gov/files/state-agencies/audits/pdf/sga-2022-20n6.pdf
- Data: NYC Open Data `tqtj-sjs8` (permits), `ffaf-8mrv` (resurfacing), `6yyb-pb25` (pavement ratings)

## Never claim
- That a permit proves the street was physically cut, or that the work was avoidable.
- Money or carbon saved (not measured).
- That nobody else coordinates utility work (the city has its own planning tools).
- That any city or agency uses or endorses this.
