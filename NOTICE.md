# Attribution

OBridge is a fork of [NoteToMP](https://github.com/sunbooshi/note-to-mp).
The retained NoteToMP source carries the copyright of Sun Booshi and its MIT
license. The original LICENSE and source copyright notices are preserved.

The bundled CSS resource library (resources/themes and resources/highlights)
was migrated from the installed NoteToMP 2.4.0 theme pack. Theme metadata and
source CSS attribution are preserved. Highlight styles originate from
highlight.js, with source URLs recorded in resources/highlights.json.
They are packaged as OBridge-owned installation resources: no installed
NoteToMP plugin, original server, or original plugin configuration is required.

OBridge's public `src/core` is a new TypeScript implementation of the local
renderer contracts. It does not require the upstream unpublished Git submodule,
its credentials, an extracted plugin bundle, or the upstream Go WASM artifact to
build. Static examination of an installed NoteToMP 2.4.0 release informed the
behavioral inventory; extracted bundle slices are not build inputs.

The native-platform Callout, figure-caption, inline-highlight and footnote
behavior was adapted from the MIT-licensed NoteToMP 2.4.0 JavaScript modules;
the original Sun Booshi attribution and MIT license continue to apply.
Platform typography profiles are local reconstructions from publicly visible
article styles measured on 2026-10-23. They do not ship site JavaScript, remote
fonts, authentication code, or a live platform renderer. See
docs/PLATFORM-PREVIEW-VERIFICATION.md in the source distribution.

React, Marked, highlight.js, PostCSS, Less, specificity and the other npm
dependencies retain their respective licenses in their published packages.

OBridge 0.1.13 bundles selected MathJax 3.2.2 modules and TeX SVG glyph data
(Copyright 2017-2022 The MathJax Consortium), under the Apache License 2.0.
The license is included as MATHJAX-LICENSE.txt. OBridge directly links the
TeX/AsciiMath inputs, lite adaptor and SVG output; no component loader or CDN
is used. See https://github.com/mathjax/MathJax-src/tree/3.2.2.
Local widget templates are original OBridge implementations; numeric IDs do
not contain or retrieve the upstream server's template catalog.
