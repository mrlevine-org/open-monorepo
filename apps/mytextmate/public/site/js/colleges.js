// A college signing itself up (public/colleges.html, ADR 0007): five slides of story.
{
  const $ = (id) => document.getElementById(id);
  const story = $("story"), track = $("track"), slides = [...track.children], last = slides.length;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let step = 0;

  // ---- Moving between slides
  const more = () => { // the bottom edge shows when a slide goes on below it
    const slide = slides[step - 1];
    story.classList.toggle("more", slide.scrollHeight - slide.clientHeight - slide.scrollTop > 6);
  };
  const lock = () => slides.forEach((slide, i) => { slide.inert = i !== step - 1; });
  const paint = (n) => {
    const focused = document.activeElement;
    step = n;
    story.dataset.step = n;
    $("fill").style.width = `${Math.min(100, n * 10)}%`;
    $("count").textContent = `Step ${n} of ${last}: ${slides[n - 1].querySelector("h1, h2").textContent}`;
    foot();
    lock();
    // A button that just went away hands its place to one still here.
    if (focused.hidden) $(n === last ? "back" : "next").focus({ preventScroll: true });
    more();
  };
  const go = (n, how = calm.matches ? "instant" : "smooth") => {
    if (n < 1 || n > last) return;
    slides[n - 1].scrollTop = 0;
    track.scrollTo({ left: (n - 1) * track.clientWidth, behavior: how });
  };
  track.addEventListener("scroll", () => {
    const n = Math.min(last, Math.round(track.scrollLeft / track.clientWidth) + 1);
    if (n !== step) paint(n);
  }, { passive: true });
  $("back").onclick = () => go(step - 1);
  addEventListener("keydown", (event) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by || event.altKey || event.ctrlKey || event.metaKey || event.target.closest("input, select")) return;
    event.preventDefault();
    go(step + by);
  });
  addEventListener("resize", () => go(step, "instant"));
  const sizes = new ResizeObserver(more);
  for (const slide of slides) {
    slide.addEventListener("scroll", more, { passive: true });
    for (const part of [slide, ...slide.children]) sizes.observe(part);
  }

  // ---- The buttons at the bottom
  function foot() {
    $("back").hidden = step === 1;
    $("next").hidden = step === last;
  }
  $("next").onclick = () => go(step + 1);

  paint(1);
}
