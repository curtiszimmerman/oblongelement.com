/*
 * "COMING SOON!" teaser.
 *
 * Game entries whose pixel art has the .game-art-soon class, and any element with
 * a data-soon attribute (the download buttons that don't lead anywhere yet), show
 * a golden "COMING SOON!" over themselves when clicked (or tapped, or activated
 * with the keyboard): it fades in, then out, growing the whole time. The animation itself lives in css/style.css
 * (.soon-text); this just adds the element and removes it when it's done.
 *
 * It listens on the document, so it keeps working after js/router.js swaps new
 * page content in.
 */
(() => {
  document.addEventListener("click", (e) => {
    const art = e.target.closest && e.target.closest(".game-art-soon, [data-soon]");
    if (!art) return;

    /* Clicking again while it's showing replays it from the start. */
    const old = art.querySelector(".soon-text");
    if (old) old.remove();

    const text = document.createElement("span");
    text.className = "soon-text";
    text.setAttribute("aria-hidden", "true");
    ["COMING", "SOON!"].forEach((word) => {
      const line = document.createElement("span");
      line.textContent = word;
      text.appendChild(line);
    });
    text.addEventListener("animationend", () => text.remove());
    art.appendChild(text);
  });
})();
