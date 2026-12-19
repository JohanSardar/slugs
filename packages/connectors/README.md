# Direct connector adapters

The caller owns authentication, credential storage, account binding, grants,
approval and receipts. Pass an access token in `Connection.token`. Keep secrets
out of URLs. Bind each token to the configured provider and endpoint and require
fresh credentials when changing either. Pass an AbortSignal for cancellation.
A failed or cancelled call may already have taken effect. Check before retrying.

Native OAuth discovery narrows the static catalog to selected services and
granted operations. GitHub App permissions are enforced by the installation.
Legacy credentials without scope information retain their original catalog.
Check the connection's grants before exposing or invoking an operation. Pass
the page token, page or cursor returned by a listing to request another page.
GitHub supports anonymous public reads and repository Issues read or write
permissions. Slack uses channels:read, channels:history and chat:write for
public channels, subject to membership and workspace policy.

## Reconnecting an account

For a token, post the saved connection version and the new token to
`/api/connections/:id/reconnect`. The server takes the service, name and endpoint
from the saved account. OAuth starts at `/api/connections/oauth` with `account`
and `version` instead of a new service and name. Only the initiating device can
finish or cancel the sign-in.

Alongside discovery, the Instance checks GitHub’s numeric user ID, Slack’s
workspace and user IDs, Microsoft’s Graph user ID, or Google’s OpenID subject
or Drive permission ID when available. The database stores a digest qualified
by identifier type. The separately sealed provider label is for display on the
owner’s Connections screen. A saved nickname or display label cannot confirm
an identity.
No extra OAuth scopes are requested. A legacy account can be checked with its
old token while that token still works. Names and tool lists cannot establish
identity. MCP discovery verifies the saved endpoint and supplies no standard
account ID.

When the native identity service is temporarily unavailable, Add connection
can still save the account with an unverified warning and no Rink grants.
Reconnect leaves the saved credentials unchanged until the service responds.
A rejected credential fails both operations.

A verified mismatch requires a separate connection.
If the accounts cannot be compared, `{ "confirm": true }` leaves the original
untouched. Show the saved destination and grants. Only after the owner confirms
the same account, repeat the token request with `confirmSameAccount: true` or
post to `/api/connections/oauth/:id/confirm` using the pending sign-in ID.
Cancelling OAuth discards the sealed candidate.

Renewal updates the original record and increments its version in one
transaction. It leaves grants and history in place. A competing change requires
reviewing the current account again. Approval for an older version cannot send
an action through the renewed connection.

## Sign-in with OAuth

`oauth.ts` builds the authorization URL and exchanges or refreshes codes for
Google, GitHub, Microsoft and Slack. The API keeps state and the PKCE verifier in memory.
It seals tokens in the vault. At provider expiry the API and workers serialize
refreshes with a PostgreSQL advisory lock per account. Grant changes and
disconnection remain available during refresh. Requests honor caller cancellation.
The legacy credential API remains available for existing clients.

Set `RINKIE_<SERVICE>_CLIENT_ID` and `RINKIE_<SERVICE>_CLIENT_SECRET`, where
SERVICE is GOOGLE, GITHUB, MICROSOFT or SLACK, for the API and the worker. Enable new
sign-ins by explicitly setting `RINKIE_<SERVICE>_SCOPES` on the API. Separate
scopes with commas or whitespace. Existing refresh tokens only need the client
credentials. The owner can review the exact request before opening the provider.
Changing the configured scopes does not revoke earlier grants at the provider.

Register the callback
`<Instance origin>/oauth/callback` exactly as the app opens the Instance, such
as `http://127.0.0.1:7465/oauth/callback` or `RINKIE_ORIGIN` + `/oauth/callback`.
The callback only records the code for the matching state. The device that
started sign-in completes it. Cancelling invalidates the link. Provider codes
expire according to the provider. Restarting the API clears outstanding sign-ins.
New app connections provide read access to the owner’s current and future
personal Rinks. Shared copies, other workspaces, isolated chats and folders
receive no inherited access. Explicit grants and earlier revocations retain
their scope. A personal access change applies the owner’s new choice to all
personal Rinks. Writes require permission. See [Connect apps](../../docs/connectors.md)
for sign-in and in-chat setup.

- Google: create a Web application client. Use full Google scope URLs from the table below.
  Rinkie sends PKCE and `access_type=offline`. [Google](https://developers.google.com/identity/protocols/oauth2/web-server)
  may only issue a refresh token on the first grant. Select renewed consent when
  reconnecting to request a replacement. Google allows loopback HTTP for testing
  and requires HTTPS otherwise.
- GitHub: prefer a GitHub App with Issues read or write permission and expiring
  user tokens. Set `RINKIE_GITHUB_SCOPES=` explicitly to omit the scope parameter.
  GitHub Apps use installation permissions. [OAuth Apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
  can inherit previously authorized scopes when the parameter is omitted.
  `public_repo` grants broad public repository access and `repo` includes private
  repositories. Both app types use PKCE. GitHub accepts any loopback port for
  `http://127.0.0.1/oauth/callback`.
- Slack: choose `channels:read` to list channels, `channels:history` to read
  history or `chat:write` to post. Rinkie requests a [user token](https://docs.slack.dev/authentication/installing-with-oauth/) with `user_scope` and uses the client secret,
  not PKCE. Slack's PKCE setting permanently makes the app a public client. Slack requires
  an HTTPS redirect URL, so set `RINKIE_ORIGIN` to an HTTPS address. Token rotation
  is optional. When enabled, Rinkie stores each new refresh token.

## Google APIs

Enable Gmail API, Google Calendar API and Google Drive API in the Google Cloud
project for the services in use. Configure the consent screen and test users.
Request only the scopes needed, under `https://www.googleapis.com/auth/`.

| Operations | Scope suffix |
| --- | --- |
| gmail_search, gmail_get, gmail_attachment | gmail.readonly |
| gmail_send (new message) | gmail.send |
| gmail_send with replyToMessageId | gmail.send and either gmail.metadata or gmail.readonly |
| calendar_list | calendar.events.readonly |
| calendar_create and calendar_list | calendar.events |
| drive_search (metadata only) | drive.metadata.readonly |
| drive_search, drive_download | drive.readonly or drive.file for files shared with this app |
| drive_upload | drive.file for folders available to the app, or existing drive access |

Refreshing actions preserves the Google selection and permissions.
If access is missing, configure the scopes you need and reconnect the account.

### Transferring files in a conversation

- Use `drive_search` to find an ID and its current Drive version. Give
  `drive_download` the ID to import the original file. Pass the version string
  to require that revision at download time. For a Google Workspace document,
  choose an export explicitly, for example
  `{"id":"…","export":{"mimeType":"application/pdf","name":"Brief.pdf"}}`.
  [Google controls which exports and downloads are available](https://developers.google.com/workspace/drive/api/guides/manage-downloads).
- With write access, `drive_upload` creates a new file in the folder you choose.
  Give it the folder ID from `drive_search`, a literal new name and an exact
  Library version, for example
  `{"folder":"…","name":"Brief.pdf","source":{"file":"…","version":1}}`.
  Drive allows duplicate names. Existing files and permissions stay unchanged.
  The new file inherits folder access and [domain visibility settings may apply](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/create).
  Review shows the folder and source version. Rinkie checks the folder again
  before handing over the bytes in a [resumable upload](https://developers.google.com/workspace/drive/api/guides/manage-uploads).
  The receipt confirms the file ID, version, parent, name, size and SHA-256
  using the Drive checksum or a readback of that version. If confirmation
  fails, inspect the folder before requesting another copy.
- Give `gmail_attachment` the `messageId` to list MIME parts without returning
  their contents. Include the exact `partId` to save one, even when filenames
  repeat. The root part can have the empty string as its ID. Supply `name` for
  an unnamed part. The Instance retrieves any separate attachment body.
- Imports require read access and create a Library version in the requesting
  conversation. The result includes the Library file ID and version under
  `externalData` and the provider identity of the source under `source`.
  The read test in Connections can list parts but has no conversation in
  which to save a file.
- With write access, add `attachments` to `gmail_send` as an ordered array
  of exact Library references, for example `[{"file":"…","version":1}]`.
  Omit it for ordinary text mail. The Instance loads the verified bytes and
  sends [a MIME message](https://developers.google.com/workspace/gmail/api/guides/sending).
  An attached message or multipart archive travels as an opaque binary file
  so a mail reader can recover the original bytes. Its receipt also includes
  the Library MIME type. No extension determines how a file is sent.
  Ask shows the account, recipient and selected versions. A later edit or
  rename does not change the approved bytes or attachment names.
  The exact action binds each version, name, byte count, SHA-256 and MIME
  type. The confirmed receipt returns those same facts and the Gmail message ID.
  If the outcome is unknown, check Sent before trying again.
- To reply with `gmail_send`, give `replyToMessageId` the Gmail message ID
  from this account and specify the one recipient in `to`. Omit `subject`
  to keep the original or supply its exact value. For example,
  `{"replyToMessageId":"…","to":"quinn@example.test","body":"Tuesday works."}`.
  Review shows the actual subject, recipient, message and conversation.
  Rinkie reads the parent’s headers, builds the [reply references](https://www.rfc-editor.org/rfc/rfc2822#section-3.6.4)
  and verifies that [Gmail confirmed the same thread](https://developers.google.com/workspace/gmail/api/guides/threads).
  It never adds recipients from the original message. New mail still requires
  a subject and needs no read permission.

## Microsoft OneDrive and SharePoint

Register a Microsoft Entra **Web** client with the exact Instance callback.
The [authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
uses PKCE and the public cloud’s `common` endpoint. For both services, enable
organizational directories and personal Microsoft accounts on the registration.
Use HTTPS in production. Microsoft documents [loopback registration](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)
for local testing, including the manifest setting for HTTP on `127.0.0.1`.
Use a delegated Graph token for a resource tenant that needs its own sign-in
endpoint. Set `RINKIE_MICROSOFT_CLIENT_ID`,
`RINKIE_MICROSOFT_CLIENT_SECRET` and `RINKIE_MICROSOFT_SCOPES` as described
above. In Connections, choose OneDrive or SharePoint and sign in.

Choose the [delegated permissions](https://learn.microsoft.com/en-us/graph/permissions-reference)
you need. The connector adds no scopes.

| Purpose | Scope |
| --- | --- |
| Identify the signed-in account on reconnect | `User.Read` |
| Obtain a refresh token | `offline_access` |
| Read your OneDrive files or create copies there | `Files.Read` or `Files.ReadWrite` |
| Read or write files you can access across drives, including SharePoint | `Files.Read.All` or `Files.ReadWrite.All` |
| [Search for sites](https://learn.microsoft.com/en-us/graph/api/site-search?view=graph-rest-1.0) with a work or school account | `Sites.Read.All` |

- Use `graph_drives` with `{}` for OneDrive. For SharePoint, use
  `graph_sites` with a query, then `graph_drives` with the site ID.
  A [known site ID](https://learn.microsoft.com/en-us/graph/api/drive-list?view=graph-rest-1.0)
  works without site search, subject to Microsoft permissions.
- Call `graph_browse` with the drive ID, adding a folder ID to open a child.
  Listings follow Microsoft’s continuation links. Graph item IDs are scoped to a drive.
- In a conversation, give `graph_download` the drive and item IDs. Include
  the exact `eTag` to select the current revision you saw. Rinkie checks
  the size, available SHA-1 and QuickXorHash values and the eTag again
  before saving the [original file](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0)
  in the Library. The receipt identifies the source drive, item and eTag.
- With write access, give `graph_upload` the destination `drive`, `folder`
  and `folderUrl` from the listing, a new `name` and a Library
  `source` such as `{"file":"…","version":1}`. The IDs select the folder.
  When included, the displayed URL must still match it before upload.
  Ask shows the source version and destination for review. Rinkie requests
  a new copy with conflict behavior `fail`, using [direct upload](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0)
  or an [upload session](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0).
  It checks the returned destination and reads the saved bytes back before
  confirming the item ID, eTag, size and SHA-256. If the outcome is unknown,
  inspect the folder before another upload. Rinkie does not retry the write.

## WebDAV files

In Connections, choose Custom connection → WebDAV folder and enter the collection URL, username and
app password separately. Use a trusted HTTPS endpoint that accepts HTTP Basic
and returns a WebDAV folder listing for PROPFIND. The Instance seals the
credential. Reconnect keeps the username, URL and grants after owner confirmation.
Use Add connection for a different account or folder.

For a private server, set `RINKIE_LOCAL_WEBDAV_URLS` on both API and worker to
the exact collection URL including the trailing slash. Separate entries with
commas. Use HTTP only on a trusted local transport. Redirects are rejected.

Read access supports listing one folder, searching its names and reading UTF-8
files. Use the literal relative path from `webdav_search`. In a conversation,
`webdav_read` with `saveToLibrary` imports the original bytes and returns a file
ID and version. Owner test reads in Connections have no conversation to save to.

With write access, `webdav_upload` creates a new file from an exact Library
version. Supply the current strong quoted ETag to replace an existing file.
The server must honor conditional PUT. If the response is lost, inspect the
destination before trying again.

## MCP

Use the canonical Streamable HTTP URL. Redirects are rejected. Public endpoints
require HTTPS. An operator can set `RINKIE_LOCAL_MCP_URLS` to comma-separated
exact canonical URLs such as `http://127.0.0.1:8080/mcp` to permit private
destinations or HTTP. Use HTTP only on a trusted local transport. Only connect
to servers trusted to receive the credential. Treat all returned content as
untrusted data. A model-visible tool is available under a read grant only
when its server sets `annotations.readOnlyHint === true`. Other tools require
write access. The server declares the hint and remains responsible for the
actual operation. Only connect trusted servers.
