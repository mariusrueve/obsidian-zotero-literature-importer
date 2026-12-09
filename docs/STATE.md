# Project State

**Branch** pending destination repo | **Base commit** pending | **Updated** 2026-12-09

## Current Objective

Verify Zotero 10.0.10 returns the expected Better BibTeX citekey and a readable linked-PDF path on the target macOS setup.

## Verified Working

- Kickoff shell passed npm ci and npm run build during packaging.

## Open / Broken / Unverified

- Live Zotero responses, linked base directory behavior, and Obsidian smoke check are unverified.

## Active Constraints & Dead Ends

- Read-only Zotero probe. Use a scratch vault and avoid committing personal Zotero data.

## Immediate Next Step

1. With Zotero running, run `curl -fsS --max-time 5 http://localhost:23119/api/`.
2. Run the first milestone in docs/ACCEPTANCE.md with a test item and linked PDF.

## Parking Lot

- Empty.
