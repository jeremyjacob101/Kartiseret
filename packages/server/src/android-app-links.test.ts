import { describe, expect, it } from "vitest";
import { androidAppLinkStatements } from "./android-app-links.js";

describe("Android Digital Asset Links", () => {
  const digest = Array(32).fill("ab").join(":");
  it("publishes only an explicitly configured package and certificate", () => {
    expect(
      androidAppLinkStatements({
        ANDROID_APP_LINK_PACKAGE: "com.jj.kartiseret.staging",
        ANDROID_APP_LINK_SHA256: `${digest}, ${digest}`,
      }),
    ).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.jj.kartiseret.staging",
          sha256_cert_fingerprints: [digest.toUpperCase()],
        },
      },
    ]);
  });
  it("rejects missing or malformed deployment configuration", () => {
    expect(androidAppLinkStatements({})).toEqual([]);
    expect(
      androidAppLinkStatements({
        ANDROID_APP_LINK_PACKAGE: "com.jj.kartiseret",
        ANDROID_APP_LINK_SHA256: `${digest}, BAD`,
      }),
    ).toEqual([]);
  });
});
