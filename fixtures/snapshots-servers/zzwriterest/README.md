# Zzwriterest Connector

## What this is

Nimbus MCP connector for Zzwriterest. Indexes and provides context from Zzwriterest to the Nimbus agent.

## Install

Bundled with Nimbus — no separate install required.

## Quickstart

```bash
nimbus connector auth zzwriterest
nimbus ask "Summarize my recent activity in Zzwriterest"
```

The gateway passes the credentials to the connector. To run it without the gateway, set the variables it reads:

```bash
export ZZWRITEREST_TOKEN=...
export NIMBUS_MCP_ZZWRITEREST_WRITE_SCOPE=item:...
```

`NIMBUS_MCP_ZZWRITEREST_WRITE_SCOPE` lists what the write tools may change, separated by commas. Without it they refuse every write.

## See also

- [Zzwriterest Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

AGPL-3.0
