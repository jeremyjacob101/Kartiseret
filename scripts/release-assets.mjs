import { hash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const publicAsset = /^(?:[\w-]+-[\w-]{8}\.(js|css)|LICENSE-[\w-]{8}\.md)$/;
const digest = (bytes) => hash("sha256", bytes);
const maxBytes = 16 * 1024 * 1024;

function readFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || !stat.size || stat.size > maxBytes) {
    throw new Error("Invalid release file " + path);
  }
  return readFileSync(path);
}

function list(path) {
  if (!lstatSync(path).isDirectory())
    throw new Error("Invalid directory " + path);
  return readdirSync(path).sort();
}

// Each build has its own immutable manifest. Equal content across builds is
// stored only once. A damaged historical generation must fail even on rollback.
function inventory(archive) {
  const files = list(archive);
  const pinned = new Map();
  const blobs = new Set();
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    const bytes = readFile(join(archive, file));
    if (file !== digest(bytes) + ".json")
      throw new Error("Corrupt asset manifest " + file);
    for (const [name, sha] of Object.entries(JSON.parse(bytes))) {
      if (
        !publicAsset.test(name) ||
        typeof sha !== "string" ||
        !/^[a-f0-9]{64}$/.test(sha)
      ) {
        throw new Error("Invalid manifest entry " + name);
      }
      if (pinned.has(name) && pinned.get(name) !== sha)
        throw new Error("Conflicting manifests for " + name);
      pinned.set(name, sha);
      blobs.add(sha + ".gz");
    }
  }
  if (!pinned.size) throw new Error("Empty asset archive");
  if (files.some((file) => !file.endsWith(".json") && !blobs.has(file))) {
    throw new Error("Unexpected archive file or missing manifest");
  }
  return { files, pinned, blobs };
}

// Vite empties dist before each build. Never snapshot HTML, maps or server code.
function browserBuild(dist) {
  const assets = join(dist, "assets");
  const fresh = new Map();
  for (const name of list(assets)) {
    if (!publicAsset.test(name))
      throw new Error("Unexpected build asset " + name);
    fresh.set(name, digest(readFile(join(assets, name))));
  }
  const html = readFile(join(dist, "index.html")).toString();
  const links = [...html.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)].map(
    (match) => match[1],
  );
  if (
    !links.some((name) => name.endsWith(".js")) ||
    links.some((name) => !fresh.has(name))
  ) {
    throw new Error("Missing browser entry or preload");
  }
  return fresh;
}

export function releaseAssets(dist, archive, mode) {
  if (mode !== "restore" && mode !== "record")
    throw new Error("Expected restore or record");
  const { files, pinned, blobs } = inventory(archive);
  const fresh = browserBuild(dist);
  const assets = join(dist, "assets");
  for (const [name, sha] of fresh) {
    if (pinned.has(name) && pinned.get(name) !== sha)
      throw new Error("Immutable URL collision for " + name);
    if (!pinned.has(name) && mode === "restore") {
      throw new Error(
        "Unrecorded " +
          name +
          ". Run npm run assets:record and commit release-assets/",
      );
    }
  }

  let restored = 0;
  for (const [name, sha] of pinned) {
    const data = gunzipSync(readFile(join(archive, sha + ".gz")), {
      maxOutputLength: maxBytes,
    });
    if (digest(data) !== sha) throw new Error("Corrupt retained asset " + name);
    if (mode === "restore" && !fresh.has(name)) {
      writeFileSync(join(assets, name), data, { flag: "wx" });
      restored++;
    }
  }

  if (mode === "record") {
    for (const [name, sha] of fresh) {
      if (blobs.has(sha + ".gz")) continue;
      const data = readFile(join(assets, name));
      writeFileSync(join(archive, sha + ".gz"), gzipSync(data, { level: 9 }), {
        flag: "wx",
      });
      blobs.add(sha + ".gz");
    }
    const manifest = JSON.stringify(Object.fromEntries(fresh), null, 2) + "\n";
    const file = digest(manifest) + ".json";
    if (!files.includes(file))
      writeFileSync(join(archive, file), manifest, { flag: "wx" });
  }
  return { built: fresh.size, restored, archived: blobs.size };
}

if (import.meta.main) {
  console.log(
    "Release assets",
    releaseAssets(
      "Codebase - Kartiseret Web/dist",
      "release-assets",
      process.argv[2],
    ),
  );
}
