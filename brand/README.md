# Inboxflare brand files

The mark is an @ whose tail flares open.

| Where | File |
|---|---|
| README, website header | `svg/logo-flare.svg`, or `svg/logo-white.svg` on dark |
| Small or square spaces | `svg/symbol-*.svg`, `svg/logo-stacked-*.svg` |
| One-colour print | `svg/logo-ink.svg` |
| App and home-screen icon | `icons/icon.svg`, `icons/icon-*.png` (square: phones round the corners) |
| Browser tab | `icons/favicon.svg`, `icons/favicon.ico` |
| GitHub and link previews | `social/` |
| "Open source software by Remworks" | `svg/open-source-by-remworks-*.svg` |
| Colours and fonts for code | `tokens.css` |

## Rules
- Keep clear space of a third of the symbol's height on every side.
- Smallest sizes: symbol 16 px, logo 100 px wide, Remworks badge 150 px wide.
- On dark or red backgrounds the whole logo is white.
- Don't stretch, tilt or add effects, and don't close the opening by the tail.
- Write "Inboxflare" in sentences. All lowercase is for the logo only.
- Never use it in a way that suggests Cloudflare made or endorses it.

## Figma
Drag the files in `figma/` onto a Figma page. Text on the boards stays editable.

## Rebuilding
The shape lives in `source/mark.txt`; everything else is made by `source/build.mjs`. From the repo root:

```sh
npm i --no-save opentype.js sharp && node brand/source/build.mjs
```

Lettering is Bricolage Grotesque and body text is Inter, both free under the Open Font License. The Remworks name and logo belong to Remworks.
