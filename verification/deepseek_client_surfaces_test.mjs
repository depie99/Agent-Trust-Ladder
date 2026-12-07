// The DSH client half must stay silent until the owner enables a surface.
// This mounts the real client module against a fake host context and checks
// which slot registrations happen for each saved settings shape.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(repo, "plugins/deepseek-client.mjs"), "utf8")
  // The module only needs React at render time, which this test never reaches.
  .replace(/^import React.*$/m, "const React = { createElement: () => null, useEffect() {}, useRef() {}, useState: value => [value, () => {}] };")
  // The trust client is a sibling module with its own React import; stub it so
  // this test stays focused on the surface gates.
  .replace(/^import \{ apply as applyTrustClient \}.*$/m, "const applyTrustClient = () => {};");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "atl-client-surfaces-"));
let sequence = 0;
async function load() {
  const file = path.join(scratch, `client-${sequence += 1}.mjs`);
  fs.writeFileSync(file, source);
  return import(pathToFileURL(file).href);
}

globalThis.document = { baseURI: "http://host/" };

function fakeCtx() {
  const injected = [];
  let rightTabs = 0;
  const ctx = {
    effect: (fn) => { const dispose = fn(); return typeof dispose === "function" ? dispose : () => {}; },
    layout: {},
    sidebarRightTabs: { register: () => { rightTabs += 1; return () => {}; } },
    slots: {
      inject: (name, callback) => { injected.push(name); callback(); return () => {}; },
      register: () => () => {},
    },
  };
  return { ctx, injected, rightTabs: () => rightTabs };
}

async function mount(settingsProvider) {
  const result = await settingsProvider();
  globalThis.XMLHttpRequest = class {
    open() {}
    send() {
      if (!result.ok) throw new Error("offline");
      this.status = 200;
      this.responseText = JSON.stringify(result.body);
    }
  };
  const harness = fakeCtx();
  const module = await load();
  module.apply(harness.ctx);
  return harness;
}

const respond = body => async () => ({ ok: true, body });
const offline = async () => ({ ok: false });

try {
  const off = await mount(respond({ surfaces: { controlPlane: false, tasksTab: false, sendToAtl: false, approvalCard: false } }));
  assert.deepEqual(off.injected, ["plugins.bundle.config"], "only the settings form registers when every surface is off");
  assert.equal(off.rightTabs(), 0, "no right-sidebar tab when the tasks tab is off");

  const failed = await mount(offline);
  assert.deepEqual(failed.injected, ["plugins.bundle.config"], "a failed settings read keeps ATL silent instead of guessing");

  const panel = await mount(respond({ surfaces: { controlPlane: true } }));
  assert.deepEqual(panel.injected.sort(), ["main", "plugins.bundle.config", "sidebar.panellist"], "the Control Plane registers only when enabled");

  const tasks = await mount(respond({ surfaces: { tasksTab: true } }));
  assert.equal(tasks.rightTabs(), 1, "the task tab registers only when enabled");
  assert.ok(tasks.injected.includes("sidebar.right.pane.tab"));

  const capture = await mount(respond({ surfaces: { sendToAtl: true } }));
  assert.ok(capture.injected.includes("conversation.chat.assistant-actions"), "Send to ATL registers only when enabled");
  assert.ok(!capture.injected.includes("main"), "enabling one surface does not enable the Control Plane");

  console.log("PASS: client surfaces are off by default and register only when the owner enables them");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
