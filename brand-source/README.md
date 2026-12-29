# The KayEdu logo: put the files here

Put the real logo files in this folder. Then run one command and the app uses
them everywhere. Visitors can never open this folder.

## The files

| File name | Must you have it? | What it is |
|---|---|---|
| `KAYEDU-logo-light-mode` | **Yes** | The full logo with **dark** letters, for white and light backgrounds. **Transparent.** |
| `KAYEDU-logo-transparent` | **Yes** | The full logo with **white and blue** letters, for navy and dark backgrounds. **Transparent.** Every icon is made from it. |
| `KAYEDU-horizontal-transparent` | **Yes** | The same, with the picture beside the name, for the top of the navy sidebar. **Transparent.** |
| `logo-with-background.png` | Better to have it | The full logo on its own dark background. For the picture of a shared link, and the colour behind the icons. |

The first three may be `.svg` or `.png`. Use exactly these names, and keep only
one of the two for each.

## The size

An **SVG** is best. It is sharp at every size. Ask the designer to turn the text
into shapes ("outline text"), or the name will show in the wrong font.

| PNG file | Best | Smallest that works |
|---|---|---|
| `KAYEDU-logo-light-mode`, `KAYEDU-horizontal-transparent` | 480px tall or more | 120px tall |
| `KAYEDU-logo-transparent` | 1024px tall or more | 430px on its longer side |
| `logo-with-background.png` | 1200 x 630px | 600px wide |

These sizes are measured **after** the empty space around the logo is cut away.
The command cuts it for you.

**"Transparent"** means there is nothing behind the logo. A white box is a
background. So is a grey and white pattern that is part of the picture.

## What happens if one is missing

- One of the first three: the command stops, says which one, and changes nothing.
- No `logo-with-background`: the shared link and the icons show the logo on navy.

## Install it

1. Put the files here.
2. Run `npm run brand:import`. It **changes nothing**. It says what it will do,
   and what is wrong with a file, if something is.
3. Run `npm run brand:import -- --apply`. Now the files are installed.
4. Look at the places in `docs/11-logo-placement.md`, then commit everything.

You can run it again with new files at any time.

## Not used any more

The command does not read these. They can be deleted:

- `icon.png`: the cap alone. Every icon is the whole logo now.
- `logo-full-on-dark.png`: an exact copy of `KAYEDU-logo-transparent.png`.
- `KAYEDU-logo-bluebackgroun.jpeg` and `KAYEDU-logo-blackbackground.jpeg`: the logo on a colour.
