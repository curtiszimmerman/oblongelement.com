(() => {
  /* The site's version, shown in the footer of every page. Bump it here when releasing. */
  const SITE_VERSION = "v0.0.9";

  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
  const versionEl = document.getElementById("site-version");
  if (versionEl) versionEl.textContent = SITE_VERSION;

  /* Keep --header-height (css/style.css) equal to the header's real height. It
     changes when the nav wraps onto two rows on narrow screens, and the hero and
     the "#games" scroll offset are sized from it. */
  const header = document.querySelector(".site-header");
  if (header && "ResizeObserver" in window) {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--header-height", `${header.offsetHeight}px`);
    }).observe(header);
  }

  /* Full-page pixel particle field shared by every page */
  const particleLayer = document.createElement("div");
  const canvas = document.createElement("canvas");
  particleLayer.className = "pixel-field-background";
  particleLayer.setAttribute("aria-hidden", "true");
  canvas.id = "pixel-field";
  particleLayer.appendChild(canvas);
  document.body.prepend(particleLayer);

  if (canvas.getContext) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const palette = ["#7b3fb0", "#b06dff", "#2a9d8f", "#3ecf7a", "#6dff9a"];
    const dots = [];
    let frame = 0;
    let raf = 0;

    const spawnDots = (count) => {
      dots.length = 0;
      for (let i = 0; i < count; i++) {
        dots.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          s: Math.random() > 0.7 ? 3 : 2,
          vx: (Math.random() - 0.5) * 0.4,
          vy: (Math.random() - 0.5) * 0.3,
          c: palette[(Math.random() * palette.length) | 0],
        });
      }
    };

    const resize = () => {
      const page = document.documentElement;
      /* Collapse the layer first so it can't prop up the page size it's measuring. */
      particleLayer.style.width = "0px";
      particleLayer.style.height = "0px";
      const w = page.clientWidth;
      const h = Math.max(page.clientHeight, page.scrollHeight);
      particleLayer.style.width = `${w}px`;
      particleLayer.style.height = `${h}px`;
      /* Match the display size so each particle stays a small, crisp pixel. */
      canvas.width = Math.max(160, Math.floor(w));
      canvas.height = Math.max(90, Math.floor(h));
      ctx.imageSmoothingEnabled = false;
      /* Roughly one pixel per 5000 sq px of page, so long pages stay just as full. */
      const density = Math.floor((canvas.width * canvas.height) / 5000);
      spawnDots(Math.min(1200, Math.max(150, density)));
    };

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (let i = 0; i < 18; i++) {
        const x = ((i * 37 + frame) % canvas.width) | 0;
        const y = ((i * 53) % canvas.height) | 0;
        ctx.fillStyle = i % 2 ? "rgba(123,63,176,0.08)" : "rgba(62,207,122,0.06)";
        ctx.fillRect(x, y, 6, 6);
      }

      for (const d of dots) {
        if (!reduceMotion) {
          d.x += d.vx;
          d.y += d.vy;
          if (d.x < 0) d.x = canvas.width;
          if (d.x > canvas.width) d.x = 0;
          if (d.y < 0) d.y = canvas.height;
          if (d.y > canvas.height) d.y = 0;
        }
        ctx.fillStyle = d.c;
        ctx.fillRect(d.x | 0, d.y | 0, d.s, d.s);
      }

      frame++;
      if (!reduceMotion) raf = requestAnimationFrame(draw);
    };

    const resetField = () => {
      cancelAnimationFrame(raf);
      resize();
      draw();
    };

    resetField();

    let resizeTimer = 0;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resetField, 120);
    });

    window.addEventListener("load", resetField, { once: true });

    /* New page content was swapped in (js/router.js): the page is a different
       height now, so re-measure and respawn the particles to cover it. */
    document.addEventListener("page:load", () => requestAnimationFrame(resetField));
  }

  /* Contact form: open mail client with composed body. Runs on first load and
     again whenever the router swaps a fresh copy of the form into the page. */
  const initContactForm = () => {
    const form = document.getElementById("contact-form");
    const status = document.getElementById("form-status");
    if (!form || !status) return;

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = form.name.value.trim();
      const email = form.email.value.trim();
      const subject = form.subject.value.trim();
      const message = form.body.value.trim();

      if (!name || !email || !subject || !message) {
        status.classList.add("error");
        status.textContent = "Fill every field, please.";
        return;
      }

      const body = [
        `From: ${name} <${email}>`,
        "",
        message,
      ].join("\n");

      const mailto =
        "mailto:hello@oblongelement.com" +
        "?subject=" +
        encodeURIComponent("[Oblong Element] " + subject) +
        "&body=" +
        encodeURIComponent(body);

      status.classList.remove("error");
      status.textContent = "Opening your mail app…";
      window.location.href = mailto;
    });
  };

  initContactForm();
  document.addEventListener("page:load", initContactForm);
})();
