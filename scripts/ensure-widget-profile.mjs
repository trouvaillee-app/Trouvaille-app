import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ASC_BASE = "https://api.appstoreconnect.apple.com/v1";
const WIDGET_BUNDLE_ID = "com.syntheticae.trouvaille.widget";
const WIDGET_PROFILE_DEFAULT_NAME = "Trouvaille Widget App Store";

function base64Url(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function createAscJwt() {
  const raw = process.env.APPSTORE_API_KEY_BASE64 || "";
  const keyId = process.env.APPSTORE_API_KEY_ID || "";
  const issuerId = process.env.APPSTORE_API_ISSUER_ID || "";
  if (!raw || !keyId || !issuerId) {
    throw new Error("Missing APPSTORE_API_KEY_* secrets to auto-provision widget profile.");
  }
  const pem = raw.includes("BEGIN PRIVATE KEY") ? raw.trim() : Buffer.from(raw, "base64").toString("utf8").trim();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64Url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }))}.${base64Url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" }))}`;
  const sign = crypto.createSign("SHA256");
  sign.update(unsigned);
  sign.end();
  const sig = sign.sign({ key: pem, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${base64Url(sig)}`;
}

async function asc(endpoint, { method = "GET", body } = {}) {
  const res = await fetch(`${ASC_BASE}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${createAscJwt()}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(`ASC ${method} ${endpoint} failed (${res.status}): ${JSON.stringify(data.errors ?? data)}`);
  }
  return data;
}

function installProfileBuffer(buf) {
  const profilesDir = path.join(os.homedir(), "Library", "Developer", "Xcode", "UserData", "Provisioning Profiles");
  fs.mkdirSync(profilesDir, { recursive: true });
  const tmpRaw = path.join(os.tmpdir(), `widget-${Date.now()}.mobileprovision`);
  const tmpPlist = path.join(os.tmpdir(), `widget-${Date.now()}.plist`);
  fs.writeFileSync(tmpRaw, buf);
  try {
    const plistXml = execFileSync("security", ["cms", "-D", "-i", tmpRaw], { encoding: "utf8" });
    fs.writeFileSync(tmpPlist, plistXml);
    const uuid = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :UUID", tmpPlist], { encoding: "utf8" }).trim();
    const name = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :Name", tmpPlist], { encoding: "utf8" }).trim();
    const team = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :TeamIdentifier:0", tmpPlist], { encoding: "utf8" }).trim();
    const appId = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :Entitlements:application-identifier", tmpPlist], { encoding: "utf8" }).trim();
    if (appId !== `${team}.${WIDGET_BUNDLE_ID}`) {
      throw new Error(`Widget profile app-id mismatch: expected ${team}.${WIDGET_BUNDLE_ID}, got ${appId}`);
    }
    fs.copyFileSync(tmpRaw, path.join(profilesDir, `${uuid}.mobileprovision`));
    if (process.env.GITHUB_ENV) {
      fs.appendFileSync(process.env.GITHUB_ENV, `WIDGET_PROFILE_NAME=${name}\nWIDGET_PROFILE_UUID=${uuid}\n`);
    }
    console.log(`Installed widget provisioning profile "${name}" (${uuid})`);
  } finally {
    fs.rmSync(tmpRaw, { force: true });
    fs.rmSync(tmpPlist, { force: true });
  }
}

async function main() {
  const manualB64 = (process.env.APPLE_WIDGET_PROVISION_PROFILE_BASE64 || "").trim();
  if (manualB64) {
    installProfileBuffer(Buffer.from(manualB64, "base64"));
    return;
  }

  // 1. Ensure Bundle ID com.syntheticae.trouvaille.widget exists
  const existingBundles = await asc(`/bundleIds?filter[identifier]=${encodeURIComponent(WIDGET_BUNDLE_ID)}&limit=10`);
  let bundle = existingBundles.data?.find((b) => b.attributes?.identifier === WIDGET_BUNDLE_ID);
  if (!bundle) {
    const created = await asc("/bundleIds", {
      method: "POST",
      body: {
        data: {
          type: "bundleIds",
          attributes: { identifier: WIDGET_BUNDLE_ID, name: "Trouvaille Widget", platform: "IOS" },
        },
      },
    });
    bundle = created.data;
    console.log(`Registered Bundle ID ${WIDGET_BUNDLE_ID} (${bundle.id})`);
  }

  // 2. Match the exact Distribution certificate used by the main App profile
  let certIds = [];
  const mainProfileName = (process.env.PROFILE_NAME || "").trim();
  if (mainProfileName) {
    const mainProfiles = await asc(
      `/profiles?filter[name]=${encodeURIComponent(mainProfileName)}&include=certificates&limit=5`,
    );
    const main = mainProfiles.data?.find((p) => p.attributes?.name === mainProfileName) ?? mainProfiles.data?.[0];
    certIds = main?.relationships?.certificates?.data?.map((c) => c.id) ?? [];
  }
  if (certIds.length === 0) {
    const certs = await asc("/certificates?filter[certificateType]=DISTRIBUTION,IOS_DISTRIBUTION&limit=10");
    certIds = (certs.data ?? []).map((c) => c.id).slice(0, 1);
  }
  if (certIds.length === 0) {
    throw new Error("No Apple Distribution certificate found in App Store Connect. Set APPLE_WIDGET_PROVISION_PROFILE_BASE64 or check ASC API key permissions.");
  }

  // 3. Reuse active IOS_APP_STORE profile for this bundle + certificate, or create one
  const profiles = await asc(
    "/profiles?filter[profileType]=IOS_APP_STORE&filter[profileState]=ACTIVE&include=bundleId,certificates&limit=100",
  );
  let chosen = (profiles.data ?? []).find((p) => {
    const pBundleId = p.relationships?.bundleId?.data?.id;
    const pCerts = p.relationships?.certificates?.data?.map((c) => c.id) ?? [];
    return pBundleId === bundle.id && certIds.some((id) => pCerts.includes(id));
  });

  if (!chosen) {
    const createdProfile = await asc("/profiles", {
      method: "POST",
      body: {
        data: {
          type: "profiles",
          attributes: {
            name: `${WIDGET_PROFILE_DEFAULT_NAME} ${new Date().toISOString().slice(0, 10)}`,
            profileType: "IOS_APP_STORE",
          },
          relationships: {
            bundleId: { data: { type: "bundleIds", id: bundle.id } },
            certificates: { data: certIds.map((id) => ({ type: "certificates", id })) },
          },
        },
      },
    });
    chosen = createdProfile.data;
    console.log(`Created widget App Store profile "${chosen.attributes?.name}"`);
  }

  const contentB64 = chosen?.attributes?.profileContent;
  if (!contentB64) throw new Error("Widget profile response missing profileContent.");
  installProfileBuffer(Buffer.from(contentB64, "base64"));
}

main().catch((err) => {
  console.error("[ensure-widget-profile] FAILED:", err.message);
  console.error("Tip: Grant Admin/App Manager permission to APPSTORE_API_KEY or set GitHub secret APPLE_WIDGET_PROVISION_PROFILE_BASE64.");
  process.exit(1);
});
