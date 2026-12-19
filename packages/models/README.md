# Model connections

Call `await openModels(home)` on the Instance. The API and worker share the same
private directory. `catalog()` returns public provider and model metadata from
one local settings snapshot.
Keep `models`, `resolve(id)`, sign-in responses and raw SDK errors on the server.

- `options()` lists available Pi chat models. Pass the entire
  `provider/model-id` to `resolve`, including any slashes in the model ID.
- `providers()` reports configured credentials and OAuth support. A connection
  does not verify account access, billing, or availability of every model.
- `setKey(provider, key)` saves a literal API key. Providers requiring other
  settings, such as Cloudflare account and gateway IDs, need more than a key.
- `disconnect(provider)` removes Rinkie's credential and prevents fallback to a
  configured external credential. It does not revoke the account at the issuer.
  Sign in or set a key to reconnect.

## OAuth

`login(provider: string, interaction: AuthInteraction): Promise<void>` uses
`AuthInteraction` from `@earendil-works/pi-ai`. Forward `notify(event)` to the
person signing in. Implement `prompt(prompt)` as a promise returning the entered
text or selected option ID. Honor `prompt.signal` when a callback replaces a
manual prompt. Abort `interaction.signal` to cancel the entire login.

Pi owns the flow. For OpenAI Codex, the `device_code` option works headlessly.
Some providers require a loopback callback or pasted redirect URL. Keep login
events and prompt replies private and out of logs. Check the provider's terms
for the intended deployment before offering subscription access.

## Local model setup

In **Models**, choose **Local model (OpenAI-compatible)**. Enter the full base URL
(including any API prefix such as `/v1`), the model ID and, if required, a key.
Saving stores settings without contacting the model server. Send a message
to check access. The model server receives conversation context and tool results.

The worker connects from the Instance. When the desktop runs its own Instance,
localhost means that Mac. A loopback-only Instance accepts localhost,
127.0.0.1 or ::1. Network-facing Instances accept public HTTPS destinations
in the form. Configure other private addresses on the server as described
below. The API and worker need the same environment and credential directory.

Use the full ID from `catalog()` to select a model. A model saved in the form
is bound to its base URL. Changing servers requires selecting the new model,
even if the server uses the same model ID. Leaving the key blank keeps a key
only at the same address. Disconnect removes the saved key. Reconnecting
to that address and model restores the original chat selection.

For a paired API client, read the local provider from `GET /api/models` and
include its `local.revision` with each edit. Send `address`, `model` and any
`key` to `POST /api/models/local`. For an operator configuration, omit
`address` and `model`. Send only the revision to `DELETE /api/models/local`.
If an edit conflicts, reload and review the current destination before retrying.
Point the base URL directly at the API. Redirects are never followed.

## Operator configuration

By default the adapter ignores ambient provider keys and cloud profiles.
`RINKIE_USE_PI=1` enables read-only use of literal keys and unexpired OAuth
access tokens from `~/.pi/agent/auth.json`. Commands and environment references
are skipped. Pi remains responsible for refreshing its credentials. The
adapter rereads the file on later requests. Rinkie sign-ins take precedence.

For a self-hosted OpenAI-compatible chat endpoint, set both variables on the
API and worker. This example uses a server on the same machine.

```sh
export RINKIE_LOCAL_BASE_URL=http://127.0.0.1:8080/v1
export RINKIE_LOCAL_MODEL=org/model
```

These settings take precedence over the form and preserve the existing
`local/org/model` identity. Choose **Use Instance settings** to remove a
saved key override. Disconnect suspends access until an explicit reconnect.
Set `RINKIE_LOCAL_API_KEY` for an authenticated endpoint or save a key with
`setKey('local', key)`. Saved keys are scoped to the
configured base URL. Use HTTPS off trusted local transports. Set
`RINKIE_LOCAL_CONTEXT_WINDOW` to the server's token window when known. Zero
denotes unknown. The endpoint controls its output limit.

## Storage

Use a local filesystem supporting SQLite locking and hard links. The
`home/models` directory is private (0700). Its installation key and per-provider
SQLite files are owner-only (0600). Rinkie encrypts credentials with AES-256-GCM
and serializes refreshes per provider across processes. Back up the key and
databases together under separate backup encryption. Access to both the key
and the databases allows decryption.
