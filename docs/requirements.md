# Requirements

This document reflects the current confirmed specification.
It is updated incrementally as draft stories are completed and merged.

---

## Package

| Item | Value |
|------|-------|
| Package name | `@a24k/n8n-nodes-printipp` |
| Display name | `PrintIPP @a24k` |
| npm keyword | `n8n-community-node-package` |
| Target n8n version | 1.x and above |
| Runtime dependencies | `ipp` ^2.0.1 (pure-JS IPP implementation, no system deps) |

> **Note on Verified eligibility:** The `ipp` runtime dependency disqualifies this package from npm
> Verified node status. The dependency is intentional — it replaces the system-level `lp`/`lpr`
> command and enables IPP printing from any n8n deployment (Docker, cloud, etc.) without printer
> driver installation.

---

## Credential: `printIpp`

Defined in `src/credentials/PrintIpp.credentials.ts`. Display name: **PrintIPP Endpoint**.

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| Connection Type | `options` | — | `cups` | Server type: `CUPS Server` or `Direct IPP Printer`. |
| Protocol | `options` | — | `http` | Transport protocol: `HTTP (IPP)` or `HTTPS (IPPS)`. |
| Host | `string` | ✅ | — | CUPS server or IPP printer hostname or IP (e.g. `cupsd`, `192.168.1.10`) |
| Port | `number` | — | `631` | IPP port |
| Printer Path | `string` | — | `/ipp/print` | Path component of the printer's IPP endpoint (e.g. `/ipp/print`, `/ipp/printer`, `/`). Visible only when Connection Type is Direct IPP Printer. |
| Username | `string` | — | `n8n` | Value sent as `requesting-user-name` in every IPP request |
| Password | `string` (secret) | — | `""` | HTTP Basic Authentication password. Leave empty to disable Basic Auth. |
| Skip Certificate Validation | `boolean` | — | `false` | Accept self-signed or untrusted TLS certificates. Visible only when Protocol is HTTPS. |

The printer URI is constructed at runtime by `resolvePrinterPath(connectionType, printerName, printerPath)` and `buildIppUrl(protocol, host, port, path, username, password)`:
- **CUPS mode:** `{protocol}://{host}:{port}/printers/{printerName}`
- **Direct IPP mode:** `{protocol}://{host}:{port}{printerPath}`

When `password` is non-empty, Basic Auth credentials are embedded in the URL.

### Test Connection

A "Test connection" button is available in the credential UI.

- **Implementation:** `testedBy: "printIppCredentialTest"` in the node description wires the button to `methods.credentialTest.printIppCredentialTest` on the `PrintIpp` node. The handler dispatches based on `connectionType`.
- **CUPS mode:** Sends a `CUPS-Get-Printers` IPP operation to `{protocol}://{host}:{port}/` (the CUPS root endpoint, no printer name required). `CUPS-Get-Printers` (op code `0x4002`) is a CUPS extension not present in the `ipp` package's standard operations table and is registered at module load time via monkey-patch.
  - Success: at least 1 printer found.
  - Failure (no printers): `"Connection failed: no printers found"`.
- **Direct IPP mode:** Sends `Get-Printer-Attributes` to `{protocol}://{host}:{port}{printerPath}` requesting `printer-state`, `printer-state-reasons`, `printer-name`.
  - Success: `"Connected successfully (printer-state: idle)"`.
  - Printer state `stopped`: `OK` with `"Connected, but printer state is 'stopped'"`.
  - No `printer-attributes-tag` in response: `"Connection failed: no printer attributes returned"`.
- **Both modes:** Failure (certificate error): `"Connection failed: certificate validation error"`. Other errors: `"Connection failed"`.

### Printer Attribute Discovery

`Sides`, `Media`, and `Color Mode` load printer-specific supported values via `Get-Printer-Attributes`. Requested attributes: `sides-supported`, `media-supported`, `print-color-mode-supported`.

- **CUPS mode:** When a printer is selected in the Printer Name field, the request is sent to `{protocol}://{host}:{port}/printers/{printerName}`. Falls back to IPP General defaults when no printer is selected or fetch fails.
- **Direct IPP mode:** The request is sent to `{protocol}://{host}:{port}{printerPath}` as soon as the credential is configured (no printer name needed). Falls back to IPP General defaults on fetch failure.

On fetch failure (network error, printer offline), each field silently falls back to IPP General defaults — standard IPP/PWG keyword values labeled `(IPP General)` in the dropdown.

### Printer List (CUPS dropdown)

When `connectionType === "cups"`, the Printer Name field supports dynamic discovery via `methods.listSearch.getCupsPrinters`:

- Sends `CUPS-Get-Printers` to the configured CUPS root endpoint.
- Returns printer entries as `{ name, value }` where `name` is `printer-name (printer-info)` (or `printer-name` alone if no info) and `value` is `printer-name`.
- Supports optional `filter` argument (case-insensitive substring match on name or info).
- If `connectionType` is not `cups`, returns an empty list.
- Implemented via the `fetchCupsPrinters(host, port, username, factory, protocol, password, skipCertValidation)` helper (also used by `testCupsConnection`).

The `printerName` field uses `type: "resourceLocator"` with two modes:
- **From List** (`list` mode): dropdown populated by `getCupsPrinters`, searchable.
- **By Name** (`id` mode): free-text input with placeholder `MyPrinter`; allows manual entry when the CUPS server is unreachable from the n8n editor or when the queue name is known in advance.

At runtime, `execute` reads the value using `{ extractValue: true }` so both modes resolve to a plain queue name string. When `connectionType === "ipp"`, the Printer Name field is not required and its value is ignored at runtime.

---

## Operation: Print Job

The default operation (`operation` = `print`): sends a binary document to an IPP printer. The other operations are described below.

### Parameters

UI order: Printer Name → Binary Property → Copies → Sides → Media → Color Mode → Document Format → Advanced Options.

#### Top-level

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| Credential | `printIpp` | ✅ | — | Host, port, username |
| Printer Name | `resourceLocator` | ✅ | — | Printer queue name as registered on the CUPS server. Select from list (populated via `CUPS-Get-Printers`) or enter a queue name manually. |
| Binary Property | `string` | ✅ | `data` | n8n binary property name containing the document to print |
| Copies | `number` | — | `1` | Number of copies (IPP `copies` attribute) |
| Sides | `resourceLocator` | — | One-Sided (IPP General) | Duplex setting. Select from printer-supported values (loaded via `Get-Printer-Attributes`) or enter manually. Shows IPP General defaults when no printer selected. |
| Media | `resourceLocator` | — | A4 (IPP General) | IPP media keyword. Select from printer-supported sizes or enter manually. Shows IPP General defaults when no printer selected. |
| Color Mode | `resourceLocator` | — | Color (IPP General) | Color printing mode. Select from printer-supported modes or enter an IPP `print-color-mode` keyword manually. |
| Document Format | `resourceLocator` | — | PDF (IPP General) | IPP `document-format` MIME type. Select from printer-supported formats (loaded via `Get-Printer-Attributes`) or enter a MIME type manually. |

**Sides options (IPP General defaults):**

| Display | IPP value |
|---------|-----------|
| One-Sided | `one-sided` |
| Two-Sided (Long Edge / Portrait) | `two-sided-long-edge` |
| Two-Sided (Short Edge / Landscape) | `two-sided-short-edge` |

**Common Media values (IPP General defaults):**

| Display | IPP value |
|---------|-----------|
| A4 | `iso_a4_210x297mm` |
| US Letter | `na_letter_8.5x11in` |
| A3 | `iso_a3_297x420mm` |
| US Legal | `na_legal_8.5x14in` |

### IPP General Defaults (shown when no printer selected or Get-Printer-Attributes fails)

All four dynamic fields fall back silently to these standard IPP/PWG values. Items are labeled `(IPP General)` in the dropdown.

**Sides**

| Display | IPP value |
|---------|-----------|
| One-Sided (IPP General) | `one-sided` |
| Two-Sided Long Edge (IPP General) | `two-sided-long-edge` |
| Two-Sided Short Edge (IPP General) | `two-sided-short-edge` |

**Media**

| Display | IPP value |
|---------|-----------|
| A4 (IPP General) | `iso_a4_210x297mm` |
| US Letter (IPP General) | `na_letter_8.5x11in` |
| A3 (IPP General) | `iso_a3_297x420mm` |
| US Legal (IPP General) | `na_legal_8.5x14in` |

### Friendly Display Names for Printer-Specific Values

When printer-specific values are fetched via `Get-Printer-Attributes`, known IPP/PWG keywords are mapped to human-readable labels. Unknown keywords fall back to the raw value. Custom sizes (`custom_*` keys) are rendered as `Custom (<dimensions>)`.

Implemented via `SIDES_LABELS`, `COLOR_MODE_LABELS`, `MEDIA_LABELS`, and `DOCUMENT_FORMAT_LABELS` maps plus a `labelMedia(v)` function (handles both the static map and the `custom_*` pattern). The `listPrinterAttribute` helper accepts a `labeler: (v: string) => string` function so each field can apply its own transform.

**Color Mode**

| Display | IPP value |
|---------|-----------|
| Color (IPP General) | `color` |
| Monochrome (IPP General) | `monochrome` |
| Auto (IPP General) | `auto` |

**Document Format**

| Display | IPP value |
|---------|-----------|
| PDF (IPP General) | `application/pdf` |
| PWG Raster (IPP General) | `image/pwg-raster` |
| Apple Raster / URF (IPP General) | `image/urf` |
| Auto-detect (IPP General) | `application/octet-stream` |

> **Note on format support:** Direct IPP printers typically only accept formats they can process natively (e.g. `image/pwg-raster`, `image/urf`). CUPS servers expose many formats because CUPS applies filter chains for format conversion. When printing directly to an IPP printer, select a format the printer actually supports or use a CUPS server for conversion.

#### Printer Attribute Discovery — Document Format

`Document Format` loads printer-supported MIME types via `Get-Printer-Attributes`, requesting `document-format-supported`. Follows the same pattern as `Sides`, `Media`, and `Color Mode`.

- **CUPS mode:** Request is sent to `{protocol}://{host}:{port}/printers/{printerName}` when a printer is selected. Falls back to IPP General defaults when no printer is selected or fetch fails.
- **Direct IPP mode:** Request is sent to `{protocol}://{host}:{port}{printerPath}` as soon as the credential is configured.

#### Advanced Options (collection)

| Option | Name | Type | Default | Description |
|--------|------|------|---------|-------------|
| Job Name | `jobName` | `string` | `n8n print job` | Value sent as `job-name` in the IPP request |
| Print Scaling | `printScaling` | `options` | — (not sent) | IPP `print-scaling` (PWG 5100.13): `auto`, `auto-fit`, `fill`, `fit`, or `none` (100%). |

---

## Operations: Get Job and Cancel Job

Both take the Printer Name and a Job ID (`jobId`, the `job-id` that Print Job returned), and send no document.

| Operation | IPP operation | Output |
|-----------|---------------|--------|
| Get Job | `Get-Job-Attributes` | `job-id`, `job-uri`, `job-state`, `job-state-reasons`, `job-printer-state-message`, `job-impressions-completed`, `job-media-sheets-completed` (those that the printer returns), `status-code` |
| Cancel Job | `Cancel-Job` | `job-id`, `status-code` |

- `job-state: completed` means that the server or printer has finished with the job. What that proves depends on how CUPS reaches the printer: an `ipp://` queue waits by default until the printer reports the job as done, while a `socket://` queue completes once the data is sent.
- Do not rely on `job-impressions-completed` alone: CUPS counts pages that it has processed, even if the printer never received them.
- The Job ID must be a positive integer. Anything else, such as an expression without a result, fails before a request is sent, because CUPS takes `Cancel-Job` with ID 0 as the current job of the queue.
- CUPS finds a job by its ID alone, so the job is read or canceled even if it belongs to another queue than Printer Name.
- Canceling a job that is already completed, canceled or aborted fails with `client-error-not-possible`.
- With the default CUPS policy, a job can be canceled by the user that sent it, so use the same credential for both. On CUPS 2.4.17 and 2.4.18, the Username must also be an existing user on the CUPS server (the default `n8n` usually is not); otherwise Cancel Job fails with a 401 error. CUPS 2.4.19 fixes this.

---

## Operation: Get Printer

Reads the state of the printer, its ink or toner levels and its paper with `Get-Printer-Attributes`. Takes the Printer Name (CUPS mode only) and prints nothing.

```json
{
  "printer-name": "MyPrinter",
  "printer-state": "idle",
  "printer-state-reasons": ["media-empty-report"],
  "printer-state-message": "",
  "printer-is-accepting-jobs": true,
  "queued-job-count": 0,
  "media-ready": ["iso_a4_210x297mm"],
  "marker-change-time": 1798756819,
  "printer-up-time": 1798772073,
  "markers": [
    { "name": "Black ink", "type": "ink-cartridge", "color": "#000000", "level": 84, "low-level": 15, "high-level": 100 }
  ],
  "input-trays": [],
  "status-code": "successful-ok"
}
```

- Attributes that the printer does not send are left out. `markers` and `input-trays` are always lists, and are empty if the printer reports none.
- `markers` has one entry per ink or toner, built from the `marker-*` attributes. `level` is a percentage; a negative value means that the printer does not know it (`-3`: some is left). To find what is running low: `{{ $json.markers.filter(m => m.level >= 0 && m.level <= m['low-level']) }}`.
- `input-trays` is parsed from `printer-input-tray`, which printers send in Direct IPP mode and CUPS does not pass on. A `status` of `0` means that the tray is available.
- Check `printer-state-reasons`, not only `printer-state`, which can be `idle` even without paper. The end of a reason tells how serious it is: `-report` is for information, while `-warning` and `-error` need attention. Some printers always send `media-empty-report` because a tray that is not in use is empty.
- **CUPS does not ask the printer.** It returns what it learned during the last print job, even if the printer is off. `printer-up-time` minus `marker-change-time` is the age of the ink levels in seconds; `marker-change-time` is `0` if CUPS has never received any. For current values, use a credential with Connection Type `Direct IPP Printer`; the node then fails if the printer cannot be reached.

---

## IPP Message Structure

```
operation-attributes-tag:
  requesting-user-name  ← credential.username
  job-name              ← Advanced Options > Job Name
  document-format       ← Advanced Options > Document Format

job-attributes-tag:
  copies                ← Copies
  sides                 ← Sides (extracted from resourceLocator)
  media                 ← Media (extracted from resourceLocator)
  print-color-mode      ← Color Mode (extracted from resourceLocator)
  print-scaling         ← Advanced Options > Print Scaling (only when set)

data                    ← binary buffer from Binary Property
```

The `ipp` package is called via `printer.execute("Print-Job", msg, callback)`.  
The callback is wrapped in a `Promise` for async/await usage.

---

## Output Schema

### Success

```json
{
  "job-id": 42,
  "job-uri": "ipp://cupsd:631/jobs/42",
  "job-state": "pending",
  "job-state-reasons": "none",
  "status-code": "successful-ok",
  "print-color-mode": "color"
}
```

Fields are taken directly from the IPP `Print-Job` response. `job-state` may be `pending`,
`pending-held`, `processing`, or `completed` depending on the printer.

### Error (`continueOnFail`)

```json
{
  "error": "...",
  "status-code": "..."
}
```

A print job succeeds only when the IPP response carries a `successful-*` status code. Any other
status, including one the `ipp` package does not recognize, is an error, even though the HTTP
request itself succeeded. The error message contains the status code and, when the printer sends
one, its `status-message`.

`status-code` is included when the IPP response carries a recognized non-`successful-*` status code.
It is omitted when the node's **On Error** setting is **Continue (using error output)**: n8n routes
an item to the error branch only when it has no such extra fields. The status code is still part of
the `error` text.

---

## Non-functional Requirements

- `continueOnFail()` is respected for all errors
- `usableAsTool: true` is set for AI Agent node support
- No system-level commands (`lp`, `lpr`, `cupsd` CLI) are invoked at runtime

---

## API / Protocol Details

| Mode | Protocol | Transport |
|------|----------|-----------|
| CUPS | IPP/2.0 | HTTP POST to `{protocol}://{host}:{port}/printers/{printerName}` |
| CUPS | IPPS/2.0 | HTTPS POST (TLS) to `https://{host}:{port}/printers/{printerName}` |
| Direct IPP | IPP/2.0 | HTTP POST to `{protocol}://{host}:{port}{printerPath}` |
| Direct IPP | IPPS/2.0 | HTTPS POST (TLS) to `https://{host}:{port}{printerPath}` |

The `ipp` package encodes the IPP binary message and handles the HTTP/HTTPS transport internally. TLS options (`rejectUnauthorized`) are passed via the `IppConnectionOptions` interface to the `IppPrinterFactory`.

---

## Out of Scope (Future Consideration)

- Multiple document support (multi-page job from separate binary items)
- Kerberos authentication for CUPS
- mDNS / Bonjour discovery of Direct IPP printers (users provide host/port manually)
- Credential-aware `displayOptions` for hiding the Printer Name field in Direct IPP mode (currently the field is always visible but ignored at runtime)
