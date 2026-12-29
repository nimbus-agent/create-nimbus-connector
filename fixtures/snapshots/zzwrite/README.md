# Zzwrite Connector

## What this is

Nimbus MCP connector for Zzwrite. Indexes and provides context from Zzwrite to the Nimbus agent.

## Install

```bash
bun install
bun run build
```

## Quickstart

Install it in Nimbus, from this directory:

```bash
nimbus extension install .
nimbus extension approve com.nimbus.zzwrite
nimbus extension credential set com.nimbus.zzwrite client_id
nimbus extension credential set com.nimbus.zzwrite client_secret
nimbus connector tools ext_com_nimbus_zzwrite
```

Nimbus asks for each credential and keeps it in its Vault. It does not pass on the variables of your shell.

To run it directly over stdio, set the variables it reads:

```bash
export ZZWRITE_CLIENT_ID=...
export ZZWRITE_CLIENT_SECRET=...
```

Then start it:

```bash
bun src/server.ts
```

## See also

- [Zzwrite Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

UNLICENSED — no license is granted for this package. Regenerate with `--license <spdx>`, or edit `package.json` and this section, to publish under one.
