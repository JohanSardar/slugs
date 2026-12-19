# Rinkie accounts and owner-operated servers

## Rules this adds

The owner requested optional Rinkie accounts, separate infrastructure, one-time proof of ownership, explicit device access and independent grants. Knowing a server address gives no access. Existing standalone installs keep working. The owner deferred native iPhone work, iMessage, Telegram and Discord for this pass. This document defines the target, including features that still require implementation or deployment.

## What the owner sees

- **Use this Mac** starts a local Instance. A network outage or a Rinkie account outage must not prevent an already authorized local device from using local data and models.
- **Connect to my server** accepts a direct HTTPS address or QR scan. On the same network, Bonjour can suggest reachable Instances. Discovery reveals no private content. Pair with a single-use code from the server terminal or Settings → Devices. A QR containing only the address still requires pairing.
- **Sign in** offers Apple, Google or an email code. A returning owner sees their linked Instances and can finish setup where they left off. If there are several, show each name, address and reachability. Never silently start an empty replacement when a server is down.
- **Link this Instance** requires proof from the existing owner on that Instance. Bind the confirmed account to the server identity. A second account cannot replace the owner by supplying the URL, reusing a code or changing an email address. A newly discovered client still needs device authorization from the Instance.
- **Set up a Rink** resumes from actual saved settings. Model configuration, connector consent, Machine permissions and Computer control remain independent choices. A login grants none of these.

Use Ghoul for the official web and desktop clients. Keep the protocol usable by a future phone client without adding a phone dependency.

## Data and lifecycle

Use a dedicated Rinkie Supabase Auth project, provider registrations, callback domains, signing keys, database and server directory. Never reuse Hyperthymesia infrastructure or identity. Keep the directory limited to owner association, stable server identity and discovery metadata. Conversations, memories, files, provider secrets, onboarding state, grants and agent execution live on the owner's Instance.

Keep standalone pairing independent of the directory. Support owner-managed local sign-in with passkeys and recovery codes and optional local email or OIDC through providers such as Authentik, Keycloak and Authelia. Distinguish account sign-out, disconnecting a client, revoking a device and removing a server listing. A switch must not carry the first owner's private view, cached drafts or access into the next owner's session. Reauthenticate expired account sessions for directory operations. Preserve independent paired access. On network loss identify what is unavailable, retry discovery on reconnect and resume saved work without replaying a write.

During migration, verify an encrypted backup, take the old worker offline, restore the Instance and verify its identity before changing the directory address. Check grants and device revocations against changes since the backup. Never run both copies of a live schedule. Report connections needing fresh consent.

## Deployment and reachability

Support a guided Docker Compose install and provider deployment templates. Offer loopback, a user-owned domain with Caddy, an existing HTTPS proxy, a private network such as Tailscale Serve and local network discovery. Tailscale membership establishes a route. The Instance decides who may use it. Keep the database private. Show the address separately from pairing proof.

Optional Rinkie Connect should try a direct connection and support an end-to-end encrypted relay when the owner enables it and direct access fails. Keep relay and directory separable. The relay must not terminate the private application session. Owners can use their own infrastructure without either service. Managed Rinkie Cloud remains a separate deployment project.

## Release evidence

Exercise a fresh Mac and a VPS, an existing install, two unrelated identities, a second device, a reused claim, device revocation, sign-out and switching, interrupted setup, expired login, server and directory downtime separately, reconnect and migration. Check what each client can actually see. Record which identity providers, DNS, TLS and network paths were real, which used isolated fixtures and which still need configuration. See the [operator guide](self-host.md).
