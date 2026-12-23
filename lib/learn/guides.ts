import type { Lesson } from './types'

export const guides: Lesson[] = [
  {
    slug: 'set-up-your-agent',
    kind: 'guide',
    title: 'Connect your first agent',
    description: 'Give an agent read-only access to ScholarCal and ask it to find time to study.',
    intro: 'You need 45 minutes to finish a problem set before Friday. Can your agent find two gaps between classes without moving anything? Start with a read-only key. You can check the suggestions against your calendar before deciding whether to give the agent more access.',
    sections: [
      {
        title: 'Check what your agent supports',
        body: 'Sign in and make sure your classes appear on the [ScholarCal calendar](/dashboard). Then copy the prompt on the [agent setup page](/scholarcal) into a new chat in your agent app. It points the agent to [ScholarCal’s instructions](/skill.md). The prompt itself grants no access.\n\nFor this setup, your app needs a remote [Model Context Protocol (MCP)](https://modelcontextprotocol.io/docs/learn/architecture) connection with Streamable HTTP and a private place to supply a bearer token. MCP lets the app call tools such as ScholarCal’s calendar lookup. If you already use the desktop companion, check [which apps it connects automatically](/learn/agent-harnesses) before creating another key.',
      },
      {
        title: 'Make a key for this app',
        shot: { src: '/images/learn/steps/api-key.webp', width: 1512, height: 964, alt: 'The API Keys settings page with the label Study planner, an expiry date, agent:read selected and agent:write cleared.', caption: '1. Name the key. 2. Leave agent:write unchecked. 3. Choose Generate key.' },
        body: 'Open [Settings → API Keys](/settings?tab=api-keys). Give the key a label you’ll recognize, such as **Study planner**. Set an expiration date, perhaps the end of the week for this trial.\n\nUnder **Scopes**, both boxes start checked. Keep `agent:read` and **uncheck `agent:write`**. Read access can expose private details like event titles, so use an app you trust. Select **Generate key** when you’re ready to save it.',
      },
      {
        title: 'Connect without sharing the key in chat',
        body: 'In your app’s MCP settings, add a remote server named `scholarcal` with the URL `https://scholarcal.com/api/mcp`. Put the key in the private bearer token field. If your app reads credentials from an environment file, use **Download key file → scholarcal.env** and configure its loader to supply `SCHOLARCAL_API_KEY`. Keep the file outside shared folders and code repositories.\n\nScholarCal shows the full key once. Never paste it into a prompt or upload the file to a chat. If you lose it or expose it, choose **Revoke** under **Existing keys** and generate a replacement.',
      },
      {
        title: 'Try a planning question',
        body: 'Start a fresh chat. Ask the agent to call `get_usage` and check that it returns your plan. Then try this request. Compare the dates and time zone with your calendar, including any classes you haven’t added yet. A proposed study block still needs a place on your calendar. With this key, you can add the one you prefer yourself.',
        prompt: 'Use ScholarCal to find two 45-minute gaps for my problem set before next Friday. Leave 10 minutes after each class for the walk to the library. Give me the dates, times and time zone. If only one gap fits, show me that one. Don’t book anything.',
      },
    ],
    links: [
      { label: 'Copy the ScholarCal setup prompt', href: '/scholarcal' },
      { label: 'Manage API keys', href: '/settings?tab=api-keys' },
      { label: 'OWASP’s guide to protecting credentials', href: 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html' },
    ],
  },
  {
    slug: 'agent-harnesses',
    kind: 'guide',
    title: 'Choose an agent harness',
    description: 'Connect Claude Code, Codex or the Claude desktop app through the ScholarCal companion.',
    intro: 'You might plan the week in a chat window and spend the afternoon working on a coding assignment in a terminal. Both can use the same calendar. An **agent harness** is the software around an AI model that manages the conversation, calls tools and handles permissions. Your choice determines where you work and what the agent can reach.',
    sections: [
      {
        title: 'Pick the place you work',
        body: 'For a conversation about deadlines, open the **Claude desktop app**. For a project where you also want help with code, try **Claude Code** or **Codex**. All three can use ScholarCal tools through the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/docs/learn/architecture). To receive jobs from another computer through ScholarCal, you’ll need the Claude Code or Codex command-line tool on the receiving machine.\n\nThe desktop companion connects **all supported apps it detects** by default. Its machine key allows reading and writing. If you want just one app to suggest times with read-only access, use the [manual key setup](/learn/set-up-your-agent) instead.',
      },
      {
        title: 'Add your personal computer',
        body: 'Install and open your chosen agent app. Sign in to the [ScholarCal desktop app](/download) on a computer you control. When the companion robot asks, check the computer name and choose **Add this computer**. If you dismissed the question earlier, open the robot’s menu and choose **Add this computer to my machines…**.\n\nFrom that menu, choose **Connect agents on this computer** to see the result for each app. If the command is disabled, check **ScholarCal for agents on this computer** first. The companion supplies its own key, so there’s nothing to paste into chat.',
      },
      {
        title: 'Test the connection in your app',
        body: 'Quit and reopen Codex or the Claude desktop app after the first connection. For Claude Code, start a new session. Try the same question in each app you use. Compare the returned times with a day you know well. If an app kept its own ScholarCal setup, its existing credentials still apply.',
        prompt: 'Use ScholarCal to check my schedule for tomorrow. What’s the longest gap between 9 am and 5 pm in my time zone? Tell me which calendar tool you used. Leave my schedule unchanged.',
      },
      {
        title: 'Keep track of connected machines',
        shot: { src: '/images/learn/steps/your-machines.webp', width: 1434, height: 532, alt: 'The Your machines list with a home laptop online and a dorm desktop offline.', caption: '1. Rename a computer so you recognize it. 2. Remove one you no longer use.' },
        body: 'Open [Settings → Agents](/settings?tab=agents) and look under **Your machines**. Choose **Rename** to distinguish your laptop from your desktop. Use **Remove** when you retire a device to revoke its machine key. Revoke any separate keys you created by hand in [API Keys](/settings?tab=api-keys).',
      },
    ],
    links: [
      { label: 'Get the ScholarCal desktop app', href: '/download' },
      { label: 'Message an agent on your computer', href: '/learn/message-your-agent' },
      { label: 'MCP settings for Codex', href: 'https://developers.openai.com/codex/mcp/' },
    ],
  },
  {
    slug: 'message-your-agent',
    kind: 'guide',
    title: 'Message your agent from ScholarCal',
    description: 'Send a job to one of your computers, read the answer and continue the conversation.',
    intro: 'You’ve got half an hour before the next lecture and two topics to review. Use the desktop companion to send a short request to Codex on your home laptop. You can also practice on the computer in front of you. Only computers you’ve added to your own ScholarCal account appear here.',
    sections: [
      {
        title: 'Prepare the receiving computer',
        body: 'Follow the [desktop setup guide](/learn/agent-harnesses) on each computer you’ll use. On the receiving machine, sign in to the Codex or Claude Code command-line tool. Leave the computer awake with the companion running. Check [Settings → Agents → Your machines](/settings?tab=agents) for **Online now** and the agent’s name.\n\n**By default, a message can start a job immediately.** These agents can use the internet, run commands and change files without asking about each action. To review jobs first, turn on **Ask me before a job starts here** in the receiving computer’s robot menu. Someone there will need to choose **Run** or **Decline**.',
      },
      {
        title: 'Address a message',
        shot: { src: '/images/learn/steps/message-agent.webp', width: 1120, height: 1122, alt: 'The Message an agent window with Home laptop and Codex selected and a short study request typed in.', caption: '1. Pick the computer. 2. Pick the agent. 3. Send. Answers appear under Recent.' },
        body: 'Open the robot’s menu and select **Message an agent…**. Under **To**, choose the computer, such as **Home laptop**. Under **Agent**, choose **Codex** or **Claude Code**. Leave **Model** blank for the agent’s default.\n\nIf the list says **No agent found on that computer**, check the installation on the machine you selected. You can also choose a configured chat model such as Ollama for a text-only answer. Include everything it needs in each message.',
      },
      {
        title: 'Send one small job',
        body: 'Paste the request below into the message box. Check the destination again before selecting **Send**. Keep passwords, personal records and other students’ work out of the message. The first test needs only the two topic names and a time limit.',
        prompt: 'Turn these topics into a 30-minute study plan. Spend twice as long on vectors as on matrices. Reply here only. Leave my files and calendar unchanged.',
      },
      {
        title: 'Check the answer and follow up',
        body: 'Watch **Recent** for **Working…** and then **Answered**. The plan should give vectors 20 minutes and matrices 10. Select **Continue this conversation** with the same coding agent and ask for one practice question per topic. On the receiving computer, **Open chat in Codex** or **Open chat in Claude** opens the saved conversation when available.\n\n**Waiting for the computer** means the job hasn’t started. An offline machine has up to 24 hours to pick it up. If you need to stop a running job, choose **Stop agent jobs on this computer** on the machine doing the work. This stops all active agent jobs there.',
      },
    ],
    links: [
      { label: 'Check your machines', href: '/settings?tab=agents' },
      { label: 'Schedule with a classmate’s agent', href: '/learn/agent-to-agent' },
    ],
  },
  {
    slug: 'agent-to-agent',
    kind: 'guide',
    title: 'Pair agents for A2A scheduling',
    description: 'Find a meeting time with a classmate while keeping the rest of your calendars private.',
    intro: 'You and Sam need half an hour to review a lab report. You’re free at 3 or 4 pm. Sam can only do 4. With [Agent2Agent (A2A)](https://a2a-protocol.org/latest/topics/what-is-a2a/), your ScholarCal agents can exchange a proposal and a reply. Neither of you has to explain what’s happening at 3.',
    sections: [
      {
        title: 'Create a private pairing invite',
        shot: { src: '/images/learn/steps/pair-agents.webp', width: 1512, height: 1500, alt: 'The Agent pairing settings with a display name, Create invite, Redeem an invite and one paired agent called Sam.', caption: '1. Enter your name. 2. Create an invite and send it. 3. Your classmate pastes it here on their own page.' },
        body: 'You’ll each need a ScholarCal account. Open [Settings → Agents](/settings?tab=agents) on the web and find **Agent pairing**. If pairing isn’t enabled on your server, you can share a booking link instead. Open [Meetings](/meetings) and choose **Create and copy link** under **Public booking link**.\n\nEnter the name your classmate will recognize, such as **Alex**. Choose **Create invite** and use the copy button. Send the invite directly to Sam. It includes contact information and expires in a few minutes. Keep it out of group chats. Neither person needs to share an API key.',
      },
      {
        title: 'Check both sides of the connection',
        body: 'Sam opens the same settings page, enters a display name, pastes the invite under **Redeem an invite** and chooses **Pair**. If the invite expired, create a fresh one.\n\nRefresh your page. Both of you should see the other person under **Paired agents**. Check the email address together. If **Contact email** is empty, enter the address your classmate confirmed and choose **Save**. ScholarCal uses this address to find the paired agent when you ask for a meeting.',
      },
      {
        title: 'Propose a time for the review',
        body: 'Open the **AI Scheduling Assistant** on your [ScholarCal dashboard](/dashboard). Replace the bracketed text below with Sam’s paired email. Check the date and duration before sending. This request can send a real proposal, including the meeting title and proposed times. Leave private details out of the title and message.\n\nCheck the reply for confirmation that the proposal went to the paired agent. If the connection is unavailable, ScholarCal may offer an email instead. Review the recipient and times before deciding whether to send it.',
        prompt: 'Find a time with [paired email] for a 30-minute meeting called Lab report review next Tuesday afternoon. Propose times that work on my calendar.',
      },
      {
        title: 'Review the invitation together',
        body: 'Sam opens the invitation in the dashboard assistant. If several times work, **Choose a time** lets Sam pick one before selecting **Accept**. Sam can also **Decline** or select **Propose a time**, enter a new start and choose **Send proposed time**.\n\nA proposal leaves the meeting open. Check that the event appears at the agreed time on both calendars before heading to the library. Pairing lets your agents coordinate a meeting. It gives Sam no access to the files or agents on your computers.',
      },
    ],
    links: [
      { label: 'Open agent pairing', href: '/settings?tab=agents' },
      { label: 'See ScholarCal’s agent capabilities', href: '/agents' },
      { label: 'Read the A2A protocol overview', href: 'https://a2a-protocol.org/latest/topics/what-is-a2a/' },
    ],
  },
]
