# worker - server function
Job: `index.js` entry, `classify.js`, `crypto.js` endpoints (see `../wrangler.jsonc`).
Keys and secrets live only in the function's secret store, never in code.
Check: `../tests/deploy-config.test.mjs`; `bash scripts/ci-gates.sh`.
