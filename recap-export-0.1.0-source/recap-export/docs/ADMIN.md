# Admin guide

This guide is for a tenant admin who allows Recap Export on managed browsers.

## What the extension does

- It reads the transcript panel that the user has open in Microsoft Teams.
- In a meeting, it records the live captions that the user has turned on, so the user can
  export them. Disable this with `captionCaptureDisabled`.
- It keeps the caption recordings, with the user's bookmarks and notes, in `chrome.storage.local`
  of the browser profile ("Saved meetings"), so they outlive the browser session. The user sets
  the retention (30 days by default). Disable this with `libraryDisabled`, or cap the retention
  with `libraryMaxDays`.
- It saves or copies the transcript in a format that the user selects.
- The user can put saved meetings in projects (for example one for each client). Projects
  stay in the browser profile.
- **Ask Claude** (off by default): when the user turns it on and adds their own Claude API
  key, the side panel sends the meeting text (after the redaction rules, including
  `forceRedaction` and `redactionPatterns`), the user's notes, the project background, and the
  question to the Claude API of Anthropic (`api.anthropic.com`). Claude can also search the
  web. Disable Ask Claude with `aiDisabled`, or only the web search with `aiWebSearchDisabled`.
  `exportDisabled` also disables it.
- It makes no other network requests. It does not read access tokens or cookies.

## Permissions

| Manifest entry | Why |
| --- | --- |
| `host_permissions`: teams.microsoft.com, teams.cloud.microsoft | Run the content script on Teams (commercial and GCC). |
| `optional_host_permissions`: gov.teams.microsoft.us, dod.teams.microsoft.us | GCC High and DoD. The user grants them in the options. |
| `optional_host_permissions`: \*.sharepoint.com, \*.sharepoint.us, \*.sharepoint-mil.us | Only when the transcript panel is in a SharePoint frame. The user grants them in the options. |
| `storage` | Settings, saved meetings, and the managed policy. |
| `unlimitedStorage` | Saved meetings can be larger than the 10 MB default of `chrome.storage.local`. No install warning. |
| `optional_host_permissions`: api.anthropic.com | Ask Claude only. The extension pages can reach the Claude API without it (CORS); with it, a CORS change cannot block the answers. The user grants it when they save a key. The content security policy permits no other host. |
| `optional_permissions`: `notifications` | Desktop alerts for keywords. Chrome asks the user only when they turn the alerts on. |
| `sidePanel` | Preview and export. |
| `scripting` | Register the content script on the optional sites, and the optional network observer. |

## Managed policy

Chrome gives the policy to the extension through `chrome.storage.managed`. The schema is
`managed-schema.json` in the extension package.

| Key | Type | Effect |
| --- | --- | --- |
| `exportDisabled` | boolean | The extension does not capture, copy, or save. |
| `clipboardDisabled` | boolean | The extension does not copy to the clipboard. |
| `allowedFormats` | list of text | Permitted formats: `txt`, `md`, `compact`, `chunks`, `vtt`, `srt`, `json`, `csv`, `docx`. An empty list disables export. |
| `forceRedaction` | boolean | Email addresses and phone numbers are always removed. |
| `redactionPatterns` | list of text | Regular expressions. Each match is removed from each export. |
| `networkCaptureDisabled` | boolean | The user cannot turn on network capture. |
| `captionCaptureDisabled` | boolean | The extension does not record the live captions of a meeting. |
| `libraryDisabled` | boolean | The extension keeps no meeting after the browser session. |
| `libraryMaxDays` | integer | The library deletes a meeting after this many days at the latest. 0 sets no limit. |
| `aiDisabled` | boolean | The user cannot turn on Ask Claude. No meeting text goes to the Claude API. |
| `aiWebSearchDisabled` | boolean | Ask Claude cannot search the web. |
| `noticeText` | text | Replaces the notice that the user accepts before the first export. |

### Example: Linux

Replace `EXTENSION_ID` with the ID that `chrome://extensions` shows.

```bash
sudo mkdir -p /etc/opt/chrome/policies/managed
sudo tee /etc/opt/chrome/policies/managed/recap-export.json > /dev/null <<'JSON'
{
  "3rdparty": {
    "extensions": {
      "EXTENSION_ID": {
        "allowedFormats": ["md", "txt", "docx"],
        "forceRedaction": true,
        "redactionPatterns": ["\\bCUI\\b", "project\\s+falcon"],
        "networkCaptureDisabled": true,
        "noticeText": "Transcripts are company records. Save them only to an approved location."
      }
    }
  }
}
JSON
```

On Windows, set the same keys below
`HKLM\Software\Policies\Google\Chrome\3rdparty\extensions\EXTENSION_ID\policy`, or use your
device management tool. Open `chrome://policy` to make sure that Chrome reads the values.

## Limits of the policy

- The policy has effect only on managed browsers. A user with an unmanaged browser is not
  restricted by it.
- The extension cannot read the Teams meeting policy. It does not know if the organizer
  restricted the transcript download. Use `exportDisabled` or your extension allowlist if
  your tenant does not permit export.
- A saved file is outside the retention, data loss prevention, and eDiscovery controls of
  the tenant.
- Text that Ask Claude sends to Anthropic is handled under the terms of the user's own Claude
  Console account, not under a contract of your tenant. Set `aiDisabled` if your tenant does
  not permit this. To block it on the network, block `api.anthropic.com` for the browser.
