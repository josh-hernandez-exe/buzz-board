/**
 * Keeps the documentation in step with the code it describes:
 * - docs/database.md names every model, column, enum value and migration in
 *   prisma/, so a schema change that skips the doc fails here;
 * - every relative link and anchor in the docs resolves;
 * - every subsystem folder, system doc and game-flow doc is indexed.
 *
 * What to update, and when: .github/copilot-instructions.md
 * ("Documentation stays in sync with the code") and docs/systems/README.md.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const dirs = (dir: string) =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

function markdownFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const relative = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) return markdownFiles(relative);
      return entry.name.endsWith(".md") ? [relative] : [];
    },
  );
}

/* ----------------------------- prisma schema ----------------------------- */

const SCALARS = new Set([
  "String",
  "Boolean",
  "Int",
  "BigInt",
  "Float",
  "Decimal",
  "DateTime",
  "Json",
  "Bytes",
]);

const schema = read("prisma/schema.prisma")
  .split("\n")
  .map((line) => line.replace(/\/\/.*$/, ""))
  .join("\n");

function blocks(keyword: "model" | "enum") {
  const found = new Map<string, string[]>();
  const pattern = new RegExp(
    `^${keyword}\\s+(\\w+)\\s*\\{([\\s\\S]*?)^\\}`,
    "gm",
  );
  for (const match of schema.matchAll(pattern)) {
    found.set(
      match[1]!,
      match[2]!
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("@@")),
    );
  }
  return found;
}

const enums = new Map(
  [...blocks("enum")].map(([name, lines]) => [
    name,
    lines.map((line) => line.split(/\s+/)[0]!),
  ]),
);
const models = new Map(
  [...blocks("model")].map(([name, lines]) => [
    name,
    lines
      .map((line) => line.split(/\s+/))
      .filter(([, type]) => {
        const base = type?.replace(/[?[\]]/g, "") ?? "";
        return SCALARS.has(base) || enums.has(base);
      })
      .map(([field]) => field!),
  ]),
);

/** The text under `### <name>` in docs/database.md, after `## <part>`. */
function sectionOf(doc: string, part: "Tables" | "Enums", name: string) {
  const lines = doc.split("\n");
  const start = lines.findIndex((line) => line === `## ${part}`);
  const heading = lines.findIndex(
    (line, index) => index > start && line === `### ${name}`,
  );
  if (heading < 0) return null;
  const end = lines.findIndex(
    (line, index) => index > heading && /^#{1,3} /.test(line),
  );
  return lines.slice(heading, end < 0 ? undefined : end).join("\n");
}

describe("docs/database.md", () => {
  const doc = read("docs/database.md");

  it("documents every model and every column", () => {
    const problems: string[] = [];
    for (const [model, fields] of models) {
      const section = sectionOf(doc, "Tables", model);
      if (section === null) {
        problems.push(`model ${model} has no "### ${model}" section`);
        continue;
      }
      for (const field of fields) {
        if (!section.includes(`\`${field}\``)) {
          problems.push(`${model}.${field} is not in its table`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("documents every enum and every value", () => {
    const problems: string[] = [];
    for (const [name, values] of enums) {
      const section = sectionOf(doc, "Enums", name);
      if (section === null) {
        problems.push(`enum ${name} has no "### ${name}" section`);
        continue;
      }
      for (const value of values) {
        if (!section.includes(`\`${value}\``)) {
          problems.push(`${name}.${value} is not in its section`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("does not document models or enums that no longer exist", () => {
    const known = new Set([...models.keys(), ...enums.keys()]);
    const extra = [...doc.matchAll(/^### (\w+)$/gm)]
      .map((match) => match[1]!)
      .filter(
        (name) =>
          !known.has(name) &&
          sectionOf(doc, "Tables", name) !== null &&
          /^[A-Z]/.test(name) &&
          doc.indexOf(`### ${name}`) > doc.indexOf("## Tables") &&
          doc.indexOf(`### ${name}`) < doc.indexOf("## How the tables work"),
      );
    expect(extra).toEqual([]);
  });

  it("lists every migration in the history", () => {
    const migrations = dirs("prisma/migrations");
    expect(migrations.length).toBeGreaterThan(0);
    const missing = migrations.filter((name) => !doc.includes(`\`${name}\``));
    expect(missing).toEqual([]);
  });
});

/* ------------------------------ links/anchors ----------------------------- */

/** GitHub's heading slug: lower case, punctuation dropped, spaces to hyphens. */
function slug(heading: string) {
  return heading
    .replace(/`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*~]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function withoutFences(text: string) {
  return text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
}

function withoutCode(text: string) {
  return withoutFences(text).replace(/`[^`\n]*`/g, "");
}

const anchorCache = new Map<string, Set<string>>();
function anchorsOf(file: string) {
  const cached = anchorCache.get(file);
  if (cached) return cached;
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const match of withoutFences(read(file)).matchAll(
    /^#{1,6}\s+(.+?)\s*#*$/gm,
  )) {
    const base = slug(match[1]!);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

function linksOf(file: string) {
  const text = withoutCode(read(file));
  return [...text.matchAll(/\[[^\]]*\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)]
    .map((match) => match[1]!)
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

/** Absolute (repo-relative) targets a document links to, without anchors. */
function linkedFiles(file: string) {
  return new Set(
    linksOf(file)
      .map((target) => target.split("#")[0]!)
      .filter(Boolean)
      .map((target) =>
        path.posix.normalize(path.posix.join(path.posix.dirname(file), target)),
      ),
  );
}

const DOCUMENTS = [
  ...markdownFiles("docs"),
  "README.md",
  "CONTRIBUTING.md",
  ".github/copilot-instructions.md",
];

describe("documentation links", () => {
  it.each(DOCUMENTS)("%s: relative links and anchors resolve", (file) => {
    const problems: string[] = [];
    for (const target of linksOf(file)) {
      const [pathPart = "", anchor] = target.split("#");
      const resolved = pathPart
        ? path.posix.normalize(
            path.posix.join(path.posix.dirname(file), decodeURI(pathPart)),
          )
        : file;
      if (!existsSync(path.join(ROOT, resolved))) {
        problems.push(`${target} does not exist`);
        continue;
      }
      if (
        anchor &&
        resolved.endsWith(".md") &&
        statSync(path.join(ROOT, resolved)).isFile() &&
        !anchorsOf(resolved).has(decodeURIComponent(anchor))
      ) {
        problems.push(`${target}: no heading "#${anchor}" in ${resolved}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

/* --------------------------------- indexes -------------------------------- */

describe("documentation indexes", () => {
  const listed = (index: string, dir: string) => {
    const linked = linkedFiles(index);
    return markdownFiles(dir)
      .filter(
        (file) =>
          path.posix.dirname(file) === dir && file !== `${dir}/README.md`,
      )
      .filter((file) => !linked.has(file));
  };

  it("docs/README.md links every top-level document and both indexes", () => {
    const linked = linkedFiles("docs/README.md");
    const missing = [
      ...listed("docs/README.md", "docs"),
      ...["docs/systems/README.md", "docs/game-flow/README.md"].filter(
        (file) => !linked.has(file),
      ),
    ];
    expect(missing).toEqual([]);
  });

  it("docs/systems/README.md links every system document", () => {
    expect(listed("docs/systems/README.md", "docs/systems")).toEqual([]);
  });

  it("docs/game-flow/README.md links every game-flow document", () => {
    expect(listed("docs/game-flow/README.md", "docs/game-flow")).toEqual([]);
  });

  it("docs/systems/README.md maps every src/server folder to a system doc", () => {
    const index = read("docs/systems/README.md");
    const unmapped = dirs("src/server").filter(
      (name) => !index.includes(`src/server/${name}/`),
    );
    expect(unmapped).toEqual([]);
  });
});
