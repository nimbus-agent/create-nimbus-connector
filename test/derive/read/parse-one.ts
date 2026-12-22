/** Parses a snippet down to the node a reader takes. */

import { parseModule } from "../../../src/derive/ast.ts";
import { constDecl } from "../../../src/derive/read.ts";

/** The single top-level statement of `source`. */
export function only(source: string) {
  const statements = parseModule(source);
  if (statements.length !== 1) throw new Error(`expected 1 statement, got ${statements.length}`);
  return statements[0]!;
}

/** The init of `const x = <expr>;`. */
export function initOf(expr: string) {
  const decl = constDecl(only(`const x = ${expr};`));
  if (decl?.init === undefined) throw new Error(`no init for ${expr}`);
  return decl.init;
}
