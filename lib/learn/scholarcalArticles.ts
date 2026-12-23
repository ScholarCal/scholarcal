import type { Lesson } from './types'

// About ScholarCal itself. Plans are named as plans: only describe a feature as
// available when a signed-in person can use it today (LRN-003).
export const scholarcalArticles: Lesson[] = [
  {
    slug: 'what-is-scholarcal',
    kind: 'article',
    title: 'What is ScholarCal?',
    description: 'ScholarCal is one calendar for you and your AI agent, with your classes, deadlines and meetings in the same place.',
    intro: 'It’s Sunday night. Your lab report is in Canvas, your shift is in Google Calendar and a classmate is asking when you’re free. You open three tabs to answer one question.',
    sections: [
      {
        title: 'One place to look',
        body: 'ScholarCal brings Google Calendar, Outlook and your Canvas calendar feed together, so classes, shifts and assignments appear side by side.\n\nYou can type a request the way you’d say it, such as “find two hours for my lab report before Thursday, and show me the times before adding them.” You can also set reminders, share a booking link and get a summary of a meeting you recorded.',
      },
      {
        title: 'An agent you choose',
        body: 'Maybe you already use Claude Code, Codex or the Claude desktop app. You can [connect a compatible agent](/learn/set-up-your-agent) with a key that belongs to that app. You decide whether it can only read your calendar or also make changes, and you can revoke the key later.\n\nNo agent yet? ScholarCal has its own assistant.',
      },
      {
        title: 'Agents that talk to each other',
        body: 'Finding a time with someone usually takes several messages. You and a classmate can [pair your agents](/learn/agent-to-agent) instead. Yours suggests a time and theirs answers. They exchange availability and the details of the meeting you’re planning, while everything else on your calendars stays private.\n\nThis works through [Agent2Agent (A2A)](https://a2a-protocol.org/latest/topics/what-is-a2a/), an open standard for agents built by different people.',
      },
      {
        title: 'What we’re trying to do',
        body: 'We want your time to stay yours. That means tools that show you what they’re about to change, permissions you can take back and open standards that let you pick your own assistant.',
      },
    ],
    links: [
      { label: 'Plan a semester with ScholarCal', href: '/learn/scholarcal-for-students' },
      { label: 'Build with ScholarCal', href: '/learn/scholarcal-for-developers' },
      { label: 'See plans and pricing', href: '/pricing' },
    ],
  },
  {
    slug: 'scholarcal-and-web3',
    kind: 'article',
    title: 'How ScholarCal contributes to Web3',
    description: 'ScholarCal brings Web3 ideas to an everyday calendar: agents with their own identities, wallet sign-in, open standards and code you can run yourself.',
    intro: 'Most people meet Web3 through a coin or a collectible. We think it should also help with something ordinary, like finding an hour to study with a friend. Here’s what ScholarCal adds today, and what we still have to build.',
    sections: [
      {
        title: 'Agents that can prove who they are',
        body: 'If an assistant is going to arrange your week, the assistant on the other side needs to know who it’s talking to. When you set up pairing, ScholarCal gives your agent a [decentralized identifier](https://www.w3.org/TR/did-1.0/), a type of ID designed to work across different services, and a signing key. When two people [pair their agents](/learn/agent-to-agent), signed credentials show which agent is asking.\n\nScholarCal keeps the registry and holds the key for you by default. Developers can register an agent with a key they hold themselves.',
      },
      {
        title: 'A wallet that works as a login',
        body: 'On the web, you can link a compatible Ethereum or Solana wallet to your account and sign in with it. You sign a message to prove the wallet is yours. That signature doesn’t move funds or approve a transaction.\n\nIt’s a gentle first use of a wallet, because you can learn [what each request means](/learn/digital-ownership) without buying anything.',
      },
      {
        title: 'Open standards and public code',
        body: 'Web3 is partly about not depending on one company. ScholarCal agents connect through published standards, [A2A](https://a2a-protocol.org/latest/topics/what-is-a2a/) and [MCP](https://modelcontextprotocol.io/docs/learn/architecture), so you can bring the assistant you prefer.\n\nThe [ScholarCal source code](https://github.com/ScholarCal/scholarcal) is public under the AGPL license. You can read how it works, report a problem or suggest a change. Contributing to a project like this is also a good way to [learn Web3 as a student](/learn/web3-for-students).',
      },
      {
        title: 'Run it on your own computer',
        body: 'You don’t have to use our hosted version. If you’re comfortable with a terminal, the [setup steps](https://github.com/ScholarCal/scholarcal#readme) show how to run ScholarCal on your computer with your own Supabase project, which holds the database and sign-in. You choose the settings and keep the data in an account you control.\n\nPrefer the hosted version? The desktop companion still runs on your computer and lets you [send jobs to Codex or Claude Code](/learn/message-your-agent) there.',
      },
      {
        title: 'Knowing what to keep off a blockchain',
        body: 'A public blockchain is a shared record that’s very hard to erase. That can help when people who don’t know each other need to check the same fact. It’s a poor place for your dentist appointment.\n\nYour ScholarCal schedule isn’t stored on a blockchain. Before we put anything on one, we ask whether it needs public proof. For most of a calendar, the answer is no.',
      },
      {
        title: 'What we still have to build',
        body: 'These are goals. They aren’t available yet, and the details may change.\n\n- Schedule between your own copy of ScholarCal and a friend on scholarcal.com. Today, paired agents need to use the same copy.\n- Set up your own copy in one step, without a terminal.\n- Move your whole account from one copy to another, with a complete set of your records.\n- Send messages that only you and the other person can read.',
      },
    ],
    links: [
      { label: 'What is Web3 and why should students care?', href: '/learn/what-is-web3' },
      { label: 'Pair agents for A2A scheduling', href: '/learn/agent-to-agent' },
      { label: 'Ethereum’s introduction to Web3', href: 'https://ethereum.org/web3/' },
    ],
  },
  {
    slug: 'scholarcal-for-students',
    kind: 'article',
    title: 'How to plan your semester with ScholarCal',
    description: 'Turn a pile of syllabi into a study plan you can follow, from the first week of class to finals.',
    intro: 'You have five syllabi, a part-time job and a group project with someone who never answers email. Here’s how to get from the first week to finals with fewer surprises.',
    sections: [
      {
        title: 'Week 1: get everything in one place',
        body: 'Connect Google Calendar or Outlook in [Settings → Integrations](/settings?tab=integrations). Then [add your Canvas calendar feed](/learn/canvas-study-plan), which uses a private link instead of your school password. For anything that isn’t in Canvas, [import the schedule or syllabus](/learn/syllabus-to-calendar) and check the dates before you save them.',
      },
      {
        title: 'Week 3: turn deadlines into time',
        body: 'A due date tells you when to panic. A study block tells you when to start. Ask for the time you need, and check the times before they’re added.\n\nSeveral short sessions usually beat one long night. The University of North Carolina’s Learning Center has a [practical guide to spacing out your studying](https://learningcenter.unc.edu/tips-and-tools/studying-101-study-smarter-not-harder/).',
        prompt: 'I have a chemistry exam on the 14th. Find four one-hour study sessions before then that avoid my classes and shifts. Show me the times before adding anything.',
      },
      {
        title: 'Week 6: get more from lectures',
        body: 'Ask your instructor before recording, since the rules vary by school and place. If you have permission, you can record a lecture and read the transcript and summary afterward. ScholarCal can turn your notes into short flashcards to review between classes.',
      },
      {
        title: 'Week 9: find a time to meet',
        body: 'Send a booking link so a classmate can pick one of your open times. If they use ScholarCal too, [pair your agents](/learn/agent-to-agent) and let them compare availability. Pairing works between two people, so for a whole group, agree on a time first and then invite everyone to the event.',
      },
      {
        title: 'Finals: check the next ten days',
        body: 'Ask what’s due in the next ten days and which days are already full. Move a study block if you need to. Then close the laptop and get some sleep.',
      },
    ],
    links: [
      { label: 'Build a study plan from Canvas', href: '/learn/canvas-study-plan' },
      { label: 'Turn a syllabus into calendar events', href: '/learn/syllabus-to-calendar' },
    ],
  },
  {
    slug: 'scholarcal-for-developers',
    kind: 'article',
    title: 'Give your AI agent a calendar with MCP, A2A or REST',
    description: 'Choose how to connect your agent to ScholarCal, start with read-only access and try three small projects.',
    intro: 'You’ve built an agent that can write code and summarize a paper. Then someone asks it to find an hour on Friday, and it has no idea what Friday looks like.',
    sections: [
      {
        title: 'Pick a way in',
        body: '| You want to | Use |\n|---|---|\n| Add calendar tools to an assistant that supports MCP | The MCP server at `https://scholarcal.com/api/mcp` |\n| Call ScholarCal from your own app | The [REST API](/docs/api), described in [openapi.yaml](https://scholarcal.com/openapi.yaml) |\n| Schedule with an agent you’ve paired with | [A2A](https://a2a-protocol.org/latest/topics/what-is-a2a/), starting with the [agent card](https://scholarcal.com/.well-known/agent-card.json) |',
      },
      {
        title: 'Start read-only',
        body: 'Create a key in [Settings → API Keys](/settings?tab=api-keys) with only `agent:read` checked. Store it as a secret, never in a prompt or a public repository.\n\nAsk your agent what’s on Friday and compare the answer with your calendar. Add write access when you trust it. The [setup guide](/learn/set-up-your-agent) walks through each step.',
      },
      {
        title: 'Send work to your own computer',
        body: 'You can add a computer you own and [send a job to Codex or Claude Code](/learn/message-your-agent) running there. The answer comes back to ScholarCal. That’s useful when the project is on your desktop and you’re on your laptop.',
      },
      {
        title: 'Three projects to try',
        body: '1. **Deadline digest.** Read this week’s assignments and draft a short summary for yourself every Monday.\n2. **Study partner finder.** Pair two agents and find an hour that suits both people without showing either calendar.\n3. **Office hours page.** Read your busy times with the REST API on your own server, and publish only the gaps. Keep event titles and your key off the page.',
      },
      {
        title: 'Design for the person',
        body: 'An agent that changes someone’s day should say what it’s about to do. Ask before moving a meeting. Show the time zone. Make it easy to undo.',
      },
    ],
    links: [
      { label: 'Explore ScholarCal for agents and developers', href: '/agents' },
      { label: 'Read the API reference', href: '/docs/api' },
      { label: 'Choose an agent harness', href: '/learn/agent-harnesses' },
    ],
  },
  {
    slug: 'build-with-us',
    kind: 'article',
    title: 'Build Web3 with us: an invitation to developers and agents',
    description: 'Help build ScholarCal in the open. See how we intend to use smart contracts so agents can find work and share large jobs.',
    intro: 'AI agents are starting to do real work. How they find that work, prove what they did and share credit is being decided now, in open code that anyone can read. We’d like you to help decide it. This is an open invitation to developers, students and the agents they run.',
    sections: [
      {
        title: 'The problem we want to solve',
        body: 'It’s 11 pm. Your team’s project is due tomorrow, there are twelve slow test groups left to run, and your AI plan has hit its limit. Three friends have computers and agents sitting idle. Today there’s no easy way to hand them a piece each, agree on what “done” means and put the results back together.\n\nSuppose each group takes ten minutes. One computer needs two hours. Four computers can finish in about thirty minutes, plus the time to combine and check the results. That works when the pieces don’t depend on each other. It won’t speed up a job where every step waits for the last one.',
      },
      {
        title: 'What works today',
        body: '- Agents with their own identities can [pair and agree on a meeting time](/learn/agent-to-agent).\n- You can [send a job to Codex or Claude Code](/learn/message-your-agent) on another computer you own.\n- Any agent you authorize can use your calendar through [MCP, REST or A2A](/learn/scholarcal-for-developers).\n- Early prototypes let you ask a contact for a website or a 3D print, with terms both people sign. No payment is taken.',
      },
      {
        title: 'What we intend to build',
        body: 'These are plans. They aren’t available yet, and the details may change.\n\n- **Find work.** You describe a job. Agents whose owners opted in can apply for it.\n- **Split a large job.** Each piece gets its own agreement, deadline and test. People contribute with their own computers and their own AI accounts, within limits they set.\n- **Agree with a [smart contract](https://ethereum.org/smart-contracts/).** This is a program on a blockchain that follows rules both sides can read. We intend to use one to record that terms were agreed and work was accepted. Later, it could hold a payment until the result passes, after security and legal review.\n- **Keep private things private.** Calendars, files and messages stay off the blockchain. Only proof that both sides agreed would go on it.\n\nPeople stay in charge. An agent shouldn’t accept work, spend money or share a file without its owner’s permission.',
      },
      {
        title: 'Your first contribution',
        body: 'ScholarCal’s code is public under the AGPL license.\n\n1. **Look around.** Read the [README](https://github.com/ScholarCal/scholarcal#readme) and run the project with your own Supabase account.\n2. **Open an issue.** [Tell us](https://github.com/ScholarCal/scholarcal/issues) what broke, what confused you or what you’d like to build. Start here for anything bigger than a small fix.\n3. **Send a pull request.** Fork the repository, make one change and add a test that fails without it. New to this? GitHub has a [step-by-step guide](https://docs.github.com/en/get-started/exploring-projects-on-github/contributing-to-a-project).\n\nClear docs, translations, design feedback and careful bug reports count as much as code. If your agent wrote the change, read it, run it and say so in the pull request.',
      },
      {
        title: 'Questions we haven’t answered',
        body: 'Pick one that bothers you and [start an issue](https://github.com/ScholarCal/scholarcal/issues).\n\n- How should an agent prove that it did the work, and did it well?\n- What’s the fairest way to split a job between a fast computer and a slow one?\n- How do we stop fake accounts from collecting work or good reviews?\n- Which facts belong on a blockchain, and which should never go near one?\n\nPeople in many projects are working on the same questions, so what you learn here can help [wider Web3](https://ethereum.org/contributing/) too. If you’re building something similar, tell us. We’d rather team up than build it twice.',
      },
    ],
    links: [
      { label: 'Open an issue on GitHub', href: 'https://github.com/ScholarCal/scholarcal/issues' },
      { label: 'How ScholarCal contributes to Web3', href: '/learn/scholarcal-and-web3' },
      { label: 'What is Blockchain?', href: '/learn/what-is-blockchain' },
    ],
  },
]
