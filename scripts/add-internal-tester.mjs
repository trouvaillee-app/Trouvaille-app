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

async function asc(path, { method = "GET", body, allowStatuses = [] } = {}) {
  const token = createAscJwt();
  const res = await fetch(`${ASC_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok && !allowStatuses.includes(res.status)) {
    const err = new Error(`ASC ${method} ${path} failed (${res.status}): ${JSON.stringify(data.errors ?? data)}`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return { status: res.status, data };
}

async function main() {
  const email = (process.env.TESTER_EMAIL || "").trim();
  const firstName = (process.env.FIRST_NAME || "Fernan").trim();
  const lastName = (process.env.LAST_NAME || "Surya").trim();
  const preferredGroupName = (process.env.GROUP_NAME || "").trim();
  const role = (process.env.ASC_ROLE || "DEVELOPER").trim();

  if (!email || !email.includes("@")) {
    throw new Error("Missing or invalid TESTER_EMAIL");
  }
  const emailLower = email.toLowerCase();

  // 1. Resolve Trouvaille app in App Store Connect
  const { data: appsRes } = await asc(`/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}`);
  const app = appsRes.data?.[0];
  if (!app) throw new Error(`App ${BUNDLE_ID} not found in App Store Connect`);
  console.log(`APP: ${app.attributes?.name} (id=${app.id})`);

  // 2. Find or create an Internal TestFlight Beta Group
  const { data: groupsRes } = await asc(`/apps/${app.id}/betaGroups?limit=50`);
  const allGroups = groupsRes.data ?? [];
  const internalGroups = allGroups.filter((g) => g.attributes?.isInternalGroup === true);
  console.log(
    `INTERNAL_GROUPS (${internalGroups.length}):`,
    internalGroups.map((g) => `${g.attributes?.name} (id=${g.id}, allBuilds=${g.attributes?.hasAccessToAllBuilds})`).join(", ") || "none",
  );

  let targetGroup = preferredGroupName
    ? internalGroups.find((g) => g.attributes?.name?.toLowerCase() === preferredGroupName.toLowerCase())
    : internalGroups.find((g) => g.attributes?.hasAccessToAllBuilds) ?? internalGroups[0];

  if (!targetGroup) {
    const newGroupName = preferredGroupName || "Internal Team";
    const { data: createdGroup } = await asc("/betaGroups", {
      method: "POST",
      body: {
        data: {
          type: "betaGroups",
          attributes: {
            name: newGroupName,
            isInternalGroup: true,
            hasAccessToAllBuilds: true,
            feedbackEnabled: true,
          },
          relationships: {
            app: { data: { type: "apps", id: app.id } },
          },
        },
      },
    });
    targetGroup = createdGroup.data;
    console.log(`CREATED_INTERNAL_GROUP: ${targetGroup.attributes?.name} (id=${targetGroup.id})`);
  } else {
    console.log(`SELECTED_INTERNAL_GROUP: ${targetGroup.attributes?.name} (id=${targetGroup.id}, allBuilds=${targetGroup.attributes?.hasAccessToAllBuilds})`);
  }

  // 3. Check if the email is already an App Store Connect User
  const { data: usersRes } = await asc("/users?limit=200");
  const users = usersRes.data ?? [];
  const existingUser = users.find((u) => String(u.attributes?.username || "").toLowerCase() === emailLower);

  if (existingUser) {
    console.log(`ASC_USER_FOUND: id=${existingUser.id}, roles=${JSON.stringify(existingUser.attributes?.roles)}, allAppsVisible=${existingUser.attributes?.allAppsVisible}`);

    // Ensure user has visibility on this app when allAppsVisible is false
    if (existingUser.attributes?.allAppsVisible === false) {
      const { data: visibleRes } = await asc(`/users/${existingUser.id}/visibleApps?limit=50`);
      const hasApp = (visibleRes.data ?? []).some((a) => a.id === app.id);
      if (!hasApp) {
        await asc(`/users/${existingUser.id}/relationships/visibleApps`, {
          method: "POST",
          body: { data: [{ type: "apps", id: app.id }] },
        });
        console.log(`GRANTED_VISIBLE_APP: ${app.id} to user ${existingUser.id}`);
      }
    }

    // Check if already a member of the target Internal Beta Group
    const { data: groupTestersRes } = await asc(`/betaGroups/${targetGroup.id}/betaTesters?limit=200`);
    const alreadyInGroup = (groupTestersRes.data ?? []).find(
      (t) => String(t.attributes?.email || "").toLowerCase() === emailLower,
    );

    if (alreadyInGroup) {
      console.log(`STATUS: ALREADY_IN_INTERNAL_GROUP (${targetGroup.attributes?.name}, testerId=${alreadyInGroup.id})`);
      return;
    }

    // Look up existing betaTester record or create & attach directly to Internal Beta Group
    const { data: testersLookup } = await asc(`/betaTesters?filter[email]=${encodeURIComponent(email)}&limit=10`);
    const existingTester = (testersLookup.data ?? []).find(
      (t) => String(t.attributes?.email || "").toLowerCase() === emailLower,
    );

    if (existingTester) {
      await asc(`/betaGroups/${targetGroup.id}/relationships/betaTesters`, {
        method: "POST",
        body: { data: [{ type: "betaTesters", id: existingTester.id }] },
      });
      console.log(`ATTACHED_EXISTING_TESTER: id=${existingTester.id} -> group=${targetGroup.attributes?.name}`);
    } else {
      const { data: createdTester } = await asc("/betaTesters", {
        method: "POST",
        body: {
          data: {
            type: "betaTesters",
            attributes: { email, firstName, lastName },
            relationships: {
              betaGroups: { data: [{ type: "betaGroups", id: targetGroup.id }] },
            },
          },
        },
      });
      console.log(`CREATED_AND_ATTACHED_TESTER: id=${createdTester.data?.id} -> group=${targetGroup.attributes?.name}`);
    }

    // Verify membership
    const { data: verifyRes } = await asc(`/betaGroups/${targetGroup.id}/betaTesters?limit=200`);
    const verified = (verifyRes.data ?? []).find(
      (t) => String(t.attributes?.email || "").toLowerCase() === emailLower,
    );
    if (!verified) {
      throw new Error(`Verification failed: ${email} not found in group ${targetGroup.attributes?.name} after add`);
    }
    console.log(`STATUS: ADDED_TO_INTERNAL_GROUP (${targetGroup.attributes?.name}, testerId=${verified.id})`);
    return;
  }

  // 4. Not yet an App Store Connect User -> check existing pending invitation or send a fresh one
  console.log(`ASC_USER_NOT_FOUND: ${email} is not yet an accepted App Store Connect team member.`);
  const { data: invitesRes } = await asc("/userInvitations?limit=200");
  const pendingInvite = (invitesRes.data ?? []).find(
    (inv) => String(inv.attributes?.email || "").toLowerCase() === emailLower,
  );

  if (pendingInvite) {
    console.log(
      `STATUS: ASC_INVITATION_ALREADY_PENDING (id=${pendingInvite.id}, roles=${JSON.stringify(pendingInvite.attributes?.roles)}, expires=${pendingInvite.attributes?.expirationDate})`,
    );
    console.log(`NEXT_ACTION: Once ${email} accepts Apple's App Store Connect invite email, re-run this workflow to attach them to internal group "${targetGroup.attributes?.name}".`);
    return;
  }

  const { data: createdInvite } = await asc("/userInvitations", {
    method: "POST",
    body: {
      data: {
        type: "userInvitations",
        attributes: {
          email,
          firstName,
          lastName,
          roles: [role],
          allAppsVisible: false,
          provisioningAllowed: false,
        },
        relationships: {
          visibleApps: {
            data: [{ type: "apps", id: app.id }],
          },
        },
      },
    },
  });
  console.log(
    `STATUS: ASC_USER_INVITED (id=${createdInvite.data?.id}, email=${email}, role=${role}, app=${app.id}, internalGroup=${targetGroup.attributes?.name})`,
  );
  console.log(`NEXT_ACTION: Apple has emailed an App Store Connect team invitation to ${email}. Once accepted, re-run this workflow to attach them to internal TestFlight group "${targetGroup.attributes?.name}" (or enable automatic internal group membership in App Store Connect).`);
}

main().catch((err) => {
  console.error("TESTER_MANAGE_ERROR:", err.message || err);
  process.exit(1);
});
