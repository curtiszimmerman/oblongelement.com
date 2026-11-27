/*
 * In-page navigation.
 *
 * Clicking Games / About / Contact (or any link to another page of this site)
 * fetches that page, swaps its <main> into the current document and updates the
 * title, nav highlight and address bar, all WITHOUT reloading. Anything living
 * outside <main> keeps running, which is what lets the music (js/music.js) play
 * on while the visitor browses.
 *
 * Every page is still a complete, real HTML file, so direct links, refresh and
 * visitors without JavaScript all keep working. If anything goes wrong while
 * swapping, we fall back to a normal page load.
 *
 * After each swap a "page:load" event is dispatched on document; scripts that
 * set things up inside <main> listen for it and run their setup again.
 */
(() => {
  if (!("fetch" in window) || !window.history || !history.pushState || !window.DOMParser) return;

  /* "/", "/index" and "/index.html" are all the home page. */
  const keyOf = (path) => path.replace(/\/index(\.html)?$/, "/").replace(/\/+$/, "/") || "/";

  let currentKey = keyOf(location.pathname);
  let controller = null;

  /* We restore scroll positions ourselves, because the browser would restore them
     against the old content. */
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  const saveScroll = () => {
    try {
      history.replaceState(Object.assign({}, history.state, { scrollY: window.scrollY }), "");
    } catch (err) {
      /* not worth failing over */
    }
  };

  /* Keep the current entry's scroll position fresh for reloads (cheap, debounced). */
  let scrollTimer = 0;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(saveScroll, 150);
    },
    { passive: true }
  );
  window.addEventListener("pagehide", saveScroll);

  /* Reload: go back to where the visitor was once the page has laid out. */
  window.addEventListener("load", () => {
    const y = history.state && history.state.scrollY;
    if (typeof y === "number" && !location.hash) window.scrollTo(0, y);
  });

  const isPageLink = (a) => {
    if (a.origin !== location.origin) return false;
    if (a.target && a.target !== "_self") return false;
    if (a.hasAttribute("download")) return false;
    return /\.html$/.test(a.pathname) || /\/$/.test(a.pathname);
  };

  const scrollToHash = (hash) => {
    const id = hash ? decodeURIComponent(hash.slice(1)) : "";
    const target = id && document.getElementById(id);
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  };

  const markCurrentLink = () => {
    document.querySelectorAll(".nav-links a").forEach((a) => {
      if (keyOf(new URL(a.href, location.href).pathname) === currentKey) {
        a.setAttribute("aria-current", "page");
      } else {
        a.removeAttribute("aria-current");
      }
    });
  };

  /* Fetch `url` and swap it in. `fromHistory` means the address bar has already
     changed (back/forward), so we neither push an entry nor restore-by-hash. */
  const show = async (url, fromHistory, scrollY) => {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    let doc;
    try {
      const res = await fetch(url.pathname + url.search, {
        signal,
        headers: { Accept: "text/html" },
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      if (!/text\/html/.test(res.headers.get("content-type") || "")) throw new Error("not html");
      doc = new DOMParser().parseFromString(await res.text(), "text/html");
      if (!doc.querySelector("main")) throw new Error("no <main>");
    } catch (err) {
      if (err && err.name === "AbortError") return; /* a newer navigation took over */
      /* Fall back to the old way. */
      if (fromHistory) location.reload();
      else location.assign(url.href);
      return;
    }

    if (!fromHistory) {
      saveScroll(); /* so Back returns to where we were on the page we're leaving */
      history.pushState({ scrollY: 0 }, "", url.pathname + url.search + url.hash);
    }
    currentKey = keyOf(url.pathname);

    /* Swap the content. */
    const oldMain = document.querySelector("main");
    const newMain = document.importNode(doc.querySelector("main"), true);
    oldMain.replaceWith(newMain);

    document.title = doc.title;
    const oldDesc = document.querySelector('meta[name="description"]');
    const newDesc = doc.querySelector('meta[name="description"]');
    if (oldDesc && newDesc) oldDesc.setAttribute("content", newDesc.getAttribute("content") || "");
    markCurrentLink();

    if (typeof scrollY === "number") window.scrollTo(0, scrollY);
    else scrollToHash(url.hash);

    /* Move focus into the new content so keyboard and screen reader users start
       from the top of it. */
    newMain.setAttribute("tabindex", "-1");
    newMain.focus({ preventScroll: true });

    document.dispatchEvent(new CustomEvent("page:load", { detail: { url: url.href } }));
  };

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || !isPageLink(a)) return;

    const url = new URL(a.href, location.href);
    const sameDocument = keyOf(url.pathname) === currentKey && url.search === location.search;

    /* "#games" style links on the current page: the browser does it natively. */
    if (sameDocument && url.hash) return;

    e.preventDefault();
    if (sameDocument) {
      window.scrollTo(0, 0); /* clicked the page you're already on */
      return;
    }
    show(url, false);
  });

  /* Back / forward. Hash-only changes on the same page are left to the browser. */
  window.addEventListener("popstate", (e) => {
    const url = new URL(location.href);
    if (keyOf(url.pathname) === currentKey) return;
    show(url, true, e.state && typeof e.state.scrollY === "number" ? e.state.scrollY : 0);
  });
})();
