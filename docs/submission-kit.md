# Submission kit

Drafts for the demo video, article and social posts. **Every team member must post their own.** Rewrite these in your own words: judges and readers can spot five identical posts. Each draft suggests a different angle per member.

---

## Demo video script (2–3 minutes, record a real run)

**0:00 – Hook.** "You clicked Reject cookies. Did the website listen? We built an agent that checks, and that gets smarter every time it runs."

**0:15 – Problem.** India's DPDP consent duties apply from about May 2027. Cookie tools list cookies but don't test whether Reject is honoured, and they forget everything between runs.

**0:30 – Scan 1, no memory.** Reset demo, scan Kirana Kart. Point at the timeline: "No memories yet." The agent explores the banner. Findings: analytics before consent, ad pixel after Reject, an unknown chat widget.

**0:55 – Teach it.** Approve the chat widget for all sites; confirm the ad pixel as a violation. "Saved to Hindsight."

**1:10 – Release 2.0, scan 2.** Timeline: "I know how to refuse this banner", "chat widget: approved vendor, from a team decision". Stats: needs attention drops; refusal via memory with 0 LLM calls. New session recorder flagged as **New since last scan**; the ad pixel shows under **Fixed**. Type the fix and save it.

**1:45 – A site it has never seen.** Scan Deccan Daily. It recognises the same banner vendor and refuses from memory, trusts the approved chat, and suggests the Kirana Kart fix for the same pixel bug.

**2:15 – Proof.** Ask memory (reflect profile). Learning curve. Optional: untick Use memory and rescan to show the difference.

**2:40 – Close.** "For a product team, that's a consent regression test that remembers your sites, for $50 a month."

---

## Article draft (about 600 words; post on dev.to, Hashnode or Medium)

**Title:** We built an agent that checks whether websites honour "Reject cookies", and remembers what it learns

Every cookie banner makes a promise: click Reject, and we won't track you. We wanted to know how often that promise holds, and whether an AI agent could check it for a web team on every release.

**The problem.** India's Digital Personal Data Protection Rules were notified in November 2025. The notice and consent duties apply from around May 2027. Most cookie tools inventory cookies, but few test behaviour, and none remember anything between runs. A developer checking by hand opens DevTools, clicks Reject and reads hundreds of requests, then does it all again next release.

**What ConsentProbe does.** It opens the page three times in clean Playwright browsers: touching nothing, accepting, and refusing like a visitor would. It captures every request and cookie and classifies third parties. Then it reports vendors that track before consent or keep tracking after Reject, with the exact request as evidence.

**Where memory comes in.** We used Hindsight as the agent's long-term memory, and it changed the product more than we expected:

- *It remembers how to refuse a banner.* The first time, it explores. Next time, it replays the path it learned, and it even reuses that path on another site that uses the same banner vendor.
- *It remembers team decisions.* Approve the support-chat widget once, for all sites, and the agent never asks again. It cites the decision and its date.
- *It remembers history.* After a release it separates what is new from what was already known, and it notices what got fixed.
- *It remembers fixes.* When we told it how we fixed an ad pixel on one site, it suggested the same fix when the same bug appeared on our other site.

We store each memory with structured metadata, so the agent can act on it exactly (like a click path or a vendor decision). Hindsight's recall still finds the right memories across sites, and `reflect` writes a profile of everything the agent knows about a site.

**What we measured.** The dashboard plots, for each scan, how many items needed a human and how many memory handled. In our demo the second scan needed noticeably less human review than the first. *(Replace with your own numbers from your run.)*

**What we learned.** (Add one lesson from your own part of the build.)

**Links:** GitHub repo, demo video.

---

## Social post drafts (LinkedIn or X), one angle per member

**Member 1, the product story.**
You clicked "Reject cookies". Did the website listen? At #HackWithHyderabad 4.0 we built ConsentProbe, an AI agent that tests whether websites honour your consent choice, and remembers what it learns with @Hindsight memory. Second scan: less human review, regressions flagged automatically. Demo + repo ↓

**Member 2, the memory angle.**
Most AI agents forget everything between runs. Ours doesn't. ConsentProbe uses Hindsight to remember how to refuse each cookie banner, which vendors our team approved, and which fixes worked, then reuses them on sites it has never seen. Built at #HackWithHyderabad.

**Member 3, the engineering angle.**
How do you prove a website ignored "Reject"? Three clean Playwright browsers (no action / accept / reject), every request captured, third parties classified, identifiers detected. Then an agent with Hindsight memory explains each issue and suggests the fix that worked last time. #HackWithHyderabad

**Member 4, the India / DPDP angle.**
India's DPDP consent rules apply from about May 2027. We built ConsentProbe so product teams can run a consent regression test on every release, with an agent that remembers their sites and decisions. #HackWithHyderabad #DPDP

**Member 5–6, what I learned.** Write two lines on the part you built and one surprise.

---

## Per-member video (30–60 s each)

Each member records a short selfie or screen video on what they built and one thing they learned. Don't reuse the team demo video.
