/**
 * Host range contract for the @depie99/dsh-atl-trust engines.dsh field
 * (issue #149).
 *
 * The supported set is the exact list of hosts this repo has TESTED, recorded
 * in release/version.json as "hosts" (oldest first); "host" stays the primary
 * release host and must be a member. engines.dsh ships as the alternation of
 * the exact versions - deliberately not a window like ">=x <y": the host
 * evaluates the range with semver.satisfies(..., { includePrerelease: true }),
 * so any plain ceiling admits untested prereleases of the next line
 * ("0.3.0-rc.1" satisfies "<0.3.0"). The range therefore grows only when a
 * host has recorded evidence (the dsh/test suites plus the live clean install).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const RELEASE_FILE = path.join(here, "..", "..", "release", "version.json");

/** Parse release/version.json. */
export function readRelease(file = RELEASE_FILE) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** The tested host versions, oldest first. Falls back to [host] for older manifests. */
export function supportedHosts(release) {
  if (Array.isArray(release.hosts) && release.hosts.length) return release.hosts.map(String);
  if (typeof release.host === "string" && release.host) return [release.host];
  throw new Error("release manifest declares neither hosts nor host");
}

/** The engines.dsh range shipped in the package: exact alternation of the tested hosts. */
export function dshEnginesRange(release) {
  return supportedHosts(release).join(" || ");
}

/**
 * Does `range` admit `version`? Exact-alternation semantics: the range this
 * module produces is a list of exact versions, so admission is membership.
 * dsh/test/monotonic_guard_test.mjs cross-checks this against the host's own
 * semver evaluation (satisfies with includePrerelease: true).
 */
export function admitsHost(range, version) {
  return range.split("||").map((part) => part.trim()).includes(version);
}

/**
 * The smallest build strictly after `version`: bump the last numeric
 * prerelease identifier; a stable core's successor is the next patch's first
 * prerelease ("0.3.0" -> "0.3.1-0"). Build metadata is ignored. Test helper:
 * the range must refuse this version for every tested host, so a widened
 * window can never sneak back in.
 */
export function nextBuildAfter(version) {
  const base = version.split("+")[0];
  const dash = base.indexOf("-");
  const core = dash === -1 ? base : base.slice(0, dash);
  if (dash !== -1) {
    const ids = base.slice(dash + 1).split(".");
    const last = ids[ids.length - 1];
    if (/^\d+$/.test(last)) ids[ids.length - 1] = String(Number(last) + 1);
    else ids.push("1");
    return core + "-" + ids.join(".");
  }
  const parts = core.split(".").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    throw new Error("not a semantic version: " + JSON.stringify(version));
  }
  return parts[0] + "." + parts[1] + "." + (parts[2] + 1) + "-0";
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Fail fast on a manifest that would ship an empty or untestable range:
 * every hosts entry must be an exact semantic version, unique, and "host"
 * must be a member. Returns the validated hosts list.
 */
export function validateRelease(release) {
  const hosts = supportedHosts(release);
  const seen = new Set();
  for (const candidate of hosts) {
    if (!EXACT_VERSION.test(candidate)) {
      throw new Error("hosts entry is not an exact version: " + JSON.stringify(candidate));
    }
    if (seen.has(candidate)) throw new Error("hosts lists " + candidate + " twice");
    seen.add(candidate);
  }
  if (typeof release.host !== "string" || !seen.has(release.host)) {
    throw new Error("host must be a member of hosts: " + JSON.stringify(release.host));
  }
  return hosts;
}
