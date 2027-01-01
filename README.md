# @a24k/n8n-nodes-printipp

[![CI](https://github.com/a24k/n8n-nodes-printipp/actions/workflows/ci.yml/badge.svg)](https://github.com/a24k/n8n-nodes-printipp/actions/workflows/ci.yml)

An [n8n](https://n8n.io/) community node that sends print jobs to IPP-capable printers (CUPS or direct IPP) and reads their status and ink levels using the [`ipp`](https://www.npmjs.com/package/ipp) npm package — no system-level `lp`, `lpr`, or printer drivers required.

## Why this node

Standard n8n has no built-in printing node. Common workarounds (Execute Command with `lp`) require the n8n host to have CUPS client tools installed and configured. This node communicates with any IPP endpoint over HTTP or HTTPS, making it work in any Docker or cloud deployment.

## Installation

In your n8n instance:

1. Go to **Settings → Community Nodes**
2. Click **Install**
3. Enter `@a24k/n8n-nodes-printipp`
4. Click **Install**

The node appears as **PrintIPP @a24k** in the node palette.

> Requires n8n 1.x or later.
> To use as an AI Agent tool, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` on your n8n instance.

## Credentials

Create a new **PrintIPP Endpoint** credential with:

| Field | Description | Default |
|-------|-------------|---------|
| Connection Type | `CUPS Server` for a CUPS print server, or `Direct IPP Printer` for a network printer (IPP Everywhere, AirPrint, vendor IPP) | `CUPS Server` |
| Protocol | `HTTP (IPP)` for plain HTTP, `HTTPS (IPPS)` for TLS-encrypted connections | `HTTP (IPP)` |
| Host | CUPS server or IPP printer hostname or IP (e.g. `cupsd`, `192.168.1.10`) | — |
| Port | IPP port | `631` |
| Printer Path | (Direct IPP only) Path component of the printer's IPP endpoint (e.g. `/ipp/print`, `/ipp/printer`, `/`) | `/ipp/print` |
| Username | Value sent as `requesting-user-name` | `n8n` |
| Password | HTTP Basic Authentication password. Leave empty to disable. | — |
| Skip Certificate Validation | Accept self-signed TLS certificates (shown when Protocol is HTTPS) | `false` |

Use the **Test connection** button to verify connectivity before saving.

**CUPS mode** URL: `{protocol}://{host}:{port}/printers/{printerName}`  
**Direct IPP mode** URL: `{protocol}://{host}:{port}{printerPath}`  
(Basic Auth credentials are embedded in the URL when a password is set.)

## Connection Modes

### CUPS Server

Use this mode when printing through a CUPS print server. The node lists all printers registered on the CUPS server and lets you pick one from a dropdown.

**Typical setup:** `cupsd` container or a host running CUPS accessible on port 631.

### Direct IPP Printer

Use this mode to print directly to an IPP-capable network printer without a CUPS server. Supported printer types:

- **IPP Everywhere** — most modern network printers (2013+) implement IPP Everywhere
- **AirPrint** — Apple wireless printing (uses IPP Everywhere underneath)
- **Vendor IPP** — many Brother, Epson, HP, Canon, and Ricoh printers expose `/ipp/print`

**Typical setup:**

1. Find the printer's hostname or IP address.
2. Set **Connection Type** to `Direct IPP Printer`.
3. Set **Host** to the printer's IP or hostname.
4. Set **Printer Path** to the printer's IPP path (usually `/ipp/print`; consult your printer's documentation if different).
5. Click **Test connection** to verify.

In Direct IPP mode, the **Printer Name** node field is not required and is ignored at runtime. The `Sides`, `Media`, and `Color Mode` dropdowns load printer-supported values as soon as the credential is configured.

## Operation: Print Job

Sends a binary document to an IPP printer queue.

### Parameters

| Parameter | Required | Default | Description |
|-----------|----------|---------|-------------|
| Printer Name | — | — | Queue name (CUPS mode only). Select from the CUPS printer list or type a name manually. Ignored in Direct IPP mode. |
| Binary Property | ✅ | `data` | n8n binary property name containing the document |
| Copies | — | `1` | Number of copies |
| Sides | — | One-Sided | Duplex setting. Select from printer-supported values (loaded automatically) or type a value manually. |
| Media | — | A4 | IPP media keyword. Select from printer-supported sizes (loaded automatically) or type a keyword manually. |
| Color Mode | — | Color | Color mode. Select from printer-supported values (loaded automatically) or type a value manually (e.g. `color`, `monochrome`). |
| Document Format | — | PDF | IPP `document-format` MIME type. Select from printer-supported formats (loaded automatically) or type a MIME type manually. |

> **Direct IPP note:** Network printers typically only accept formats they can process natively (usually `image/pwg-raster` or `image/urf`). CUPS servers accept many more formats because CUPS handles format conversion internally. When printing directly to an IPP printer, choose a format it actually supports.

**Advanced Options:**

| Option | Default | Description |
|--------|---------|-------------|
| Job Name | `n8n print job` | Value sent as `job-name` in the IPP request |
| Print Scaling | — (not sent) | How the document is scaled to the paper: Auto, Auto Fit, Fill, Fit, or None (100%) |

### Example workflow

```
HTTP Request (download PDF) → PrintIPP @a24k
```

Set **Binary Property** to `data` (the default output property of the HTTP Request node).

### Output

On success:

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

### Error handling

The node respects n8n's **Continue on Fail** setting. On failure:

```json
{
  "error": "Print job failed: server-error-not-accepting-jobs",
  "status-code": "server-error-not-accepting-jobs"
}
```

`status-code` is present only when the printer returned a recognized IPP error status. It is omitted with **Continue (using error output)**; the status code is still part of the `error` text.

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

## License

[MIT](LICENSE)
