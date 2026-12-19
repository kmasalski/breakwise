# Security

Please report a vulnerability privately through GitHub: the repository's Security tab, "Report a vulnerability".
Do not open a public issue for it.

breakwise runs in your own Chromium on your own HTML and makes no network requests of its own. Releases are
published to npm only from this repository's `publish` workflow, with provenance, so `npm audit signatures` can
check that a version was built here.
