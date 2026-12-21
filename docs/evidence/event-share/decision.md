# EVT-013 event sharing

A share link is a read capability. Only the authenticated owner can mint it. Store its SHA-256 digest in a service-only table and resolve it against the current event and owner on every read. Exclude bearer paths from analytics, indexing, caching and referrer headers. The page and download use the same small set of fields. Consent to share notes applies to that link, including future edits.

Revoking all links for an event stops future reads. It cannot retract a download or personal calendar copy. Only an active contact can request a copy, and the server checks the connection again when writing. The recipient gets a personal snapshot with a stable ID, without invitations or external calendar writes.
