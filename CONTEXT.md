---
purpose: Public code for FSA, a personal money tracker web app that keeps its data on the owner's device.
keywords: [personal finance, net worth, cash on hand, card debt, statements, spending, accounts, import, review]
search: [src/, app/, worker/]
---
# fsa - where things live

ICM root map: routes, holds no content. Keep it under 60 lines.

## Purpose

An installable web app that imports bank, card and broker statement PDFs, checks and stores the transactions, and
keeps everything in the browser. This repository is public and holds code only.

## Current Goal

Not tracked here. Goals, status and decisions are in the private project memory (see Where things live).

## Status

active — 2026-12-12

## ICM parts

- technical: `app/` browser UI: screens, data views, service worker, styles
- technical: `src/` pure logic: import, classify, balances, transfers, backup (no UI, no network)
- technical: `worker/` server function: classify and crypto endpoints; secrets only in the secret store

## Where things live

- Agent rules and routing: `AGENTS.md`. Personal-data rules and checks: `README.md`
- Terms: `GLOSSARY.md`. No `docs/adr/` here: decisions are private (workspace map, row FSA)
- Current state, workstreams, standing constraints, decisions: private memory, not in this repo
- Checks: `bash scripts/ci-gates.sh`. Tests in `tests/` use synthetic data only
