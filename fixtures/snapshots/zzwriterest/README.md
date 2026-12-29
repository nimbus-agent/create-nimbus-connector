# Zzwriterest Connector

## What this is

Nimbus MCP connector for Zzwriterest. Indexes and provides context from Zzwriterest to the Nimbus agent.

## Install

```bash
bun install
bun run build
```

## Quickstart

Install it in Nimbus, from this directory:

```bash
nimbus extension install .
nimbus extension approve com.nimbus.zzwriterest
nimbus extension credential set com.nimbus.zzwriterest token
nimbus connector tools ext_com_nimbus_zzwriterest
```

Nimbus asks for each credential and keeps it in its Vault. It does not pass on the variables of your shell.

To run it directly over stdio, set the variables it reads:

```bash
export ZZWRITEREST_TOKEN=...
```

Then start it:

```bash
bun src/server.ts
```

## See also

- [Zzwriterest Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

UNLICENSED — no license is granted for this package. Regenerate with `--license <spdx>`, or edit `package.json` and this section, to publish under one.
