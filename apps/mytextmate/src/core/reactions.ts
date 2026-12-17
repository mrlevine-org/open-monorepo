// A reaction to one of our texts, which phones send as a text of its own: iPhone's `Loved “Done: Essay”`,
// or `Reacted 😂 to “…”` for any emoji. It's saved as feedback and gets no reply (reflect 2026-10-25).
const REACTION = /^(Loved|Liked|Disliked|Laughed at|Emphasized|Questioned|Reacted .+ to|Removed an? .+ from) [“"][\s\S]*[”"]$/;

export function isReaction(body: string): boolean {
  return REACTION.test(body.trim());
}

// A phone's automatic reply (iPhone's Driving or other Focus, Android Auto) isn't from the person, so it gets no
// reply and isn't feedback (reflect 2026-11-06, second: a Driving Focus reply got "Thanks for the feedback!").
const AUTO_REPLY = [
  /\bwith (Focus|Do Not Disturb)( While Driving)? turned on\b/i,
  /\bnotifications silenced\b/i,
  /\bI['’]m not receiving notifications\b/i,
  /\breply [“"]urgent[”"]/i,
  /^I['’]m driving right now\b/i,
];

// A text that is only a link with "invite" in it is a phone's app inviting its contact (6 phones in 19 days, #528).
const INVITE_LINK = /^<?https?:\/\/\S*invite\S*>?$/i;

export function isInviteLink(body: string): boolean {
  return INVITE_LINK.test(body.trim());
}

export function isAutoReply(body: string): boolean {
  return isInviteLink(body) || AUTO_REPLY.some((pattern) => pattern.test(body));
}
