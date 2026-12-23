import type { Lesson } from './types'

export const studyGuides: Lesson[] = [
  {
    slug: 'syllabus-to-calendar',
    kind: 'guide',
    title: 'Turn a syllabus into calendar events',
    description: 'Upload a syllabus or class schedule, check what ScholarCal found and add the right dates to your calendar.',
    intro: 'Your syllabus has twelve pages, three exams and a deadline hidden in a paragraph about office hours. Let the assistant pull out the dates, then check them yourself before anything reaches your calendar.',
    sections: [
      {
        title: 'Choose a clear file',
        body: 'Use a PDF, image, CSV or calendar file. A PDF with text you can select works better than a dark photo. If the file is a scan the assistant can’t read, paste the section with the dates.\n\nRemove pages with student ID numbers, grades or other people’s contact details. The assistant only needs the schedule.',
      },
      {
        title: 'Ask for exactly what you want',
        body: 'Open the assistant on your [dashboard](/dashboard), attach the file and send a request like the one below. Naming the course and the kinds of events makes the result easier to check.',
        prompt: 'This is my syllabus for Biology 101. List every exam, quiz and assignment with its date and time. Tell me which dates are missing or unclear. Show me the list before adding anything.',
      },
      {
        title: 'Check the dates against the file',
        shot: { src: '/images/learn/steps/review-schedule.webp', width: 446, height: 924, alt: 'The Review schedule card in the assistant with term dates, two biology lectures and a Confirm import button.', caption: '1 and 2. Check the term dates. 3. Confirm when the classes match your file.' },
        body: 'Compare the list with the syllabus. Look closely at the year, the time zone and phrases such as “week 6,” which depend on when the term starts.\n\nIf you uploaded a weekly class schedule, you may see **Review schedule**. Check **Term starts** and **Term ends**, then choose **Confirm import**. Watch for holidays and reading days, since a weekly class may still appear on them.',
      },
      {
        title: 'Keep it current',
        body: 'Instructors move deadlines. When one changes, edit the event or ask the assistant to move it. If the course also posts dates in Canvas, [connect the Canvas feed](/learn/canvas-study-plan) and check for duplicates.',
      },
    ],
    links: [
      { label: 'Build a study plan from Canvas', href: '/learn/canvas-study-plan' },
      { label: 'Get help with imports', href: '/help#imports' },
    ],
  },
  {
    slug: 'canvas-study-plan',
    kind: 'guide',
    title: 'Build a study plan from your Canvas deadlines',
    description: 'Connect your Canvas calendar feed without sharing your school password, then turn due dates into study time.',
    intro: 'Canvas can tell you a paper is due Friday at 11:59 pm. It can’t tell you when you’ll write it. Connect your Canvas calendar and give that paper a place in your week.',
    sections: [
      {
        title: 'Copy your Canvas feed link',
        body: 'In Canvas, open **Calendar** and choose **Calendar Feed**. Copy the link.\n\nTreat it like a password. Anyone who has the link may be able to read your Canvas calendar, so keep it out of group chats and screenshots.',
      },
      {
        title: 'Add it to ScholarCal',
        shot: { src: '/images/learn/steps/canvas-feed.webp', width: 1512, height: 504, alt: 'The Canvas iCal Feed card in Settings with a field for the feed link.', caption: '1. Paste your feed link. 2. Choose Connect Feed.' },
        body: 'Open [Settings → Integrations](/settings?tab=integrations) and find **Canvas iCal Feed**. Paste the link and connect it. ScholarCal checks the feed for changes about every 30 minutes.\n\nOnly items your instructor publishes to the Canvas calendar can appear. Compare one course with its assignment page to see whether anything is missing.',
      },
      {
        title: 'Ask for study time',
        shot: { src: '/images/learn/steps/plan-week.webp', width: 1520, height: 950, alt: 'A week in ScholarCal with classes and shifts, and the assistant suggesting three study blocks.', caption: 'An example week. The assistant suggests times and waits for your answer.' },
        body: 'Open the assistant on your [dashboard](/dashboard). Say what’s due, how long you expect it to take and which hours are off limits. Review the suggested times before they’re added.',
        prompt: 'My history paper is due Friday. Find three 90-minute blocks before then. Avoid my classes and anything after 9 pm. Show me the times before adding them.',
      },
      {
        title: 'Adjust it on Sunday',
        body: 'Spend five minutes looking at the week ahead. If Tuesday’s block didn’t happen, move it instead of deleting it. If a task took twice as long as you guessed, ask for more time on the next one.',
      },
    ],
    links: [
      { label: 'Plan the whole semester', href: '/learn/scholarcal-for-students' },
      { label: 'Get help with Canvas', href: '/help#canvas' },
    ],
  },
  {
    slug: 'student-tools',
    kind: 'guide',
    title: 'Student tools for lectures, notes and revision',
    description: 'Record a lecture, get AI notes, sketch on a drawing board, mark up a PDF and find an idea again by what it means.',
    intro: 'The lecturer is already on the next slide. You’re still copying the last diagram. These five tools let you listen first and tidy up later. They all live in ScholarCal, next to your classes and deadlines.',
    sections: [
      {
        title: 'Record the lecture',
        shot: { src: '/images/learn/steps/record-lecture.webp', width: 1520, height: 524, alt: 'The Meetings page with Allow microphone access, a checkbox for computer audio and Start recording.', caption: '1. Allow your microphone. 2. Clear this box for a lecture in a room. 3. Start recording.' },
        body: 'Ask first. Some instructors and schools don’t allow recording, and some places require everyone’s consent.\n\nOpen [Meetings](/meetings) and choose **Allow microphone access**. For a lecture in a room, clear **Also capture audio playing on this computer**. Leave it on for an online class. Then choose **Start recording**. You can open other ScholarCal pages while it records.\n\nThe Free plan includes 3 recordings and 60 minutes of transcription a week. [Paid plans](/pricing) include more, plus live captions.',
      },
      {
        title: 'Turn it into notes',
        shot: { src: '/images/learn/steps/lecture-note.webp', width: 1520, height: 1146, alt: 'A note called BIO 101: how cells make energy, with key concepts and quick check questions.', caption: 'An example lecture note. 1. Study opens flashcards made from your notes.' },
        body: 'When you stop, ScholarCal writes a transcript and a summary with key concepts and quick checks. The summary is saved in [Notes](/notes), where you can edit it. The transcript stays on the Meetings page.\n\nAI can mishear a name or miss a step in a proof. Compare the summary with your slides while the class is fresh, and fix it in your own words. That edit is good revision too. Then choose **Study** to practice with flashcards from your notes.',
      },
      {
        title: 'Draw what words can’t explain',
        shot: { src: '/images/learn/steps/draw-board.webp', width: 1248, height: 1674, alt: 'The Draw tab of a note with a hand-drawn vector diagram labelled tip to tail.', caption: '1. Open Draw on any note. 2. Bring in a PDF to write on.' },
        body: 'Every note has a **Draw** tab beside **Write**. It’s built on [Excalidraw](https://excalidraw.com/), an open source whiteboard with a hand-drawn look. Sketch a circuit, a cell or a timeline with shapes, arrows and a pen.\n\nTo work on slides or a problem set, choose **Annotate a PDF**. It takes up to 30 pages and locks them in place, so your marks stay where you put them.',
      },
      {
        title: 'Find an idea by its meaning',
        body: 'You remember the idea, but not the word your lecturer used. Search by meaning can still find it. This technique is called retrieval-augmented generation, or **RAG**: the AI looks up matching passages in your own notes and recordings, then answers from them.\n\nIn ScholarCal this is part of the Pro plan. [Connect your AI agent](/learn/set-up-your-agent) and ask it a question like the one below. Open the note it names and check the answer there. On every plan, the search box in Notes finds notes, courses and tags.',
        prompt: 'Search my ScholarCal notes and recordings for how cells make energy. Explain it in four sentences, name the notes you used, and tell me if something important is missing.',
      },
      {
        title: 'Make time to use it',
        body: 'Notes help most when you return to them. After each lecture, ask the assistant on your [dashboard](/dashboard) for one 25-minute review within two days. If your deadlines are in Canvas, [build a study plan](/learn/canvas-study-plan) around them.\n\nStart with one course this week. Record one lecture, fix one summary and draw one diagram.',
      },
    ],
    links: [
      { label: 'Plan a whole semester with ScholarCal', href: '/learn/scholarcal-for-students' },
      { label: 'Turn a syllabus into calendar events', href: '/learn/syllabus-to-calendar' },
      { label: 'Compare plans', href: '/pricing' },
    ],
  },
]
