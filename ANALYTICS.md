# Analytics & weekly digest

How olivierodo.me measures what visitors do, and how a weekly agent turns that into a GitHub issue.

## What's tracked

GA4 is loaded by `assets/js/track.js`. It stays switched off until `index.html` has a real measurement ID in `<html data-ga="G-...">`.

| Event | When | Parameters |
| --- | --- | --- |
| `case_study_view` | A case study is at least half on screen for 1.5 s (counted once per visit) | `case` (`qmin`, `fwd`, `krungthai-axa`, `orange`), `position` |
| `contact_section_view` | The contact section comes into view | — |
| `contact_email` | The email is copied or a `mailto:` link is clicked | `method` (`copy`, `mailto`) |
| `resume_download` | The résumé PDF link is clicked | `location` |
| `social_click` | LinkedIn or the GitHub profile is clicked | `network`, `location` |
| `project_click` | Any other outbound link (open-source projects, etc.) | `project`, `url` |
| `share_link_open` | Someone opens a `?ref=` link you sent | `share_ref` |

GA4's own enhanced measurement adds page views, scroll depth, sources and countries.

### Share links

Put `?ref=<name>` on any link you send, for example `https://olivierodo.me/?ref=acme-insurance` or `?ref=linkedin-post-nov`.

- The visit records a `share_link_open` event, and every later event in that visit carries `share_ref=acme-insurance`.
- The `?ref=` part is then removed from the address bar, so it isn't forwarded by accident.
- Use lowercase letters, digits, `-` and `_`, up to 40 characters.

### Privacy

- Ads storage is always denied.
- Visitors whose time zone is in Europe see a small Accept / Decline bar, and nothing is stored until they accept.
- Everyone else is counted by default.
- The choice is remembered in `localStorage`.

## One-time setup

### 1. Create the GA4 property
1. Go to [analytics.google.com](https://analytics.google.com) → Admin → Create property → **Web** stream for `https://olivierodo.me`.
2. Copy the **Measurement ID** (`G-…`) into `index.html`: `<html lang="en" data-ga="G-…">`.

### 2. Register the custom dimensions
Go to GA4 Admin → **Custom definitions** → Create custom dimension. Without this step the digest can't break events down.

| Dimension name | Scope | Event parameter / user property |
| --- | --- | --- |
| Case study | Event | `case` |
| Share ref | Event | `share_ref` |
| Share ref (user) | User | `share_ref` |
| Contact method | Event | `method` |
| Social network | Event | `network` |
| Click location | Event | `location` |
| Project | Event | `project` |

### 3. Give the weekly agent read access
1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the **Google Analytics Data API**.
2. Create a **service account** and download a JSON key for it.
3. In GA4 Admin → Property access management, add the service account's email as a **Viewer**.

### 4. Add the repository secrets
In GitHub, go to the repo → Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
| --- | --- |
| `GA4_PROPERTY_ID` | The numeric property ID (Admin → Property details), not the `G-` ID |
| `GA4_SERVICE_ACCOUNT_JSON` | The whole JSON key file |
| `ANTHROPIC_API_KEY` | Optional. Without it the issue contains only the raw numbers, with no analysis |

## The weekly digest

`.github/workflows/site-digest.yml` runs every Monday at 07:47 Bangkok time. You can also start it by hand from the Actions tab (Run workflow). It runs `scripts/digest/digest.mjs`, which:

1. Pulls this week and last week from GA4: totals, sources, places, the custom events, case-study views, share links and contact methods.
2. Sends the numbers and the current page text to Claude, which writes a summary, a numbers table, the funnel (visitors → case study → contact → contacted), who came (including every share link that was opened), and up to three ranked, evidence-based recommendations.
3. Opens a GitHub issue labelled `site-digest` and assigned to you, so it shows up in your GitHub notifications.

To run it locally:

```bash
cd scripts/digest && npm ci
node digest.mjs --sample     # built-in sample data, prints the issue, posts nothing
node digest.mjs --dry-run    # real GA4 data (needs the env vars), posts nothing
```

> GitHub pauses scheduled workflows in a repository with no commits for 60 days. If the digests stop, re-enable the workflow from the Actions tab.
