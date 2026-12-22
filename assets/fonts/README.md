# Card fonts

`Vazirmatn-Regular.ttf` and `Vazirmatn-Bold.ttf` are subsets of **Vazirmatn**
(version 33.0.3, the `FD` variant - Farsi digits) by Saber Rastikerdar, used only
to typeset the membership-card PDF on the server.

- Upstream: https://github.com/rastikerdar/vazirmatn
- License: SIL Open Font License 1.1 (redistribution and embedding allowed).
- Subset with `pyftsubset` keeping Latin-1, the Arabic block, ZWNJ/RLM/LRM, the
  Arabic Presentation Forms A and B and the common punctuation both scripts use.
  That is exactly what the card prints: the Latin wordmark, serial and code, and
  the shaped Persian labels and names. Nothing else is shipped.

The font is baked into the image (`COPY assets ./assets` in the Dockerfile) and
resolved from `assets/fonts` by `src/membership/card/card-assets.ts`.

The Persian shaping the card needs (joining forms and lam-alef ligatures) is not
done by PDFKit, so `src/membership/card/persian-text.ts` maps every letter to its
contextual presentation form before the run is drawn right to left.
