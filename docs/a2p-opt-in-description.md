# A2P 10DLC — opt-in description (error 30909)

Paste this into **How do end-users consent to receive messages?** on campaign
`CMaa5862f62239514a0de9d0f95ce823be`, replacing what is there now.

## Why the last one was rejected

The reviewer quoted only the opening sentence:

> Unable to validate whether the consent is forced or not as the user has not
> mentioned any proof or website for this { End users opt in on a web form
> inside ScholarCal. } opt-in method

The previous text *did* contain `https://scholarcal.com/sms`, but it appeared
several sentences in, after the explanation that the form sits behind a login. A
reviewer checking for a verifiable Call-to-Action reads the opening and stops.
The fix is ordering, not content: **lead with the public URL**, and say up front
why a public page exists at all.

`/sms` already carries everything the reviewer needs — the four opt-in steps, the
consent wording reproduced verbatim, the fact that the box is unchecked by
default and the Send code button stays disabled until it is ticked, message
frequency, opt-out, and links to Terms and Privacy. That page answers 30909,
30924 and 30925 directly; it was simply never pointed at clearly.

## Text to paste

```
Opt-in is documented publicly, with no account required, at
https://scholarcal.com/sms — that page shows the exact consent wording, the
opt-in steps, message frequency, opt-out instructions, and links to Terms and
Privacy Policy. Use it to verify the Call-to-Action.

End users opt in inside ScholarCal at https://scholarcal.com. The form itself
sits behind a login because only a registered account holder can add their own
number, which is why the public page above exists for review. Steps: the user
signs in at https://scholarcal.com and opens Settings > Notifications; in the SMS
reminders section they enter their own mobile number; they must then tick a
consent checkbox, unchecked by default, reading "I agree to receive recurring
automated SMS calendar reminders from ScholarCal at this number. Message
frequency varies. Message and data rates may apply. Reply HELP for help or STOP
to unsubscribe. See our Terms and Privacy Policy." The Send code button is
disabled until that box is ticked, so no message can be requested without
consent. ScholarCal then texts a 6-digit verification code; entering it proves
number ownership and completes opt-in. SMS is off by default, is never bundled
with signup, and consent is not a condition of any purchase. Users may only opt
in their own verified number. No purchased or third-party lists; no marketing
messages. Terms and Conditions: https://scholarcal.com/terms Privacy Policy:
https://scholarcal.com/privacy
```

## Status

**Submitted 2026-08-16. Campaign status went Rejected -> In progress.** Twilio's
own panel had been recommending "Register a new A2P Campaign", but the in-place
Fix Campaign flow was accepted, so no new registration and no new fee. Review
takes 2-3 weeks; no A2P traffic can send until it clears.

What changed for this attempt, beyond the text below:

- The text now **leads with the public URL**. The rejection quoted only the
  opening sentence; the URL had been several sentences in, after the explanation
  about the login. Ordering was the fix, not content.
- `/sms` now carries a rendered depiction of the opt-in form (number field,
  unchecked consent box, disabled Send code), captioned as an illustration. Two
  text-only attempts had failed; a reviewer who cannot create an account now has
  something to look at.
- `@tailwindcss/typography` was never installed, so the `prose` classes on /sms,
  /privacy and /terms matched nothing and all three rendered as an
  undifferentiated wall of text - headings at body size, numbered steps with no
  numbers. All three URLs are in this submission. Fixed in LegalPageLayout.

Note for any future edit: this modal is reached by **Fix Campaign** on the
campaign page, and it does carry the privacy and terms URLs - the Usa2p API
cannot, which is why the console is the only route. No confirmation modal
appeared on Update here; the campaign saved directly on the green toast.

## If it is rejected a third time on the same ground

The next step up is a genuine screenshot of the real signed-in screen rather
than a reproduction of it - Ethan has to take that. Failing that, the support
ticket is the better lever than a fourth edit.
