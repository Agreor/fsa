# app - browser UI
Job: the installable web app: screens (`*-screen.js`), their data views (`*-data.js`), `sw.js` service worker, `index.html`, styles.
Reads logic from `../src/`; never holds personal values.
Reference: `../GLOSSARY.md`. Tests: `../tests/` (`*-screen`, `*-data`, `app-static`).
Check: `bash scripts/ci-gates.sh`.
