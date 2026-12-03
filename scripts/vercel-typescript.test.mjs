import { execFileSync } from "node:child_process";
import { accessSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

test("Vercel's temporary TypeScript project can emit the API entry point", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "kartiseret-vercel-ts-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));

  const configPath = join(directory, "tsconfig.json");
  writeFileSync(
    configPath,
    JSON.stringify({
      extends: join(rootDir, "tsconfig.json"),
      compilerOptions: {
        noCheck: true,
        outDir: join(directory, "out"),
        rootDir,
        rewriteRelativeImportExtensions: true,
      },
      files: [join(rootDir, "api", "dispatch.ts")],
      include: [],
      exclude: [],
    }),
  );

  execFileSync(
    process.execPath,
    [
      join(rootDir, "node_modules", "typescript", "bin", "tsc"),
      "-p",
      configPath,
    ],
    { stdio: "inherit" },
  );
  accessSync(join(directory, "out", "api", "dispatch.js"));
});
