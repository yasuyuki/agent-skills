import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");
const statechartEntry = path.join(
  repoRoot,
  "bundles",
  "pstack",
  "skills",
  "statechart",
  "scripts",
  "statechart.ts",
);
const cleanCorpus = path.join(
  repoRoot,
  "bundles",
  "pstack",
  "skills",
  "statechart",
  "scripts",
  "test",
  "lean-corpus",
  "Clean",
);
const cleanLeanFile = path.join(cleanCorpus, "Clean.lean");

const readUtf8 = (file: string) => fs.readFileSync(file, "utf8");

function runStatechart(input: {
  out: string;
  extraArgs?: string[];
  nodeArgs?: string[];
  env?: NodeJS.ProcessEnv;
}) {
  return spawnSync(
    process.execPath,
    [
      "--disable-warning=ExperimentalWarning",
      ...(input.nodeArgs ?? []),
      statechartEntry,
      cleanLeanFile,
      "main",
      "--out",
      input.out,
      ...(input.extraArgs ?? []),
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        STATECHART_LEAN_REPLAY: cleanCorpus,
        ...input.env,
      },
    },
  );
}

function extractPreservedPath(stderr: string): string {
  const match = stderr.match(/Verified output kept at (.+?)\. Pass --out with a new folder\./);
  assert.ok(match, `expected preserved output path in stderr:\n${stderr}`);
  return match[1];
}

function assertGoldenOutput(dir: string) {
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    "facts.json",
    "lemmas.mmd",
    "proof.mmd",
    "report.md",
  ]);
  assert.equal(readUtf8(path.join(dir, "report.md")), readUtf8(path.join(cleanCorpus, "report.md")));
  assert.equal(readUtf8(path.join(dir, "lemmas.mmd")), readUtf8(path.join(cleanCorpus, "lemmas.mmd")));
  assert.equal(readUtf8(path.join(dir, "facts.json")), readUtf8(path.join(cleanCorpus, "facts.json")));
}

function stageDirsIn(parent: string): string[] {
  return fs.readdirSync(parent).filter((entry) => entry.includes(".statechart-"));
}

test("(a) new --out directory succeeds and cleans up staging", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-new-"));
  try {
    const out = path.join(tmp, "nested", "result");
    const result = runStatechart({ out });
    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes(`Wrote ${out}`));
    assertGoldenOutput(out);
    assert.deepEqual(stageDirsIn(tmp), []);
    assert.deepEqual(stageDirsIn(path.dirname(out)), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(b) existing empty --out directory succeeds on real OS filesystem (including Windows EPERM)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-empty-"));
  try {
    const out = path.join(tmp, "existing-empty");
    fs.mkdirSync(out);
    const result = runStatechart({ out });
    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes(`Wrote ${out}`));
    assertGoldenOutput(out);
    assert.deepEqual(stageDirsIn(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(c) existing non-empty --out directory is rejected without deleting or modifying contents", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-nonempty-"));
  try {
    const out = path.join(tmp, "existing-nonempty");
    fs.mkdirSync(out);
    const keepFile = path.join(out, "keep.txt");
    fs.writeFileSync(keepFile, "precious user data\n");

    const result = runStatechart({ out });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /is not empty\. It has keep\.txt\./);
    assert.equal(readUtf8(keepFile), "precious user data\n");
    assert.deepEqual(fs.readdirSync(out), ["keep.txt"]);
    assert.deepEqual(stageDirsIn(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(c+d) concurrent file appearing inside empty --out while check runs is kept and verified output is preserved beside --out", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-race-dir-"));
  try {
    const out = path.join(tmp, "out");
    fs.mkdirSync(out);
    const concurrentFile = path.join(out, "concurrent.txt");
    const viewFile = path.join(tmp, "race-view.mjs");
    fs.writeFileSync(
      viewFile,
      `import fs from "node:fs";\n` +
        `fs.writeFileSync(${JSON.stringify(concurrentFile)}, "concurrent writer\\n");\n` +
        `export const title = "Race";\n`,
    );

    const result = runStatechart({ out, extraArgs: ["--view", viewFile] });
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes(concurrentFile), result.stderr);
    assert.match(result.stderr, /appeared while the check ran/);
    assert.equal(readUtf8(concurrentFile), "concurrent writer\n");
    assert.deepEqual(fs.readdirSync(out), ["concurrent.txt"]);

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assert.ok(fs.existsSync(preserved), `preserved output missing: ${preserved}`);
    assert.ok(fs.existsSync(path.join(preserved, "report.md")));
    assert.ok(fs.existsSync(path.join(preserved, "lemmas.mmd")));
    assert.ok(fs.existsSync(path.join(preserved, "facts.json")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(c+d) concurrent regular file appearing at --out while check runs is not overwritten and verified output is preserved", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-race-file-"));
  try {
    const out = path.join(tmp, "out");
    const viewFile = path.join(tmp, "race-file-view.mjs");
    fs.writeFileSync(
      viewFile,
      `import fs from "node:fs";\n` +
        `fs.writeFileSync(${JSON.stringify(out)}, "do not overwrite\\n");\n` +
        `export const title = "RaceFile";\n`,
    );

    const result = runStatechart({ out, extraArgs: ["--view", viewFile] });
    assert.equal(result.status, 2);
    assert.equal(fs.lstatSync(out).isFile(), true);
    assert.equal(readUtf8(out), "do not overwrite\n");

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assert.ok(fs.existsSync(path.join(preserved, "report.md")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(d) locked empty --out directory on Windows fails without swallowing error and preserves verified output", async (t) => {
  if (process.platform !== "win32") {
    t.skip("Windows-specific directory handle lock check");
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-locked-"));
  const out = path.join(tmp, "locked-empty");
  fs.mkdirSync(out);
  const readyFile = path.join(tmp, "holder.ready");
  const holder = spawn(
    process.execPath,
    [
      "-e",
      `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(readyFile)}, "ready"); setInterval(() => {}, 1000);`,
    ],
    { cwd: out, stdio: "ignore" },
  );
  try {
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(readyFile)) {
      assert.ok(Date.now() < deadline, "holder process did not start in time");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const result = runStatechart({ out });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Could not replace empty folder/);
    assert.match(result.stderr, /EBUSY|EPERM/);
    assert.equal(fs.statSync(out).isDirectory(), true);
    assert.deepEqual(fs.readdirSync(out), []);

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assertGoldenOutput(preserved);
  } finally {
    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.once("exit", resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(b+d) genuine EPERM when --out does not exist is not swallowed, never calls rmdirSync, and preserves verified output", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-eperm-new-"));
  try {
    const out = path.join(tmp, "nonexistent");
    const rmdirMarker = path.join(tmp, "rmdir-called");
    const preload = path.join(tmp, "inject-eperm.mjs");
    fs.writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const target = ${JSON.stringify(path.resolve(out))};
const origRename = fs.renameSync;
const origRmdir = fs.rmdirSync;
fs.renameSync = (src, dst) => {
  if (dst === target) {
    const err = new Error(\`EPERM: operation not permitted, rename '\${src}' -> '\${dst}'\`);
    err.code = "EPERM";
    throw err;
  }
  return origRename(src, dst);
};
fs.rmdirSync = (p, ...rest) => {
  if (p === target) fs.writeFileSync(${JSON.stringify(rmdirMarker)}, "called");
  return origRmdir(p, ...rest);
};
syncBuiltinESMExports();
`,
    );

    const result = runStatechart({
      out,
      nodeArgs: [`--import=${pathToFileURL(preload).href}`],
    });
    assert.equal(result.status, 2);
    assert.equal(fs.existsSync(rmdirMarker), false, "rmdirSync must not be called when dest does not exist");
    assert.equal(fs.existsSync(out), false);
    assert.match(result.stderr, /EPERM/);

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assertGoldenOutput(preserved);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(b+c+d) Windows TOCTOU race where file appears right before rmdirSync keeps the file and preserves verified output", (t) => {
  if (process.platform !== "win32") {
    t.skip("Windows-specific EPERM/rmdirSync TOCTOU check");
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-toctou-"));
  try {
    const out = path.join(tmp, "empty-then-filled");
    fs.mkdirSync(out);
    const realOut = fs.realpathSync(out);
    const raceFile = path.join(realOut, "last-second.txt");
    const preload = path.join(tmp, "inject-toctou.mjs");
    fs.writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const target = ${JSON.stringify(realOut)};
const raceFile = ${JSON.stringify(raceFile)};
const origRmdir = fs.rmdirSync;
fs.rmdirSync = (p, ...rest) => {
  if (p === target) fs.writeFileSync(raceFile, "appeared right before rmdir\\n");
  return origRmdir(p, ...rest);
};
syncBuiltinESMExports();
`,
    );

    const result = runStatechart({
      out,
      nodeArgs: [`--import=${pathToFileURL(preload).href}`],
    });
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes("last-second.txt"), result.stderr);
    assert.match(result.stderr, /appeared while the check ran/);
    assert.equal(readUtf8(raceFile), "appeared right before rmdir\n");

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assertGoldenOutput(preserved);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("(d) Windows retry renameSync failure after removing empty --out restores the empty folder and preserves verified output", (t) => {
  if (process.platform !== "win32") {
    t.skip("Windows-specific retry renameSync recovery check");
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-out-restore-"));
  try {
    const out = path.join(tmp, "empty-restore");
    fs.mkdirSync(out);
    const realOut = fs.realpathSync(out);
    const preload = path.join(tmp, "inject-retry-fail.mjs");
    fs.writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const target = ${JSON.stringify(realOut)};
const origRename = fs.renameSync;
let attempts = 0;
fs.renameSync = (src, dst) => {
  if (dst === target) {
    attempts += 1;
    if (attempts === 2) {
      const err = new Error(\`EACCES: permission denied, rename '\${src}' -> '\${dst}'\`);
      err.code = "EACCES";
      throw err;
    }
  }
  return origRename(src, dst);
};
syncBuiltinESMExports();
`,
    );

    const result = runStatechart({
      out,
      nodeArgs: [`--import=${pathToFileURL(preload).href}`],
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /EACCES/);
    assert.match(result.stderr, /Empty folder .* was restored\./);
    assert.equal(fs.statSync(out).isDirectory(), true);
    assert.deepEqual(fs.readdirSync(out), []);

    const preserved = extractPreservedPath(result.stderr);
    assert.equal(path.dirname(path.dirname(preserved)), fs.realpathSync(tmp));
    assertGoldenOutput(preserved);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
