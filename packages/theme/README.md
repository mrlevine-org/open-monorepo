# theme

heyyy's one theme (heyyy ADR 0021): [PaperMod](https://github.com/adityatelange/hugo-PaperMod) with heyyy's fixes, look and ready-made parts, kept once here. MIT, with PaperMod's notice in `LICENSE`.

## Use it from a site

In the site's `hugo.toml`:

```toml
themesDir = "../../packages"
theme = "theme"
```

## PaperMod updates

`PAPERMOD_BASE` is the PaperMod commit this theme is based on. To check for updates, list what PaperMod changed since it:

```
git clone https://github.com/adityatelange/hugo-PaperMod && cd hugo-PaperMod
git log --oneline $(cat ../packages/theme/PAPERMOD_BASE)..master
```

Adopt what's wanted, build and check every site, then put the newest commit you've covered in `PAPERMOD_BASE`.
