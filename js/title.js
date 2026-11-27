/*
 * Hero title: "Oblong Element" drawn as pixel/ASCII-style block letters.
 *
 * Every letter is its own <svg class="title-letter"> and every lit cell inside
 * it is its own <rect class="title-cell">, so letters (or even single cells)
 * can be animated independently.
 *
 * After it runs, the title is available as:
 *   window.oblongTitle = { root, words, letters, cells }
 * and a "title:ready" event is dispatched on document with the same data.
 */
(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  /* 5 columns x 9 rows. Rows 0-6 sit above the baseline, rows 7-8 are descenders. */
  const COLS = 5;
  const ROWS = 9;
  const GLYPHS = {
    O: [
      "01110",
      "10001",
      "10001",
      "10001",
      "10001",
      "10001",
      "01110",
      "00000",
      "00000",
    ],
    b: [
      "10000",
      "10000",
      "10110",
      "11001",
      "10001",
      "11001",
      "10110",
      "00000",
      "00000",
    ],
    l: [
      "01100",
      "00100",
      "00100",
      "00100",
      "00100",
      "00100",
      "01110",
      "00000",
      "00000",
    ],
    o: [
      "00000",
      "00000",
      "01110",
      "10001",
      "10001",
      "10001",
      "01110",
      "00000",
      "00000",
    ],
    n: [
      "00000",
      "00000",
      "10110",
      "11001",
      "10001",
      "10001",
      "10001",
      "00000",
      "00000",
    ],
    g: [
      "00000",
      "00000",
      "01111",
      "10001",
      "10001",
      "10001",
      "01111",
      "00001",
      "01110",
    ],
    E: [
      "11111",
      "10000",
      "10000",
      "11110",
      "10000",
      "10000",
      "11111",
      "00000",
      "00000",
    ],
    e: [
      "00000",
      "00000",
      "01110",
      "10001",
      "11111",
      "10000",
      "01110",
      "00000",
      "00000",
    ],
    m: [
      "00000",
      "00000",
      "11010",
      "10101",
      "10101",
      "10101",
      "10101",
      "00000",
      "00000",
    ],
    t: [
      "00000",
      "01000",
      "11100",
      "01000",
      "01000",
      "01001",
      "00110",
      "00000",
      "00000",
    ],
  };

  /* Same colour scheme as before: purple -> teal -> green across each line. */
  const STOPS = ["#b06dff", "#2a9d8f", "#6dff9a"].map((hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]);

  const colorAt = (t) => {
    const scaled = Math.min(Math.max(t, 0), 1) * (STOPS.length - 1);
    const i = Math.min(Math.floor(scaled), STOPS.length - 2);
    const f = scaled - i;
    const rgb = STOPS[i].map((c, k) => Math.round(c + (STOPS[i + 1][k] - c) * f));
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  };

  const buildLetter = (char, color, index) => {
    const rows = GLYPHS[char];
    if (!rows) return null;

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "title-letter");
    svg.setAttribute("viewBox", `0 0 ${COLS} ${ROWS}`);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.dataset.char = char;
    svg.dataset.index = String(index);
    svg.style.color = color;

    const cells = [];
    rows.forEach((row, y) => {
      for (let x = 0; x < COLS; x++) {
        if (row[x] !== "1") continue;
        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("class", "title-cell");
        rect.setAttribute("x", String(x));
        rect.setAttribute("y", String(y));
        rect.setAttribute("width", "1");
        rect.setAttribute("height", "1");
        rect.setAttribute("fill", "currentColor");
        svg.appendChild(rect);
        cells.push(rect);
      }
    });

    return { svg, cells };
  };

  /* Builds the title in the current page's #hero-title, if there is one. Runs on
     first load and again whenever the router swaps a fresh home page in. */
  const render = () => {
    const root = document.getElementById("hero-title");
    if (!root || root.classList.contains("is-rendered")) return;
    const TEXT = root.getAttribute("aria-label") || "Oblong Element";

    const words = [];
    const letters = [];
    const cells = [];
    let letterIndex = 0;

    const frag = document.createDocumentFragment();

    TEXT.split(/\s+/)
      .filter(Boolean)
      .forEach((word) => {
        const wordEl = document.createElement("span");
        wordEl.className = "title-word";

        const chars = [...word];
        chars.forEach((char, i) => {
          const letter = buildLetter(char, colorAt(chars.length > 1 ? i / (chars.length - 1) : 0), letterIndex);
          if (!letter) return;
          wordEl.appendChild(letter.svg);
          letters.push(letter.svg);
          cells.push(...letter.cells);
          letterIndex++;
        });

        frag.appendChild(wordEl);
        words.push(wordEl);
      });

    if (!letters.length) return;

    root.replaceChildren(frag);
    root.classList.add("is-rendered");

    const hero = root.closest(".hero");
    const startBackdrop = () => {
      if (hero) hero.classList.add("is-pinging");
    };

    /* Starter animation: a stepped little hop when you touch a letter. */
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!reduceMotion && "animate" in Element.prototype) {
      const hop = (svg) => {
        if (svg.dataset.hopping) return;
        svg.dataset.hopping = "1";
        const cell = svg.getBoundingClientRect().height / ROWS;
        const anim = svg.animate(
          [
            { transform: "translateY(0)" },
            { transform: `translateY(${-cell * 2}px)`, offset: 0.5 },
            { transform: "translateY(0)" },
          ],
          { duration: 400, easing: "steps(4)" }
        );
        anim.onfinish = anim.oncancel = () => delete svg.dataset.hopping;
      };

      letters.forEach((svg) => {
        svg.addEventListener("pointerenter", () => hop(svg));
      });

      /* When the title first appears, every letter bounces up once, one after the
         other from the first letter to the last, like a wave running through the
         word. Smooth (not stepped): it eases up, then falls back down.
         The wave takes WAVE_TOTAL ms from the first letter starting to the last one
         landing, then we wait PAUSE_AFTER_WAVE ms and start the semicircle behind
         the "scroll" hint (the .is-pinging class on the hero, see css/style.css). */
      const INTRO_START = 600; /* ms: let the title's own fade-in finish first */
      const WAVE_TOTAL = 1800;
      const BOUNCE = 600; /* ms one letter takes to go up and come back down */
      const PAUSE_AFTER_WAVE = 500;
      const stagger = (WAVE_TOTAL - BOUNCE) / Math.max(letters.length - 1, 1);
      const cell = letters[0].getBoundingClientRect().height / ROWS;

      const bounces = letters.map((svg, i) =>
        svg.animate(
          [
            { transform: "translateY(0)", easing: "ease-out" },
            { transform: `translateY(${-cell * 2}px)`, offset: 0.45, easing: "ease-in" },
            { transform: "translateY(0)" },
          ],
          { duration: BOUNCE, delay: INTRO_START + i * stagger }
        )
      );

      bounces[bounces.length - 1].onfinish = () => {
        setTimeout(startBackdrop, PAUSE_AFTER_WAVE);
      };
    } else {
      startBackdrop(); /* no wave (reduced motion): the backdrop just appears */
    }

    const api = { root, words, letters, cells };
    window.oblongTitle = api;
    document.dispatchEvent(new CustomEvent("title:ready", { detail: api }));
  };

  render();
  document.addEventListener("page:load", render);
})();
