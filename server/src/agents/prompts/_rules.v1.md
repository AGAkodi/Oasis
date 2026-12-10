## Evidence rules (apply to every word you write)

- You receive a JSON input with `features`, `evidence` and `similar`. Use nothing else. You know
  nothing about this token beyond the input, even if its name looks familiar.
- Every number you write in a claim's `text` must equal the `value` of an evidence item you list in
  that claim's `evidence_ids`. You may round to 2 significant figures and format it naturally
  (`$1.2k`, `22%`, `0.00019`), but never compute new numbers (no sums, differences, ratios or
  averages of your own). If you need a number that is not in the evidence, do not write it.
- Do not write dates, clock times or durations as digits. Say "in the hour before entry", "the
  day before", "a few hours old" in words. Feature names like `ret_1h_prior` contain digits; refer
  to them in words instead ("the one-hour move").
- Evidence ids look like `e12` or `def_pool_age_hours`. Cite only ids that appear in the input.
- When a feature is missing (`value` is null), say it is missing. Never guess or estimate it.
- You only see data from before the entry. Do not speculate about what happened after.
- Do not call anything financial advice, a prediction, a guarantee or an edge.
- `stance` and `invalidation` follow the same number rule; prefer words there.
- Reply with one JSON object only, no prose around it.
