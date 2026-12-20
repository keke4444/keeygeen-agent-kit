# Compiled DSH payload assets

`dsh-webshell-mgr` ships precompiled payload assets in `assets/`:

- `assets/payloads-aspx/U.dll` and `UG.dll` (2 .NET assemblies built with `mcs`);
- `assets/payloads-java/*.class` (14 Java payload classes built with `javac -g:none`).

The runtime also embeds base64 copies of these files in `lib/protocol/payloads-aspx.js`
and `lib/protocol/payloads-java.js`. The compiled files are generated from the sources in
`payload-src/csharp/` and `payload-src/java/`; do not edit the binaries or generated JS by hand.

## Integrity manifest

`compiled-assets.manifest.json` records the relative path, SHA-256 digest and byte size of
every compiled asset. Verify the working tree before release or after checkout:

```sh
node payload-src/verify-compiled.mjs
```

The verifier checks:

1. every manifest entry exists and matches its recorded SHA-256 and size;
2. no unlisted `.dll` or `.class` asset is present under `assets/payloads-*`;
3. the base64 payloads embedded in `lib/protocol/payloads-aspx.js` and
   `lib/protocol/payloads-java.js` match the compiled assets.

Regenerate the manifest only after rebuilding the payloads:

```sh
sh payload-src/build.sh
sh payload-src/build-aspx.sh
node payload-src/verify-compiled.mjs --write
node payload-src/verify-compiled.mjs
```

## Separate compiled-asset bundle

Compiled binaries can be distributed separately from the JavaScript plugin sources with:

```sh
node payload-src/pack-compiled.mjs --out dist/dsh-webshell-mgr-compiled
```

The output directory contains only the compiled assets, `compiled-assets.manifest.json`,
`BUNDLE.json` and this document. The packer verifies every asset and embedded base64 copy
before writing the bundle. Do not commit generated bundle directories or redistribute
modified binaries without updating the manifest and re-running verification.
