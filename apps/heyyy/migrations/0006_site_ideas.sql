-- Each site's next ideas (#171): the AI's 3 ideas from its last change, kept here as JSON so the site page can show
-- them as click-quiz options without reading the repo. The same ideas are in the brief's Ideas section.
-- NULL until the AI has given some; the site page then shows heyyy's own.
ALTER TABLE sites ADD COLUMN ideas TEXT;
