// engines.dsh range contract (issues #149 and #158): the shipped ranges are
// the exact alternations of the host lists recorded in release/version.json —
// "hosts" for the web plugin and trust bundle, "tuiHosts" for the root
// dsh-TUI bundle — with no window operators, and the membership matcher
// agrees with plain semver intuition. The cross-check against the HOST'S OWN
// semver evaluation lives in dsh/test/monotonic_guard_test.mjs (it needs
// DSH_HOST_DIR).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { admitsHost, dshEnginesRange, nextBuildAfter, readRelease, supportedTuiHosts, supportedHosts, tuiEnginesRange, validateRelease } from "../packaging/host-range.mjs";

const release = readRelease();

test("the root package.json engines.dsh is the TUI-tested alternation (issue #158)", () => {
  // The root @depie99/atl package is a dsh-TUI bundle with its own evidence
  // list ("tuiHosts"): package.json is static, so it must be updated in
  // lockstep with release/version.json; a stale window here admits untested
  // prereleases exactly as the bundle window did.
  const root = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(root.engines?.dsh, tuiEnginesRange(release), "root engines.dsh must equal the TUI-tested-hosts alternation; update it together with release/version.json");
});

test("tuiHosts satisfies the same exact-version contract as hosts (issue #158)", () => {
  const tui = supportedTuiHosts(release);
  assert.ok(tui.length >= 1, "tuiHosts must have at least one entry");
  assert.equal(new Set(tui).size, tui.length, "tuiHosts entries are unique");
  const tuiRange = tuiEnginesRange(release);
  assert.ok(!/[<>^~*]/.test(tuiRange), "the TUI range admits only exact tested hosts");
  for (const candidate of tui) assert.ok(admitsHost(tuiRange, candidate), "TUI range admits " + candidate);
});

test("release/version.json declares a non-empty, unique hosts list including host", () => {
  const hosts = validateRelease(release);
  assert.ok(hosts.length >= 1, "hosts must have at least one entry");
  assert.equal(new Set(hosts).size, hosts.length, "hosts entries are unique");
  assert.ok(hosts.includes(release.host), "host must be a member of hosts");
});

test("engines.dsh is the exact alternation of the tested hosts and carries no window operators", () => {
  const range = dshEnginesRange(release);
  assert.equal(range, supportedHosts(release).join(" || "));
  assert.ok(!/[<>^~*]/.test(range), "the range must admit only exact tested hosts; window operators would leak untested prereleases");
  for (const candidate of supportedHosts(release)) assert.ok(admitsHost(range, candidate), "range admits " + candidate);
});

test("membership refuses neighbours that a window would admit", () => {
  const range = dshEnginesRange(release);
  for (const candidate of supportedHosts(release)) {
    assert.equal(admitsHost(range, nextBuildAfter(candidate)), supportedHosts(release).includes(nextBuildAfter(candidate)), "range follows tested membership for the next build after " + candidate);
    assert.equal(admitsHost(range, candidate + "+next"), false, "range refuses an unknown build-metadata variant of " + candidate);
  }
});

test("nextBuildAfter steps to the smallest strictly-greater build", () => {
  assert.equal(nextBuildAfter("0.2.3-alpha.4"), "0.2.3-alpha.5");
  assert.equal(nextBuildAfter("0.3.0-rc.1"), "0.3.0-rc.2");
  assert.equal(nextBuildAfter("0.3.0-beta"), "0.3.0-beta.1");
  assert.equal(nextBuildAfter("0.3.0"), "0.3.1-0");
  assert.equal(nextBuildAfter("1.2.3+build.5"), "1.2.4-0");
});
