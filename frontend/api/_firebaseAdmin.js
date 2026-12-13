import crypto from "node:crypto";

const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FIRESTORE_BASE_URL = "https://firestore.googleapis.com/v1";

// In-memory caches (persist across warm Vercel invocations)
let cachedCerts = null;
let cachedCertsExpiresAt = 0;

let cachedServiceAccount = undefined;
let cachedAdminToken = null;
let cachedAdminTokenExpiresAt = 0;

export class ApiAuthError extends Error {
  constructor(status, message, code = "AUTH_ERROR") {
    super(message);
    this.name = "ApiAuthError";
    this.status = status;
    this.code = code;
  }
}

function base64UrlDecodeToBuffer(str) {
  const padded = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Parses `process.env.FIREBASE_SERVICE_ACCOUNT_JSON` (supports raw JSON or Base64 JSON)
 * and normalizes escaped newlines in `private_key`.
 */
export function getServiceAccount() {
  if (cachedServiceAccount !== undefined) return cachedServiceAccount;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !String(raw).trim()) {
    cachedServiceAccount = null;
    return null;
  }

  let parsed = null;
  const trimmed = String(raw).trim();
  try {
    if (trimmed.startsWith("{")) {
      parsed = JSON.parse(trimmed);
    } else {
      const decoded = Buffer.from(trimmed, "base64").toString("utf8");
      parsed = JSON.parse(decoded);
    }
  } catch {
    cachedServiceAccount = null;
    return null;
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !parsed.client_email ||
    !parsed.private_key ||
    !parsed.project_id
  ) {
    cachedServiceAccount = null;
    return null;
  }

  parsed.private_key = String(parsed.private_key).replace(/\\n/g, "\n");
  cachedServiceAccount = parsed;
  return cachedServiceAccount;
}

export function hasServiceAccount() {
  return Boolean(getServiceAccount());
}

export function getFirebaseProjectId() {
  const sa = getServiceAccount();
  return (
    sa?.project_id ||
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ""
  ).trim();
}

async function fetchGooglePublicCerts(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new ApiAuthError(
      503,
      "Không thể xác thực phiên đăng nhập lúc này. Thử lại sau ít giây.",
      "CERTS_UNAVAILABLE"
    );
  }

  const certs = await resp.json();
  const cacheControl = resp.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  cachedCerts = certs;
  cachedCertsExpiresAt = now + maxAgeSec * 1000;
  return certs;
}

/**
 * Verifies a Firebase ID Token (RS256) against Google's X.509 certificates.
 */
export async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== "string") {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
      "MISSING_TOKEN"
    );
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "MALFORMED_TOKEN"
    );
  }

  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecodeToBuffer(parts[0]).toString("utf8"));
    payload = JSON.parse(base64UrlDecodeToBuffer(parts[1]).toString("utf8"));
  } catch {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "INVALID_TOKEN_JSON"
    );
  }

  if (header?.alg !== "RS256" || !header?.kid) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "INVALID_TOKEN_HEADER"
    );
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs?.[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs?.[header.kid];
  }
  if (!certPem) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
      "UNKNOWN_KID"
    );
  }

  const signingInput = `${parts[0]}.${parts[1]}`;
  const signature = base64UrlDecodeToBuffer(parts[2]);
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(signingInput);
  verifier.end();

  let validSig = false;
  try {
    validSig = verifier.verify(certPem, signature);
  } catch {
    validSig = false;
  }

  if (!validSig) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "INVALID_SIGNATURE"
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
      "TOKEN_EXPIRED"
    );
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "INVALID_IAT"
    );
  }
  if (typeof payload.sub !== "string" || !payload.sub || payload.sub.length > 128) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "INVALID_SUB"
    );
  }

  const expectedProjectId = getFirebaseProjectId();
  const tokenProjectId = typeof payload.aud === "string" ? payload.aud.trim() : "";
  if (expectedProjectId && tokenProjectId !== expectedProjectId) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không khớp với hệ thống hiện tại. Đăng nhập lại để tiếp tục.",
      "AUD_MISMATCH"
    );
  }
  if (!tokenProjectId) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "MISSING_AUD"
    );
  }

  const expectedIss = `https://securetoken.google.com/${tokenProjectId}`;
  if (payload.iss !== expectedIss) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập không hợp lệ. Đăng nhập lại để tiếp tục.",
      "ISS_MISMATCH"
    );
  }

  return {
    uid: payload.sub,
    email: payload.email || "",
    claims: payload,
    projectId: expectedProjectId || tokenProjectId
  };
}

/**
 * Mints a Google OAuth2 Access Token from the Service Account private key (cached 55 minutes).
 */
export async function getAdminAccessToken() {
  const sa = getServiceAccount();
  if (!sa) {
    throw new ApiAuthError(
      503,
      "Chưa bật chấm bài phía máy chủ. Thêm biến FIREBASE_SERVICE_ACCOUNT_JSON trên Vercel rồi triển khai lại để khóa đáp án đề thi.",
      "MISSING_SERVICE_ACCOUNT"
    );
  }

  const now = Date.now();
  if (cachedAdminToken && now < cachedAdminTokenExpiresAt) {
    return cachedAdminToken;
  }

  const nowSec = Math.floor(now / 1000);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSetB64 = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      scope:
        "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/cloud-platform",
      iat: nowSec,
      exp: nowSec + 3600
    })
  );

  const signingInput = `${headerB64}.${claimSetB64}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(sa.private_key);
  const assertion = `${signingInput}.${base64UrlEncode(signature)}`;

  const resp = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    console.error("[firebaseAdmin] OAuth2 token exchange failed:", resp.status, errText);
    throw new ApiAuthError(
      503,
      "Chưa thể kết nối dịch vụ chấm bài trên máy chủ. Kiểm tra cấu hình khóa máy chủ và thử lại.",
      "OAUTH_EXCHANGE_FAILED"
    );
  }

  const data = await resp.json();
  if (!data?.access_token) {
    throw new ApiAuthError(
      503,
      "Chưa thể kết nối dịch vụ chấm bài trên máy chủ. Thử lại sau ít giây.",
      "OAUTH_NO_TOKEN"
    );
  }

  cachedAdminToken = data.access_token;
  // Cache for 55 minutes (3300s)
  cachedAdminTokenExpiresAt = now + 55 * 60 * 1000;
  return cachedAdminToken;
}

// ===============================================================
// Firestore REST v1 Value Converters & Helpers
// ===============================================================

export function fromFirestoreValue(fv) {
  if (!fv || typeof fv !== "object") return null;
  if ("nullValue" in fv) return null;
  if ("booleanValue" in fv) return Boolean(fv.booleanValue);
  if ("integerValue" in fv) return Number(fv.integerValue);
  if ("doubleValue" in fv) return Number(fv.doubleValue);
  if ("stringValue" in fv) return String(fv.stringValue);
  if ("timestampValue" in fv) return String(fv.timestampValue);
  if ("arrayValue" in fv) {
    const vals = fv.arrayValue?.values;
    return Array.isArray(vals) ? vals.map(fromFirestoreValue) : [];
  }
  if ("mapValue" in fv) {
    const fields = fv.mapValue?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function fromFirestoreDoc(docObj) {
  if (!docObj || !docObj.name) return null;
  const segments = String(docObj.name).split("/");
  const id = segments[segments.length - 1];
  const fields = docObj.fields || {};
  const data = {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return { id, data };
}

export function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item))
      }
    };
  }
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function firestoreDocName(projectId, docPath) {
  const cleanPath = String(docPath).replace(/^\/+/, "");
  return `projects/${projectId}/databases/(default)/documents/${cleanPath}`;
}

export async function firestoreGetDoc(projectId, docPath, bearerToken) {
  const url = `${FIRESTORE_BASE_URL}/${firestoreDocName(projectId, docPath)}`;
  const resp = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${bearerToken}`
    }
  });

  if (resp.status === 404) {
    return { exists: false, id: docPath.split("/").pop(), data: null };
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore GET ${docPath} failed (${resp.status}): ${errText}`);
  }
  const json = await resp.json();
  const parsed = fromFirestoreDoc(json);
  return { exists: true, id: parsed.id, data: parsed.data };
}

export async function firestoreListCollection(projectId, collectionPath, bearerToken) {
  const cleanPath = String(collectionPath).replace(/^\/+/, "");
  const baseUrl = `${FIRESTORE_BASE_URL}/projects/${projectId}/databases/(default)/documents/${cleanPath}`;
  const docs = [];
  let pageToken = "";

  do {
    const url = pageToken
      ? `${baseUrl}?pageSize=300&pageToken=${encodeURIComponent(pageToken)}`
      : `${baseUrl}?pageSize=300`;
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearerToken}`
      }
    });
    if (resp.status === 404) break;
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`Firestore LIST ${collectionPath} failed (${resp.status}): ${errText}`);
    }
    const json = await resp.json();
    if (Array.isArray(json.documents)) {
      for (const rawDoc of json.documents) {
        const parsed = fromFirestoreDoc(rawDoc);
        if (parsed) docs.push(parsed);
      }
    }
    pageToken = json.nextPageToken || "";
  } while (pageToken);

  return docs;
}

export async function firestoreCommitWrites(projectId, writes, bearerToken) {
  const url = `${FIRESTORE_BASE_URL}/projects/${projectId}/databases/(default)/documents:commit`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ writes })
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore COMMIT failed (${resp.status}): ${errText}`);
  }
  return resp.json();
}

/**
 * Runs a single-field structured query on a top-level collection (uses automatic
 * single-field indexes, so no composite index is required).
 */
export async function firestoreQueryByField(
  projectId,
  collectionId,
  fieldPath,
  value,
  bearerToken,
  selectFields = null
) {
  const url = `${FIRESTORE_BASE_URL}/projects/${projectId}/databases/(default)/documents:runQuery`;
  const structuredQuery = {
    from: [{ collectionId }],
    where: {
      fieldFilter: {
        field: { fieldPath },
        op: "EQUAL",
        value: toFirestoreValue(value)
      }
    }
  };
  if (Array.isArray(selectFields) && selectFields.length > 0) {
    structuredQuery.select = {
      fields: selectFields.map((f) => ({ fieldPath: f }))
    };
  }

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ structuredQuery })
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore QUERY ${collectionId} failed (${resp.status}): ${errText}`);
  }
  const rows = await resp.json();
  const docs = [];
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (row && row.document) {
        const parsed = fromFirestoreDoc(row.document);
        if (parsed) docs.push(parsed);
      }
    }
  }
  return docs;
}

// ===============================================================
// Request Authentication & Role Guards
// ===============================================================

function extractBearerToken(req) {
  const raw = req?.headers?.authorization || req?.headers?.Authorization || "";
  const match = String(raw).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function rolesFromClaims(claims) {
  const roles = new Set();
  if (Array.isArray(claims?.roles)) {
    for (const r of claims.roles) {
      if (typeof r === "string") roles.add(r);
    }
  }
  if (claims?.admin === true) roles.add("admin");
  if (claims?.teacher === true) roles.add("teacher");
  return Array.from(roles);
}

/**
 * Verifies the request's Firebase ID Token and resolves user roles
 * from custom claims or `users/{uid}` (compatible even without Service Account
 * by using the user's own ID Token to read their own `users/{uid}` document).
 */
export async function verifyAuthUser(req) {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    throw new ApiAuthError(
      401,
      "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.",
      "MISSING_AUTH_HEADER"
    );
  }

  const verified = await verifyFirebaseIdToken(idToken);
  let roles = rolesFromClaims(verified.claims);

  if (roles.length === 0) {
    try {
      const readToken = hasServiceAccount() ? await getAdminAccessToken() : idToken;
      const userDoc = await firestoreGetDoc(
        verified.projectId,
        `users/${verified.uid}`,
        readToken
      );
      if (userDoc.exists && Array.isArray(userDoc.data?.roles) && userDoc.data.roles.length > 0) {
        roles = userDoc.data.roles.filter((r) => typeof r === "string");
      }
    } catch (err) {
      console.error("[firebaseAdmin] Failed reading users/{uid}:", err?.message || err);
    }
  }

  if (roles.length === 0) {
    roles = ["student"];
  }

  return {
    uid: verified.uid,
    email: verified.email,
    roles,
    projectId: verified.projectId,
    idToken
  };
}

export function requireRole(authUser, allowedRoles = [], customMessage = "") {
  const userRoles = Array.isArray(authUser?.roles) ? authUser.roles : [];
  const allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  const ok = userRoles.some((r) => allowed.includes(r));
  if (!ok) {
    throw new ApiAuthError(
      403,
      customMessage ||
        "Tài khoản hiện tại không có quyền thực hiện thao tác này. Đăng nhập bằng tài khoản phù hợp.",
      "FORBIDDEN_ROLE"
    );
  }
}
