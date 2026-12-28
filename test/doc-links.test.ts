/**
 * Every relative link in the Markdown files at the root and under `docs/`, `.claude/` and
 * `.github/` names a file that exists, and every `#anchor` on a Markdown target is a heading of
 * that target.
 *
 * `CHANGELOG.md` is left out: it is history, and it names files as they were.
 */

import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const repoRoot = join(import.meta.dir, "..");

function documents(): string[] {
  const out = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot,
  });
  if (out.exitCode !== 0) throw new Error(`git ls-files failed: ${out.stderr.toString()}`);
  return out.stdout
    .toString()
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^((docs|\.claude|\.github)\/.*|[^/]+)\.md$/.test(l) && l !== "CHANGELOG.md")
    .filter((l) => existsSync(join(repoRoot, l)));
}

/** The text without fenced code blocks, where neither a `#` line nor a `](` is Markdown. */
function outsideFences(markdown: string): string {
  let fence: string | undefined;
  const kept: string[] = [];
  for (const line of markdown.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined && mark !== undefined) fence = mark;
    else if (fence !== undefined) {
      if (mark?.startsWith(fence)) fence = undefined;
    } else kept.push(line);
  }
  return kept.join("\n");
}

/** The anchors GitHub gives the headings, `-1`, `-2` … on a repeated heading included. */
function headingAnchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const [, heading] of outsideFences(markdown).matchAll(/^#{1,6} +(.+)$/gm)) {
    const slug = heading!
      .trim()
      .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
      .replaceAll(" ", "-");
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    anchors.add(n === 0 ? slug : `${slug}-${n}`);
  }
  return anchors;
}

/** Link targets that point inside the repository: no scheme, and not inside a code span. */
function relativeLinks(markdown: string): string[] {
  const prose = outsideFences(markdown).replaceAll(/(`+)(?!`)[^\n]*?\1/g, "`code`");
  return [...prose.matchAll(/]\(([^)\s]+)\)/g)]
    .map(([, href]) => href!)
    .filter((href) => !/^[a-z][a-z0-9+.-]*:/i.test(href));
}

function brokenLinks(file: string, markdown: string): string[] {
  return relativeLinks(markdown).flatMap((href) => {
    const [path = "", fragment] = href.split("#");
    const target = path === "" ? file : join(dirname(file), path).replaceAll("\\", "/");
    if (!existsSync(join(repoRoot, target))) return [`${file}: ${href} names no file`];
    if (fragment === undefined || !target.endsWith(".md")) return [];
    const anchors = headingAnchors(readFileSync(join(repoRoot, target), "utf8"));
    return anchors.has(fragment) ? [] : [`${file}: ${href} names no heading of ${target}`];
  });
}

describe("relative links in the Markdown documents", () => {
  const files = documents();
  const read = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

  it("sweeps the root, docs/ and the skills, and finds links there", () => {
    expect(files).toEqual(
      expect.arrayContaining(["README.md", "docs/ROADMAP.md", ".claude/commands/cnc-deriver.md"]),
    );
    expect(files).not.toContain("CHANGELOG.md");
    expect(files.flatMap((f) => relativeLinks(read(f))).length).toBeGreaterThan(50);
  });

  it("each names a file that exists and a heading that file has", () => {
    expect(files.flatMap((f) => brokenLinks(f, read(f)))).toEqual([]);
  });

  it("reports a missing file and a missing heading", () => {
    const sample = "[a](./NOPE.md) [b](./ROADMAP.md#no-such-heading) [c](./ROADMAP.md#pillars)";
    expect(brokenLinks("docs/README.md", sample)).toEqual([
      "docs/README.md: ./NOPE.md names no file",
      "docs/README.md: ./ROADMAP.md#no-such-heading names no heading of docs/ROADMAP.md",
    ]);
  });
});
