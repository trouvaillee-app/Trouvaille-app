import crypto from "node:crypto";
import fs from "node:fs";

const ASC_BASE = "https://api.appstoreconnect.apple.com/v1";
const BUNDLE_ID = "com.syntheticae.trouvaille";

function base64Url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function loadPrivateKey() {
  const raw = process.env.APPSTORE_API_KEY_BASE64 || "";
  if (raw) {
    return raw.includes("BEGIN PRIVATE KEY")
      ? raw.trim()
      : Buffer.from(raw, "base64").toString("utf8").trim();
  }
  const keyPath = process.env.APPSTORE_API_KEY_PATH;
  if (keyPath && fs.existsSync(keyPath)) {
    return fs.readFileSync(keyPath, "utf8").trim();
  }
  throw new Error("Missing APPSTORE_API_KEY_BASE64 or APPSTORE_API_KEY_PATH");
}

function createAscJwt() {
  const keyId = process.env.APPSTORE_API_KEY_ID;
  const issuerId = process.env.APPSTORE_API_ISSUER_ID;
  if (!keyId || !issuerId) throw new Error("Missing APPSTORE_API_KEY_ID or APPSTORE_API_ISSUER_ID");

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64Url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" }));
  const unsigned = `${header}.${payload}`;
  const sign = crypto.createSign("SHA256");
  sign.update(unsigned);
  sign.end();
  const sig = sign.sign({ key: loadPrivateKey(), dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${base64Url(sig)}`;
}

async function asc(path, { method = "GET", body, allow404 = false } = {}) {
  const token = createAscJwt();
  const res = await fetch(`${ASC_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (allow404 && res.status === 404) return null;
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(`ASC ${method} ${path} failed (${res.status}): ${JSON.stringify(data.errors ?? data)}`);
  }
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForCancellationToSettle(appId, subId, versionId) {
  for (let attempt = 1; attempt <= 24; attempt += 1) {
    await sleep(4_000);
    const subRes = await asc(`/reviewSubmissions/${subId}`, { allow404: true });
    const subState = subRes?.data?.attributes?.state;
    const verRes = versionId ? await asc(`/appStoreVersions/${versionId}`, { allow404: true }) : null;
    const verState = verRes?.data?.attributes?.appStoreState;
    console.log(
      `Cancellation poll ${attempt}/24 (app=${appId}, sub=${subId}): subState=${subState ?? "NONE"} verState=${verState ?? "N/A"}`,
    );
    if (subState !== "WAITING_FOR_REVIEW" && subState !== "CANCELING" && (!versionId || verState !== "WAITING_FOR_REVIEW")) {
      return;
    }
  }
  console.warn(`Timed out waiting for submission ${subId} cancellation to settle; proceeding with live checks.`);
}

async function waitForValidBuild(appId, buildNumber, versionString) {
  const deadline = Date.now() + 25 * 60 * 1000;
  while (Date.now() < deadline) {
    const builds = await asc(`/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}&include=preReleaseVersion&limit=10`);
    const matched = builds.data?.find((b) => {
      if (String(b.attributes?.version) !== String(buildNumber)) return false;
      const preRel = builds.included?.find((i) => i.id === b.relationships?.preReleaseVersion?.data?.id);
      const preVer = preRel?.attributes?.version;
      return !preVer || preVer === versionString || preVer.replace(/\.0$/, "") === versionString.replace(/\.0$/, "");
    }) ?? builds.data?.[0];

    if (matched) {
      const state = matched.attributes?.processingState;
      console.log(`Build ${versionString} (${buildNumber}) id=${matched.id} processingState=${state}`);
      if (state === "VALID") {
        if (matched.attributes?.usesNonExemptEncryption === null) {
          await asc(`/builds/${matched.id}`, {
            method: "PATCH",
            body: { data: { type: "builds", id: matched.id, attributes: { usesNonExemptEncryption: false } } },
          });
        }
        return matched;
      }
      if (state === "FAILED" || state === "INVALID") {
        throw new Error(`Uploaded build ${buildNumber} became ${state}`);
      }
    } else {
      console.log(`Waiting for build ${buildNumber} to appear in App Store Connect...`);
    }
    await sleep(25_000);
  }
  throw new Error(`Timed out waiting for build ${buildNumber} to finish processing`);
}

async function main() {
  const versionString = process.env.MARKETING_VERSION || "1.1.0";
  const buildNumber = process.env.BUILD_NUMBER;
  const whatsNew = (process.env.WHATS_NEW || "").trim();
  if (!buildNumber) throw new Error("Missing BUILD_NUMBER");

  const apps = await asc(`/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}`);
  const app = apps.data?.[0];
  if (!app) throw new Error(`App ${BUNDLE_ID} not found in App Store Connect`);
  console.log(`Found app ${app.attributes?.name} (${app.id})`);

  const build = await waitForValidBuild(app.id, buildNumber, versionString);

  const versions = await asc(`/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`);
  for (const v of versions.data ?? []) {
    console.log(`Existing version: ${v.attributes?.versionString} id=${v.id} state=${v.attributes?.appStoreState}`);
  }
  const hasPublishedVersion = Boolean(versions.data?.some((v) => v.attributes?.appStoreState === "READY_FOR_SALE"));

  const existingSubs = await asc(`/apps/${app.id}/reviewSubmissions?filter[platform]=IOS&limit=10`);
  for (const s of existingSubs.data ?? []) {
    console.log(`Existing submission: id=${s.id} state=${s.attributes?.state}`);
  }
  const existingVer = versions.data?.find((v) => v.attributes?.versionString === versionString);
  const activeSub = existingSubs.data?.find((s) => s.attributes?.state === "WAITING_FOR_REVIEW");
  if (existingVer?.attributes?.appStoreState === "WAITING_FOR_REVIEW" && activeSub) {
    const attachedBuild = await asc(`/appStoreVersions/${existingVer.id}/build`, { allow404: true });
    if (attachedBuild?.data?.id === build.id) {
      console.log(`Build ${buildNumber} (${build.id}) is already attached and WAITING_FOR_REVIEW (submissionId=${activeSub.id}).`);
      return;
    }
  }

  // Cancel any queued WAITING_FOR_REVIEW submission and wait for async transition before replacing build
  for (const sub of existingSubs.data ?? []) {
    const subState = sub.attributes?.state;
    if (subState === "WAITING_FOR_REVIEW") {
      console.log(`Canceling previous WAITING_FOR_REVIEW submission ${sub.id} to attach build ${buildNumber}...`);
      await asc(`/reviewSubmissions/${sub.id}`, {
        method: "PATCH",
        body: { data: { type: "reviewSubmissions", id: sub.id, attributes: { canceled: true } } },
      });
      await waitForCancellationToSettle(app.id, sub.id, existingVer?.id);
    } else if (subState === "CANCELING") {
      console.log(`Waiting for in-progress cancellation of submission ${sub.id}...`);
      await waitForCancellationToSettle(app.id, sub.id, existingVer?.id);
    }
  }

  const refreshedVersions = await asc(`/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`);
  const editableStates = new Set([
    "PREPARE_FOR_SUBMISSION",
    "DEVELOPER_REJECTED",
    "REJECTED",
    "METADATA_REJECTED",
    "INVALID_BINARY",
    "WAITING_FOR_REVIEW",
  ]);

  let version = refreshedVersions.data?.find((v) => v.attributes?.versionString === versionString && editableStates.has(v.attributes?.appStoreState));
  if (!version) {
    const existingOther = refreshedVersions.data?.find((v) => editableStates.has(v.attributes?.appStoreState));
    if (existingOther) {
      console.log(`Updating editable version ${existingOther.id} (${existingOther.attributes?.versionString} -> ${versionString})...`);
      const patched = await asc(`/appStoreVersions/${existingOther.id}`, {
        method: "PATCH",
        body: { data: { type: "appStoreVersions", id: existingOther.id, attributes: { versionString } } },
      });
      version = patched.data;
    } else {
      console.log(`Creating iOS App Store version ${versionString}...`);
      const created = await asc("/appStoreVersions", {
        method: "POST",
        body: {
          data: {
            type: "appStoreVersions",
            attributes: { platform: "IOS", versionString, releaseType: "AFTER_APPROVAL" },
            relationships: { app: { data: { type: "apps", id: app.id } } },
          },
        },
      });
      version = created.data;
    }
  }
  console.log(`Using appStoreVersion id=${version.id} state=${version.attributes?.appStoreState}`);

  if (whatsNew && hasPublishedVersion) {
    const locs = await asc(`/appStoreVersions/${version.id}/appStoreVersionLocalizations`);
    for (const loc of locs.data ?? []) {
      console.log(`Updating whatsNew for locale ${loc.attributes?.locale}...`);
      try {
        await asc(`/appStoreVersionLocalizations/${loc.id}`, {
          method: "PATCH",
          body: { data: { type: "appStoreVersionLocalizations", id: loc.id, attributes: { whatsNew } } },
        });
      } catch (err) {
        console.warn(`Skipping whatsNew for locale ${loc.attributes?.locale}: ${err.message}`);
      }
    }
  } else if (whatsNew) {
    console.log("Initial App Store version (no READY_FOR_SALE release yet); skipping whatsNew field.");
  }

  const existingReviewDetail = await asc(`/appStoreVersions/${version.id}/appStoreReviewDetail`, { allow404: true });
  if (!existingReviewDetail?.data) {
    const readyVer = versions.data?.find((v) => v.id !== version.id && v.attributes?.appStoreState === "READY_FOR_SALE")
      ?? versions.data?.find((v) => v.id !== version.id);
    if (readyVer) {
      const prevDetail = await asc(`/appStoreVersions/${readyVer.id}/appStoreReviewDetail`, { allow404: true });
      const attrs = prevDetail?.data?.attributes;
      if (attrs) {
        console.log(`Copying appStoreReviewDetail from version ${readyVer.attributes?.versionString}...`);
        await asc("/appStoreReviewDetails", {
          method: "POST",
          body: {
            data: {
              type: "appStoreReviewDetails",
              attributes: {
                contactFirstName: attrs.contactFirstName,
                contactLastName: attrs.contactLastName,
                contactPhone: attrs.contactPhone,
                contactEmail: attrs.contactEmail,
                demoAccountRequired: Boolean(attrs.demoAccountRequired),
                ...(attrs.demoAccountName ? { demoAccountName: attrs.demoAccountName } : {}),
                ...(attrs.demoAccountPassword ? { demoAccountPassword: attrs.demoAccountPassword } : {}),
                ...(attrs.notes ? { notes: attrs.notes } : {}),
              },
              relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } },
            },
          },
        });
      }
    }
  }

  console.log(`Attaching build ${build.id} to version ${version.id}...`);
  await asc(`/appStoreVersions/${version.id}/relationships/build`, {
    method: "PATCH",
    body: { data: { type: "builds", id: build.id } },
  });

  const latestVer = await asc(`/appStoreVersions/${version.id}`);
  const latestSubs = await asc(`/apps/${app.id}/reviewSubmissions?filter[platform]=IOS&limit=10`);
  const postState = latestVer.data?.attributes?.appStoreState;
  const liveActiveSub = latestSubs.data?.find((s) => s.attributes?.state === "WAITING_FOR_REVIEW");
  console.log(`Post-attach appStoreVersion state=${postState}`);
  if (postState === "WAITING_FOR_REVIEW" && liveActiveSub) {
    console.log(`Version ${versionString} (${buildNumber}, build=${build.id}) is live in WAITING_FOR_REVIEW (submissionId=${liveActiveSub.id}).`);
    return;
  }

  const subs = latestSubs;
  let submission = subs.data?.find((s) => s.attributes?.state === "READY_FOR_REVIEW" || s.attributes?.state === "UNRESOLVED_ISSUES");
  if (!submission) {
    const createdSub = await asc("/reviewSubmissions", {
      method: "POST",
      body: {
        data: {
          type: "reviewSubmissions",
          attributes: { platform: "IOS" },
          relationships: { app: { data: { type: "apps", id: app.id } } },
        },
      },
    });
    submission = createdSub.data;
  }

  const items = await asc(`/reviewSubmissions/${submission.id}/items`);
  const alreadyIncluded = items.data?.some(
    (item) => item.relationships?.appStoreVersion?.data?.id === version.id && item.attributes?.state !== "REMOVED",
  );
  if (!alreadyIncluded) {
    await asc("/reviewSubmissionItems", {
      method: "POST",
      body: {
        data: {
          type: "reviewSubmissionItems",
          relationships: {
            reviewSubmission: { data: { type: "reviewSubmissions", id: submission.id } },
            appStoreVersion: { data: { type: "appStoreVersions", id: version.id } },
          },
        },
      },
    });
  }

  const submitted = await asc(`/reviewSubmissions/${submission.id}`, {
    method: "PATCH",
    body: { data: { type: "reviewSubmissions", id: submission.id, attributes: { submitted: true } } },
  });
  console.log(
    `Submitted ${versionString} (${buildNumber}, build=${build.id}) for Apple App Review! submissionId=${submitted.data?.id} state=${submitted.data?.attributes?.state}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
