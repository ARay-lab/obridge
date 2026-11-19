# NoteToMP 2.4.0 static review

The inspected installed main.js was 4767537 bytes, SHA-256
`2c26ce657090a5b6285c4fb991a42ef846d000003a03c0e68425a784efeec9a0`.
No account configuration was used. Neither the bundle nor its bootstrap was
executed. This is static evidence, not an observation of runtime behavior.

The first whole-bundle REA pass exhausted its worker heap:
`ev_75f4f0baeb6019e88afd75d3ef373f28d351ad24f01f83c55a27f79bc902e6da`.
An exact-byte, comment-boundary extraction of 101 plugin-owned fragments then
parsed without syntax failures:
`ev_3c2d2a9ead3b04eb8a3529bd7f2e3a1dfeda072d6d2453cf736ce930bffaf0ca`.
Cross-fragment bindings and dynamic calls remain incomplete; the REA semantic
coverage is unknown, not a complete recovery of original TypeScript.

The bundle contains client implementations for the unpublished `src/core`,
including Marked extensions, local embeds, CSS inlining, local image handling,
formula request adapters and text conversion. It does not contain the complete
server-side widget template catalog.

Manual review of the original byte ranges confirmed these dependencies:

- LaTeX and AsciiMath expressions are posted to the author's formula service.
- Widget IDs, styles and content are sent to obtain rendered HTML.
- Some Excalidraw SVG output is processed by a remote endpoint.
- Widget browsing and background configuration use remote iframes, although
  image background painting and PNG export have local implementations.
- Several local features are entangled with AuthKey/VIP checks and image
  upload; usage events and announcements add default requests.
- Image conversion/watermarks use an additional Go WASM asset; this review did
  not decompile it.

The OBridge plan is to retain public UI/formatting code and reimplement these
contracts locally. Extracted core fragments, installed vault data and upstream
downloaded resources are not included in this repository.
