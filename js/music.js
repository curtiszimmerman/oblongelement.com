/*
 * The Snake entry's "Click To Play" button is also the site's tiny music player.
 *
 *   [Click To Play]  -> starts streaming the mp3 (or resumes it if paused), reveals
 *                     the play/pause button, and tells the Snake game to go to its
 *                     "use arrow keys" / "swipe to move" screen (see js/snake.js).
 *   [Snake art]    -> the first click on the game itself does the music part of
 *                     the above too (the game reacts to the click on its own).
 *   [pause / play] -> toggles the music. The icon always shows the NEXT action:
 *                     pause icon while playing, play icon while paused or finished.
 *                     There are two: one under the game, and one in the site header
 *                     (between the brand and the menu) that works from every page.
 *                     Both appear once the music has been started.
 *
 * Nothing is downloaded until the first press (preload = "none"); the browser
 * then streams the file using HTTP range requests.
 *
 * The page content is swapped without reloading (js/router.js), so the audio
 * element lives here, outside the page content, and keeps playing while the
 * visitor browses. Whenever the home page is shown again its buttons are
 * re-wired to the same audio, so they always show the real state.
 */
(() => {
  const SRC = "sound/oblong-element.com_by-z.mp3";

  /* Chunky 8x8 pixel icons; they take the button's text colour. */
  const SVG_OPEN =
    '<svg viewBox="0 0 8 8" aria-hidden="true" focusable="false" shape-rendering="crispEdges">';
  const ICON_PAUSE =
    SVG_OPEN + '<rect x="1" y="0" width="2" height="8"/><rect x="5" y="0" width="2" height="8"/></svg>';
  const ICON_PLAY =
    SVG_OPEN +
    '<rect x="0" y="0" width="2" height="8"/><rect x="2" y="1" width="2" height="6"/>' +
    '<rect x="4" y="2" width="2" height="4"/><rect x="6" y="3" width="2" height="2"/></svg>';

  const audio = new Audio();
  audio.preload = "none";
  audio.src = SRC;

  let started = false; /* has the visitor pressed Click To Play yet? */
  let ui = null; /* the buttons in the page that's currently showing, if any */

  /* A second play/pause toggle lives in the site header, between the brand and the
     menu, so the music can be paused from any page. The header is not part of the
     swapped page content (js/router.js), so it is created once, here. It stays
     hidden until the music has been started. */
  let navItem = null;
  let navToggle = null;
  const navBar = document.querySelector(".site-header .nav");
  if (navBar) {
    navItem = document.createElement("div");
    navItem.className = "nav-music";
    navItem.hidden = true;
    navToggle = document.createElement("button");
    navToggle.type = "button";
    navToggle.className = "nav-music-toggle";
    navItem.appendChild(navToggle);
    navBar.insertBefore(navItem, navBar.querySelector(".nav-links"));
  }

  const paint = (button) => {
    const playing = !audio.paused;
    button.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
    button.setAttribute("aria-label", playing ? "Pause music" : "Play music");
  };

  const render = () => {
    if (navToggle) paint(navToggle);
    if (ui) paint(ui.toggle);
  };

  const toggleMusic = () => {
    if (audio.paused) play();
    else audio.pause();
    render();
  };

  const play = () => {
    const attempt = audio.play();
    /* If the file is missing or can't be played, fall back to showing "play". */
    if (attempt && attempt.catch) attempt.catch(render);
  };

  /* These listeners belong to the audio, which never goes away, so they're added once. */
  ["play", "pause", "ended", "error"].forEach((type) => audio.addEventListener(type, render));
  audio.addEventListener("error", () => {
    console.warn("Couldn't load " + SRC);
  });

  /* Reveal the play/pause button and start the music (if it isn't already playing,
     so pressing "Click To Play" twice doesn't restart the song). */
  const startMusic = () => {
    started = true;
    if (ui) ui.item.hidden = false;
    if (navItem) navItem.hidden = false;
    if (audio.paused) play();
    render();
  };

  /* Clicking (or tapping) the Snake pixel art for the first time starts the music
     too. After that it leaves the music alone, so someone who paused it on purpose
     isn't surprised by it starting again while they play. The game itself is
     handled by js/snake.js. Listening on the document keeps this working after
     js/router.js swaps the page content. */
  document.addEventListener("click", (e) => {
    if (started) return;
    if (e.target.closest && e.target.closest("#snake-canvas")) startMusic();
  });

  /* Wire up whatever music buttons the current page has (none on About/Contact). */
  const mount = () => {
    const start = document.getElementById("music-start");
    const item = document.getElementById("music-toggle-item");
    const toggle = document.getElementById("music-toggle");
    if (!start || !item || !toggle) {
      ui = null;
      return;
    }
    if (ui && ui.start === start) return; /* already wired */
    ui = { start, item, toggle };

    start.addEventListener("click", () => {
      startMusic();
      document.dispatchEvent(new CustomEvent("snake:ready"));
    });

    toggle.addEventListener("click", toggleMusic);

    /* Clicking the toggle with a mouse shouldn't steal focus from the Snake game
       (that would pause the game). Keyboard users are unaffected. */
    toggle.addEventListener("mousedown", (e) => e.preventDefault());

    /* Coming back to this page after the music was started: show its controls. */
    item.hidden = !started;
    render();
  };

  if (navToggle) {
    navToggle.addEventListener("click", toggleMusic);
    /* Same as the other toggle: a mouse click shouldn't pull focus out of the game. */
    navToggle.addEventListener("mousedown", (e) => e.preventDefault());
  }

  document.addEventListener("page:load", mount);
  mount();
  render();
})();
