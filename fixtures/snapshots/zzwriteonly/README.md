# Zzwriteonly Connector

## What this is

Nimbus MCP connector for Zzwriteonly. Indexes and provides context from Zzwriteonly to the Nimbus agent.

## Install

```bash
bun install
bun run build
```

## Quickstart

Install it in Nimbus, from this directory:

```bash
nimbus extension install .
nimbus extension approve com.nimbus.zzwriteonly
nimbus extension credential set com.nimbus.zzwriteonly token
nimbus connector tools ext_com_nimbus_zzwriteonly
```

Nimbus asks for each credential and keeps it in its Vault. It does not pass on the variables of your shell.

To run it directly over stdio, set the variables it reads:

```bash
export ZZWRITEONLY_TOKEN=...
```

Then start it:

```bash
bun src/server.ts
```

## See also

- [Zzwriteonly Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

UNLICENSED — no license is granted for this package. Regenerate with `--license <spdx>`, or edit `package.json` and this section, to publish under one.
