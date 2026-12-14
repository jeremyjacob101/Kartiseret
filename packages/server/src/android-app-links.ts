const fingerprintPattern = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function androidAppLinkStatements(env: NodeJS.ProcessEnv = process.env) {
  const packageName = env.ANDROID_APP_LINK_PACKAGE?.trim();
  if (
    packageName !== "com.jj.kartiseret" &&
    packageName !== "com.jj.kartiseret.staging"
  )
    return [];
  const fingerprints = (env.ANDROID_APP_LINK_SHA256 ?? "")
    .split(",")
    .map((item) => item.trim().toUpperCase());
  if (
    !fingerprints.length ||
    fingerprints.some((value) => !fingerprintPattern.test(value))
  )
    return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: [...new Set(fingerprints)],
      },
    },
  ];
}
