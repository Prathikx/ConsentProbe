# ConsentProbe

**The privacy QA agent that remembers your websites.**

You clicked "Reject cookies". Did the website listen? ConsentProbe finds out. It visits a site three times in clean browsers: touching nothing, clicking Accept, and refusing cookies the way a visitor would. It records every network request and flags trackers that run before consent or keep running after Reject. With [Hindsight](https://github.com/hindsightai/hindsight) memory it gets better with every scan. It remembers:

- how to refuse each site's banner,
- which vendors your team approved,
- which issues were already known,
- which fixes worked.

So each release check takes less of your team's time.

Built for Hack With Hyderabad 4.0 (Hindsight track).

## Why a team would pay $50 a month

India's DPDP Rules were notified in November 2025, and the notice and consent duties apply from about May 2027. Commercial cookie tools mostly *list* cookies. They don't test whether a "Reject" click is honoured, and they forget everything between runs. Checking this by hand means opening DevTools and reading hundreds of requests on every release.

For a product team, ConsentProbe is a consent regression test that:

- re-checks every release and reports only what changed;
- never re-asks about vendors you already approved;
- suggests the fix that worked last time, even when the issue shows up on a different site.

## How memory makes the agent smarter

| What it remembers (Hindsight `retain`) | How it uses it next time (`recall`, `reflect`) | What you see |
|---|---|---|
| The exact clicks that refused a site's banner, and the banner vendor | Replays the remembered path instead of exploring; reuses it on *other* sites with the same banner vendor | Refusal by "memory", 0 LLM calls, faster |
| Team decisions: approved vendor, not a tracker, confirmed violation (one site or all sites) | Applies them automatically, citing the decision and its date | "Handled from memory" goes up, "needs your attention" goes down |
| Each issue when first detected, and when it was resolved | Labels issues **New since last scan** or **Known since …**; notices fixes | Regressions stand out after a release |
| Fixes the team describes ("moved the pixel inside the consent callback") | Suggests the same fix for similar issues, on any site | "Learned from an earlier fix" on the finding |
| Everything above | `reflect` writes a profile of the site's consent setup | "What I know about this site" panel |

The dashboard's **Learning curve** plots, per scan, how many items needed a human versus how many memory handled. The **Use memory** toggle runs the same scan with no memory, so you can compare the two directly.

## Architecture

```
Browser dashboard (public/)  ──SSE──>  Express server (src/server.js)
                                            │
                     ┌──────────────────────┼──────────────────────────┐
                     ▼                      ▼                          ▼
          Agent loop (src/agent)     Scanner (src/scan)          Hindsight (memory)
          observe → recall →         Playwright, 3 clean          retain / recall / reflect
          act → judge → retain       contexts, request capture,   one bank per team
                     │               banner agent, classifier
                     ▼
          LLM (OpenAI-compatible: Groq, Gemini, OpenAI…)
          picks banner controls when no rule applies, explains findings, reuses remembered fixes
```

- `src/scan/runner.js`: three runs (no action / Accept / Reject then reload), with every request and `Set-Cookie` captured.
- `src/scan/navigator.js`: the refusal agent. It tries remembered paths first, then known consent-platform buttons and reject wording. If those fail, the LLM reads the visible controls and picks the next click, and never clicks "accept".
- `src/scan/classify.js`: first or third party, tracker category from a curated list (`src/data/trackers.json`), and identifiers in URLs and cookies.
- `src/scan/findings.js`: one finding per vendor host: *tracks before consent*, *keeps tracking after Reject*, plus site-level problems (no banner, no way to refuse).
- `src/agent/agent.js`: the agent loop and what it retains.
- `src/agent/memory.js`: the Hindsight client. The bank is created with a retain mission and a reflect mission, memories carry structured metadata and tags, and retains are batched.
- `demo-sites/`: two fictional sites on `*.localhost`, with planted consent bugs and two releases, so the demo runs offline and names no real company.

The agent still works with no LLM (rules only) or no memory (it starts from zero each time), and the dashboard shows which mode is active.

## Run it

Requirements: Node 20+.

```bash
npm install
npm run setup            # downloads Playwright's Chromium
cp .env.example .env     # then fill in the keys below
npm start                # http://localhost:4300
```

**Memory (pick one):**
- **Hindsight Cloud:** sign up at [ui.hindsight.ai](https://ui.hindsight.ai) and set `HINDSIGHT_URL=https://api.hindsight.ai` and `HINDSIGHT_API_KEY=...`
- **Local server:** set `LLM_API_KEY` (Groq works), then run `npm run memory:local` in a second terminal. It installs and starts `hindsight-api` on port 8888; this needs [uv](https://docs.astral.sh/uv/).

**LLM:** `LLM_API_KEY` for Groq (free tier at console.groq.com), or point `LLM_BASE_URL` / `LLM_MODEL` at any OpenAI-compatible API.

`npm run smoke` scans both demo sites without memory or an LLM, as a quick health check.

## Demo walkthrough (about 3 minutes)

1. **Reset demo and memory.** Scan **Kirana Kart** (release 1.0). The agent has no memories. It explores the banner ("Manage choices" → "Reject all"). It finds analytics running before consent, an ad pixel firing after Reject, and an unknown chat widget.
2. **Triage:** *Approve vendor* on `chat.localhost` (all our sites: "support chat, covered by contract"); *Confirm violation* on the ad pixel. Each decision is saved to Hindsight.
3. Switch Kirana Kart to **release 2.0** and scan again. It refuses the banner from memory, with no exploration and no LLM call. It auto-approves the chat widget, marks analytics as *Known since …*, and shows the ad pixel under **Fixed since the last scan**. The new session recorder stands out as **New since last scan**. Type what fixed the pixel and save it to memory.
4. Scan **Deccan Daily**, a site it has never visited. It recognises the same ConsentKit banner and refuses it from memory. It already trusts the team-approved chat widget, and it suggests the Kirana Kart fix for the same ad-pixel bug.
5. Click **Ask memory** for the site profile, untick **Use memory** and rescan to show the difference, and point at the learning curve.

## Limits

- ConsentProbe tests one page per scan, with the vendor list we curated. It flags *possible* consent problems and is not legal advice. India's DPDP Act has no cookie-specific rule; findings map to its general consent duties (s.6).
- Real sites change between visits (ad rotation, A/B tests), so treat a single run as a signal, not proof.

## Team

Hack With Hyderabad 4.0. Add team members and roles here.

MIT licence.
