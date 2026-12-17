# Admin guide

This guide is for a tenant admin who allows Recap Export on managed browsers.

## What the extension does

- It reads the transcript panel that the user has open in Microsoft Teams.
- In a meeting, it records the live captions that the user has turned on, so the user can
  export them. Disable this with `captionCaptureDisabled`.
- It keeps the caption recordings and the complete recap captures, with the user's bookmarks and notes, in `chrome.storage.local`
  of the browser profile ("Saved meetings"), so they outlive the browser session. The user sets
  the retention (30 days by default). Disable this with `libraryDisabled`, or cap the retention
  with `libraryMaxDays`.
- It saves or copies the transcript in a format that the user selects.
- The user can put saved meetings in projects (for example one for each client). Projects
  stay in the browser profile.
- **Ask AI** (off by default): when the user turns it on, selects a provider, and adds their
  own API key, the side panel sends the meeting text (after the redaction rules, including
  `forceRedaction` and `redactionPatterns`), the user's notes, the project background, and the
  question to that provider: the Claude API of Anthropic (`api.anthropic.com`) or the OpenAI
  API (`api.openai.com`). The model can also search the web through the provider. Disable Ask
  AI with `aiDisabled`, only the web search with `aiWebSearchDisabled`, or permit only one
  provider with `aiProviders`. `exportDisabled` also disables it.
- **Participant list:** the content script reads the People panel of a meeting (when the user
  opens it) and the attendance report of a recap (Attendance tab): names, email addresses,
  roles, and attendance times. It keeps them with the recording in the browser profile and puts
  them at the top of the exports. The privacy settings and `forceRedaction` apply. Disable it
  with `participantsDisabled`.
- **Screenshots of shared content:** when the user selects **Screenshot**, or turns on automatic
  screenshots, the content script copies a frame of the video in which Teams shows a shared
  screen. It uses no screen capture permission and sees no other tab or window. The pictures
  (JPEG) stay in `chrome.storage.local` with the recording and go into the Word and Web page
  exports. They never go to the AI providers. Redaction does not apply to pictures. Disable
  screenshots with `screenshotsDisabled`.
- **Refresh the model list** in the options sends the user's key to the selected provider's
  models endpoint to list the models. It sends no meeting data.
- It makes no other network requests. It does not read access tokens or cookies.

## Permissions

| Manifest entry | Why |
| --- | --- |
| `host_permissions`: teams.microsoft.com, teams.cloud.microsoft | Run the content script on Teams (commercial and GCC). |
| `optional_host_permissions`: gov.teams.microsoft.us, dod.teams.microsoft.us | GCC High and DoD. The user grants them in the options. |
| `optional_host_permissions`: \*.sharepoint.com, \*.sharepoint.us, \*.sharepoint-mil.us | Only when the transcript panel is in a SharePoint frame. The user grants them in the options. |
| `storage` | Settings, saved meetings, and the managed policy. |
| `unlimitedStorage` | Saved meetings can be larger than the 10 MB default of `chrome.storage.local`. No install warning. |
| `optional_host_permissions`: api.anthropic.com, api.openai.com | Ask AI only. The extension pages can reach these APIs without them (CORS); with them, a CORS change cannot block the answers. The user grants the one of a provider when they save or test its key. The content security policy permits no other host. |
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
| `allowedFormats` | list of text | Permitted formats: `txt`, `md`, `compact`, `chunks`, `vtt`, `srt`, `json`, `csv`, `docx`, `html`. An empty list disables export. |
| `forceRedaction` | boolean | Email addresses and phone numbers are always removed. |
| `redactionPatterns` | list of text | Regular expressions. Each match is removed from each export. |
| `networkCaptureDisabled` | boolean | The user cannot turn on network capture. |
| `captionCaptureDisabled` | boolean | The extension does not record the live captions of a meeting. |
| `libraryDisabled` | boolean | The extension keeps no meeting after the browser session. |
| `libraryMaxDays` | integer | The library deletes a meeting after this many days at the latest. 0 sets no limit. |
| `aiDisabled` | boolean | The user cannot turn on Ask AI. No meeting text goes to an AI provider. |
| `aiWebSearchDisabled` | boolean | Ask AI cannot search the web. |
| `participantsDisabled` | boolean | The extension does not read the People panel or the attendance report, and exports no participant list. |
| `screenshotsDisabled` | boolean | The extension takes no screenshots of shared content (by hand or automatic), and exports none. |
| `quickQuestions` | array of `{ "label": text, "prompt": text }` | Quick questions that every user gets in Ask AI, before their own: `label` is the button text (up to 40 characters), `prompt` is the question (up to 2000). At most 12. Users cannot change or remove them. |
| `aiProviders` | array of `"anthropic"`, `"openai"` | The providers that the user can select. Not set or empty: both. For example `["anthropic"]` permits only Claude. A provider that is not permitted is disabled in the options, and the side panel does not send to it. |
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
        "aiProviders": ["anthropic"],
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
- Text that Ask AI sends to Anthropic or OpenAI is handled under the terms of the user's own
  API account with that provider, not under a contract of your tenant. Set `aiDisabled` if your
  tenant does not permit this, or `aiProviders` to permit only the provider that you approved.
  To block it on the network, block `api.anthropic.com` and `api.openai.com` for the browser.
