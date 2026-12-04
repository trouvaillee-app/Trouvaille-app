import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PBX_PATH = path.join(ROOT, "ios", "App", "App.xcodeproj", "project.pbxproj");
const PKG_PATH = path.join(ROOT, "package.json");

const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
const profileName = process.env.PROFILE_NAME || "";
const widgetProfileName = process.env.WIDGET_PROFILE_NAME || "";
const teamId = process.env.APPLE_TEAM_ID || "";
const buildNumber = process.env.BUILD_NUMBER || "";
const marketingVersion = process.env.MARKETING_VERSION || pkg.version || "1.0.0";

if (!profileName) throw new Error("Missing PROFILE_NAME");
if (!teamId) throw new Error("Missing APPLE_TEAM_ID");
if (!/^\d+$/.test(buildNumber)) throw new Error(`Invalid BUILD_NUMBER: "${buildNumber}"`);

let pbx = fs.readFileSync(PBX_PATH, "utf8");

function setSetting(block, key, formattedValue) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const existing = new RegExp(`(\\n\\t\\t\\t\\t${escapedKey} = )[^;]+;`);
  if (existing.test(block)) {
    return block.replace(existing, `$1${formattedValue};`);
  }
  return block.replace(
    /(\n\t\t\t\};)/,
    `\n\t\t\t\t${key} = ${formattedValue};$1`,
  );
}

function configureTarget(targetName, { targetProfile, entitlements, required }) {
  const escaped = targetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const targetMatch = pbx.match(
    new RegExp(`\\/\\* ${escaped} \\*\\/ = \\{\\s*isa = PBXNativeTarget;\\s*buildConfigurationList = ([A-F0-9]+)\\s*\\/\\*[^*]*\\*\\/;`),
  );
  if (!targetMatch) {
    if (required) throw new Error(`Could not locate PBXNativeTarget ${targetName} in project.pbxproj`);
    return false;
  }
  const configListId = targetMatch[1];
  const listMatch = pbx.match(
    new RegExp(`${configListId} \\/\\*[^*]*\\*\\/ = \\{[\\s\\S]*?buildConfigurations = \\(([\\s\\S]*?)\\);`),
  );
  if (!listMatch) throw new Error(`Could not locate XCConfigurationList ${configListId}`);
  const configIds = [...listMatch[1].matchAll(/([A-F0-9]{24})/g)].map((m) => m[1]);

  for (const cid of configIds) {
    const blockRegex = new RegExp(`(${cid} \\/\\* (Debug|Release) \\*\\/ = \\{[\\s\\S]*?\\n\\t\\t\\};)`);
    const blockMatch = pbx.match(blockRegex);
    if (!blockMatch) throw new Error(`Missing XCBuildConfiguration ${cid}`);
    const configName = blockMatch[2];
    let updated = blockMatch[1];

    updated = setSetting(updated, "CURRENT_PROJECT_VERSION", buildNumber);
    updated = setSetting(updated, "MARKETING_VERSION", marketingVersion);
    updated = setSetting(updated, "DEVELOPMENT_TEAM", teamId);
    if (entitlements) updated = setSetting(updated, "CODE_SIGN_ENTITLEMENTS", entitlements);

    if (configName === "Release" && targetProfile) {
      updated = setSetting(updated, "CODE_SIGN_STYLE", "Manual");
      updated = setSetting(updated, "CODE_SIGN_IDENTITY", '"Apple Distribution"');
      updated = setSetting(updated, '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"', '"Apple Distribution"');
      updated = setSetting(updated, "PROVISIONING_PROFILE_SPECIFIER", JSON.stringify(targetProfile));
    }

    pbx = pbx.replace(blockMatch[1], updated);
  }
  return true;
}

configureTarget("App", {
  targetProfile: profileName,
  entitlements: "App/App.entitlements",
  required: true,
});

const hasWidget = configureTarget("TrouvailleWidgetExtension", {
  targetProfile: widgetProfileName,
  required: false,
});

if (hasWidget && !widgetProfileName) {
  throw new Error("TrouvailleWidgetExtension target exists but WIDGET_PROFILE_NAME is missing.");
}

fs.writeFileSync(PBX_PATH, pbx);
console.log(
  `Configured iOS signing: App="${profileName}"${hasWidget ? `, Widget="${widgetProfileName}"` : ""}, team=${teamId}, version=${marketingVersion} (${buildNumber})`,
);
