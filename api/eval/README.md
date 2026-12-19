# Retrieval evaluation data

- `marco-regulatorio-agua.txt`: Anexo 2 (Marco Regulatorio) of Ley 26.221, the regulation for the drinking water and sewer service of the Buenos Aires metropolitan area. Taken from the official text published by the Argentine government at <https://www.argentina.gob.ar/normativa/nacional/ley-26221-125875/texto>, licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Only the page's navigation was removed; the text is unchanged. This is the original 2007 text: later rules, such as DNU 493/2025, amended parts of it, so do not use it as current law.
- `questions.json`: questions written for this evaluation. Each answerable one carries `evidence`, a short quote copied verbatim from the regulation that answers it. Questions with `"evidence": null` are not answered by the regulation, and a good search should find nothing for them.
- `results.md`: the latest report, written by `npm run eval -w api`.
- `.cache/`: Voyage vectors, so reruns do not call the API again. Not committed.
