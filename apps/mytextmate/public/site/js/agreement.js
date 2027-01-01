// Fills in the college agreement (public/legal/college-agreement.html) from the quote its link stands for.
{
  const token = location.hash.slice(1).split("/")[0];
  const words = (quote) => ({
    ...quote,
    students: quote.students.toLocaleString("en-US"),
    term: quote.term === "semester" ? "One semester" : "A full year",
    price: `$${quote.price.toLocaleString("en-US")}`,
    start: quote.start ?? "chosen when you sign",
  });
  const fill = async () => {
    const response = await fetch("/api/quote", { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return;
    const quote = words((await response.json()).quote);
    for (const blank of document.querySelectorAll("[data-quote]")) blank.textContent = quote[blank.dataset.quote];
  };
  if (token) fill().catch(() => {}); // without a quote it still reads, with its blanks named
}
