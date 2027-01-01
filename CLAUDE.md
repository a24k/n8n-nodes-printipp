# CLAUDE.md

This file provides guidance for Claude Code when working in this repository.

## Language Policy

All externally visible content must be written in **English**:
- Commit messages
- Pull request titles and descriptions
- Draft and requirements documents under `docs/`

Conversation with the user may be in any language.

## Project Overview

`@a24k/n8n-nodes-printipp` is an n8n community node that sends print jobs to IPP-capable printers (CUPS or direct IPP) using the `ipp` npm package. It requires no system-level dependencies (`lp`, `lpr`, etc.).

## Docs Structure

```
docs/
  requirements.md       # Living spec: current confirmed specification
  drafts/
    YYYYMMDD-<story>.md # One file per story; deleted after merging into requirements.md
```

**Always work from the draft file specified at the start of a session.**
Do not reference other draft files unless explicitly instructed.
When a story is complete, its content is merged into `requirements.md` and the draft file is deleted.

## Commands

```bash
# Install dependencies
bun install

# Build (compiles TypeScript to dist/ via tsc)
bun run build

# Lint
bun run lint
bun run lint:fix

# Test
bun test
```

## Build System

`tsc --noEmit` performs type checking only. `bun build.mjs` uses Bun's native
bundler to produce a single CJS file per entry point under `dist/`. The `ipp`
package is bundled inline; only `n8n-workflow` is marked external (provided by
n8n at runtime).

This means `dist/nodes/PrintIpp/PrintIpp.node.js` is self-contained and works
without a `node_modules/ipp` next to it — both in development (volume mount)
and in production (npm install).

```
tsc --noEmit          type-check
bun build.mjs         bundle → dist/
```

## Architecture

```
src/
  nodes/
    PrintIpp/
      PrintIpp.node.ts      # Main node definition
      printipp.svg          # Node icon
  credentials/
    PrintIpp.credentials.ts # Credential fields
  types/
    ipp.d.ts                # Ambient type declarations for the ipp package
dist/                       # Compiled output (generated, do not edit)
docs/
  requirements.md
  drafts/
```

## Key Implementation Rules

### Credential

Define the `printIpp` credential type in `src/credentials/PrintIpp.credentials.ts` (display name: **PrintIPP Endpoint**).

Fields:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `connectionType` | `options` | `cups` | Server type: `CUPS Server` or `Direct IPP Printer`. |
| `protocol` | `options` | `http` | Transport: `http` or `https`. |
| `host` | `string` | — | CUPS/IPP server or printer hostname or IP (e.g. `cupsd`, `192.168.1.10`) |
| `port` | `number` | `631` | IPP port |
| `printerPath` | `string` | `/ipp/print` | Path component of the printer endpoint (e.g. `/ipp/print`, `/ipp/printer`, `/`). Shown only when `connectionType = ipp`. |
| `username` | `string` | `n8n` | `requesting-user-name` sent with each job |
| `password` | `string` (secret) | `""` | HTTP Basic Auth password. Empty = no auth. |
| `skipCertValidation` | `boolean` | `false` | Accept self-signed TLS certs. Shown only when `protocol = https`. |

**URL construction:**
- CUPS mode: `{protocol}://{host}:{port}/printers/{printerName}` (printer name from node parameter)
- Direct IPP mode: `{protocol}://{host}:{port}{printerPath}` (no printer name segment)

The printer URI is constructed at runtime via `buildIppUrl(protocol, host, port, path, username, password)`. Basic Auth credentials are embedded in the URL when `password` is non-empty. The `path` is derived by `resolvePrinterPath(connectionType, printerName, printerPath)`.

### ipp Package

The node uses the [`ipp`](https://www.npmjs.com/package/ipp) npm package (v2.x) as a runtime dependency. It is bundled into `dist/` via `bun build.mjs` so no separate install is needed at runtime.

The package uses callbacks. The node wraps them in a `Promise` via a local `executeIppJob` closure captured in the constructor. This pattern also enables dependency injection of a mock `IppPrinterFactory` in tests:

```typescript
export interface IppConnectionOptions {
  rejectUnauthorized: boolean;
}

export type IppPrinterFactory = (
  url: string,
  options: IppConnectionOptions,
) => IppPrinterInstance;

constructor(printerFactory: IppPrinterFactory = defaultPrinterFactory) {
  const executeIppJob = (
    url: string,
    options: IppConnectionOptions,
    operation: string,
    message: object,
  ): Promise<IppResponse> => {
    const printer = printerFactory(url, options);
    return new Promise((resolve, reject) => {
      printer.execute(operation, message, (err, res) => {
        if (err) reject(err);
        else resolve(res);
      });
    });
  };

  this.execute = async function (this: IExecuteFunctions) { ... };
}
```

The `ipp` package has no TypeScript types. Declare a minimal ambient module in `src/types/ipp.d.ts`.

### URL and Connection Helpers

Exported helpers centralise URL construction, path resolution, and TLS options:

```typescript
// Resolves the IPP endpoint path based on connectionType
export function resolvePrinterPath(
  connectionType: string,   // "cups" | "ipp"
  printerName: string | undefined,  // used when connectionType === "cups"
  printerPath: string | undefined,  // used when connectionType === "ipp"
): string   // e.g. "/printers/MyPrinter" or "/ipp/print"

// Builds the full IPP URL; embeds Basic Auth when password is non-empty
export function buildIppUrl(
  protocol: string,
  host: string,
  port: number,
  path: string,
  username: string,
  password: string,
): string

// Maps skipCertValidation → IppConnectionOptions
export function buildConnectionOptions(
  skipCertValidation: boolean,
): IppConnectionOptions
```

All call sites use `resolvePrinterPath` to derive `path`, then pass it to `buildIppUrl`. `fetchPrinterAttributes` now takes `path` directly (not `printerName`). Connection tests use `testCupsConnection` (CUPS) or `testIppConnection` (Direct IPP).

### Job Operations

`operation` defaults to `print`, and `execute` reads it with that fallback, because nodes saved before 0.6.0 do not have it. `getJob` sends `Get-Job-Attributes` and `cancelJob` sends `Cancel-Job`. `getPrinter` sends `Get-Printer-Attributes`.

The `ipp` package returns a list with a single value as the bare value, so pass list attributes through `toList()`.

Check that a job ID is a positive integer before sending it: the `ipp` package encodes an empty or non-numeric value as 0, and CUPS takes `Cancel-Job` with ID 0 as the current job of the queue.

### IPP Message Structure

`Print-Job` sends:

```typescript
const msg = {
  "operation-attributes-tag": {
    "requesting-user-name": username,
    "job-name": jobName,
    "document-format": "application/pdf",
  },
  "job-attributes-tag": {
    copies: copies,
    sides,
    media,
    "print-color-mode": colorMode,
  },
  data: buffer, // Buffer containing PDF binary
};
```

### Binary Data

Read binary property from n8n item:

```typescript
const buffer = await this.helpers.getBinaryDataBuffer(i, binaryProperty);
```

`document-format` defaults to `application/pdf` and can be overridden via Advanced Options.

### Dynamic Dropdown Fields (resourceLocator)

`Sides`, `Media`, and `Color Mode` use `type: "resourceLocator"` with `list` + `id` modes. Each field's `listSearch` method calls `listPrinterAttribute` to fetch printer-specific values or fall back to static IPP General defaults.

**`cachedResultName`** must be set in the field `default` so n8n displays the friendly name before the list is loaded:

```typescript
default: { mode: "list", value: "one-sided", cachedResultName: "One-Sided (IPP General)" }
```

**Labeler pattern** — `listPrinterAttribute` takes a `labeler: (v: string) => string` function so each field applies its own display transform. For media, `labelMedia(v)` checks a static map first, then handles `custom_*` keys dynamically:

```typescript
function labelMedia(v: string): string {
  if (MEDIA_LABELS[v]) return MEDIA_LABELS[v];
  const customMatch = /^custom_(\S+?)_\S+$/.exec(v);
  if (customMatch) return `Custom (${customMatch[1]})`;
  return v;
}
```

### continueOnFail

Always wrap execution in try/catch and respect `this.continueOnFail()`.

### AI Agent Support

Set `usableAsTool: true` in the node description.

## package.json Requirements

```json
{
  "name": "@a24k/n8n-nodes-printipp",
  "keywords": ["n8n-community-node-package"],
  "n8n": {
    "n8nNodesApiVersion": 1,
    "nodes": ["dist/nodes/PrintIpp/PrintIpp.node.js"],
    "credentials": ["dist/credentials/PrintIpp.credentials.js"]
  },
  "dependencies": {
    "ipp": "^2.0.1"
  }
}
```

## Publishing

Merging a pull request that raises `version` in `package.json` publishes it.
`.github/workflows/cd-npm.yml` tests the package, publishes it to npm, waits until npm has scanned
and serves it, then creates the git tag and the GitHub release with generated notes. n8n offers the
update right away, but can install it only once the release exists. A merge that leaves the version
alone publishes nothing.

- The pull request of a fix or a feature may raise the version itself. To ship several changes
  together, raise it only in the last one.
- An update of `ipp`, which is bundled into the package, raises the version, so that it reaches
  users. A pull request that only updates development dependencies does not.
- Everything on `main` ships with the release, and npm does not accept the same version twice, so
  the merge is the last check.
- If a run fails, re-run it from the Actions tab.
- Do not rename `cd-npm.yml`: npm trusts it by its file name.
- Do not publish under another tag and move `latest` afterwards: npm then shows no README.
- Jobs with `id-token: write` can publish, so they do not install, test or build anything.
- Do not create tags or releases by hand: a version that has a tag is not published.
