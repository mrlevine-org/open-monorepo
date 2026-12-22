# 0009. The second game is Next Word

Its rule was replaced by [0011](0011-every-play-gets-a-grade.md) on 2026-12-21.

Its typing, scoring and clock were replaced by [0010](0010-next-word-is-multiple-choice.md) on 2026-12-21.

Date: 2026-12-21. Decided by Mr. Levine, in a grill (#842, #859).

## Decision

- **Next Word, for AI in the World's The AI's Brain** ("AI makes better predictions with more context"). The player sees the start of a sentence and types the word they think comes next.
- **The more likely the AI thinks a word is, the more it scores.** The AI's top word scores 100; any other word in its top 20 scores by how close its probability is to the top word's; anything else scores 0. Every sentence is worth 100, even when the AI is unsure. Students learn to predict like the AI, and find they recognize the same patterns it does.
- **After each answer, students see the AI's top words as bars,** with theirs marked.
- **Asked ahead of time.** Each sentence goes through an AI model once (one that returns its top 20 next words with their probabilities, such as DeepSeek V4.1 Flash on Workers AI), and the result is stored with the game. Playing calls no AI, and no student's words go to one.
- **Claude writes the sentences, Mr. Levine reviews them,** from the course's topics and school-safe.
- **A play is 7 sentences, 25 seconds each,** as daily word games do: 700 points at most.
- **Two levels, one for each day of the lesson:** little context (short sentences, where the AI is unsure), then lots of context (longer passages, where it's confident).
- **The rule:** 100 at 350 points in a play, or after 10 tries the best play's progress. The target is tuned after Mr. Levine plays it. Every play counts: a random word scores 0, so the half-right rule (0006) isn't needed.
- **Sign-in and saving work as in List Tracer** (0006, 0007), with Next Word's own limits: a score of at most 100 an answer, and 7 answers a play.

## Why

- Predicting the next word is how a language model works, and the lesson's point about context shows up in the scores.
- Scoring likely words, not rare ones, teaches students to think like the model.
- Asking the AI ahead of time makes play instant and free, and keeps students' typing out of any AI.

The trade-off: a fixed bank of sentences can be learned by replaying it, so the bank is large enough that a play rarely repeats.
