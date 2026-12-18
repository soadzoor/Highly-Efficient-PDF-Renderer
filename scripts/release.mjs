import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { finalizeChangelog, parseChangelog, validateChangelog } from "./lib/changelog.mjs";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const releaseFiles = ["package.json", "package-lock.json", "CHANGELOG.md"];

function readOptional(path) {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}

function releaseInfo(files, requireReleased = false) {
  const { version, repository } = JSON.parse(files["package.json"]);
  const repositoryUrl = (repository.url ?? repository).replace(/^git\+/, "").replace(/\.git$/, "");
  const options = { packageVersion: version, repositoryUrl, requireReleased };
  const notes = validateChangelog(files["CHANGELOG.md"], options);
  return { version, repositoryUrl, pending: Boolean(notes.sections[0].body) };
}

function nextPatch(version) {
  const core = version.split("+")[0];
  if (core.includes("-")) return core.split("-")[0];
  return core.replace(/\d+$/, patch => String(Number(patch) + 1));
}

// Only undo the edits npm version and the changelog hook actually make.
// In particular, keep any unrelated edits made while the build was running.
function generatedChange(name, before, after, version, repositoryUrl) {
  if (before === null || after === null) return false;
  if (name === "CHANGELOG.md") {
    const date = parseChangelog(after).sections[1]?.date;
    return date && after === finalizeChangelog(before, { version, repositoryUrl, date });
  }
  const expected = JSON.parse(before);
  expected.version = version;
  if (name === "package-lock.json" && expected.packages?.[""]) expected.packages[""].version = version;
  return isDeepStrictEqual(JSON.parse(after), expected);
}

function running(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}

// Keep npm's preversion/version hooks, commit and annotated tag. The local
// snapshot also survives a terminal being closed in the middle of a build.
export function release({ root, git, npm, log = console.log }) {
  const snapshot = () => Object.fromEntries(releaseFiles.map(name => [name, readOptional(resolve(root, name))]));
  const head = () => git("rev-parse", "HEAD");
  const branch = git("symbolic-ref", "HEAD");
  const backup = resolve(root, git("rev-parse", "--git-path", "hepr-pending-release.json"));
  const assertClean = () => {
    if (git("status", "--porcelain", "--untracked-files=no")) {
      throw new Error("Commit or set aside tracked changes before releasing.");
    }
  };
  const tagged = tag => git("tag", "--points-at", "HEAD", "--list", tag) === tag;

  function rollback(start) {
    if (head() !== start.head || git("symbolic-ref", "HEAD") !== start.branch) {
      throw new Error("The checkout changed during release. Kept the release commit and files intact.");
    }
    const { version, repositoryUrl } = releaseInfo(start.files);
    const current = snapshot();
    const changed = releaseFiles.filter(name => current[name] !== start.files[name]);
    const staged = git("diff", "--cached", "--name-only", "--", ...releaseFiles).split("\n").filter(Boolean);
    for (const name of changed) {
      if (!generatedChange(name, start.files[name], current[name], nextPatch(version), repositoryUrl)) {
        throw new Error(`Unexpected edits to ${name}. Review the files and the backup at ${backup} before retrying.`);
      }
    }
    if (staged.some(name => !changed.includes(name)) ||
        (staged.length && git("diff", "--name-only", "--", ...staged))) {
      throw new Error(`Release files also have independent staged edits. Review the backup at ${backup}.`);
    }
    if (staged.length) git("restore", "--staged", "--", ...staged);
    for (const name of changed) writeFileSync(resolve(root, name), start.files[name]);
    unlinkSync(backup);
    if (changed.length) log(`Restored ${changed.join(", ")} to the state before the release.`);
  }

  let start = JSON.parse(readOptional(backup) ?? "null");
  if (start) {
    if (running(start.pid)) throw new Error("Another release is still running.");
    if (start.head === head()) {
      rollback(start);
      start = null;
    }
  }

  assertClean();
  const files = start?.files ?? snapshot();
  const { version, pending } = releaseInfo(files);
  const tag = `v${pending ? nextPatch(version) : version}`;
  if (!start && pending) {
    if (git("tag", "--list", tag)) throw new Error(`Release tag ${tag} already exists.`);
    start = { head: head(), branch, files, pid: process.pid };
    writeFileSync(backup, JSON.stringify(start), { flag: "wx", mode: 0o600 });
    try {
      npm("version", "patch");
      if (head() === start.head || !tagged(tag)) throw new Error(`npm did not create the expected release tag ${tag}.`);
    } catch (error) {
      if (head() === start.head) rollback(start);
      throw error;
    }
  }

  assertClean();
  const current = snapshot();
  const result = releaseInfo(current, true);
  if (start) {
    // npm may have committed successfully but failed to create the tag.
    // Only tag or push the exact release we prepared in this checkout.
    const changed = git("diff", "--name-only", "HEAD^", "HEAD").split("\n");
    if (start.branch !== branch || git("symbolic-ref", "HEAD") !== branch || git("rev-parse", "HEAD^") !== start.head ||
        result.version !== nextPatch(version) || changed.some(name => !releaseFiles.includes(name)) ||
        !["package.json", "CHANGELOG.md"].every(name =>
          generatedChange(name, files[name], current[name], result.version, result.repositoryUrl))) {
      throw new Error(`The checkout has moved since the release started. Review ${backup} before retrying.`);
    }
    if (!tagged(tag)) {
      if (git("tag", "--list", tag)) throw new Error(`Release tag ${tag} points to a different commit.`);
      const sign = npm("config", "get", "sign-git-tag") === "true";
      git("tag", sign ? "-sm" : "-am", result.version, tag);
    }
    unlinkSync(backup);
  }

  // A push or deployment can fail after publication has already started.
  // Retrying the same tagged commit must never allocate another version.
  if (`v${result.version}` !== tag || !tagged(tag) || git("symbolic-ref", "HEAD") !== branch) {
    throw new Error(`Expected a completed release at ${tag} or pending Unreleased notes.`);
  }
  log(`Pushing release ${tag}.`);
  git("push", "--follow-tags");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  function run(command, args, inherit) {
    return execFileSync(command, args, {
      cwd: repoRoot, encoding: "utf8", stdio: inherit ? "inherit" : ["inherit", "pipe", "inherit"]
    })?.trim();
  }
  try {
    release({
      root: repoRoot,
      git: (...args) => run("git", args, args[0] === "push"),
      npm: (...args) => process.env.npm_execpath
        ? run(process.execPath, [process.env.npm_execpath, ...args], args[0] === "version")
        : run("npm", args, args[0] === "version")
    });
  } catch (error) {
    console.error(`Release failed: ${error.message}`);
    process.exitCode = 1;
  }
}
