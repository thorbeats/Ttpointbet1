import { useEffect, useRef } from "react";
import type { Player, Shot, Side } from "@/lib/tt/types";

export type Visual = {
  id: number;
  shots: Shot[];
  wonByServer: boolean;
  server: Side;
};

type Props = {
  players: [Player, Player];
  server: Side | null;
  endsFlipped: boolean;
  visual: Visual | null;
  speed: number;
  onDone: () => void;
};

type Geom = {
  top: number;
  bot: number;
  left: number;
  right: number;
  inset: number;
  net: number;
};

function geom(w: number, h: number): Geom {
  const top = h * 0.36;
  const bot = h * 0.74;
  const left = w * 0.12;
  const right = w * 0.88;
  const inset = (right - left) * 0.07;
  return { top, bot, left, right, inset, net: 36 };
}

function edge(g: Geom, t: number, far: boolean) {
  const y = far ? g.top : g.bot;
  const x0 = far ? g.left + g.inset : g.left;
  const x1 = far ? g.right - g.inset : g.right;
  const clamped = Math.min(1, Math.max(0, t));
  const x = x0 + (x1 - x0) * clamped + (t - clamped) * (x1 - x0);
  return { x, y };
}

function surface(g: Geom, t: number) {
  const far = edge(g, t, true);
  const near = edge(g, t, false);
  return { x: (far.x + near.x) / 2, y: (far.y + near.y) / 2 + (near.y - far.y) * 0.08 };
}

function screenSide(player: Side, flipped: boolean): "left" | "right" {
  const logicalLeft = flipped ? 1 : 0;
  return player === logicalLeft ? "left" : "right";
}

type TimelineShot = { shot: Shot; start: number; end: number };

function buildTimeline(shots: Shot[], speed: number, reduced: boolean) {
  const scale = (reduced ? 4.2 : 1) * Math.max(0.6, speed);
  let cursor = 0;
  const timed: TimelineShot[] = shots.map((shot) => {
    const dur = (shot.result === "let" ? 0.52 : 0.4) / scale;
    const start = cursor;
    cursor += dur;
    return { shot, start, end: cursor };
  });
  return { timed, total: cursor + 0.22 / scale };
}

function ballAt(g: Geom, fromLeft: boolean, u: number, result: Shot["result"]) {
  const startT = fromLeft ? 0.08 : 0.92;
  let endT = fromLeft ? 0.8 : 0.2;
  if (result === "net" || result === "let") endT = 0.5;
  if (result === "long") endT = fromLeft ? 1.12 : -0.12;
  const t = startT + (endT - startT) * Math.min(1, u);
  const p = surface(g, t);
  const arc = Math.sin(Math.min(1, u) * Math.PI) * (result === "let" || result === "net" ? 34 : 52);
  let drop = 0;
  if ((result === "net" || result === "let") && u > 0.7) drop = (u - 0.7) * 90;
  if (result === "long" && u > 0.82) drop = (u - 0.82) * 40;
  return { x: p.x, y: p.y - arc + drop };
}

function drawPlayer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: 1 | -1,
  hand: Player["hand"],
  swing: boolean,
  holdBall: boolean,
  kit: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(0, 6, 18, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#141b24";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-5, -8);
  ctx.lineTo(-7, 8);
  ctx.moveTo(4, -8);
  ctx.lineTo(6, 8);
  ctx.stroke();

  ctx.fillStyle = kit;
  ctx.beginPath();
  ctx.moveTo(-12, -36);
  ctx.lineTo(12, -34);
  ctx.lineTo(10, -10);
  ctx.lineTo(-10, -10);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#d7b39a";
  ctx.beginPath();
  ctx.arc(dir * 1, -46, 8.5, 0, Math.PI * 2);
  ctx.fill();

  const forehand = hand === "R" ? 1 : -1;
  const ang = swing ? -1.05 : -0.35;
  const shoulderX = dir * 6;
  const shoulderY = -30;
  const reach = swing ? 22 : 16;
  const hx = shoulderX + Math.cos(ang) * reach * dir;
  const hy = shoulderY + Math.sin(ang) * 8 + (swing ? -6 : 0);
  ctx.strokeStyle = "#d7b39a";
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(hx, hy);
  ctx.stroke();

  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate((swing ? -0.8 : -0.25) * dir * forehand);
  ctx.fillStyle = "#c83a32";
  ctx.beginPath();
  ctx.ellipse(7 * dir, 0, 7, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1b1f26";
  ctx.fillRect(dir > 0 ? -2 : -4, -2, 4, 4);
  if (holdBall) {
    ctx.fillStyle = "#f4f7fb";
    ctx.beginPath();
    ctx.arc(10 * dir, 6, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();
}

function paint(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  args: {
    players: [Player, Player];
    server: Side | null;
    endsFlipped: boolean;
    swing: Side | null;
    ball: { x: number; y: number } | null;
    holdBall: boolean;
    flash: "server" | "receive" | null;
    now: number;
  },
) {
  const g = geom(w, h);
  ctx.clearRect(0, 0, w, h);
  const wash = ctx.createLinearGradient(0, 0, 0, h);
  wash.addColorStop(0, "#141b22");
  wash.addColorStop(1, "#0e1216");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse((g.left + g.right) / 2, g.bot + 18, (g.right - g.left) * 0.46, 14, 0, 0, Math.PI * 2);
  ctx.fill();

  const fl = edge(g, 0, true);
  const fr = edge(g, 1, true);
  const nr = edge(g, 1, false);
  const nl = edge(g, 0, false);
  ctx.beginPath();
  ctx.moveTo(nl.x, nl.y + 12);
  ctx.lineTo(nr.x, nr.y + 12);
  ctx.lineTo(nr.x, nr.y);
  ctx.lineTo(nl.x, nl.y);
  ctx.closePath();
  ctx.fillStyle = "#12325c";
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(fl.x, fl.y);
  ctx.lineTo(fr.x, fr.y);
  ctx.lineTo(nr.x, nr.y);
  ctx.lineTo(nl.x, nl.y);
  ctx.closePath();
  ctx.fillStyle = "#1a4e86";
  ctx.fill();
  ctx.strokeStyle = "rgba(244,247,251,0.92)";
  ctx.lineWidth = 2;
  ctx.stroke();

  const midFar = edge(g, 0.5, true);
  const midNear = edge(g, 0.5, false);
  ctx.beginPath();
  ctx.moveTo(midFar.x, midFar.y);
  ctx.lineTo(midNear.x, midNear.y);
  ctx.stroke();

  const c0 = surface(g, 0.02);
  const c1 = surface(g, 0.98);
  ctx.beginPath();
  ctx.moveTo(c0.x, c0.y);
  ctx.lineTo(c1.x, c1.y);
  ctx.strokeStyle = "rgba(244,247,251,0.75)";
  ctx.stroke();

  const netTop = surface(g, 0.5);
  ctx.strokeStyle = "rgba(232,237,242,0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 7; i += 1) {
    const y = netTop.y - g.net + i * (g.net / 6);
    ctx.moveTo(netTop.x - 10, y);
    ctx.lineTo(netTop.x + 10, y);
  }
  ctx.stroke();
  ctx.strokeStyle = "#d5dbe3";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(netTop.x, netTop.y);
  ctx.lineTo(netTop.x, netTop.y - g.net);
  ctx.stroke();

  const bob = Math.sin(args.now / 380) * 1.2;
  const leftPlayer = args.endsFlipped ? 1 : 0;
  const rightPlayer = leftPlayer === 0 ? 1 : 0;
  const left = args.players[leftPlayer];
  const right = args.players[rightPlayer];
  if (left && right) {
    drawPlayer(
      ctx,
      g.left - 8,
      g.bot - 6 + bob,
      1,
      left.hand,
      args.swing === leftPlayer,
      args.holdBall && args.server === leftPlayer,
      "#d5dbe3",
    );
    drawPlayer(
      ctx,
      g.right + 8,
      g.bot - 6 - bob,
      -1,
      right.hand,
      args.swing === rightPlayer,
      args.holdBall && args.server === rightPlayer,
      "#8b97a6",
    );
  }

  if (args.ball) {
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath();
    ctx.ellipse(args.ball.x, surface(g, 0.5).y + 8, 5, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f4f7fb";
    ctx.beginPath();
    ctx.arc(args.ball.x, args.ball.y, 4.4, 0, Math.PI * 2);
    ctx.fill();
  }

  if (args.flash && args.ball) {
    ctx.fillStyle = args.flash === "server" ? "rgba(210,75,75,0.35)" : "rgba(61,120,214,0.35)";
    ctx.beginPath();
    ctx.arc(args.ball.x, args.ball.y, 18, 0, Math.PI * 2);
    ctx.fill();
  }
}

function fit(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const pw = Math.floor(w * dpr);
  const ph = Math.floor(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export function TableStage({ players, server, endsFlipped, visual, speed, onDone }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(onDone);
  const visualRef = useRef(visual);
  doneRef.current = onDone;
  visualRef.current = visual;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let dead = false;
    const current = visualRef.current;

    if (!current) {
      const loop = (now: number) => {
        if (dead) return;
        const fitted = fit(canvas);
        if (fitted) {
          paint(fitted.ctx, fitted.w, fitted.h, {
            players,
            server,
            endsFlipped,
            swing: null,
            ball: null,
            holdBall: server !== null,
            flash: null,
            now,
          });
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      return () => {
        dead = true;
        cancelAnimationFrame(raf);
      };
    }

    const timeline = buildTimeline(current.shots, speed, reduced);
    const t0 = performance.now();
    const loop = (now: number) => {
      if (dead) return;
      const elapsed = (now - t0) / 1000;
      const fitted = fit(canvas);
      if (fitted) {
        let active: TimelineShot | undefined;
        for (const item of timeline.timed) {
          if (elapsed >= item.start && elapsed < item.end) active = item;
        }
        const last = timeline.timed[timeline.timed.length - 1];
        const shown = active ?? (elapsed >= timeline.total - 0.22 ? last : undefined);
        let ball: { x: number; y: number } | null = null;
        let swing: Side | null = null;
        if (shown) {
          const u = active ? (elapsed - shown.start) / Math.max(0.001, shown.end - shown.start) : 1;
          const fromLeft = screenSide(shown.shot.hitter, endsFlipped) === "left";
          ball = ballAt(geom(fitted.w, fitted.h), fromLeft, Math.min(1, u), shown.shot.result);
          if (u < 0.28) swing = shown.shot.hitter;
        }
        const flash =
          elapsed > timeline.total - 0.2 ? (current.wonByServer ? "server" : "receive") : null;
        paint(fitted.ctx, fitted.w, fitted.h, {
          players,
          server: current.server,
          endsFlipped,
          swing,
          ball,
          holdBall: false,
          flash,
          now,
        });
      }
      if (elapsed >= timeline.total) {
        dead = true;
        doneRef.current();
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
    };
  }, [visual?.id, speed, endsFlipped, server, players]);

  return (
    <div className="relative h-56 overflow-hidden rounded-xl border border-line bg-hall sm:h-72 lg:h-80">
      <canvas ref={ref} className="block h-full w-full" aria-hidden="true" />
    </div>
  );
}
