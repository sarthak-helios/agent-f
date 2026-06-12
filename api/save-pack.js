/**
 * /api/save-pack — persists a generated pack back to demo-data.json in GitHub.
 *
 * Accepts POST { key: "fwo-(start|end)-WO-xxx", value: "<json string>" }
 * Reads the current demo-data.json from the repo, merges the new key,
 * and commits the result. Vercel auto-deploys on push so the static
 * demo-data.json stays the source of truth.
 *
 * Requires GITHUB_TOKEN env var (repo write scope).
 */

const OWNER  = "jashitkandharihs-bit";
const REPO   = "fieldbrief";
const BRANCH = "main";
const FILE   = "demo-data.json";

const GH_API = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE}`;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const { key, value } = req.body || {};

  if (!key || typeof key !== "string" || typeof value !== "string") {
    res.status(400).json({ error: "key and value (strings) required" });
    return;
  }

  if (!/^fwo-(start|end)-/.test(key)) {
    res.status(400).json({ error: "Invalid key format" });
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    res.status(500).json({ error: "GITHUB_TOKEN not configured" });
    return;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "fieldbrief-save-pack",
  };

  try {
    // 1. Read current file to get its content and SHA
    const getRes = await fetch(`${GH_API}?ref=${BRANCH}`, { headers });
    if (!getRes.ok) {
      const err = await getRes.json().catch(() => ({}));
      throw new Error(`GitHub GET failed (${getRes.status}): ${err.message || "unknown"}`);
    }
    const { content, sha } = await getRes.json();

    // GitHub returns base64-encoded content with newlines — decode it
    const current = JSON.parse(
      Buffer.from(content.replace(/\n/g, ""), "base64").toString("utf8")
    );

    // 2. Merge the new pack key
    current[key] = value;

    // 3. Commit the updated file back
    const updated = Buffer.from(JSON.stringify(current, null, 2)).toString("base64");
    const workorderId = key.replace(/^fwo-(start|end)-/, "");
    const packType = key.startsWith("fwo-start-") ? "start" : "end";

    const putRes = await fetch(GH_API, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message: `chore: update demo pack — ${packType} pack for ${workorderId}`,
        content: updated,
        sha,
        branch: BRANCH,
      }),
    });

    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(`GitHub PUT failed (${putRes.status}): ${err.message || "unknown"}`);
    }

    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[/api/save-pack]", err.message);
    res.status(500).json({ error: err.message });
  }
}
