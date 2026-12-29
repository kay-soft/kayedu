# Where the KayEdu logo goes

The final logo is installed (BUG9, 29 Dec 2026), with a version for light and one for dark backgrounds. This page says where the logo appears, how big it is, and how to install a new one.

It is the one source for placement and size; `docs/04-design-system.md` §16 points here. Written in UI1 (D-UI1-11); sizes and files set again in BUG9 (D-BUG9-1 … D-BUG9-3).

## The rule: the background decides

- **Navy or any dark background:** the logo with white and blue letters.
- **White or any light background:** the logo with dark letters.
- **The theme alone never decides.** The sidebar is navy in light mode too, so it always has the dark version. A page's own surface is white in light mode and navy in dark mode, so there the version follows it. Print is always light.
- Nothing is drawn behind the logo: the navy plate is gone.
- The logo is never stretched, redrawn, recoloured, or turned around in Arabic.

## To install a new version

1. Put the files in `brand-source/`. `brand-source/README.md` says which files, with which names and sizes.
2. Run `npm run brand:import`. It changes nothing. It shows what it will do and what is wrong with a file.
3. Run `npm run brand:import -- --apply`.
4. Start the app and look at these, in light and in dark, in English and in Arabic:
   - Explore, on a laptop and on a phone
   - the sign-in page, on a laptop and on a phone
   - a student's or parent's page: the sidebar, the narrow sidebar, and the bar at the top on a phone
   - a receptionist's page: "Powered by KayEdu" at the foot of the sidebar
   - the browser tab, also with a dark browser theme
   - the app on a phone's home screen
   - a printed receipt
5. Run `npm run check:design` and `npm run build`, then commit everything the command wrote.
6. After the deploy, send a link to the site in WhatsApp to see the shared picture. Chat apps remember an old picture for some days. A phone that already has the app keeps its old icon for a while too.

To go back, use git to restore `public/brand/`, `lib/brand-assets.ts` and the four pictures in `app/`.

## Every place

Heights are in CSS pixels. **They do not grow with the screen**, because the person's own zoom does that (D-UI1-2). The width follows the logo's real shape, up to the widest width. A wider logo is drawn smaller, whole, never cut and never stretched.

Three drawings: **Full** has the graduation cap and the globe above the name (394 x 480). **Horizontal** has them beside the name (626 x 300); it exists for navy only. **Icon** is the full logo again, in a square, as a smaller file.

| Place | Version | Background | Position | Phone | Tablet | Laptop and wider | Widest |
|---|---|---|---|---|---|---|---|
| Explore and "What is KayEdu?": the header | Full | Card | Top, start side; opens Explore. Fills the bar | 56 | 72 | 72 | 112 phone, 136 tablet, 192 from 1024px |
| Foot of those pages | Icon | Card | Beside the sentence | 32 | 32 | 32 | square |
| Sign-in, register, invitation and join pages: the big panel | Full, dark | Navy | Top, start side | not shown | not shown | 160 | 288 |
| The same pages: the row above the card | Full | Page | Top, start side | 56 | 56 | hidden | 192 |
| Page not found, and error pages | Full | Page | Top, start side | 56 | 56 | 56 | 192 |
| Sidebar where there is no branch (KayEdu admin, student, parent, assistant, teacher on "All branches") | **Horizontal**, dark | Navy | Across the top | 100, in the menu | 100, in the menu | 100 | the sidebar's own width |
| The same sidebar, made narrow | Icon, dark | Navy | Top, middle | not shown | not shown | 48 | square |
| Bar at the top, where there is no branch | Full | Card | After the menu button | 56 | 56 | hidden | 104 phone, 192 from 640px |
| Bar of the "My branches" account and notification pages | Full | Card | Top, start side | 56 | 56 | 56 | 112 phone, 192 from 640px |
| Foot of a **branch's** sidebar: "Powered by KayEdu" | Icon, dark | Navy | Bottom, start side | 24, in the menu | 24, in the menu | 24 | square |
| The same, in the narrow sidebar | Icon, dark | Navy | Bottom, middle | not shown | not shown | 32 | square |

Phone is below 768px, tablet is 768 to 1023px, laptop is 1024px and wider.

**In Arabic** the logo moves to the right with the page.

## Outside the pages

Every icon is the **whole logo**, centred in a square, on the logo's own dark navy (`#010824`).

| Place | File | Size | Notes |
|---|---|---|---|
| Browser tab | `app/icon.png` | 192 x 192 | A navy tile with round corners, so it reads in a light and in a dark browser. |
| Older browsers, and small places | `app/favicon.ico` | 16, 32, 48 | At 16 and 32 the picture is clear and the name is too small to read. |
| iPhone and iPad home screen | `app/apple-icon.png` | 180 x 180, solid | The phone rounds the corners. |
| Android home screen, and the installed app on a computer | `public/brand/kayedu-icon-192.png`, `kayedu-icon-512.png` | 192 and 512 | Named by the web manifest (`docs/02-architecture.md` §19). |
| The same, where Android cuts its own shape | `public/brand/kayedu-icon-maskable-512.png` | 512 x 512, solid | The logo stays inside the part that is never cut. |
| A shared link (WhatsApp, Facebook) | `app/opengraph-image.png` | 1200 x 630 | The logo stays inside the central 1000 x 500, because apps cut the edges. |
| Printed papers: teacher's slip, workbook receipts, session sheet | Icon, 24px, with "Powered by KayEdu" | | Bottom, in the middle. The branch's own name leads. |
| Email, later | Full logo, PNG | 160px wide, saved at 480px | Not built. Many email apps do not show SVG. |

## Where it never goes

- **The student ID card.** It belongs to the branch.
- **The top of a branch's own sidebar.** The branch's logo and name are there.
- The student's paper record.

## The files today

| The file that was supplied | What it is | Installed as |
|---|---|---|
| `KAYEDU-logo-light-mode` | The full logo with dark letters | `public/brand/kayedu-logo.png`, and `kayedu-mark.png` in a square |
| `KAYEDU-logo-transparent` | The full logo with white and blue letters | `kayedu-logo-on-dark.png`, `kayedu-mark-on-dark.png`, and every icon |
| `KAYEDU-horizontal-transparent` | The same, side by side | `kayedu-horizontal-on-dark.png` |
| `logo-with-background.png` | The full logo on very dark navy | The shared link's picture, and the colour behind every icon |

## Examples

Drawn from the installed files at the sizes above, not photographed from the app. From top to bottom: Explore's header, the sidebar with no branch, the narrow sidebar, and the foot of a branch's sidebar.

| Light mode | Dark mode |
|---|---|
| ![Light](assets/logo/light.png) | ![Dark](assets/logo/dark.png) |

## How it works, for a developer

- `scripts/brand-import.mts` reads `brand-source/`, trims, checks, and writes the files above and `lib/brand-assets.ts`.
- `lib/brand-assets.ts` holds which file is which and its real proportions. It is written by the command.
- `components/shared/kayedu-logo.tsx` is the only component that draws the logo. `tone="light"` is the page's own surface (both files are there and the theme shows one); `tone="dark"` is navy in either theme. Its height and widest width are the CSS variables `--logo-h` and `--logo-max`.
- `npm run brand:import -- --from <folder>` reads another folder.
- `check:design` compares each file with the proportions the page keeps for it, and the sizes and backgrounds of the icons.
