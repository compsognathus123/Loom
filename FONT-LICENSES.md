# Font licences

Loom ships vector outlines extracted from the fonts below. All typefaces are
under the **SIL Open Font License 1.1** (https://openfontlicense.org), which
allows bundling and redistribution.

| Art in Loom | Typeface | Weight | Source |
|---|---|---|---|
| Sans | Poppins | SemiBold | https://fonts.google.com/specimen/Poppins (Google Fonts, `ofl/poppins`) |
| Serif | DM Serif Display | Regular | https://fonts.google.com/specimen/DM+Serif+Display (Google Fonts, `ofl/dmserifdisplay`) |
| Script | Great Vibes | Regular | https://fonts.google.com/specimen/Great+Vibes (Google Fonts, `ofl/greatvibes`) |
| Display | Bungee | Regular | https://fonts.google.com/specimen/Bungee (Google Fonts, `ofl/bungee`) |
| Mono | Space Mono | Bold | https://fonts.google.com/specimen/Space+Mono (Google Fonts, `ofl/spacemono`) |

Each Google Fonts directory contains the original `OFL.txt`.

**Engrave** is the Hershey "Sans 1-stroke" engraving font (`futural`), via the
[hersheytext](https://www.npmjs.com/package/hersheytext) JS package (MIT
licence, © 2014 James T; the underlying Hershey glyph data is public domain,
originally from Dr. A. V. Hershey / NIST).

`src/fontData.ts` is generated from these sources by `scripts/build-fonts.mjs`
(`npm run fonts`). The raw TTF files are downloaded into `scripts/.fontcache`
on first run and are not part of the app bundle.
