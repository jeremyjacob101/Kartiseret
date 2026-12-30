import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { releaseAssets } from "./release-assets.mjs";

const old = "index-ABCDEFGH.js";
const css = "style-1234-_ab.css";
const next = "index-BCD_1234.js";
const digest = (text) => hash("sha256", text);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "asset-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const archive = join(dir, "archive");
  mkdirSync(archive);
  function pin(entries) {
    const json = JSON.stringify(entries);
    const path = join(archive, digest(json) + ".json");
    writeFileSync(path, json);
    return path;
  }
  const blob = join(archive, digest("old") + ".gz");
  writeFileSync(blob, gzipSync("old"));
  const manifest = pin({ [old]: digest("old") });
  function build(entry, contents, style = css) {
    const dist = mkdtempSync(join(dir, "build-"));
    const assets = join(dist, "assets");
    mkdirSync(assets);
    const html =
      '<script type="module" src="/assets/' +
      entry +
      '"></script><link href="/assets/' +
      style +
      '">';
    writeFileSync(join(dist, "index.html"), html);
    writeFileSync(join(assets, entry), contents);
    writeFileSync(join(assets, style), style);
    return {
      assets,
      html,
      dist,
      record: () => releaseAssets(dist, archive, "record"),
      restore: () => releaseAssets(dist, archive, "restore"),
    };
  }
  return { archive, pin, blob, manifest, build };
}

test("three releases and a rollback keep old entries, changed CSS and lazy imports", (t) => {
  const { archive, build } = fixture(t);
  const first = build(old, "old");
  first.record();
  const second = build(next, "new");
  const lazy = "List-aaa_1234.js";
  writeFileSync(join(second.assets, lazy), "lazy");
  assert.throws(second.restore, /Unrecorded/);
  assert.equal(second.record().archived, 4);
  const before = readdirSync(archive);
  second.record();
  assert.deepEqual(readdirSync(archive), before);
  const third = build("index-33333333.js", "last", "style-33333333.css");
  assert.equal(third.record().archived, 6);
  for (const app of [third, second, first]) {
    const result = app.restore();
    assert.equal(result.built + result.restored, 6);
    assert.equal(app.restore().restored, 0);
    assert.equal(readFileSync(join(app.dist, "index.html"), "utf8"), app.html);
    assert.equal(readFileSync(join(app.assets, old), "utf8"), "old");
    assert.equal(readFileSync(join(app.assets, next), "utf8"), "new");
    assert.equal(readFileSync(join(app.assets, lazy), "utf8"), "lazy");
    assert.equal(
      readFileSync(join(app.assets, "style-33333333.css"), "utf8"),
      "style-33333333.css",
    );
  }
});

test("same URL with different bytes never replaces either copy", (t) => {
  const { build } = fixture(t);
  const collision = build(old, "changed");
  assert.throws(collision.record, /collision/);
  assert.throws(collision.restore, /collision/);
  assert.equal(readFileSync(join(collision.assets, old), "utf8"), "changed");
  build(old, "old").record();
});

test("even a fresh copy cannot mask damaged or missing archived bytes", (t) => {
  const { build, blob } = fixture(t);
  const app = build(old, "old");
  app.record();
  writeFileSync(blob, gzipSync("different"));
  assert.throws(app.restore, /Corrupt retained/);
  assert.throws(app.record, /Corrupt retained/);
  rmSync(blob);
  assert.throws(app.restore, /ENOENT/);
});

test("missing or edited manifests stop the build", (t) => {
  const { build, manifest } = fixture(t);
  const app = build(next, "new");
  app.record();
  writeFileSync(manifest, "{}");
  assert.throws(app.restore, /Corrupt asset manifest/);
  rmSync(manifest);
  assert.throws(app.restore, /missing manifest/);
});

test("historical manifests cannot give one URL two meanings", (t) => {
  const { build, pin } = fixture(t);
  pin({ [old]: digest("conflict") });
  assert.throws(build(next, "new").record, /Conflicting manifests/);
});

test("only hashed public assets may be restored or recorded", (t) => {
  for (const name of [
    "../evil-ABCDEFGH.js",
    "index.html",
    "private-12345678.md",
    "index.js",
    "file-ABCDEFGH.js.map",
    ".env",
  ]) {
    const { build, pin } = fixture(t);
    const app = build(next, "new");
    pin({ [name]: digest("old") });
    assert.throws(app.restore, /Invalid manifest entry/);
    assert.equal(existsSync(join(app.dist, "evil-ABCDEFGH.js")), false);
  }
  const { build } = fixture(t);
  const app = build(next, "new");
  writeFileSync(join(app.assets, next + ".map"), "source");
  assert.throws(app.record, /Unexpected build asset/);
});

test("reject symlinks and incomplete entry graphs", (t) => {
  const { build, blob } = fixture(t);
  const app = build(next, "new");
  rmSync(join(app.assets, next));
  assert.throws(app.record, /Missing browser entry/);
  symlinkSync(blob, join(app.assets, next));
  assert.throws(app.record, /Invalid release file/);
});

test("the annual license update preserves the previous public license URL", (t) => {
  const { build } = fixture(t);
  const earlier = build(old, "old");
  writeFileSync(join(earlier.assets, "LICENSE-ABCDEFGH.md"), "earlier");
  earlier.record();
  const later = build(next, "new");
  writeFileSync(join(later.assets, "LICENSE-12345678.md"), "later");
  later.record();
  later.restore();
  earlier.restore();
  assert.equal(
    readFileSync(join(later.assets, "LICENSE-ABCDEFGH.md"), "utf8"),
    "earlier",
  );
  assert.equal(
    readFileSync(join(earlier.assets, "LICENSE-12345678.md"), "utf8"),
    "later",
  );
});

test("the deployment and CI retain both initial release manifests", () => {
  for (const sha of [
    "322d851f2e57dae4cc6940f96bdabbb54d4c7f3edce3c6f4091100b2d70930ac",
    "6396191573cd7ae45d83d2b42415080a2d660696084419cf4fd83cd1c49fd74c",
  ]) {
    assert.equal(
      digest(readFileSync(join("release-assets", sha + ".json"))),
      sha,
    );
  }
  const config = JSON.parse(readFileSync("vercel.json"));
  const { scripts } = JSON.parse(readFileSync("package.json"));
  assert.equal(config.buildCommand, "npm run build");
  assert.match(scripts.build, /web:build && npm run assets:restore/);
  assert.match(scripts["verify:code"], /npm run assets:restore/);
});
