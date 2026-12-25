# LOGO1: install the real KayEdu logo

- **MODEL:** Opus
- **EFFORT:** medium
- **ID:** LOGO1
- Run this **after** UI1 is finished and the logo files are in `brand-source/`.

## READ FIRST
`CLAUDE.md`, `docs/11-logo-placement.md`, `docs/04-design-system.md` §16, `brand-source/README.md`, the top of `docs/batch-UI-log.md`.

## GOAL
The real logo is in every place that `docs/11-logo-placement.md` lists, sharp and well sized on every screen.

## STEPS
1. Look at every file in `brand-source/` before using it. Say what each one is: shape, size, transparent or not, readable on light, readable on navy. If a file has another name, work out which one it is by looking at it. Copy it to the expected name and keep the original.
2. Run `npm run brand:import` (the preview), check it, then run it with `-- --apply`.
3. If a version is missing or too small, use the fallback in `docs/11` and tell me exactly which file to supply. **Never redraw, recolour, stretch or trace the logo.**
4. Look at every place in `docs/11` with headless screenshots: 375, 768, 1366 and 1920, EN and AR, light and dark. Also the browser tab icon at 16px and 32px, the phone icon, the share image and one printed slip.
5. Adjust heights and spacing where the real logo needs it. Change only logo sizes and the space around the logo.
6. Compare the logo's main colour with the app's brand blue `#2563eb`. If they clash, **do not change the app's colours.** Show me both and propose an option.

## NEVER
Touch the branches' own logos, the ID card, money, permissions or the database. Never push or merge.

## CHECKS
`tsc`, `eslint`, `npm run build`, `check:design`.

## DOCS
`docs/11-logo-placement.md` (the real sizes, new example pictures), `docs/04` §16 (no longer placeholders), a LOGO1 section in `docs/batch-UI-log.md`.

## DONE WHEN
No placeholder is left, every place was looked at, and the changes are staged with a commit message printed: `feat(brand): install the KayEdu logo`.
