# Where the KayEdu logo goes

The real logo is installed (LOGO1, 25 Dec 2026). **One file is still missing: the
logo for light backgrounds.** Until it comes, light pages show the logo on a small
navy plate (see "The two backgrounds"). This page says where the logo appears, how big it
is, and how to install the real one.

Written in UI1 (D-UI1-11), sizes set in LOGO1. It is the one source for placement and size;
`docs/04-design-system.md` §16 points here.

## To install a new version

1. Put the files in `brand-source/`. `brand-source/README.md` says which files, with which names and sizes.
2. Run `npm run brand:import`. It changes nothing. It shows what it will do and what is wrong with a file.
3. Run `npm run brand:import -- --apply`.
4. Start the app and look at these, in light and in dark, in English and in Arabic:
   - the sign-in page, on a laptop and on a phone
   - Explore, on a phone (the logo shares its row with two buttons)
   - a student's or parent's page: the sidebar, the narrow sidebar, and the bar at the top on a phone
   - a receptionist's page: "Powered by KayEdu" at the foot of the sidebar
   - the browser tab, also with a dark browser theme
   - a printed receipt
5. Run `npm run check:design` and `npm run build`, then commit everything the command wrote.
6. After the deploy, send a link to the site in WhatsApp to see the shared picture. Chat apps remember an old picture for some days.

To go back, use git to restore `public/brand/`, `lib/brand-assets.ts` and the four pictures in `app/`.

## Every place

Heights are in CSS pixels. **They do not grow with the screen**, because the person's own zoom does that (D-UI1-2). The width follows the logo's real shape, up to the widest width. A wider logo is drawn smaller, whole, never cut and never stretched. The logo today has its icon **above** the name (394 x 480), so it is drawn taller than a side by side logo would be. On light pages the navy plate adds 4px on each side.

| Place | Version | Background | Position | Phone | Tablet | Laptop | PC | TV | Widest |
|---|---|---|---|---|---|---|---|---|---|
| Sign-in, register, invitation and join pages: the big panel | Full, dark | Navy | Top, start side | not shown | not shown | 160 | 160 | 160 | 288 |
| The same pages: the row above the card | Full | Page | Top, start side | 56 | 56 | hidden | hidden | hidden | 192 |
| Explore and "What is KayEdu?": the header | Full | Card | Top, start side; opens Explore | 36 | 40 | 40 | 40 | 40 | 112 phone, 136 tablet, 192 from 1024px |
| Foot of those pages | Icon | Card | Beside the sentence | 24 | 24 | 24 | 24 | 24 | square |
| Page not found, and error pages | Full | Page | Top, start side | 56 | 56 | 56 | 56 | 56 | 192 |
| Sidebar where there is no branch (student, parent, assistant, KayEdu admin, teacher on "All branches") | Full, dark | Navy | Top, start side | 48, in the menu | 48, in the menu | 48 | 48 | 48 | 192 |
| The same sidebar, made narrow | Icon | Navy | Top, middle | not shown | not shown | 32 | 32 | 32 | square |
| Bar at the top, where there is no branch | Full | Card | After the menu button | 36 | 36 | hidden | hidden | hidden | 104 phone, 128 tablet |
| The same bar on a phone, for a person with more than one role | Icon | Card | After the menu button | 32 | the full logo | hidden | hidden | hidden | square |
| Bar of the "My branches" account and notification pages | Full | Card | Top, start side | 36 | 40 | 40 | 40 | 40 | 112 phone, 192 from 640px |
| Foot of a **branch's** sidebar: "Powered by KayEdu" | Icon | Navy | Bottom, start side | 16, in the menu | 16, in the menu | 16 | 16 | 16 | square |
| The same, in the narrow sidebar | Icon | Navy | Bottom, middle | not shown | not shown | 20 | 20 | 20 | square |

Phone is below 768px, tablet is 768 to 1023px, laptop is 1024px and wider.

**Clear space.** At least 16px to the side edge of the sidebar or header (8px above and below in the sidebar), 8px or more to the next button, and 6px to the words "Powered by KayEdu". On a 360px phone, a logo of the widest width still has about 12px beside it in the top bar.

**In Arabic** the logo moves to the right with the page. The picture itself is never turned around.

## Outside the pages

| Place | File | Size | Notes |
|---|---|---|---|
| Browser tab | `app/icon.png` | 512 x 512, transparent | A very dark icon is hard to see in a dark browser. An icon with its own colour behind it is safer. |
| Older browsers | `app/favicon.ico` | 16, 32, 48, 64 | Look at the 16px one: is it still clear? |
| Phone home screen | `app/apple-icon.png` | 180 x 180, no transparency | The icon inside the central 75%, on the logo's own background colour. The phone rounds the corners. |
| A shared link (WhatsApp, Facebook) | `app/opengraph-image.png` | 1200 x 630 | The logo stays inside the central 1000 x 500, because apps cut the edges. |
| Printed papers: teacher's slip, workbook receipts, session sheet | Icon, 16px, with "Powered by KayEdu" | | Bottom, in the middle. The branch's own name leads. |
| Email, later | Full logo, PNG | 160px wide, saved at 480px | Not built. Many email apps do not show SVG. |

## Where it never goes

- **The student ID card.** It belongs to the branch.
- **The top of a branch's own sidebar.** The branch's logo and name are there.
- The student's paper record.

## The least size that still reads

| Version | Least height |
|---|---|
| Full logo, icon beside the name | 20px |
| Full logo, icon above the name | 48px. This is the logo today. Its name reads well on the sign-in panel (160px) and is very small in the menus and bars (36 to 56px). A side by side version would read better there. |
| Icon | 16px |

## The two backgrounds

- **Light:** white or very light grey.
- **Dark:** the navy of the sidebar, `#0f172a`, and slightly different navies in dark mode.

With no version for dark backgrounds, the normal logo sits on a small white plate with round corners. An icon that is too dark for navy gets the same plate. The logo is never recoloured.

With no version for light backgrounds, the logo for dark backgrounds sits on a small **navy** plate on light pages. **This is the case today**: the word "EDU" and the globe are white and would disappear on white. The sidebar needs no plate.

## The files today

| The file that was supplied | What it is | Installed as |
|---|---|---|
| `KAYEDU-logo-transparent.png` | 1254 x 1254, transparent. Blue and **white**: reads on navy, not on white | `logo-full-on-dark.png` |
| `KAYEDU-logo-bluebackgroun.jpeg` | 1254 x 1254, the same drawing on very dark navy | `logo-with-background.png` |
| `KAYEDU-logo-blackbackground.jpeg` | 1254 x 1254, a slightly different drawing, in a lighter blue, on black | not used |
| (cut from the transparent logo) | The graduation cap and its tassel, not redrawn. It stands clear of the letters | `icon.png` |

## Examples

From top to bottom: the sign-in panel, Explore's header, a sidebar with no branch, the top bar on a phone, the foot of a branch's sidebar, and the foot of the public pages.

| Light | Dark |
|---|---|
| ![Light](assets/logo/light.png) | ![Dark](assets/logo/dark.png) |

## How it works, for a developer

- `scripts/brand-import.mts` reads `brand-source/`, trims, checks, and writes the files above and `lib/brand-assets.ts`.
- `lib/brand-assets.ts` holds which file is which and its real proportions. It is written by the command.
- `components/shared/kayedu-logo.tsx` is the only component that draws the logo. Its height and widest width are the CSS variables `--logo-h` and `--logo-max`.
- `npm run brand:import -- --from <folder>` reads another folder.
- `check:design` compares each file with the proportions the page keeps for it.
