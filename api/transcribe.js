/**
 * /api/transcribe — Vercel serverless proxy for Groq Whisper STT
 *
 * The frontend sends the WAV blob here as multipart/form-data.
 * This function forwards it to Groq, injecting the secret API key
 * from the GROQ_API_KEY environment variable (set in Vercel dashboard).
 * The key is never exposed to the browser.
 */

export const config = {
  api: {
    bodyParser: false,   // we stream the raw multipart body straight through
    responseLimit: false,
  },
};

export default async function handler(req, res) {
  // Only accept POST
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "GROQ_API_KEY environment variable is not set" });
    return;
  }

  try {
    // Collect the raw request body (multipart/form-data from the browser)
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    const body = Buffer.concat(chunks);

    // Forward to Groq with the secret key injected
    const groqRes = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          // Forward the original Content-Type so the multipart boundary is preserved
          "Content-Type": req.headers["content-type"],
        },
        body,
      }
    );

    const data = await groqRes.json();

    if (!groqRes.ok) {
      res.status(groqRes.status).json(data);
      return;
    }

    res.status(200).json(data);
  } catch (err) {
    console.error("[/api/transcribe] Error:", err);
    res.status(500).json({ error: err.message || "Proxy error" });
  }
}
