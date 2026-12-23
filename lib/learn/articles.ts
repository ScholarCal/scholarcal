import type { Lesson } from './types'

export const articles: Lesson[] = [
  {
    slug: 'what-is-web3',
    kind: 'article',
    title: 'What is Web3 and why should students care?',
    description: 'When your campus login expires, which parts of your online identity can you take with you?',
    intro: 'You’ve spent three years photographing campus life. A gallery wants to see your work. You send the link to your student portfolio, then a friend tries it from outside the university. All they see is a sign-in screen.',
    sections: [
      {
        title: 'What travels with you?',
        body: `You can fix that link by adjusting who can view the page. The harder question comes at graduation. Who controls your profile, your photos and the record of which exhibitions you took part in once you lose the campus account?

**Web3** is a name for a family of ideas about how to put more of that control in the hands of people using the web. A common approach is to keep certain records on a **blockchain**, a shared history that many computers can check independently. Different apps can build on those records. You can use a wallet to prove you control an account across apps that support it.

The [Ethereum introduction to Web3](https://ethereum.org/web3/) tells this story through three overlapping eras. On the early web, you might visit a photographer’s site to see a collection. Social platforms made it easy to publish your own work and gather an audience. Web3 asks how much of that presence you could keep if you switched platforms tomorrow.`,
      },
      {
        title: 'One name, several apps',
        body: `Take a real example. The [Ethereum Name Service](https://support.ens.domains/en/articles/7900302-what-is-ens) lets someone register a name ending in **.eth** and attach public details such as a profile picture and a website address. Imagine your portfolio and an exhibition directory both look up your name. When you move your photos to a new host, you can change the website address in one place. Both apps can pick up the new link the next time they refresh it.

That ability to reuse information across systems is called **interoperability**. It gives a student developer a chance to build a new directory using the same public records. It gives the photographer a choice of directories.

There are limits. Your registration needs renewing. Each app decides which records to display. You still need to keep copies of the photographs, and the comments people left on the old site may live only there.`,
      },
      {
        title: 'Who gets to change the rules?',
        body: `Suppose the directory starts charging to feature artists. You and your classmates could build another one. But who decides how the naming system underneath both directories works?

In this case, people debate proposals in a public forum. Under the [ENS voting rules](https://docs.ens.domains/dao/governance/process/), holders of governance tokens can assign their voting power to themselves or a representative. Delegates with more tokens behind them have more influence. Registering a name alone gives you no vote.

Imagine your student union used those rules. Would you want the art society with the biggest budget to have the strongest say in allocating gallery space? A community can publish every decision and still distribute power unevenly.`,
      },
      {
        title: 'Decide what belongs in public',
        body: `A public exhibition credit might help someone find your work years later. A class timetable could tell strangers where to find you on Tuesday afternoon. Before putting anything on a public blockchain, ask who might read it in five years and whether you’ll need to correct or erase it. [Earlier ENS records can remain visible](https://support.ens.domains/en/articles/15516639-is-my-ens-name-private) after you change them.

Try this with one project you want to keep after graduation. Open its link while signed out. Find the original files, check who can grant access and ask a teammate how they’d verify your contribution. A personal website and an export may solve the problem. If several independent groups need to check the same public record, you have a good reason to explore [how a blockchain works](/learn/how-blockchains-work).`,
      },
    ],
    links: [
      { label: 'Explore Ethereum’s introduction to Web3', href: 'https://ethereum.org/web3/' },
      { label: 'Try a student project without a wallet', href: '/learn/web3-for-students' },
    ],
  },
  {
    slug: 'how-blockchains-work',
    kind: 'article',
    title: 'How does a blockchain work?',
    description: 'Follow two requests for the last seat in a workshop, then find the link between two real Ethereum blocks.',
    intro: 'There’s one seat left in a screen printing workshop. Two students tap Reserve at almost the same instant. Each sees an empty seat. Which request counts?',
    sections: [
      {
        title: 'Why the order matters',
        body: `Usually a booking service settles this by processing one request first and updating its database. That works well when everyone trusts the same operator. Now imagine several art schools run a joint workshop and want to check the bookings independently.

In our example the schools agree to try a public blockchain. Each school can run software that checks the same ordered history of requests. The current list of reservations is part of what developers call the **state**. If everyone starts with the same state and applies the same rules in the same order, they should get the same result.

Here’s how that would work on Ethereum. You can follow along with a real block at the end.`,
      },
      {
        title: 'From a request to a block',
        body: `1. **Each student signs a request.** Their wallet creates a digital signature that others can check against the request and the account. The wallet sends the signed request, called a [transaction](https://ethereum.org/developers/docs/transactions/), to the network.
2. **A validator proposes a block.** A block contains an ordered batch of transactions. Different computers may have heard about the two requests in different orders. Tapping first on your phone doesn’t guarantee first place in the block.
3. **Other computers check the result.** These computers, called nodes, run the instructions again. Suppose Jo’s request comes first. The booking program gives Jo the seat and changes the count from one to zero. When it processes Sam’s request, it finds the workshop full and rejects the booking.

Sam’s failed attempt can still appear in the block and [cost a network fee](https://ethereum.org/developers/docs/gas/). The computers did work to process it. That’s a serious drawback for a free workshop.`,
      },
      {
        title: 'What holds the chain together?',
        body: `Each [block](https://ethereum.org/developers/docs/blocks/) includes a value calculated from the previous block, called its **parent hash**. Changing an old reservation would change the hash of its block. The reference in the next block would no longer match.

Those links make edits detectable. The network also needs a way to settle on one history when two valid versions briefly compete. Ethereum uses [proof of stake](https://ethereum.org/developers/docs/consensus-mechanisms/pos/). Validators put ether, the network’s currency, at risk and vote on which chain to follow. Certain conflicting votes can cost them part of that stake. Once enough voting weight supports successive checkpoints, earlier blocks become **finalized**. Undoing them would carry a steep penalty.

The schools can now check which account received the seat. They still need someone at the door to check who turned up.`,
      },
      {
        title: 'Find the link yourself',
        body: `A [block explorer](https://ethereum.org/developers/docs/data-and-analytics/block-explorers/) is a website for reading the network’s public history. You can do this exercise without a wallet.

Open [Ethereum block 20,155,612](https://etherscan.io/block/20155612). Find **Parent Hash** in the block details. It begins with **0x18cd915f**. Follow that link or open [block 20,155,611 on Blockscout](https://eth.blockscout.com/block/20155611). Compare its **Hash** with the full parent hash you just saw.

They should match character for character. You’ve traced one link in the chain. You’re still relying on the explorer to display the records accurately. For a second view, check [the original block on Blockscout](https://eth.blockscout.com/block/20155612).`,
      },
    ],
    links: [
      { label: 'Step through an interactive block on Ethereum.org', href: 'https://ethereum.org/developers/docs/blocks/' },
      { label: 'Explore what a wallet controls', href: '/learn/digital-ownership' },
    ],
  },
  {
    slug: 'digital-ownership',
    kind: 'article',
    title: 'What do you control with a wallet?',
    description: 'Learn what a signature can authorize, what others can see and how to spot a risky request.',
    intro: 'A student club sends you a link to claim a digital attendance badge. Your wallet opens. The page says “Verify membership.” The wallet asks for permission to spend tokens. Which message should you act on?',
    sections: [
      {
        title: 'Read what you’re signing',
        body: `Decline the request. A club checking membership has no reason to spend your tokens. Even a signature that costs nothing can grant someone that power.

A **wallet** is an app or device you use to manage an account. Think of three different things you might be asked to do.

- **Connect an account.** You let a site see the address you choose. It can then look up public records associated with that address.
- **Sign in.** With a standard such as [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361), the site gives you a message to sign that identifies the site and contains a one-time value. The site checks the signature to confirm you control the account.
- **Approve spending.** This gives another party permission to move specific tokens, sometimes up to a very large limit. [Disconnecting the wallet](https://support.metamask.com/more-web3/dapps/disconnect-wallet-from-a-dapp/) leaves existing token approvals in place.

Read the request in your wallet. Check the site’s exact domain, the account and the action. If you can’t explain what you’re granting, cancel. [Ethereum’s guide to scams](https://ethereum.org/security/scams/) shows how a misleading page can disguise a spending permission as a login.`,
      },
      {
        title: 'What a ScholarCal sign-in looks like',
        body: `If you already have a compatible wallet and want to use it with an existing ScholarCal account, start inside that account on the web. Go to **Settings → Account → Profile** and look for **Linked wallets**. The options depend on which wallets your browser detects.

For example, **Link wallet with Ethereum wallet** requests a signature to link the wallet for sign-in. The message identifies the ScholarCal account, expires after five minutes and says the action won’t move funds or approve a transaction. A payment, token allowance or request for a secret phrase would be a reason to stop.

Linking lets ScholarCal associate the public address with your account. The sign-in message itself goes to ScholarCal for verification. It doesn’t publish your schedule to Ethereum.`,
      },
      {
        title: 'What someone else can look up',
        body: `Imagine you post a badge alongside your real name in a public portfolio. If the badge reveals your address, a visitor could use a [block explorer](https://ethereum.org/developers/docs/data-and-analytics/block-explorers/) to look up that address’s balance and past transfers. A nickname loses much of its privacy once someone can connect it to you.

A badge also has limits as evidence. It can show that a particular account issued a token to your address. A reader still has to establish that the club controls the issuing account and decide what the club required to earn it.`,
      },
      {
        title: 'Plan for a lost phone',
        body: `With a [self-custody wallet](https://ethereum.org/wallets/), you manage the secret keys that authorize actions. Some wallets give you a recovery phrase that can restore those keys. Anyone who obtains it can take control. If you lose your device and your only recovery method, access may be gone for good.

Check your wallet’s official recovery instructions before relying on it. Keep any recovery phrase backed up securely offline. Never put it in a chat, an AI prompt, a shared note or a website asking you to verify your account.

Return to the club invitation. Contact the organizer through a channel you already know and ask how the badge works. If all you need is evidence of attendance, ask whether they can send a confirmation instead.`,
      },
    ],
    links: [
      { label: 'Review signs of a wallet scam', href: 'https://ethereum.org/security/scams/' },
      { label: 'Read how ENS handles public profile history', href: 'https://support.ens.domains/en/articles/15516639-is-my-ens-name-private' },
    ],
  },
  {
    slug: 'web3-for-students',
    kind: 'article',
    title: 'Three Web3 projects for students',
    description: 'Chart public data, redesign a wallet prompt or improve an open-source guide. All three are free to try.',
    intro: 'Your next class project could answer a real question about Web3. Start with a spreadsheet, a sketchbook or a document. You can finish any of these projects without installing a wallet, buying tokens or writing code.',
    sections: [
      {
        title: 'Why try this while you’re studying?',
        body: `You have something a design team might spend weeks looking for. You can ask a classmate who’s never opened a wallet to read a prompt out loud. You can take a chart to office hours and ask which conclusions the data supports. And you have a deadline that gives you a reason to finish.

Pick one project, set aside an hour for a first draft and book ten minutes with someone who can challenge it.`,
      },
      {
        title: 'Chart the work in two blocks',
        body: `Does a block with more transactions always make the network do more work? Write down your prediction. Then open these two historical Ethereum blocks and check the **Transactions** and **Gas Used** fields.

- [Block 20,155,612](https://eth.blockscout.com/block/20155612) contains 68 transactions and used 3,615,680 units of gas.
- [Block 20,209,521](https://eth.blockscout.com/block/20209521) contains 55 transactions and used 5,135,990 units of gas.

[Gas](https://ethereum.org/developers/docs/gas/) measures the work Ethereum charges for. Some operations take more work than others. Count only the main transactions shown for each block. The explorer lists internal calls separately.

Draw two small bar charts, one for transaction count and one for gas used. Label each axis with its units. The taller bar switches sides. You have a counterexample to “always.” To investigate how common this is, choose ten consecutive blocks before looking at their values, then repeat the comparison.

Share your charts along with links to the source blocks and one sentence about what a small sample leaves unanswered.`,
      },
      {
        title: 'Design a clearer sign-in screen',
        body: `Imagine a club wants students to sign in before a workshop. Sketch a screen with the club name and a single “Continue” button. Sketch a second version that shows the site address, a fictional account, the purpose of the signature, when the request expires and an obvious way to cancel.

Use the [sign-in message standard](https://eips.ethereum.org/EIPS/eip-4361) to check your labels. Keep both versions on paper. Ask two classmates to describe what they think will happen next and whether any money can move. Show the sketches in a different order to each person.

Show both designs and one change you made after hearing their answers. If someone still thinks signing in will pay a fee, show the wording that led them there.`,
      },
      {
        title: 'Improve a public guide',
        body: `Find a paragraph on [Ethereum.org](https://ethereum.org/web3/) where you had to look up a term. Write your own short explanation using an example from your course. Ask a friend to explain it back to you. Keep the detail they needed most.

If you spot a gap you can fix, check the [contribution guide](https://ethereum.org/contributing/) for open tasks, style rules and how to propose an edit. Submitting a change there requires a GitHub account. You can also keep your version as a class handout with a link to the original.

Put the source link, your explanation and a question your reader could answer after the revision into your portfolio. That gives a future teammate a glimpse of how you turn feedback into better work.`,
      },
    ],
    links: [
      { label: 'See how blocks fit together', href: '/learn/how-blockchains-work' },
      { label: 'Explore Web3 design and user research', href: 'https://ethereum.org/developers/docs/design-and-ux/' },
      { label: 'Find ways to contribute to Ethereum.org', href: 'https://ethereum.org/contributing/' },
    ],
  },
  {
    slug: 'what-is-blockchain',
    kind: 'article',
    title: 'What is Blockchain?',
    description: 'What a blockchain is, what it’s good at beyond cryptocurrency, and how to tell when an ordinary database is the better choice.',
    intro: 'Six neighbors share a tool library. Each keeps a copy of the same notebook, and every loan goes into all six. If someone quietly edits a page, the other five copies show it. A blockchain works a bit like those notebooks, with computers doing the comparing.',
    sections: [
      {
        title: 'A shared record that shows changes',
        body: 'A blockchain is a list of records kept by many computers. New records are grouped into **blocks**, and each block refers to the one before it. Change an old block and that link no longer matches.\n\nThe US standards agency NIST describes blockchains as ledgers that are [tamper evident and tamper resistant](https://csrc.nist.gov/pubs/ir/8202/final), usually without a central authority. In plain words, changes are hard to make and easy to spot, and no single company has to run it. You can [trace a link between two real blocks](/learn/how-blockchains-work) yourself.',
      },
      {
        title: 'What it’s good at',
        body: '- **Sharing a record between groups that don’t fully trust each other.** Each one can check the same history.\n- **Proving something hasn’t changed.** A small fingerprint of a file is enough. The file can stay private.\n- **Keeping records checkable.** On a public blockchain, you can check an entry without asking the organization that made it.\n- **Running agreed rules.** A [smart contract](https://ethereum.org/smart-contracts/) is a program stored on a blockchain. It follows its code when someone uses it, for example by releasing a payment once two people approve.',
      },
      {
        title: 'Uses that aren’t about coins',
        body: '- **Diplomas.** In 2017, MIT offered graduates a [digital diploma](https://news.mit.edu/2017/mit-debuts-secure-digital-diploma-using-bitcoin-blockchain-technology-1017) an employer can verify without contacting the registrar. The blockchain holds proof of the record.\n- **Food safety.** In a [pilot with IBM](https://jbba.scholasticahq.com/article/3712-food-traceability-on-blockchain-walmart-s-pork-and-mango-pilots-with-ibm), Walmart cut the time to trace a package of mangoes from seven days to 2.2 seconds. Suppliers still had to enter good data.\n- **Proof of date.** [OpenTimestamps](https://opentimestamps.org/) can show that a file existed before a certain time. That’s useful for research data or a design.',
      },
      {
        title: 'Where cryptocurrency fits',
        body: 'Bitcoin was described in 2008 as [electronic cash](https://bitcoin.org/bitcoin.pdf) that people could send without a bank. Cryptocurrency was the first widely used blockchain application, and it still does a job on public networks. Fees paid in the network’s own currency reward the computers that run it and make spam expensive.\n\nSome people use [stablecoins](https://ethereum.org/stablecoins/), designed to hold a steady value, to send money abroad. Prices can move fast, scams are common, and a mistaken transfer is usually permanent. You can learn how blockchains work without buying anything.',
      },
      {
        title: 'When a database is better',
        body: 'Ask three questions. Do several groups need to write to the same record? Do they lack one organization they all trust to keep it? Is it fine for the record to be very hard to erase?\n\nIf any answer is no, a normal database is probably simpler, faster and more private. A blockchain also can’t tell whether the information was true when someone typed it in. Your class schedule doesn’t need one, which is why [ScholarCal keeps calendars off the blockchain](/learn/scholarcal-and-web3).',
      },
    ],
    links: [
      { label: 'Follow two requests into a block', href: '/learn/how-blockchains-work' },
      { label: 'What is Web3 and why should students care?', href: '/learn/what-is-web3' },
      { label: 'Read NIST’s blockchain overview', href: 'https://csrc.nist.gov/pubs/ir/8202/final' },
    ],
  },
]
