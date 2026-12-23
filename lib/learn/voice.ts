/**
 * What each clip in public/audio/learn says (LRN-004). The page shows this text
 * as the transcript, so change the recording whenever a script changes:
 * `node scripts/learn-voice.mjs`.
 */
export const voiceScripts: Record<string, string> = {
  'what-is-scholarcal': `It's Sunday night. Your lab report is in Canvas, your shift is in Google Calendar, and a classmate wants to know when you're free.

ScholarCal puts all of that in one calendar. Ask for two hours before Thursday, in your own words, and have it show you the times before anything is added.

You can also bring your own AI agent. You decide whether it can only read your calendar, or make changes too.

And when you need to meet someone, your agents can compare availability while the rest of your calendars stay private.

ScholarCal. One calendar, for you and your agent.`,
  'scholarcal-and-web3': `Most people meet Web3 through a coin. We think it should also help you find an hour to study with a friend.

So here's what ScholarCal adds today. When you pair with a friend, your ScholarCal agent has its own decentralized identifier and a signing key, so the other agent can check who's asking. On the web, you can sign in with a wallet. And our source code is public, so you can run ScholarCal on your own computer, with your own Supabase project.

Your schedule isn't stored on a blockchain. It's personal, and it doesn't need public proof.

There's more to build. Next, we want your own copy to schedule with friends on ours. That part isn't ready yet.`,
  'scholarcal-for-students': `Five syllabi. One part-time job. And a group project.

Start by connecting Canvas with its private calendar link. You never share your school password.

Next, turn those due dates into time. Ask for four study sessions that avoid your shifts, and check the times before they're added.

Later in the semester, flip through flashcards made from your notes, or pair agents with a classmate to find a time to meet.

Start small. Connect Canvas, and plan one study block this week.`,
  'scholarcal-for-developers': `Your agent can write code. But does it know what your Friday looks like?

ScholarCal gives it a calendar. Connect through MCP, call the REST API from your own app, or use A2A to schedule with an agent you've paired with.

Start with a read-only key. Ask what's on Friday, and check the answer. Add write access when you trust it.

Then pick a small project, and build something your classmates would use.`,
  'what-is-web3': `When you graduate and your campus login expires, what can you take with you?

Web3 is a group of ideas about keeping more control of your online identity and records. A common approach is a blockchain: a shared history that many computers can check.

It has limits. Public records are hard to erase, and you still need copies of your own work. So before you put anything there, ask who might read it in five years.`,
  'how-blockchains-work': `Two students tap Reserve on the last seat in a workshop. Which request counts?

A blockchain answers by putting requests in one agreed order. They're grouped into blocks, and each block points back to the one before it. Change an old block, and the link breaks.

In this article, you'll follow that link between two real Ethereum blocks. You don't need a wallet.`,
  'digital-ownership': `A club asks you to claim a badge. Your wallet asks for permission to spend tokens. Which message do you believe?

Read the wallet. Connecting, signing in, and approving spending are three different things. If you can't explain what you're granting, cancel.

And never share your recovery phrase. No club, app, or support team needs it.`,
  'web3-for-students': `You can explore Web3 this week without buying anything.

Chart what happened in two real blocks. Redesign a confusing sign-in screen. Or improve one paragraph of a public guide.

Pick one, set aside an hour, and show your draft to a classmate. Their questions are the best part of the project.`,
  'set-up-your-agent': `Let's connect your first agent.

Create a key in Settings, under API Keys. Keep read access, and uncheck write. Put the key in your app's private settings, never in the chat.

Then ask your agent to find two gaps for a problem set, and compare its answer with your calendar. With that key, it can suggest times, but it can't change your calendar.`,
  'agent-harnesses': `An agent harness is the software around an AI model. It runs the conversation, uses tools, and handles permissions.

Use the Claude desktop app to talk through your week. Try Claude Code or Codex when you also want help with a project.

The ScholarCal companion can connect the apps it finds on your computer. Then ask each one the same question, and check the answer.`,
  'message-your-agent': `Your project is on your desktop at home, and you're on campus with your laptop.

With the ScholarCal companion on both, you can send a job from your laptop to Codex or Claude Code on your desktop, and read the answer when it's done.

Start with something small that doesn't touch your files. And if you'd like to check each job first, turn on Ask me before a job starts here.`,
  'agent-to-agent': `You're free at three or four. Sam can only do four. How many messages should that take?

Pair your ScholarCal agents with a private invite. Your agent proposes times, and Sam picks one or suggests another.

Sam doesn't see what's happening at three. And pairing doesn't give anyone access to your files.`,
  'syllabus-to-calendar': `Your syllabus has twelve pages, and one deadline hidden in a paragraph about office hours.

Attach the file in the ScholarCal assistant, and ask for every exam and assignment. Ask it to show you the list before adding anything.

Then check the dates against the file, especially the year, and anything that just says week six.`,
  'canvas-study-plan': `Canvas can tell you a paper is due on Friday. It can't tell you when you'll write it.

Copy your private calendar feed link from Canvas, and paste it into ScholarCal, under Settings, Integrations. Keep that link to yourself.

Then ask for three study blocks before Friday, and check that they fit your week before they're added.`,
  'student-tools': `The lecturer is on the next slide, and you're still copying the last diagram.

Ask if you can record. Then let ScholarCal turn the lecture into a transcript and a summary you can edit.

Every note has a drawing board, for the things words can't explain. You can also mark up a PDF.

On the Pro plan, your own AI agent can search your notes by meaning, even when you've forgotten the exact word.

Start with one course. Record one lecture, fix one summary, and draw one diagram.`,
  'what-is-blockchain': `Six neighbors share a tool library, and each keeps a copy of the same notebook. If someone quietly edits a page, the other five copies show it.

A blockchain works a bit like that, with computers doing the comparing.

It's known for cryptocurrency, but it has other uses. A university can issue a diploma that employers can check. A store can trace a box of mangoes. And you can show that a file existed before a certain date.

It isn't always the right tool. If one organization you trust can keep the record, a normal database is usually simpler.`,
  'build-with-us': `It's eleven at night. Your project is due tomorrow, and your AI plan just ran out. Three friends have computers sitting idle. What if each of them could take a piece?

That's what we want to build at ScholarCal. We intend to use smart contracts, so agents can find work, agree on what done means, and share a large job. It isn't ready yet, and that's why we're asking for help.

Our code is public. Open an issue, send a pull request, or just tell us what confused you.

The rules for how agents work together are being written now. Come and write them with us.`,
}
