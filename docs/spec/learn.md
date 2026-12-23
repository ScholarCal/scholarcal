# Learn: articles, guides and search goals

scholarcal.com/learn holds articles and step-by-step guides that ship with the site (`lib/learn`). The [blog](./blog.md) holds dated posts from the database. Both are in the site header.

## Decisions (Ethan, 2026-12-22)

- The blog and Learn are linked from the site header as well as the footer.
- Each lesson has a search goal, and a short voice summary with quiet music that plays only when someone presses play.
- “What is Blockchain?” covers uses beyond cryptocurrency. “Build Web3 with us” invites developers and agents to open issues and pull requests, and explains how ScholarCal intends to use smart contracts to share work. Both may use the term “smart contract”.
- Guides show the real interface, with invented data.
- Lessons are listed in reading order for a newcomer: what ScholarCal is, studying with it, agents, then Web3. The invitation to contribute comes last. Place a new lesson after the ideas it depends on.
- Lessons use current artwork only. A lesson without artwork shows a drawn cover until an image is supplied.

## Requirements

| ID | Contract |
|---|---|
| LRN-001, LRN-002 | See `MASTER_SPEC.md`. |
| LRN-003 | Every lesson MUST have a unique title, a description of at most 170 characters, a canonical URL, Open Graph `article` data, Article and BreadcrumbList JSON-LD and at least one onward link. Copy MUST describe only features people can use today, name plans as plans, and contain no real person's contact details, addresses or machine names. |
| LRN-004 | Every lesson MUST have a recorded summary at `/audio/learn/<slug>.mp3` and its full transcript on the page. Audio MUST NOT autoplay or download before play is pressed, and the page MUST say the voice and music are AI-generated. |
| LRN-006 | See `MASTER_SPEC.md`. |
| LRN-007 | Every Learn page MUST show a player that plays the lesson summaries as a playlist, in the order the Learn page lists them. The visitor MUST be able to move it by dragging or with the arrow keys, minimize it, play, pause, seek, skip and pick a lesson. Moving it MUST NOT take it off screen. It MUST remember where it was put on that device and keep playing between Learn pages. Until it is moved, the minimized player rides above the footer like the “Ask me” launcher (MKT-005). Nothing plays or downloads before the visitor presses play. After that, the next clip starts when one ends. Only one recording plays at a time. The player is added alongside each lesson's own recording and doesn't replace it (owner request, 2026-12-22). |
| LRN-005 | Each lesson MUST have one target search phrase in the table below, and no two lessons may share one. |

## Search goals

The phrases are our choices, checked by eye against current results on 2026-12-22. We don't have search volumes for them.

| Lesson | Target phrase | Reader |
|---|---|---|
| canvas-study-plan | study plan from canvas | Student with deadlines in Canvas |
| syllabus-to-calendar | turn a syllabus into calendar events | Student in week 1 |
| scholarcal-for-students | how to plan your semester | Student |
| web3-for-students | web3 projects for students | Student building a portfolio |
| what-is-web3 | what is web3 for students | Beginner |
| how-blockchains-work | how do blockchains work with an example | Beginner |
| digital-ownership | what do you control with a crypto wallet | Beginner with a first wallet |
| set-up-your-agent | connect an ai agent to your calendar | Agent user |
| agent-harnesses | what is an agent harness | Agent user |
| message-your-agent | message codex on another computer | Developer |
| agent-to-agent | a2a scheduling between ai agents | Developer |
| scholarcal-for-developers | calendar mcp server for ai agents | Developer |
| what-is-scholarcal | what is scholarcal | Anyone who heard the name |
| scholarcal-and-web3 | web3 calendar | Web3 reader |
| what-is-blockchain | what is blockchain used for besides cryptocurrency | Beginner |
| student-tools | ai lecture notes with a drawing board | Student |
| build-with-us | contribute to open source web3 ai agents | Developer |

**What the results look like now**

- *Study plan from Canvas:* results explain how to add the feed to Google Calendar and stop there. This is our best opening, because the guide continues into planning.
- *Syllabus into calendar events:* crowded with dedicated syllabus apps. Expect slow progress.
- *Web3 projects for students:* mostly posts about earning money. Ours costs nothing and sells nothing.

**Targets**

| By | Goal |
|---|---|
| 30 days after launch | Google has indexed /learn and every lesson |
| 90 days | Every lesson has search impressions, and three target phrases reach the top 20 |
| 180 days | Two target phrases reach the top 10, and Learn brings sign-ups we can count |

**How we check:** once a month, read impressions, clicks and average position per /learn page in Google Search Console. Rewrite the title and first paragraph of any lesson that gets impressions but few clicks. Merge or replace a lesson with no impressions after 180 days.

**Owner step:** submit `https://scholarcal.com/sitemap.xml` in Search Console after launch.

## Changing a lesson

1. Edit the text in `lib/learn`. If the summary changes too, edit `lib/learn/voice.ts`.
2. Delete that lesson's file in `public/audio/learn` and run `scripts/learn-voice.mjs` with `ELEVENLABS_API_KEY` set. It uses paid credits.
3. For new artwork, add a 1280×720 WebP at `public/images/learn/<slug>.webp` and remove the slug from `withoutArtwork` in `lib/learn/library.ts`.
4. For a new app screen, use a demo account with invented data and number the controls in the order the step uses them. Save it in `public/images/learn/steps` and add a `shot` to the section. Retake it when that screen changes.
