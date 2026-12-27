"use strict";

(() => {
  const canvas = document.querySelector(".day-webbing");
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const tau = 2 * Math.PI;
  const spokeCount = 26;
  const angles = Array.from({ length: spokeCount }, (_, index) =>
    (index + .38 * Math.sin(index * 2.39) + .16 * Math.cos(index * 1.17)) * tau / spokeCount
  );
  let width = 0;
  let height = 0;
  let center;
  let silk;
  let spokes = [];
  let spiral = [];
  let pendingFrame = 0;
  let lastDraw = -Infinity;

  function distanceToEdge(dx, dy) {
    const horizontal = dx > 0 ? (width - center.x) / dx : -center.x / dx;
    const vertical = dy > 0 ? (height - center.y) / dy : -center.y / dy;
    return Math.min(horizontal, vertical);
  }

  function silkPoint(x, y, radius) {
    const edge = Math.max(0, Math.min(1, Math.min(x, width - x, y, height - y) / 75));
    return { x, y, phase: radius * .019, flexibility: edge };
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.setTransform(density, 0, 0, density, 0, 0);

    const portrait = height > width;
    center = silkPoint(width * (portrait ? .64 : .68), height * (portrait ? .32 : .39), 0);
    spokes = angles.map(angle => {
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const radius = distanceToEdge(dx, dy) + 14;
      const points = [];
      for (let distance = 18; distance < radius; distance += 18) {
        points.push(silkPoint(center.x + dx * distance, center.y + dy * distance, distance));
      }
      points.push(silkPoint(center.x + dx * radius, center.y + dy * radius, radius));
      return points;
    });

    const pitch = Math.max(23, Math.min(42, Math.min(width, height) * .047));
    const reach = Math.hypot(Math.max(center.x, width - center.x), Math.max(center.y, height - center.y));
    const turns = Math.ceil((reach / .86 + pitch) / pitch);
    spiral = Array.from({ length: turns * spokeCount + 1 }, (_, index) => {
      const spoke = index % spokeCount;
      const turn = index / spokeCount;
      const angle = angles[spoke];
      const shape = 1 + .09 * Math.sin(angle * 2 + .7) + .045 * Math.cos(angle * 3 - .4);
      const radius = (9 + pitch * turn + 2.8 * Math.sin(turn * 2.3 + angle)) * shape;
      return {
        ...silkPoint(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius, radius),
        sag: Math.min(.16, 21 / Math.max(45, radius)),
      };
    });

    silk = context.createLinearGradient(0, height * .12, width, height * .75);
    silk.addColorStop(0, "#547bb8");
    silk.addColorStop(.45, "#a66eaa");
    silk.addColorStop(.78, "#d280a5");
    silk.addColorStop(1, "#eb7c94");
    draw(0, false);
  }

  function strandShift(point, time, strength) {
    // The strands stay tied to the frame while the suspended silk can deflect.
    return Math.sin(time - point.phase) * point.flexibility * strength;
  }

  function draw(time, moving) {
    if (!silk) return;
    context.clearRect(0, 0, width, height);
    const strength = moving ? 4.8 : 0;
    context.strokeStyle = silk;
    context.lineCap = "round";
    context.lineWidth = .86;
    context.globalAlpha = .76;
    context.beginPath();
    const hubShift = strandShift(center, time, strength);
    for (const spoke of spokes) {
      context.moveTo(center.x + hubShift * .58, center.y + hubShift);
      for (const point of spoke) {
        const shift = strandShift(point, time, strength);
        context.lineTo(point.x + shift * .58, point.y + shift);
      }
    }
    context.stroke();

    context.globalAlpha = .91;
    context.lineWidth = .68;
    context.beginPath();
    const first = spiral[0];
    const firstShift = strandShift(first, time, strength);
    let x = first.x + firstShift * .58;
    let y = first.y + firstShift;
    context.moveTo(x, y);
    for (let index = 1; index < spiral.length; index++) {
      const point = spiral[index];
      const shift = strandShift(point, time, strength);
      const nextX = point.x + shift * .58;
      const nextY = point.y + shift;
      const midX = (x + nextX) / 2;
      const midY = (y + nextY) / 2;
      context.quadraticCurveTo(
        midX + (center.x - midX) * point.sag, midY + (center.y - midY) * point.sag, nextX, nextY
      );
      x = nextX;
      y = nextY;
    }
    context.stroke();
  }

  function tick(now) {
    if (now - lastDraw >= 41) {
      draw(now / 1400, true);
      lastDraw = now;
    }
    pendingFrame = window.requestAnimationFrame(tick);
  }

  function updateMotion() {
    window.cancelAnimationFrame(pendingFrame);
    if (document.hidden || reducedMotion.matches) {
      draw(0, false);
      return;
    }
    pendingFrame = window.requestAnimationFrame(tick);
  }

  new ResizeObserver(resize).observe(canvas);
  reducedMotion.addEventListener("change", updateMotion);
  document.addEventListener("visibilitychange", updateMotion);
  resize();
  updateMotion();
})();
