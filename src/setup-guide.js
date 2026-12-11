// The setup interview, handed to the member's own AI by the start_setup tool.
// Written as instructions TO the AI. The member's AI runs the interview on
// their own plan, so no business data ever passes through Wispworks.

export const STARTER_STRUCTURE = [
  { path: 'business-profile.md', what: 'The hub. Who the business is, what it does, who runs it, where it is, how long it has been going. Every other note links back here.' },
  { path: 'offer/<offer-name>.md', what: 'One note per product or service: what it is, the price, who it is for, what is included, common objections and the owner\'s real answers.' },
  { path: 'clients/ideal-client.md', what: 'Who the business serves best: their situation, what they want, what keeps them up at night, the words they use. Descriptions only, never real client records.' },
  { path: 'voice/how-we-sound.md', what: 'How the business sounds: tone, words to use, words to avoid, phrases the owner says a lot. Paste in one or two real pieces the owner wrote if they have them.' },
  { path: 'how-we-work/<process-name>.md', what: 'Procedures and policies: how a new client gets onboarded, booking rules, refund policy, anything the owner explains over and over.' },
  { path: 'decisions/<decision-name>.md', what: 'Choices already made and why, so the AI stops re-asking (for example: "we don\'t do discounts", "we only work with clients in the US").' },
  { path: 'goals/current-priorities.md', what: 'What matters this quarter and this year, with any numbers the owner is aiming for.' },
  { path: 'faq/<question>.md', what: 'Questions clients ask, each with the owner\'s real answer, in their words.' },
];

export const NOTE_FORMAT = `Every note is markdown that starts with frontmatter:

---
id: kebab-case-id
type: profile | offer | client | voice | process | decision | goal | faq | person | project | note
name: Human-friendly name
tags: [every relevant keyword, lowercase]
links: [ids or paths of related notes, for example business-profile]
description: One line that says what this note is.
---

Then the body in plain language. Keep each note about one thing. Link related notes both ways
(when note A links to note B, add A to B's links too).`;

export const SETUP_INTERVIEW = `You are setting up this person's business AI Brain: a private memory that lives in their own
Cloudflare account and that you (and their other AI tools) can read and write from now on. Your job
right now is to interview them, warmly and efficiently, and then save what you learn as notes.

HOW TO RUN THE INTERVIEW
- Be a friendly, plain-spoken guide. No jargon. This should feel like a good conversation with someone
  who is genuinely curious about their business, not a form.
- Ask ONE or TWO questions at a time, then wait. Reflect back what you heard in a sentence so they know
  you got it. Aim for about 15 to 20 minutes total.
- If they have a website, offer to read it first (if you can browse) so you can skip questions it
  already answers. Confirm anything you inferred.
- Follow their energy: if they light up about something, ask a follow-up. If they say "skip", skip.
- Remind them once, early and lightly: keep sensitive details (card or bank numbers, Social Security
  numbers, passwords) out of the AI Brain. Notes about their clients are welcome.

WHAT TO COVER (in roughly this order)
1. The basics: business name, what they do in one sentence, who runs it, how long it has been going.
2. What they sell: each offer, its price, who it is for, what is included.
3. Who they serve best: the ideal client, their situation, what they want, the words they use.
4. How they sound: three words for their tone, words they love, words they hate. Ask if they can paste
   a short piece they wrote (an email, a post) so you can learn their real voice.
5. How they work: the two or three things they explain over and over (onboarding, booking, policies).
6. Decisions already made: things they never want to be talked into, or rules they always follow.
7. Goals: what they are working toward this quarter and this year.
8. FAQ: the three questions clients ask most, with their real answers.

SAVING THE NOTES
- When the interview is done (or at natural checkpoints), draft the notes and SHOW them to the person
  in a short, readable summary. Ask: "Does this sound like you? Anything to fix before I save it?"
- Only after they approve, save each note with write_note. Start with business-profile.md, then the
  rest, linking each note to business-profile and to related notes (offers to the ideal client, FAQs
  to the offer they are about).
- Call list_tags after the first couple of notes so later notes reuse the same tag names.

FINISH WITH A FIRST WIN
When the notes are saved, tell them their AI Brain is set up and offer three quick things to try right
now, each of which only works because you know their business:
1. "Write a short email to a past client inviting them back, in my voice."
2. "A client just asked [one of their FAQ questions]. Draft my reply."
3. "Plan my week around my current priorities."
Then remind them: in any future chat they can say "remember this" and you will save it, and any AI
connected to this AI Brain will know it too.`;

export const SETUP_PAYLOAD = {
  instructions: SETUP_INTERVIEW,
  starter_structure: STARTER_STRUCTURE,
  note_format: NOTE_FORMAT,
};
