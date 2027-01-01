// A college signing itself up (public/colleges.html, ADR 0007): five slides of story, then six steps it can finish or hand
// to someone else. Its answers are saved as it goes (src/colleges.ts). Its link is this page with "#" and a token; a note
// for one office adds which step is theirs, like "#<token>/canvas".
{
  const $ = (id) => document.getElementById(id);
  const story = $("story"), track = $("track"), slides = [...track.children], last = slides.length;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const PRICE = 6, PAPERS = 7, CANVAS = 8, SIGN = 9, ORDER = 10, LIST = 11;
  const STEPS = { papers: PAPERS, canvas: CANVAS, sign: SIGN, order: ORDER };
  let step = 0, open = PRICE; // how far they can go: each step opens the next
  let token = "", quote = null, term = "semester", picked = null; // picked: the college's row in the list
  const handed = new Set();

  // ---- Moving between slides
  const more = () => { // the bottom edge shows when a slide goes on below it
    const slide = slides[step - 1];
    story.classList.toggle("more", slide.scrollHeight - slide.clientHeight - slide.scrollTop > 6);
  };
  const lock = () => slides.forEach((slide, i) => { slide.hidden = i >= open; slide.inert = i !== step - 1; });
  const paint = (n) => {
    const focused = document.activeElement;
    step = n;
    story.dataset.step = n;
    $("fill").style.width = `${Math.min(100, n * 10)}%`;
    $("count").textContent = `Step ${n} of ${last}: ${slides[n - 1].querySelector("h1, h2").textContent}`;
    $("say").textContent = "";
    $("handoff").hidden = true;
    foot();
    lock();
    // A button that just went away hands its place to one still here.
    if (focused.hidden) $(n === last ? "back" : "next").focus({ preventScroll: true });
    more();
    if (n >= 4) list();
  };
  const go = (n, how = calm.matches ? "instant" : "smooth") => {
    if (n < 1 || n > open) return;
    slides[n - 1].scrollTop = 0;
    track.scrollTo({ left: (n - 1) * track.clientWidth, behavior: how });
  };
  track.addEventListener("scroll", () => {
    const n = Math.min(open, Math.round(track.scrollLeft / track.clientWidth) + 1);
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

  // ---- Saving
  const say = (words, field) => {
    $("say").textContent = words;
    if (field) $(field).focus();
  };
  const FIELDS = { college: "college", students: "students", domain: "domain", name: "name", email: "email", may: "may" };
  // One at a time, so a slow answer never lands on top of a newer one. Gives the answer, or null after saying why not.
  let line = Promise.resolve();
  const ask = (method, path, body) => (line = line.then(async () => {
    try {
      const response = await fetch(`/api/quote${path}`, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
      const answer = await response.json();
      if (!response.ok) return say(answer.problem, FIELDS[answer.which]), null;
      if (answer.token) {
        token = answer.token;
        history.replaceState(null, "", `#${token}`);
      }
      quote = answer.quote;
      show();
      return answer;
    } catch {
      return say("That didn’t save. Check your connection, then try again."), null;
    }
  }));
  const save = (changes) => ask(token ? "PATCH" : "POST", "", changes);

  // ---- Words
  const number = (n) => Math.round(n).toLocaleString("en-US");
  const dollars = (n) => `$${number(n)}`;
  const span = (t = quote.term) => (t === "semester" ? "one semester" : "a full year");
  const make = (tag, text, className) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: className ?? "" });
  const lines = (id, words) => $(id).replaceChildren(...words.map((each) => make("p", each)));
  const order = () => `${dollars(quote.price)} for ${span()}, all ${number(quote.students)} students`;

  // Everything the quote fills in, before its slide comes into view.
  function show() {
    price();
    for (const blank of document.querySelectorAll("[data-quote]")) blank.textContent = blank.dataset.quote === "order" ? order() : quote[blank.dataset.quote];
    for (const each of document.querySelectorAll("a.agreement")) each.href = `/legal/college-agreement#${token}`;
    $("reviewed").disabled = quote.reviewed;
    $("reviewed").textContent = quote.reviewed ? "IT review done" : "Our IT review is done";
    if (document.activeElement !== $("domain")) $("domain").value = quote.domain ?? "";
    $("check").hidden = quote.keyOn;
    if (quote.keyOn) {
      $("key-said").hidden = true;
      $("key-note").textContent = "It’s on. Students can connect their Canvas once you start.";
    }
    $("sign").hidden = quote.signed;
    $("signed").hidden = !quote.signed;
    $("signed").textContent = quote.countersigned ? "Signed by both of us." : "Signed. We sign next, then email the signed copy and our W-9.";
    if (quote.start) {
      if (![...$("start").options].some((each) => each.value === quote.start)) $("start").prepend(new Option(quote.start, quote.start));
      $("start").value = quote.start;
    }
    lines("request", ["Vendor: Lazy Texts, LLC", `For: MyTextMate, ${span()}, all ${number(quote.students)} students`, `Starts: ${$("start").value}`, `Amount: ${dollars(quote.price)}`, `Quote: ${quote.number}`]);
    if (document.activeElement !== $("po")) $("po").value = quote.po;
    checklist();
    foot();
  }

  function checklist() {
    const steps = [
      [PRICE, "Your price", order(), true],
      [PAPERS, "IT review", quote.reviewed ? "Done" : handed.has(PAPERS) ? "With your IT office" : "Send them the papers", quote.reviewed],
      [CANVAS, "Canvas switch", quote.keyOn ? "On" : handed.has(CANVAS) ? "With your Canvas admin" : "Turn it on after IT approves", quote.keyOn],
      [SIGN, "Agreement", quote.countersigned ? "Signed by both of us" : quote.signed ? "Signed. We sign next." : handed.has(SIGN) ? "With the person who signs" : "Not signed yet", quote.signed],
      [ORDER, "Purchase order", quote.po ? `Number ${quote.po}` : "With your purchasing office", !!quote.po],
    ];
    const left = steps.filter(([, , , done]) => !done).length;
    $("t11").textContent = left ? "You’ve done your part." : "You’re ready to launch.";
    $("left").textContent = left ? `${left} ${left > 1 ? "things" : "thing"} left for your college. Then your students can start.` : "We’ll email you to start your students.";
    $("checklist").replaceChildren(...steps.map(([n, name, words, done]) => {
      const ring = make("span", "", `ring${done ? " on" : ""}`), text = make("span"), button = make("button", "", "row"), item = make("li");
      ring.setAttribute("role", "img");
      ring.setAttribute("aria-label", done ? "Done" : "Waiting");
      text.append(make("strong", name), make("small", words));
      button.append(ring, text);
      button.onclick = () => go(n);
      item.append(button);
      return item;
    }));
  }

  // ---- Find your college
  let colleges = null, year = "", loading = null, shown = [], active = -1;
  function list() {
    return (loading ??= fetch("/site/data/colleges.json").then((response) => response.json()).then((data) => {
      ({ colleges, year } = data);
      if (quote) picked = colleges.find(([name]) => name === quote.college) ?? null;
      price();
      if (document.activeElement === $("college")) suggest();
    }).catch(() => (loading = null)));
  }
  const shut = () => {
    $("options").hidden = true;
    $("college").setAttribute("aria-expanded", "false");
    $("college").removeAttribute("aria-activedescendant");
    active = -1;
  };
  const mark = () => {
    [...$("options").children].forEach((option, i) => option.setAttribute("aria-selected", i === active));
    if (active < 0) $("college").removeAttribute("aria-activedescendant");
    else $("college").setAttribute("aria-activedescendant", `option-${active}`);
  };
  function suggest() {
    const typed = $("college").value.trim(), wanted = typed.toLowerCase();
    if (!typed) return shut();
    // The list runs biggest first. Names that start with what they typed lead, as does a short name in a Canvas address, like
    // "ucf".
    const rank = ([name, , , , domain]) => (name.toLowerCase().startsWith(wanted) || domain.split(".").includes(wanted) ? 0 : name.toLowerCase().includes(wanted) ? 1 : 2);
    shown = (colleges ?? []).map((row) => [rank(row), row]).filter(([at]) => at < 2).sort((a, b) => a[0] - b[0]).slice(0, 5).map(([, row]) => row);
    if (!shown.some(([name]) => name.toLowerCase() === wanted)) shown.push([typed]);
    $("options").replaceChildren(...shown.map(([name, state, students], i) => {
      const option = make("li");
      option.id = `option-${i}`;
      option.setAttribute("role", "option");
      option.append(make("span", students ? `${name}, ${state}` : `Use “${name}”`), make("small", students ? `${number(students)} students` : "Not listed"));
      return option;
    }));
    $("options").hidden = false;
    $("college").setAttribute("aria-expanded", "true");
    active = -1;
    mark();
  }
  const take = (i) => {
    const [name, , students, , domain] = shown[i];
    picked = students ? shown[i] : null;
    $("college").value = name;
    $("students").value = students ?? "";
    say("");
    shut();
    $("rest").hidden = false;
    price();
    if (students) save({ college: name, students, term, domain });
    else $("students").focus();
  };
  $("college").oninput = () => {
    $("rest").hidden = true;
    suggest();
  };
  $("college").onkeydown = (event) => {
    const up = !$("options").hidden;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!up) suggest();
      if ($("options").hidden) return;
      active = event.key === "ArrowDown" ? (active + 1) % shown.length : (active < 1 ? shown.length : active) - 1;
      mark();
    } else if (event.key === "Enter" && up) {
      event.preventDefault();
      take(Math.max(0, active));
    } else if (event.key === "Escape") shut();
  };
  $("college").onblur = shut;
  $("options").onmousedown = (event) => event.preventDefault(); // keeps the box focused, so a tap on a name isn't lost
  $("options").onclick = (event) => {
    const option = event.target.closest("li");
    if (option) take([...$("options").children].indexOf(option));
  };

  // ---- The price
  const counted = () => Math.floor(Number($("students").value)) || 0;
  const current = () => quote && quote.students === counted() && quote.college === $("college").value.trim();
  // The same line as priceOf in src/colleges.ts, whose price is the one that counts.
  const priceOf = (students, term) => (Math.ceil((15000 + 2 * students) / 1000) * 1000) / (term === "semester" ? 2 : 1);
  function price() {
    const students = counted(), tuition = picked?.[3], cost = current() ? quote.prices[term] : students && priceOf(students, term);
    for (const button of document.querySelectorAll("[data-term]")) button.setAttribute("aria-pressed", button.dataset.term === term);
    $("amount").textContent = cost ? dollars(cost) : "Your price";
    $("per").textContent = cost ? `For ${span(term)}, all ${number(students)} students` : "Shows here once you add your students";
    $("count-note").textContent = `${picked ? "From federal data: everyone" : "Count everyone"} taking classes for credit in the fall${picked ? ` of ${year}` : ""}, full-time or part-time.${picked ? " Fix it if it’s off." : ""}`;
    $("deal").textContent = term === "semester" ? "Try it with everyone first. If you keep going, this counts toward your first year." : "One flat price for the year, however many students use it.";
    const stay = cost && tuition ? Math.ceil(cost / tuition) : 0;
    $("worth").hidden = !stay;
    if (!stay) return;
    $("worth-it").textContent = `Pays for itself if ${number(stay)} ${stay > 1 ? "students stay" : "student stays"} another year`;
    $("worth-how").textContent = `Tuition and fees here are ${dollars(tuition)} a year, in state (${year}). ${number(stay)} × ${dollars(tuition)} is ${dollars(stay * tuition)}.`;
  }
  let typing;
  const counting = async () => {
    clearTimeout(typing);
    await line;
    if (!counted() || current()) return;
    // A college typed by hand has no Canvas address until the Canvas step asks for one.
    const moved = quote && quote.college !== $("college").value.trim();
    await save({ college: $("college").value.trim(), students: counted(), term, ...(moved && !picked && { domain: "" }) });
  };
  $("students").oninput = () => {
    price();
    clearTimeout(typing);
    typing = setTimeout(counting, 700);
  };
  document.querySelector(".term").onclick = (event) => {
    if (!event.target.dataset.term || event.target.dataset.term === term) return;
    term = event.target.dataset.term;
    price();
    if (token) save({ term });
  };

  // ---- The other steps
  $("reviewed").onclick = () => save({ reviewed: true });
  $("switch").onclick = () => {
    const on = $("switch").getAttribute("aria-checked") !== "true";
    $("switch").setAttribute("aria-checked", on);
    $("switch-note").textContent = on ? "That’s all it takes. Now do it in your Canvas." : "This one is for practice.";
  };
  const address = async () => {
    const typed = $("domain").value.trim();
    return typed === (quote.domain ?? "") || !!(await save({ domain: typed }));
  };
  $("check").onclick = async () => {
    say("");
    if (!$("domain").value.trim()) return say("Add your Canvas address first.", "domain");
    $("key-note").textContent = "Checking your Canvas…";
    const answer = (await address()) && (await ask("POST", "/key"));
    if (!answer) return void ($("key-note").textContent = "");
    if (answer.key === "off") $("key-note").textContent = "It’s not on yet.";
    if (answer.key === "unknown") $("key-note").textContent = "We can’t tell from here. If you turned it on, tell us:";
    $("key-said").hidden = answer.key !== "unknown";
  };
  $("key-said").onclick = () => save({ keyOn: true });
  const signing = async () => {
    for (const [id, words] of [["name", "Add your name to sign."], ["email", "Add your work email, so your copy reaches you."]]) if (!$(id).value.trim()) return say(words, id), false;
    if (!$("may").checked) return say("Check the box if you’re allowed to sign. If not, choose “Someone else signs for us.”", "may"), false;
    return !!(await ask("POST", "/sign", { name: $("name").value, email: $("email").value, start: $("start").value, may: true, price: quote.price }));
  };
  $("sign").onsubmit = (event) => {
    event.preventDefault();
    $("next").click();
  };
  // The next four terms that start at least a month from now, with the first fall chosen.
  {
    const from = new Date(Date.now() + 30 * 86_400_000), now = from.getFullYear();
    const terms = [now, now + 1, now + 2].flatMap((y) => [["Spring", 0], ["Summer", 4], ["Fall", 7]].map(([name, month]) => [`${name} ${y}`, new Date(y, month, 15)])).filter(([, day]) => day > from).slice(0, 4).map(([name]) => name);
    $("start").replaceChildren(...terms.map((name) => new Option(name, name)));
    $("start").value = terms.find((name) => name.startsWith("Fall"));
  }

  // ---- Handing a step to someone else
  const HAND = {
    [PAPERS]: ["Send these to IT", "For your IT office:", "papers", () => [`${quote.college} is looking at MyTextMate, which texts students one list a day of what’s due in Canvas.`, "The VPAT, security and privacy paper and agreement are at the link, with a button to ask for the HECVAT. Could you start the review?"]],
    [CANVAS]: ["Someone else runs our Canvas", "For your Canvas admin:", "canvas", () => ["After IT approves MyTextMate, could you turn on its key?", "In Canvas: Admin, Developer Keys, Inherited. Search for MyTextMate, choose Show All Keys, then switch it on. The link checks that it worked."]],
    [SIGN]: ["Someone else signs for us", "For the person who signs:", "sign", () => [`This is for MyTextMate: ${order()} at ${quote.college}.`, "Could you read the agreement and sign it at the link?"]],
  };
  const link = (to) => `${location.origin}/colleges#${token}${to ? `/${to}` : ""}`;
  $("other").onclick = () => {
    const [, who, to, words] = HAND[step];
    handed.add(step);
    $("handoff-for").textContent = who;
    lines("handoff-note", [...words(), link(to)]);
    slides[step - 1].append($("handoff"));
    $("handoff").hidden = false;
    checklist();
    foot();
    $("handoff").scrollIntoView({ behavior: calm.matches ? "instant" : "smooth", block: "end", inline: "nearest" });
  };
  const copy = (text) => Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => say("Copied."), () => say("Copying is blocked here. Select the words instead."));
  for (const button of document.querySelectorAll("[data-copy]")) button.onclick = () => copy([...$(button.dataset.copy).children].map((each) => each.textContent).join("\n"));
  $("link").onclick = () => copy(link());

  // ---- The buttons at the bottom
  function foot() {
    const hand = HAND[step], toSign = step === SIGN && !quote?.signed && !handed.has(SIGN);
    $("back").hidden = step === 1;
    $("next").hidden = step === last;
    $("next").textContent = step === 5 ? "See it for your college" : toSign ? "Sign" : step === ORDER ? "Finish" : "Next";
    $("other").hidden = !hand || (step === SIGN && !!quote?.signed);
    if (hand) $("other").textContent = hand[0];
  }
  $("next").onclick = async () => {
    const from = step;
    say("");
    if (from === PRICE) {
      if ($("rest").hidden) return say("Type your college, then pick it from the list.", "college");
      if (!counted()) return say("Add how many students you have.", "students");
      await counting();
      if (!current()) return;
    }
    if (from === CANVAS && $("domain").value.trim() && !(await address())) return;
    if (from === SIGN && !quote.signed && !handed.has(SIGN) && !(await signing())) return;
    if (from === ORDER && $("po").value.trim() !== quote.po && !(await save({ po: $("po").value }))) return;
    open = Math.max(open, Math.min(last, from + 1));
    lock();
    if (step === from) go(from + 1);
  };

  // ---- Opening a college's link
  const [saved, to] = location.hash.slice(1).split("/");
  paint(1);
  if (saved) {
    token = saved;
    // Shown with its own college and count already in the boxes, so its price is current.
    ask("GET", "").then((answer) => {
      if (!answer) return void (token = "");
      term = quote.term;
      $("college").value = quote.college;
      $("students").value = quote.students;
      $("rest").hidden = false;
      open = last;
      lock();
      show();
      list();
      go(STEPS[to] ?? LIST, "instant");
    });
  }
}
