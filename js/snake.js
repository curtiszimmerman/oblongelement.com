/*
 * "Snake" game entry: the pixel art IS the game.
 *
 *   idle    -> bobbing pixel art (attract screen)
 *   ready   -> click: bobbing stops, "USE ARROW KEYS" is shown
 *   playing -> arrow key or another click starts the game
 *   paused  -> focus lost / scrolled away; any arrow key or click resumes
 *   dead    -> "TRY AGAIN? Y/N"  (y = restart, n = back to idle)
 *
 * Keyboard: arrow keys steer, y / n answer the prompt. Keys are only captured
 *           while the canvas has focus, so the arrow keys scroll the page
 *           normally the rest of the time.
 * Touch:    tap to start, swipe to steer (swipes can be chained without lifting
 *           your finger), tap the left half of the prompt for yes and the
 *           right half for no.
 */
(() => {
  /* Everything is drawn on a 100x100 canvas that CSS shows at 200px (exactly 2x). */
  const SIZE = 100;
  const BORDER = 5;
  const CELL = 6;
  const GRID = 15; /* 15 * 6 = 90 = SIZE - 2 * BORDER */
  const INNER = SIZE - BORDER * 2;
  const TICK = 160; /* ms per move */
  const SWIPE_MIN = 16; /* CSS px of finger travel that counts as one swipe */

  const BG = "#3d1f6b"; /* purple */
  const FG = "#3ecf7a"; /* green: border, snake, food and text */

  const DIRS = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };

  /* Extremely blocky 3x5 pixel font (only the letters we need). */
  const FONT = {
    A: ["010", "101", "111", "101", "101"],
    E: ["111", "100", "110", "100", "111"],
    G: ["011", "100", "101", "101", "011"],
    I: ["111", "010", "010", "010", "111"],
    K: ["101", "101", "110", "101", "101"],
    M: ["101", "111", "111", "101", "101"],
    N: ["111", "101", "101", "101", "101"],
    O: ["111", "101", "101", "101", "111"],
    P: ["110", "101", "110", "100", "100"],
    R: ["110", "101", "110", "101", "101"],
    S: ["011", "100", "010", "001", "110"],
    T: ["111", "010", "010", "010", "010"],
    U: ["101", "101", "101", "101", "111"],
    V: ["101", "101", "101", "101", "010"],
    W: ["101", "101", "101", "111", "101"],
    Y: ["101", "101", "010", "010", "010"],
    "?": ["111", "001", "010", "000", "010"],
    "/": ["001", "001", "010", "100", "100"],
  };

  /* Decides which instructions to show. Starts from the device type, then follows
     whatever the player actually uses. Shared by every game instance. */
  let inputIsTouch = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);

  document.addEventListener(
    "pointerdown",
    (e) => {
      inputIsTouch = e.pointerType === "touch" || e.pointerType === "pen";
    },
    true
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (DIRS[e.key]) inputIsTouch = false;
    },
    true
  );

  /* One complete game, bound to one canvas. */
  const createGame = (canvas) => {
    const art = canvas.closest(".game-art");
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;

    let state = "idle";
    let snake = [];
    let dir = DIRS.ArrowRight;
    let queue = [];
    let food = null;
    let timer = 0;
    let deadTimers = [];
    let promptShown = false; /* the "try again?" screen is up (taps only count then) */

    const setState = (next) => {
      state = next;
      canvas.dataset.state = next;
    };

    /* ---------- drawing ---------- */

    const drawFrame = () => {
      ctx.fillStyle = FG;
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.fillStyle = BG;
      ctx.fillRect(BORDER, BORDER, INNER, INNER);
    };

    const drawSnake = (list) => {
      ctx.fillStyle = FG;
      for (const s of list) {
        /* 5x5 inside a 6x6 cell leaves a 1px gap so the body reads as segments */
        ctx.fillRect(BORDER + s.x * CELL, BORDER + s.y * CELL, CELL - 1, CELL - 1);
      }
    };

    const drawFood = (f) => {
      if (!f) return;
      ctx.fillStyle = FG;
      ctx.fillRect(BORDER + f.x * CELL + 1, BORDER + f.y * CELL + 1, 3, 3);
    };

    const drawGame = (showSnake = true) => {
      drawFrame();
      drawFood(food);
      if (showSnake) drawSnake(snake);
    };

    const drawIdle = () => {
      drawFrame();
      drawSnake([
        { x: 3, y: 4 },
        { x: 4, y: 4 },
        { x: 5, y: 4 },
        { x: 6, y: 4 },
        { x: 7, y: 4 },
        { x: 7, y: 5 },
        { x: 7, y: 6 },
        { x: 7, y: 7 },
        { x: 8, y: 7 },
        { x: 9, y: 7 },
        { x: 10, y: 7 },
      ]);
      drawFood({ x: 11, y: 10 });
    };

    /* Draw centred block text, using the biggest pixel size that fits. */
    const drawPrompt = (lines) => {
      drawFrame();
      const longest = Math.max(...lines.map((l) => l.length));
      let scale = 1;
      for (let s = 8; s >= 1; s--) {
        const w = longest * 4 * s - s;
        const h = lines.length * 5 * s + (lines.length - 1) * s;
        if (w <= INNER - 8 && h <= INNER - 8) {
          scale = s;
          break;
        }
      }
      const totalH = lines.length * 5 * scale + (lines.length - 1) * scale;
      let y = BORDER + Math.floor((INNER - totalH) / 2);

      ctx.fillStyle = FG;
      for (const line of lines) {
        const w = line.length * 4 * scale - scale;
        let x = BORDER + Math.floor((INNER - w) / 2);
        for (const ch of line) {
          const glyph = FONT[ch];
          if (glyph) {
            glyph.forEach((row, gy) => {
              for (let gx = 0; gx < 3; gx++) {
                if (row[gx] === "1") ctx.fillRect(x + gx * scale, y + gy * scale, scale, scale);
              }
            });
          }
          x += 4 * scale;
        }
        y += 6 * scale;
      }
    };

    const drawControlsPrompt = () =>
      drawPrompt(inputIsTouch ? ["SWIPE", "TO", "MOVE"] : ["USE", "ARROW", "KEYS"]);

    /* On touch the Y and N are spread apart: they're the left and right tap zones. */
    const drawRetryPrompt = () => drawPrompt(["TRY", "AGAIN?", inputIsTouch ? "Y   N" : "Y/N"]);

    /* ---------- game logic ---------- */

    const placeFood = () => {
      const taken = new Set(snake.map((s) => s.x + "," + s.y));
      const free = [];
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          if (!taken.has(x + "," + y)) free.push({ x, y });
        }
      }
      return free.length ? free[(Math.random() * free.length) | 0] : null;
    };

    const newGame = (startDir) => {
      dir = startDir;
      queue = [];
      const mid = (GRID - 1) / 2;
      snake = [0, 1, 2].map((i) => ({ x: mid - dir[0] * i, y: mid - dir[1] * i }));
      food = placeFood();
    };

    const clearTimers = () => {
      clearTimeout(timer);
      deadTimers.forEach(clearTimeout);
      deadTimers = [];
    };

    const queueTurn = (next) => {
      const last = queue.length ? queue[queue.length - 1] : dir;
      const same = next[0] === last[0] && next[1] === last[1];
      const reverse = next[0] === -last[0] && next[1] === -last[1];
      if (!same && !reverse && queue.length < 2) queue.push(next);
    };

    const die = () => {
      setState("dead");
      promptShown = false;
      drawGame(true);
      /* Blink the snake twice, then ask. */
      const steps = [
        [250, () => drawGame(false)],
        [500, () => drawGame(true)],
        [750, () => drawGame(false)],
        [1000, () => drawGame(true)],
        [
          1300,
          () => {
            promptShown = true;
            drawRetryPrompt();
          },
        ],
      ];
      deadTimers = steps.map(([ms, fn]) =>
        setTimeout(() => {
          if (state === "dead") fn();
        }, ms)
      );
    };

    const tick = () => {
      if (state !== "playing") return;
      if (queue.length) dir = queue.shift();

      const head = { x: snake[0].x + dir[0], y: snake[0].y + dir[1] };
      if (head.x < 0 || head.y < 0 || head.x >= GRID || head.y >= GRID) return die();

      const eating = food && head.x === food.x && head.y === food.y;
      /* The tail moves out of the way unless we're growing this turn. */
      const body = eating ? snake : snake.slice(0, -1);
      if (body.some((s) => s.x === head.x && s.y === head.y)) return die();

      snake.unshift(head);
      if (eating) {
        food = placeFood();
        if (!food) {
          drawGame();
          return die(); /* board completely full: you beat it */
        }
      } else {
        snake.pop();
      }

      drawGame();
      timer = setTimeout(tick, TICK);
    };

    /* ---------- state changes ---------- */

    const toIdle = () => {
      clearTimers();
      setState("idle");
      art.classList.remove("is-active");
      drawIdle();
    };

    const toReady = () => {
      clearTimers();
      setState("ready");
      art.classList.add("is-active"); /* stops the bobbing */
      canvas.focus({ preventScroll: true });
      drawControlsPrompt();
    };

    const start = (startDir) => {
      clearTimers();
      newGame(startDir);
      setState("playing");
      art.classList.add("is-active"); /* stops the bobbing for every way of starting */
      canvas.focus({ preventScroll: true });
      drawGame();
      timer = setTimeout(tick, TICK);
    };

    const pause = () => {
      if (state !== "playing") return;
      clearTimeout(timer);
      setState("paused");
      drawControlsPrompt();
    };

    const resume = () => {
      if (state !== "paused") return;
      setState("playing");
      drawGame();
      timer = setTimeout(tick, TICK);
    };

    /* ---------- input ---------- */

    /* One "steer" for arrow keys and swipes alike. */
    const steer = (next) => {
      if (state === "ready") start(next);
      else if (state === "playing") queueTurn(next);
      else if (state === "paused") {
        resume();
        queueTurn(next);
      }
    };

    /* Touch: swipe to steer. After each recognised swipe the origin resets to the
       finger's current spot, so you can keep turning without lifting off. */
    let swipe = null;
    let swiped = false; /* true once this touch has steered, so its click is ignored */

    canvas.addEventListener("pointerdown", (e) => {
      swiped = false;
      if (e.pointerType === "mouse") return;
      swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (err) {
        /* capture is only a nicety */
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      const dx = e.clientX - swipe.x;
      const dy = e.clientY - swipe.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;

      const next =
        Math.abs(dx) > Math.abs(dy)
          ? dx > 0
            ? DIRS.ArrowRight
            : DIRS.ArrowLeft
          : dy > 0
            ? DIRS.ArrowDown
            : DIRS.ArrowUp;
      swipe.x = e.clientX;
      swipe.y = e.clientY;
      swiped = true;
      steer(next);
    });

    const endSwipe = (e) => {
      if (swipe && e.pointerId === swipe.id) swipe = null;
    };
    canvas.addEventListener("pointerup", endSwipe);
    canvas.addEventListener("pointercancel", endSwipe);

    /* Click / tap */
    canvas.addEventListener("click", (e) => {
      canvas.focus({ preventScroll: true });
      if (swiped) {
        swiped = false;
        return;
      }
      if (state === "idle") toReady();
      else if (state === "ready") start(DIRS.ArrowRight);
      else if (state === "paused") resume();
      else if (state === "dead" && promptShown) {
        /* Y is the left half, N the right half (same order as "Y/N") */
        const rect = canvas.getBoundingClientRect();
        if (e.clientX - rect.left < rect.width / 2) start(DIRS.ArrowRight);
        else toIdle();
      }
    });

    canvas.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const arrow = DIRS[e.key];
      const isStartKey = e.key === "Enter" || e.key === " ";

      switch (state) {
        case "idle":
          if (arrow || isStartKey) {
            e.preventDefault();
            toReady();
          }
          break;
        case "ready":
          if (isStartKey) {
            e.preventDefault();
            start(DIRS.ArrowRight);
          }
          /* falls through to steer for arrows */
        case "playing":
        case "paused":
          if (arrow) {
            e.preventDefault();
            steer(arrow);
          } else if (state === "paused" && isStartKey) {
            e.preventDefault();
            resume();
          }
          break;
        case "dead":
          if (arrow || isStartKey) e.preventDefault();
          if (e.key === "y" || e.key === "Y") start(DIRS.ArrowRight);
          else if (e.key === "n" || e.key === "N") toIdle();
          break;
      }
    });

    /* Don't let the snake keep slithering when nobody's watching. */
    canvas.addEventListener("blur", pause);
    const onVisibility = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", onVisibility);
    let observer = null;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting && state === "playing") {
            pause();
            canvas.blur(); /* give the arrow keys back to the page */
          }
        },
        { threshold: 0.3 }
      );
      observer.observe(canvas);
    }

    toIdle();

    return {
      canvas,
      /* Wake up on the "use arrow keys / swipe" screen (used by the music button). */
      ready: () => {
        canvas.scrollIntoView({ block: "nearest" }); /* only moves if it's off screen */
        toReady();
      },
      /* The canvas is leaving the page (the router swapped the content): stop everything. */
      destroy: () => {
        clearTimers();
        document.removeEventListener("visibilitychange", onVisibility);
        if (observer) observer.disconnect();
      },
    };
  };

  /* The page content can be swapped without a reload (js/router.js): mount a game
     onto each fresh canvas, and shut the old one down when its canvas is gone. */
  let game = null;

  const mount = () => {
    const canvas = document.getElementById("snake-canvas");
    if (game && game.canvas === canvas) return;
    if (game) {
      game.destroy();
      game = null;
    }
    if (canvas && canvas.getContext) game = createGame(canvas);
  };

  /* Other scripts (the "Click To Play" button in js/music.js) can wake the game up
     by dispatching a "snake:ready" event on the document. */
  document.addEventListener("snake:ready", () => {
    if (game) game.ready();
  });
  document.addEventListener("page:load", mount);

  mount();
})();
