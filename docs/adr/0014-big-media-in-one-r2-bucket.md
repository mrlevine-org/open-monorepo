# 0014. Big media lives in one R2 bucket at media.mrlevine.com

Date: 2026-12-09. Decided by Mr. Levine ([#354](https://github.com/mrlevine-org/open-monorepo/issues/354)).

## Decision

- **One R2 bucket, served at `media.mrlevine.com`,** holds big media (videos, audio, large downloads) for every site in `sites/`.
- **Images stay in each site's git,** so Hugo can resize them and a site builds offline.
- **Only what a page uses moves.** Of the old site's 38 videos (about 535 MB), a video moves when a new entry or unit uses it, with its `.vtt` captions and poster.
- **Every video has captions.** The old site's captioning workflow carries over: Whisper writes the WebVTT, then the cues are cleaned up, misheard words are fixed, garbled clips are transcribed again, and every fix is listed in the pull request.
- **The theme's `video` shortcode** takes the file name, the poster and the captions, and builds the `media.mrlevine.com` address, so no page repeats it.
- **Mr. Levine OKs the bucket and its DNS name** before either is created (root `CLAUDE.md`: ask before changing anything live).

## Why

- Git is the wrong home for 535 MB of mp4: every clone and every site build would carry it.
- One bucket shared by all sites means one place to manage, and a video library entries can reuse.
- Cloudflare's R2 has no charge for data leaving it, so students watching costs nothing extra.

The trade-offs: the library and courses depend on a second thing (the bucket) being up, and a page's video can break while its text works. Uploading is a step outside git, so a pull request can't show the video itself.
