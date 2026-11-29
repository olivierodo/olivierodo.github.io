// Weekly digest for olivierodo.me
//
// 1. Pulls the last 7 days (and the 7 before) from the GA4 Data API.
// 2. Asks Claude to turn the numbers into a short digest with concrete recommendations,
//    using the live page text as context.
// 3. Opens a GitHub issue (label: site-digest) so the owner is notified.
//
// Env:
//   GA4_PROPERTY_ID          numeric GA4 property id (not the G- measurement id)
//   GA4_SERVICE_ACCOUNT_JSON service-account key JSON with Viewer access to the property
//   ANTHROPIC_API_KEY        optional; without it the issue contains the raw numbers only
//   GITHUB_TOKEN, GITHUB_REPOSITORY  provided by GitHub Actions
//
// Flags:
//   --sample   use built-in sample data, print the issue body, don't create an issue
//   --dry-run  fetch real data, print the issue body, don't create an issue

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = process.argv.includes("--sample");
const DRY_RUN = SAMPLE || process.argv.includes("--dry-run");

const CUSTOM_EVENTS = [
  "case_study_view",
  "contact_section_view",
  "contact_email",
  "resume_download",
  "social_click",
  "project_click",
  "share_link_open",
];

// ---------------------------------------------------------------------------
// GA4 Data API
// ---------------------------------------------------------------------------

async function googleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) throw new Error(`Google token request failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function runReport(token, propertyId, body) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const json = await res.json();
  const dims = (json.dimensionHeaders || []).map((h) => h.name);
  const mets = (json.metricHeaders || []).map((h) => h.name);
  return (json.rows || []).map((r) => {
    const row = {};
    dims.forEach((d, i) => (row[d] = r.dimensionValues[i].value));
    mets.forEach((m, i) => (row[m] = Number(r.metricValues[i].value)));
    return row;
  });
}

const THIS_WEEK = { startDate: "7daysAgo", endDate: "yesterday", name: "this_week" };
const LAST_WEEK = { startDate: "14daysAgo", endDate: "8daysAgo", name: "last_week" };
const eventIs = (name) => ({ filter: { fieldName: "eventName", stringFilter: { value: name } } });

async function fetchGa4() {
  const propertyId = process.env.GA4_PROPERTY_ID;
  const saJson = process.env.GA4_SERVICE_ACCOUNT_JSON;
  if (!propertyId || !saJson) throw new Error("GA4_PROPERTY_ID and GA4_SERVICE_ACCOUNT_JSON must be set.");
  const token = await googleAccessToken(JSON.parse(saJson));

  const reports = {
    totals: {
      dateRanges: [THIS_WEEK, LAST_WEEK],
      metrics: ["activeUsers", "newUsers", "sessions", "screenPageViews", "engagementRate", "averageSessionDuration"].map((name) => ({ name })),
    },
    sources: {
      dateRanges: [THIS_WEEK],
      dimensions: [{ name: "sessionSource" }, { name: "sessionMedium" }],
      metrics: [{ name: "sessions" }, { name: "engagementRate" }],
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 10,
    },
    countries: {
      dateRanges: [THIS_WEEK],
      dimensions: [{ name: "country" }, { name: "city" }],
      metrics: [{ name: "activeUsers" }],
      orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
      limit: 10,
    },
    events: {
      dateRanges: [THIS_WEEK, LAST_WEEK],
      dimensions: [{ name: "eventName" }],
      metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: CUSTOM_EVENTS } } },
    },
    case_studies: {
      dateRanges: [THIS_WEEK],
      dimensions: [{ name: "customEvent:case" }],
      metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
      dimensionFilter: eventIs("case_study_view"),
    },
    share_links: {
      dateRanges: [THIS_WEEK],
      dimensions: [{ name: "customEvent:share_ref" }, { name: "country" }, { name: "date" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: eventIs("share_link_open"),
      limit: 50,
    },
    contact_methods: {
      dateRanges: [THIS_WEEK],
      dimensions: [{ name: "customEvent:method" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: eventIs("contact_email"),
    },
  };

  const out = {};
  for (const [key, body] of Object.entries(reports)) {
    try {
      out[key] = await runReport(token, propertyId, body);
    } catch (err) {
      // Usually a custom dimension that hasn't been registered in GA4 yet (see ANALYTICS.md).
      out[key] = { error: String(err.message).slice(0, 300) };
    }
  }
  return out;
}

function sampleData() {
  return {
    totals: [
      { dateRange: "this_week", activeUsers: 142, newUsers: 121, sessions: 171, screenPageViews: 198, engagementRate: 0.61, averageSessionDuration: 74.2 },
      { dateRange: "last_week", activeUsers: 96, newUsers: 88, sessions: 110, screenPageViews: 131, engagementRate: 0.55, averageSessionDuration: 61.8 },
    ],
    sources: [
      { sessionSource: "linkedin.com", sessionMedium: "referral", sessions: 84, engagementRate: 0.68 },
      { sessionSource: "(direct)", sessionMedium: "(none)", sessions: 51, engagementRate: 0.57 },
      { sessionSource: "google", sessionMedium: "organic", sessions: 24, engagementRate: 0.5 },
    ],
    countries: [
      { country: "Thailand", city: "Bangkok", activeUsers: 58 },
      { country: "Singapore", city: "Singapore", activeUsers: 21 },
      { country: "France", city: "Paris", activeUsers: 14 },
    ],
    events: [
      { eventName: "case_study_view", dateRange: "this_week", eventCount: 236, totalUsers: 97 },
      { eventName: "contact_section_view", dateRange: "this_week", eventCount: 41, totalUsers: 39 },
      { eventName: "contact_email", dateRange: "this_week", eventCount: 6, totalUsers: 5 },
      { eventName: "resume_download", dateRange: "this_week", eventCount: 11, totalUsers: 10 },
      { eventName: "social_click", dateRange: "this_week", eventCount: 17, totalUsers: 15 },
      { eventName: "share_link_open", dateRange: "this_week", eventCount: 3, totalUsers: 3 },
      { eventName: "contact_email", dateRange: "last_week", eventCount: 2, totalUsers: 2 },
    ],
    case_studies: [
      { "customEvent:case": "qmin", eventCount: 92, totalUsers: 92 },
      { "customEvent:case": "fwd", eventCount: 71, totalUsers: 71 },
      { "customEvent:case": "krungthai-axa", eventCount: 46, totalUsers: 46 },
      { "customEvent:case": "orange", eventCount: 27, totalUsers: 27 },
    ],
    share_links: [
      { "customEvent:share_ref": "acme-insurance", country: "Singapore", date: "20261125", eventCount: 2 },
      { "customEvent:share_ref": "vc-partner", country: "France", date: "20261127", eventCount: 1 },
    ],
    contact_methods: [{ "customEvent:method": "copy", eventCount: 5 }, { "customEvent:method": "mailto", eventCount: 1 }],
  };
}

// ---------------------------------------------------------------------------
// Claude analysis
// ---------------------------------------------------------------------------

function pageText() {
  const html = fs.readFileSync(path.join(here, "..", "..", "index.html"), "utf8");
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<\/(p|h\d|li|div|article|section)>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const SYSTEM = `You are the growth analyst for olivierodo.me, the personal portfolio of Olivier Rodomond, CTO of QMIN.
The site exists to build credibility with insurers, founders, investors and engineering leaders, and to turn
that attention into conversations (email, LinkedIn) and advisory or speaking requests.

Page structure, top to bottom: intro, credentials strip, four case studies (qmin, fwd, krungthai-axa, orange),
"What I bring", "Also" (open source, recognition), contact.

Custom events: case_study_view (case = which case study was on screen for 1.5s+), contact_section_view,
contact_email (method = copy | mailto), resume_download, social_click (network), project_click,
share_link_open (share_ref = the ?ref= tag Olivier put on a link he sent to someone).

Write the weekly digest as GitHub-flavored Markdown with exactly these sections:
## Summary - two or three sentences on what happened this week versus last week.
## Numbers - one compact table: metric, this week, last week, change.
## Funnel - visitors -> saw a case study -> reached contact -> contacted / downloaded résumé, with rates.
## Who came - sources and places that matter, and every share link that was opened (ref, where, when).
## Recommendations - at most three, ranked. Each names the exact part of the page to change and the
   change itself (for example new wording for a headline), the evidence for it, and the metric that will
   show whether it worked. Recommend nothing that the data doesn't support.

Rules: use only the numbers provided; when a report has an error or no rows, say so in one line instead
of guessing. With fewer than about 30 visitors, say the sample is small and keep conclusions tentative.
No preamble, no sign-off.`;

async function analyse(data, period) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "high" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content:
          `Period: ${period}\n\n<analytics>\n${JSON.stringify(data, null, 2)}\n</analytics>\n\n` +
          `<page_text>\n${pageText()}\n</page_text>\n\nWrite this week's digest.`,
      },
    ],
  });
  if (response.stop_reason === "refusal") {
    console.warn("Claude declined to write the digest; posting raw numbers only.");
    return null;
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  return text || null;
}

// ---------------------------------------------------------------------------
// GitHub issue
// ---------------------------------------------------------------------------

async function gh(method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

async function createIssue(title, body) {
  const repo = process.env.GITHUB_REPOSITORY;
  const owner = repo.split("/")[0];
  const label = await gh("POST", `/repos/${repo}/labels`, { name: "site-digest", color: "111111", description: "Weekly website analytics digest" });
  if (!label.ok && label.status !== 422) console.warn(`Could not create label: ${label.status}`);
  const res = await gh("POST", `/repos/${repo}/issues`, { title, body, labels: ["site-digest"], assignees: [owner] });
  if (!res.ok) throw new Error(`Issue creation failed: ${res.status} ${await res.text()}`);
  const issue = await res.json();
  console.log(`Created ${issue.html_url}`);
}

// ---------------------------------------------------------------------------

function fmtDate(d) {
  return d.toISOString().slice(0, 10);
}

function rawSection(data) {
  return `<details><summary>Raw data</summary>\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n</details>`;
}

async function main() {
  const end = new Date(Date.now() - 86400000);
  const start = new Date(Date.now() - 7 * 86400000);
  const period = `${fmtDate(start)} → ${fmtDate(end)}`;

  const data = SAMPLE ? sampleData() : await fetchGa4();
  let analysis = null;
  try {
    analysis = await analyse(data, period);
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) console.warn("ANTHROPIC_API_KEY was rejected; posting raw numbers only.");
    else if (err instanceof Anthropic.RateLimitError) console.warn("Claude rate limited; posting raw numbers only.");
    else if (err instanceof Anthropic.APIError) console.warn(`Claude API error ${err.status}; posting raw numbers only.`);
    else throw err;
  }

  const body = [
    analysis ?? "_No AI analysis this week (ANTHROPIC_API_KEY not set or the call failed). Raw numbers below._",
    "",
    rawSection(data),
    "",
    "<sub>Generated by the weekly site-digest workflow. Close this issue once you've read it.</sub>",
  ].join("\n");
  const title = `Site digest · ${period}`;

  if (DRY_RUN) {
    console.log(`# ${title}\n\n${body}`);
    return;
  }
  await createIssue(title, body);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
