# Zzcliwrite Connector

## What this is

Nimbus MCP connector for Zzcliwrite. Indexes and provides context from Zzcliwrite to the Nimbus agent.

## Install

Bundled with Nimbus — no separate install required.

## Quickstart

```bash
nimbus connector auth zzcliwrite
nimbus ask "Summarize my recent activity in Zzcliwrite"
```

The tools run `gcloud`, which uses its own sign-in, or the credential file that `CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE` names.

To run it without the gateway, set the variables it reads:

```bash
export NIMBUS_MCP_ZZCLIWRITE_WRITE_SCOPE=project:...
```

`NIMBUS_MCP_ZZCLIWRITE_WRITE_SCOPE` lists what the write tools may change, separated by commas. Without it they refuse every write.

## See also

- [Zzcliwrite Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

AGPL-3.0
