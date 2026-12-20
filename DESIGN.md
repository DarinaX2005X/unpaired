# Reading a change

[Start in Studio](http://127.0.0.1:4321/#studio) after running `npm run demo`. Follow the example about a privacy switch from its two cohorts to one response and its private conversation. Use a fresh invitation to test the participant experience. The comparison fixture has no redeemable tickets.

## What belongs together

- [Studio](src/Studio.tsx) groups rounds by the first study ID. Keep a renamed round with its project. A woven blue header binds its rows and carries the action to compare them. Keep the work visible on entry. Show unfinished invitations, drafts on the current device and participant replies before examples.
- [Authoring](src/Builder.tsx) starts with one task and the first question. The outline reflects real questions. Show audience settings, deadlines and the reward on later steps. Only explicit publication creates a study.
- [Results](src/Results.tsx) and [comparison](src/Rounds.tsx) pair aggregate counts with a participant’s words. Keep the interpretation distinct from the quote. Each group has its own denominator. Keep a zero count distinct from missing evidence. Always offer a way into the source conversation.
- [Participant](src/Participant.tsx) keeps the original observation above or beside the team’s decision. A clarification adds context to that observation. A refusal has no effect on the reward.
- [Treasury](src/Treasury.tsx) puts uncertain payments first. Show the wallet balance separately from the study budget and identify simulation or testnet before a payment decision.

## Shared controls and material

[Base styles](src/base.css) and [components](src/ui.tsx) define DM Sans, navy ink (#10214c), blue links (#173fb0), raised buttons and inset selection tracks. The [woven background](src/Field.tsx) is cool on Research and warm at Treasury. Use the warmer reading surface for an individual response. Reserve gold (#ffcf28) for money. Use the same reading order on narrow screens and keep the two round totals alongside one another. Never depend on a small chart segment as the only way to reach an answer.

[Browser checks](qa/README.md) measure the participant scale and exercise real role transitions. Review screenshots for glyph alignment, readable messages, long prompts, private export warnings and a visible next action. Keep synthetic materials separate from real study data.


## Entry and recovery

One question on the landing page introduces a concrete user problem. Keep the invitation and organizer actions separate. Every wordmark leads home. In the payment task the instructions and the read-only example occupy different spaces. The amount, memo and fee keep their own hierarchy. In My receipts the saved receipt sits behind a distinct gold ticket action. A new ticket and a completed claim use different credentials.

## Interpreting wallet evidence

The [memo comparison](src/MemoEvidence.tsx) uses aggregate counters. Its gold margin marks the payment boundary. Keep it outside the individual conversation. Compare phrases returned with payments confirmed, and separate unconfirmed claims from missing replies. Offer the task again when a team repeats a study that used it, but keep the decision explicit.

The [private-text warning](src/PrivacyCheck.tsx) stays beside the text being edited. It names the kind of information detected without repeating it. The writer can edit it or remove just the detected parts before sending.

## Recording a decision

The [review surface](src/Decision.tsx) places the response and wallet denominators in separate rows. The operator must choose an interpretation, including the option to request more data, and enter a reason. Keep the evidence as it stood when saved distinct from live counts. If a new response arrives while someone is considering a decision, preserve the explanation draft when refreshing the same finding revision.
