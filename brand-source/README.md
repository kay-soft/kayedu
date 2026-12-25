# The KayEdu logo: put the files here

**Still needed (25 Dec 2026): `logo-full`,** the logo with **dark** text and a dark globe, for white pages. Best as an SVG with the icon beside the name. The files named `KAYEDU-logo-...` are the originals; the other pictures here were made from them.

Put the real logo files in this folder. Then run one command and the app uses
them everywhere. Visitors can never open this folder.

## The files

| File name | Must you have it? | What it is |
|---|---|---|
| `logo-full.svg` or `logo-full.png` | **Yes**, or at least `logo-full-on-dark` | The icon and the name, for **light** backgrounds. **Transparent.** |
| `icon.svg` or `icon.png` | **Yes** | The icon alone, without the name. Square. **Transparent.** |
| `logo-full-on-dark.svg` or `logo-full-on-dark.png` | Better to have it | The same as `logo-full`, with **light** text, for the navy sidebar and dark mode. **Transparent.** |
| `logo-with-background.png` | Better to have it | The full logo on its own background colour. For the picture of a shared link, and the colour behind the phone icon. |

Use exactly these names. Keep only one of `.svg` and `.png` for each.

## The size

An **SVG** is best. It is sharp at every size. Ask the designer to turn the text
into shapes ("outline text"), or the name will show in the wrong font.

| PNG file | Best | Smallest that works |
|---|---|---|
| `logo-full.png`, `logo-full-on-dark.png` | 320px tall or more | 120px tall |
| `icon.png` | 1024 x 1024px or more | 512 x 512px |
| `logo-with-background.png` | 1200 x 630px | 600px wide |

These sizes are measured **after** the empty space around the logo is cut away.
The command cuts it for you.

**"Transparent"** means there is nothing behind the logo. A white box is a
background. So is a grey and white pattern that is part of the picture.

**The shape.** A logo with the icon beside the name works best, about 3 to 5
times as wide as it is tall. A logo with the icon above the name also works, but
the name will be very small in the menu.

## What happens if one is missing

- No `logo-full`: on light pages the version for dark backgrounds sits on a
  small navy plate.
- No `logo-full-on-dark`: the normal logo sits on a small white plate in the
  sidebar and in dark mode.
- No `logo-with-background`: the shared link shows the logo on navy (or on white
  if there is no dark version), and the phone icon sits on white.

## Install it

1. Put the files here.
2. Run `npm run brand:import`. It **changes nothing**. It says what it will do,
   and what is wrong with a file, if something is.
3. Run `npm run brand:import -- --apply`. Now the files are installed.
4. Look at the places in `docs/11-logo-placement.md`, then commit everything.

You can run it again with new files at any time.
