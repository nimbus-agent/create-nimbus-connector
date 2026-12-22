/**
 * The gateway's side of the contract-version handshake, spoken to a built standalone connector,
 * and the manifest check against the SDK under test.
 *
 * A standalone spec that declares `contractVersions` emits src/handshake.ts, which writes one
 * NDJSON hello before MCP and reads the gateway's. Nothing in this repository can execute that
 * module except standalone-acceptance, because only there is a real @nimbus-dev/sdk installed —
 * so everything it decides lives here, where a test can drive it against a fake connector, and
 * the harness only wires it to generated packages. Tests never import the harness itself: its
 * main()/runFixture would fall under bunfig.toml's per-file coverage floor, which they cannot
 * clear (see scripts/_lib/mcp-driver.ts's header for the same split).
 *
 * The connector's FIRST stdout line is read raw, never through readJsonLines: that reader skips
 * a non-JSON line, so a banner printed before the hello would be stepped over and the hello found
 * second — a pass for exactly the connector the gateway would refuse. The gateway reads the first
 * line as the hello, so this does too.
 */

export {
  acceptedHandshakeCheck,
  EXPECTED_REFUSAL_EXIT,
  noHelloCheck,
  refusedHandshakeCheck,
} from "./handshake-peer/exchanges.ts";
export {
  gatewayHello,
  helloVerdict,
  INIT_ID,
  initializeFrame,
  LIST_ID,
  notHelloVerdict,
  SPLIT_CHAR,
  splitOpening,
} from "./handshake-peer/hello-frames.ts";
export {
  type HelloParser,
  installedSdkVersion,
  loadSdkUnderTest,
  type ManifestValidator,
  manifestValidatorCheck,
  RFC0024_FIRST_RELEASE,
  validatorCheckMode,
} from "./handshake-peer/sdk-under-test.ts";
export {
  concatBytes,
  firstRawLine,
  midCharacterOffsets,
  splitBytesAt,
} from "./handshake-peer/wire-bytes.ts";
