import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { finalizeChangelog } from "./lib/changelog.mjs";
import { release } from "./release.mjs";

// Real release files in a temporary directory, with no Git repository,
// network access, package publication or deployment.
function fixture(t, { lock = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "hepr-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repositoryUrl = "https://github.com/example/project";
  const read = name => readFileSync(join(root, name), "utf8");
  const write = (name, value) => writeFileSync(join(root, name), value);
  const json = (name, value) => write(name, JSON.stringify(value, null, 2) + "\n");
  const files = ["package.json", "CHANGELOG.md"];
  json("package.json", { version: "1.2.3", repository: { url: repositoryUrl + ".git" } });
  if (lock) {
    files.push("package-lock.json");
    json("package-lock.json", { version: "1.2.3", packages: { "": { version: "1.2.3" } } });
  }
  write("CHANGELOG.md", `# Changelog

## [Unreleased]

### Fixed

- Fix rendering.

## [1.2.3] - 2026-01-01

### Added

- Add a viewer.

[Unreleased]: ${repositoryUrl}/compare/v1.2.3...HEAD
[1.2.3]: ${repositoryUrl}/releases/tag/v1.2.3
`);
  const snapshot = () => files.map(read);
  const original = snapshot();
  const backup = "hepr-pending-release.json";
  const state = { head: "original", tag: "", staged: [], pushes: 0, bumps: 0, dirty: "", fail: "",
    committed: ["package.json", "CHANGELOG.md"] };
  function checkpoint(step) {
    if (state.fail === step) throw new Error(`failed ${step}`);
  }
  function git(command, ...args) {
    switch (command) {
      case "symbolic-ref": return "refs/heads/main";
      case "rev-parse": return args[0] === "--git-path" ? backup : args[0] === "HEAD^" ? "original" : state.head;
      case "status": return state.dirty;
      case "diff":
        if (args[0] === "--cached") return state.staged.join("\n");
        return args.includes("HEAD^") ? state.committed.join("\n") : "";
      case "restore":
        assert.deepEqual(args, ["--staged", "--", ...state.staged]);
        state.staged = [];
        return;
      case "tag":
        if (args[0] === "--list" || args[0] === "--points-at") return state.tag;
        assert.deepEqual(args, ["-am", "1.2.4", "v1.2.4"]);
        assert.equal(state.head, "release");
        assert(!state.tag);
        state.tag = args[2];
        return;
      case "push":
        assert.deepEqual(args, ["--follow-tags"]);
        assert.equal(state.tag, "v1.2.4");
        state.pushes++; checkpoint("push");
        return;
      default: assert.fail(`unexpected git command ${command}`);
    }
  }
  function npm(...args) {
    if (args[0] === "config") return "false";
    assert.deepEqual(args, ["version", "patch"]);
    assert.deepEqual(snapshot(), original, "npm starts at the last released version");
    state.bumps++;
    checkpoint("preversion");
    for (const name of files.filter(name => name.endsWith(".json"))) {
      const source = JSON.parse(read(name));
      source.version = "1.2.4";
      if (source.packages) source.packages[""].version = source.version;
      json(name, source);
    }
    if (state.fail === "edit") write("CHANGELOG.md", read("CHANGELOG.md").replace("Fix rendering.", "User edit."));
    checkpoint("edit");
    checkpoint("build");
    write("CHANGELOG.md", finalizeChangelog(read("CHANGELOG.md"), { version: "1.2.4", repositoryUrl, date: "2026-02-01" }));
    state.staged = ["CHANGELOG.md"];
    checkpoint("version");
    state.staged.push("package.json");
    checkpoint("commit");
    state.head = "release";
    state.staged = [];
    checkpoint("tag");
    state.tag = "v1.2.4";
  }
  const run = () => release({ root, git, npm, log() {} });
  return { run, state, original, snapshot, read, root, backup,
    simulateExit() { json(backup, { ...JSON.parse(read(backup)), pid: 2147483647 }); } };
}

for (const step of ["preversion", "build", "version", "commit"]) {
  test(`failed ${step} restores the original files and permits an immediate retry`, t => {
    const f = fixture(t, { lock: step !== "version" });
    f.state.fail = step;
    assert.throws(f.run, new RegExp(`failed ${step}`));
    assert.deepEqual(f.snapshot(), f.original);
    assert.deepEqual(f.state.staged, []);
    assert.equal(existsSync(join(f.root, f.backup)), false);
    assert.equal(f.state.pushes, 0);
    f.state.fail = "";
    f.run();
    assert.equal(f.state.pushes, 1);
    assert.equal(f.state.tag, "v1.2.4");
    assert.equal(existsSync(join(f.root, "package-lock.json")), step !== "version");
  });
}

test("retry after a commit, failed push or failed deploy keeps the same release", t => {
  const f = fixture(t);
  f.state.fail = "tag";
  assert.throws(f.run, /failed tag/);
  const committed = f.snapshot();
  f.simulateExit();
  f.state.fail = "push";
  assert.throws(f.run, /failed push/);
  f.state.fail = "";
  f.run();
  f.run(); // release-and-deploy called again after a deploy failure
  assert.equal(f.state.bumps, 1);
  assert.equal(f.state.pushes, 3);
  assert.deepEqual(f.snapshot(), committed);
});

test("after a hard interruption the next run recovers the saved versions before starting npm", t => {
  const f = fixture(t);
  const files = Object.fromEntries(["package.json", "CHANGELOG.md", "package-lock.json"].map(name => [name, f.read(name)]));
  writeFileSync(join(f.root, f.backup), JSON.stringify({ head: "original", branch: "refs/heads/main", files }));
  f.simulateExit();
  for (const name of ["package.json", "package-lock.json"]) {
    writeFileSync(join(f.root, name), files[name].replaceAll("1.2.3", "1.2.4"));
  }
  f.run();
  assert.equal(f.state.bumps, 1);
  assert.equal(f.state.tag, "v1.2.4");
});

test("a different commit after an interruption cannot be tagged as a release", t => {
  const f = fixture(t);
  f.state.fail = "tag";
  assert.throws(f.run, /failed tag/);
  f.simulateExit();
  f.state.committed.push("other-work.txt");
  assert.throws(f.run, /checkout has moved/);
  assert.equal(f.state.tag, "");
  assert.equal(f.state.pushes, 0);
});

test("refuse a dirty tree, tag collision or concurrent edits without overwriting user work", t => {
  const f = fixture(t);
  f.state.dirty = "M package.json";
  assert.throws(f.run, /tracked changes/);
  f.state.dirty = "";
  f.state.tag = "v1.2.4";
  assert.throws(f.run, /already exists/);
  assert.equal(f.state.bumps, 0);
  f.state.tag = "";
  f.state.fail = "edit";
  assert.throws(f.run, /Unexpected edits/);
  assert.match(f.read("CHANGELOG.md"), /User edit/);
  assert.throws(f.run, /still running/);
  assert.equal(f.state.pushes, 0);
});
