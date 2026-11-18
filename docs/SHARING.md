# Sharing a view-only copy

QuantumBlocks runs on your own PC (http://localhost:5173), so other people cannot open it directly. To let someone on
another network look at it, run `share-quantumblocks.cmd` (Windows). It builds a **shared copy** of the web app with the
calculations switched off and serves it through a temporary Cloudflare quick tunnel.

## What the other person can and cannot do

| Works | Does not work |
|---|---|
| Periodic table, element data and sources | Tier B / C calculations (geometry, molecular orbitals, frequencies, transition states) |
| Tier A orbitals and glyphs | Computed results in exports (Molden, computed cube files) |
| Molecule builder (Lewis accounting, VSEPR, table energy ledger) | |
| Export of the Tier A and builder data | |

Calculations are switched off on purpose. The compute service has no authentication. If it were reachable through the
link, anyone with the link could run heavy jobs on your PC. Instead, the shared copy never contacts any compute service
(`VITE_COMPUTE_URL=off`). Where the calculation panel would be, it explains the two ways to run calculations:

- install QuantumBlocks on their own computer and start its compute service, or
- connect an AI assistant that supports MCP (such as Claude Code or the Codex CLI) to QuantumBlocks on their own
  computer ([AI_AGENTS.md](AI_AGENTS.md)).

To show a link to the project page in that panel, set `VITE_PROJECT_URL` to an http(s) address before building. Leave
it unset while the repository is private, because other people cannot open it.

## How it works

`share-quantumblocks.cmd` runs [tools/share.ps1](../tools/share.ps1):

1. If anything already listens on port 4173, it stops. The tunnel must never reach another program.
2. `npm run build` for the web app with `VITE_COMPUTE_URL=off`, into `apps/web/dist-share/`.
   The build also gets a fresh random `share-token.txt`.
3. `vite preview` serves that folder on `127.0.0.1:4173` only. Nothing listens on your network, and no firewall change
   is needed. The script waits until the preview answers with this run's token. Only then has it proved that its own
   server is the one answering.
4. `cloudflared tunnel --url http://127.0.0.1:4173` opens an outbound connection to Cloudflare and prints a random
   `https://….trycloudflare.com` address. The preview server accepts only that host name (`preview.allowedHosts` in
   `apps/web/vite.config.ts`).

## Before you share

- **Anyone who has the link can open the page** while the windows are open. The address is random and not listed
  anywhere, but it is not protected by a password. Send it only to the people you mean to share with.
- The shared copy contains the app and the datasets in `data/`, the same content the page shows. It contains no source
  repository, no compute service and nothing from your files.
- Quick tunnels are a free Cloudflare service for testing, with no uptime guarantee. Cloudflare relays the traffic.
- Close the tunnel window and the preview window to stop sharing. The link stops working at once, and each run gets a
  new link.

## One-time setup

Install `cloudflared` (Apache-2.0, from Cloudflare). It is an external tool. It is not part of QuantumBlocks and is not
redistributed:

```
winget install --id Cloudflare.cloudflared
```
