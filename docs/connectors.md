# Connect apps

**Rules this adds**

- The owner requested real listings and excluded iMessage, Telegram and Discord. The current catalog has 408 apps across 19 categories. The seven built-in apps appear together first, followed by vendor apps in alphabetical order. There is no popularity ranking.
- In the December 15 walkthrough, the owner asked to sign in once and use an app across personal Rinks. New app connections default to read access for current and future personal Rinks. Existing permissions and revocations still apply. The owner chooses whether to enable writes. Shared copies, other workspaces, isolated chats and folders receive no automatic grant.
- The same walkthrough asked to select related apps and reconnect without pasting tokens. Only the selected services and authorized operations are available. Denied sign-in leaves an existing account intact. A known missing registration shows **Setup required**.
- The owner approved continuing the original request after setup. Rinkie checks the pending question, resource, service and permissions when the owner responds. Completing setup does not approve a separate write.
- The owner asked for readable results. Connections presents structured read results as labeled fields and lists. The complete response remains available, including text that contains another encoded document.
- The [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization) requires checking the address in published resource metadata. Only same-origin redirects for authorization metadata are followed, up to the [Fetch limit of 20](https://fetch.spec.whatwg.org/#http-redirect-fetch).

## What the owner sees

Select an app in **Connections → Apps**. Google offers Gmail, Calendar and Drive. Microsoft offers OneDrive and SharePoint. Choose related apps together or separately, review the permissions and sign in with the provider. GitHub and Slack each have one built-in listing. Some vendor apps work without signing in.

The name you save in Rinkie is a local label. When supplied, a separate provider label identifies the signed-in Google or Microsoft account, GitHub login or Slack user and team. An app shows **Connected** when the saved account has available actions for that service and no recorded error. This status does not guarantee the provider will accept a new request. **Needs attention** means a saved connection reported an error. **No actions** means the server offered no usable actions. **Check access** means Rinkie lacks service details for an older account. Reconnect to refresh them.

Reconnect uses the saved destination and keeps access settings. A different verified identity requires a separate connection. If the identities cannot be compared, confirm it is the same account before carrying over access. MCP servers do not provide a standard account ID. Disconnecting a grouped account affects every selected service on that account.

To check a connection yourself, expand **Actions**, pick a read-only operation and choose **Run as owner**. Some operations require arguments. **Technical details** shows the required fields. **Full response** shows the data behind the formatted result. Running an action here uses the owner's access. Chat requests still use the selected Rink's permissions.

### Continue a request in chat

In a personal conversation a Rink can offer a button for an app, a saved account, a custom server, a WebDAV folder, a Machine or its Computer. The original request waits while the owner connects or reviews access. With multiple accounts the owner can choose the one to use. A different app, an incomplete grant or a cancelled sign-in leaves the question open. The owner can also choose **Reply instead**.

Setup takes a catalog name, a supported connection type or the identifier of an accessible resource. The owner supplies addresses and credentials in the private connection form or the provider’s sign-in page. The Rink gets the selected resource and the outcome. Setup never needs a credential in a chat message.

### Other connection methods

| Method | Where to start | Access |
| --- | --- | --- |
| Custom server | **Custom connection → Custom server** and the server’s Streamable HTTP address | Rinkie checks whether the server offers sign-in or works without an account. Personal app access applies. |
| WebDAV | **Custom connection → WebDAV folder** and the collection address, username and app password | Choose access for the intended Rink. Reconnect to change the password. |
| Folder on this Mac | **Share a folder from this Mac** and the native picker | Choose access for each Rink. Quitting pauses access. Choose the same folder again to resume saved permissions. |
| Another Machine | **Custom connection → Machine** or **Pair another machine** in chat | Supply the bridge address and pairing token in the private form. Choose access for the intended Rink. |
| Plugin | **Connections → Plugins** | Review and install the skills. Connect a server separately. Removing a plugin keeps independently connected accounts. |

None of these steps creates a public Library link.

## Native provider setup

Register the exact browser origin plus `/oauth/callback`. Set `RINKIE_<SERVICE>_CLIENT_ID`, `RINKIE_<SERVICE>_CLIENT_SECRET` and `RINKIE_<SERVICE>_SCOPES` on the Instance. The worker also needs the client credentials for refresh. Use commas or whitespace between scopes. See [registration and operation-specific permissions](../packages/connectors/README.md#sign-in-with-oauth).

| Service | Registration | Scope configuration |
| --- | --- | --- |
| GOOGLE | Google Cloud Web application, consent screen and API enablement for selected apps | Use full Google scope URLs, for example `https://www.googleapis.com/auth/gmail.readonly`. Include `openid` to compare accounts on reconnect and `email` for a verified email label where available. |
| MICROSOFT | Entra Web registration with delegated Microsoft Graph permissions for the supported account types | `Files.Read` or `Files.ReadWrite` for OneDrive, `Sites.Read.All` for SharePoint search, `User.Read` for identity and `offline_access` for refresh. |
| GITHUB | GitHub App with Issues permissions or OAuth App | For a GitHub App set an explicitly empty scope value. GitHub enforces installation and repository permissions. |
| SLACK | Confidential Slack app with an HTTPS callback | Configure user scopes such as `channels:read`, `channels:history` and `chat:write`. |

`GET /api/connections/oauth` reports configured providers, enabled native catalog IDs in `services` and configured operator registrations in `registered`. These report local configuration only. Provider acceptance depends on the registration, callback, account and policy.

`POST /api/connections/oauth` accepts a native catalog ID, a provider and account name, or a saved account ID and version. Supply `services` as the desired set of catalog IDs for one provider. A catalog request defaults to its one app. A reconnect defaults to the saved selection when known. Legacy provider-only requests use the configured services. OAuth responses may omit scopes when identical to the request. Rinkie limits new Google, Microsoft and Slack actions to the intersection of requested and returned permissions. If only some apps are approved, a new connection includes those apps. If a reconnect would silently lose an existing app selected to keep, the saved connection stays unchanged. Microsoft drive operations check the drive type when access is limited to one location. Changing a Rinkie selection does not revoke permissions at the provider.

The owner’s account snapshot lists known service IDs in `services` and the optional provider-supplied `providerLabel` separately from the saved name. Legacy accounts without selection metadata keep their existing actions until reconnected. No access token, refresh token or provider identity digest is needed by the UI.

## Sign-in for MCP servers

`packages/connectors/mcp-oauth.ts` follows the [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization):

1. Reads [protected resource metadata (RFC 9728)](https://www.rfc-editor.org/rfc/rfc9728) and [authorization server metadata (RFC 8414)](https://www.rfc-editor.org/rfc/rfc8414). A server without metadata that answers `initialize` needs no sign-in.
2. Chooses a client: a client configured by the operator, then [dynamic client registration (RFC 7591)](https://www.rfc-editor.org/rfc/rfc7591), then a [Client ID Metadata Document](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization#client-id-metadata-documents) at `<origin>/oauth/client.json` when the Instance has an HTTPS origin. A local Instance uses the shared document at `https://rinkie.vercel.app/oauth/client.json`, published from `packages/connectors/public` with `vercel deploy --prod`. It lists the callback on the default port, 7465. Rinkie registers a public client with PKCE unless the server only accepts confidential clients.
3. Sends the authorization request with PKCE S256, `state` and the `resource` indicator. The callback is `<origin>/oauth/callback`. When Rinkie registers itself from a local address, it offers `http://localhost:<port>/oauth/callback` first and `http://127.0.0.1:<port>/oauth/callback` if the service refuses that, because some services accept only one. Operator-registered apps keep the exact browser origin.
4. Exchanges the code and seals the access token, refresh token and client details in the vault. The worker and API renew expired tokens with the same per-account lock as native services.

All discovery, registration and token requests use the connector transport: public HTTPS only, no proxy, no redirects except same-origin metadata. A server listed in `RINKIE_LOCAL_MCP_URLS` may use its own origin for sign-in.

A server that answers 404 to a request in an open session has refused the session without running the request. Rinkie sends that request again up to five times, rechecking access each time. Cartesia needs this because its machines do not share sessions.

Migration `033_mcp_oauth.sql` adds `connections.oauth_client`, the sealed authorization server metadata and client registration used for renewal.

## Catalog

The [December 16 verification record](../reports/next/video-review/integrated/vendor/coverage.tsv) lists the live and simulated checks separately for every app. All 16 servers that accept anonymous clients listed tools. All 15 offering a read-only action returned data. Browserbase listed six tools and marked none read-only, so no action was run. Of 385 servers requiring sign-in, 384 supplied metadata usable to build an authorization address with a placeholder client ID. FYN failed TLS during discovery. No real account consent was completed in this test.

## Provider requirements

The [offline audit](../reports/next/video-review/signin/audit.tsv) matches all 401 MCP addresses to the December 14 evidence. Of these, 364 list OAuth discovery, 21 require registered clients and 16 answered without sign-in. Seven additional listings use the four native providers. Connecting an MCP server exposes the tools offered by that server. It does not install every file, skill or command from the vendor’s marketplace bundle.

[Original check](../reports/next/connectors/README.md) and [expansion](../reports/next/catalog-expansion/README.md), 14 December 2026 UTC. The first pass covered 217 MCP endpoints and six native listings. The second covered 184 further endpoints and GitHub. Of those 184, 174 produced sign-in URLs with placeholder client IDs and ten supplied tool lists without sign-in. A URL alone does not establish that a provider will accept registration or complete consent. None of the checks completed a real account login.

- **Provider page reached.** 175 of the original 217 MCP listings returned the provider’s sign-in or consent page through Rinkie’s own discovery and registration.
- **Shared client document:** Bitrise, Bright Security, Crunchbase, ElevenLabs, ngrok, RevenueCat and usercall read the shared document and work from a local address. Checked 16 December 2026. ElevenLabs completed sign-in. The others were checked up to their sign-in page. Bright Security then showed its own 404 page.
- **Approved apps only:** Adapter, Allo, Alpaca, Auth0, Engine, Gumloop, MongoDB, Nansen, PagerDuty, Pascal, PGA Play Golf, Roadway, Sabre and Slash advertise client documents but refuse Rinkie's without reading it, including one with an HTTPS callback. Figma, Gong, Harness and Similarweb refuse registration. The provider has to approve Rinkie.
- **Operator app:** Asana, Box, Chargebee, D&B Risk Analytics, Docusign, Easyship, Front, Gamma, HubSpot, Jobber, Power BI, Rho, Salesforce, Shopify, Smartsheet, X, Zoom and ZoomInfo require operator registration in the first pass. The expansion also flags Render, Arize and D&B Commercial Graph. Register Rinkie with the provider using the exact callback, then set `RINKIE_MCP_<ID>_CLIENT_ID` and, for a confidential app, `RINKIE_MCP_<ID>_CLIENT_SECRET` on the API and the worker. For Docker use the [MCP Compose overlay](self-host.md#mcp-apps-that-need-operator-registration). `<ID>` is the catalog ID in upper case with other characters replaced by `_`, such as `RINKIE_MCP_HUBSPOT_CLIENT_ID`.
- **No account:** Aave, Browserbase, Circle, Deriv, Glassnode, Langfuse, Morpho, Ordalie, ParadeDB, Parallel, Polymarket, Redocly, tldraw, TrendWidget, usedby and Wego answered without a credential. Individual tools may still need an account.

Rinkie treats an MCP tool as a read when the server explicitly sets `annotations.readOnlyHint` to `true`. Other tools require write access. Rinkie relies on the server to describe its behavior accurately. Only connect servers you trust. A connection with no read-only tools shows **Read only (no actions)** until its permissions allow an action. Existing action approvals still apply.

## Account-specific servers

`packages/connectors/setup.ts` records apps without one fixed MCP address, what the owner supplies and what the provider requires, checked 14 December 2026. The `setupAddress` helper can validate an address against the documented format. These records are outside the 408 listings.

- **dbt.** Copy the MCP Endpoint URL from Account settings → Access URLs, such as `https://ACCOUNT_PREFIX.us1.dbt.com/api/ai/v1/mcp/`, and add it as a custom MCP server. Sign-in uses dynamic registration on Starter, Enterprise and Enterprise+ accounts. The shared `cloud.getdbt.com` host refuses sign-in. Token access needs `x-dbt-prod-environment-id` and other headers that Rinkie does not send.
- **Rippling.** Copy the Remote MCP server URL from the MCP Gateway. An admin assigns access, and tools need Rippling AI. Sign-in from Rinkie fails today: Cloudflare challenges server requests for Rippling's sign-in details.
- **QuickBooks.** Unavailable. Intuit's server runs locally over stdio with your own Intuit Developer app. The hosted address third-party directories list answers 403 to Rinkie.

## Interactive MCP Apps

`packages/connectors/mcp-apps.ts` follows the [MCP Apps extension](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) (stable 2026-01-26). Only app sessions declare `io.modelcontextprotocol/ui`. A tool whose `_meta.ui.visibility` excludes `model` never reaches a Rink. `GET /api/connections/:id/apps` lists the tools with views and each view's checked policy. `GET /api/connections/:id/apps/view?uri=ui://…` serves one `text/html;profile=mcp-app` view under a Content Security Policy built only from its declared `https`/`wss` origins, with `sandbox allow-scripts` (an opaque origin that cannot call the Instance API) and every device permission off.

## Updating the catalog

`packages/connectors/catalog.ts` is generated. The sources are:

- the [Grok Bot plugin marketplace](https://x.ai/bot/marketplace/plugins) for which apps Grok Bot offers and their categories,
- the [MCP Registry](https://registry.modelcontextprotocol.io), accepting only namespaces verified for the vendor’s domain or GitHub organization,
- the MCP configuration in each plugin’s published source repository,
- for apps with neither, the vendor’s own MCP host, accepted only when it answered as an MCP server with sign-in metadata on the vendor’s domain.

Each listing was then probed without credentials and run through Rinkie’s sign-in discovery. Listings were dropped when the endpoint did not answer as MCP, only offered the legacy SSE transport, rejected anonymous requests without publishing sign-in metadata, belonged to a different vendor or duplicated another listing. See the [first 351 entries](../reports/next/connectors/evidence.json) and [remaining 348](../reports/next/catalog-expansion/evidence.json) for sources and exclusion reasons.
