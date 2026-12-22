# Blocklists (DP-5.3, DP-5.5)

Lists live in Redis (`edgeConfig:<name>`), read through `lib/edge-config/store.ts`
(60s in-process cache, so changes apply within a minute).

## Seeding (DP-5.5) - run once on EC2

```
cd apps/web
pnpm script seed-edge-config                                           # inspect
pnpm script seed-edge-config --file ./scripts/data/blocklist-seed.json  # merge defaults
```

Merge mode never removes existing entries; rerunning is safe.
Needs `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.

## Default entries - sourcing and caveats

These are conservative, hand-picked starters, not a vendor feed. Review before
running; remove anything that hurts a real customer.

| List | Entries | Source / reason |
|---|---|---|
| `domains` | public URL shorteners (bit.ly, tinyurl.com, ...) | Standard practice: shortening a shortener hides the destination and chains redirects (abuse vector). Exact-match on the destination domain. |
| `terms` | adult-site names, giveaway/airdrop/credential-phish keywords | Common phishing and adult-content patterns seen in link-shortener abuse. Substring match on destination domain, so keep terms specific (`metamask-`, not `metamask`). |
| `keys` | `login`, `signin`, `verify`, ... (regex, anchored) | Short keys that impersonate auth flows on our domains. Regex, case-insensitive. |
| `emails` | regex for well-known disposable providers | Mailinator, Guerrilla Mail, YOPmail etc. Complements the `disposableEmailDomains` Redis set (cron `disposable-emails`, which sources the community disposable-email-domains list). |
| `emailDomainTerms` | same provider names | Substring match on email domain. |
| `reservedUsernames` | admin, support, ... | Impersonation protection. |

Deliberately NOT seeded:
- `referrers` is an ALLOW list: once non-empty, every other referrer is blocked.
- `whitelistedDomains` (overrides blocks), `whitelist`, `partnersPortal`, `betaFeatures`.

## Admin CRUD (DP-5.3)

`/api/admin/blocklist` (`withAdmin`, so Dub admin session required):

- `GET` - all editable lists
- `POST {"key":"terms","value":"bad-word"}` - add
- `DELETE {"key":"terms","value":"bad-word"}` - remove

The admin console has a Blocklists tab that edits every list above (verified on
dev 2026-12-17 for terms and domains). The API can also be called directly with an
admin session cookie, e.g. from the browser devtools console while logged in:
`fetch("/api/admin/blocklist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:"terms",value:"x"})})`.
Writes go to Redis; if `EDGE_CONFIG` is set, reads come from Vercel Edge Config
instead, so leave it unset on EC2.
