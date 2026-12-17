# chrome-teams-app

**Recap Export** is a Chrome extension for Microsoft Teams in the browser. It:

- exports meeting recap transcripts to text, Markdown, WebVTT, SRT, JSON, CSV, and Word;
- records the **live captions** of a meeting, for meetings that have no recording or
  transcription, and shows the conversation live in the side panel with search;
- keeps the meetings on your computer, with bookmarks, action items, notes, and keyword alerts.

All processing is local. The extension sends no data to a server.

The project is in [`recap-export-0.1.0-source/recap-export`](recap-export-0.1.0-source/recap-export).
Its [README](recap-export-0.1.0-source/recap-export/README.md) has the build steps, the
features, the privacy notes, and the known limits. Admins: see
[docs/ADMIN.md](recap-export-0.1.0-source/recap-export/docs/ADMIN.md).

```bash
cd recap-export-0.1.0-source/recap-export
npm install
npm run build   # load dist/ as an unpacked extension in chrome://extensions
npm test
```

Status: early. Not affiliated with or endorsed by Microsoft.

## License

[MIT](LICENSE): anyone can use, copy, change, and share this code, also in commercial work,
if they keep the copyright and license notice. The software comes with no warranty.
