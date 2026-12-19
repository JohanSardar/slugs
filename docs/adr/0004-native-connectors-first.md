# Native connectors first, gateways optional

Prefer the provider’s own MCP tools. Support direct connections, custom MCP URLs and optional gateways. Keep community or non-native fallbacks clearly identified. The owner ruled out Composio as the central tool catalog.

Treat the source of tools and the service managing sign-in as independent choices. [Obot](https://docs.obot.ai/mcp-gateway/server-configuration/) supports individual upstream sign-in for remote MCP servers, including servers requiring pre-registered clients. Verify account separation, revocation, maintenance cost and provider support before choosing a gateway.

For direct connections, the Instance stores credentials encrypted. Each person grants individual Rinks access to specific accounts, read-only or read/write. Shared Rinks use explicitly shared connections and show whose account performed an action. A provider may expose broader permissions than the grant. See [access review](../review.md#access-and-sharing).
