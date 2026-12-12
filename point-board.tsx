import { useCallback, useEffect, useRef, useState } from "react";
import { Coins } from "lucide-react";
import { TableStage, type Visual } from "@/components/table-stage";
import { createMatch, endsFlipped, gamesWon, holdProb, playPoint } from "@/lib/tt/engine";
import { formatAmerican, minStakeFor, profitFor, quotePoint } from "@/lib/tt/odds";
import { divisionLabel, findPlayer, LEAGUE_COPY, roster } from "@/lib/tt/players";
import {
  applyBet,
  applyPoint,
  defaultSave,
  freshRun,
  loadSave,
  persistSave,
  topKinds,
  type RunStats,
  type Save,
} from "@/lib/tt/storage";
import {
  KIND_LABEL,
  KINDS,
  playerName,
  type LeagueId,
  type MatchState,
  type Player,
  type PointRecord,
  type Side,
} from "@/lib/tt/types";

type Pending = {
  next: MatchState;
  point: PointRecord;
  pick: Side;
  stake: number;
  american: number;
  profit: number;
};

type Slip = {
  id: number;
  won: boolean;
  american: number;
  stake: number;
  profit: number;
  name: string;
  kind: string;
};

const CHIPS = [5, 10, 25, 50];

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 text-xs text-faint">{label}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-2">
        <span className="block h-full rounded-full bg-fg" style={{ width: `${value}%` }} />
      </span>
      <span className="nums w-8 text-right text-xs text-muted">{value}</span>
    </div>
  );
}

function PlayerCard({ player, foe }: { player: Player; foe: Player }) {
  const hold = Math.round(holdProb(player, foe) * 100);
  return (
    <article className="rounded-sm bg-ink p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="truncate text-sm font-medium">{playerName(player)}</h3>
        <span className="nums text-xs text-muted">{player.strength}</span>
      </div>
      <p className="mt-1 text-xs text-faint">
        {divisionLabel(player)} · {player.style} · {player.hand === "R" ? "Right" : "Left"} hand
      </p>
      <p className="mt-2 text-xs text-muted">Serve hold vs this opponent {hold}%</p>
      <div className="mt-3 flex flex-col gap-2">
        <Meter label="Serve" value={player.serve} />
        <Meter label="Receive" value={player.receive} />
        <Meter label="Attack" value={player.attack} />
        <Meter label="Steady" value={player.consistency} />
      </div>
    </article>
  );
}

function KindBoard({ stats }: { stats: RunStats }) {
  const top = topKinds(stats);
  const total = top.total;
  return (
    <section className="rounded-xl bg-panel p-4">
      <h2 className="text-xs font-medium text-faint">Most won point this run</h2>
      {top.kinds.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No points yet. The kind that lands most often is crowned here.</p>
      ) : (
        <p className="score mt-2 text-3xl text-fg">
          {top.kinds.length === 1 ? KIND_LABEL[top.kinds[0]!] : `Tied · ${top.kinds.map((kind) => KIND_LABEL[kind]).join(" · ")}`}
        </p>
      )}
      {top.count > 0 ? (
        <p className="nums mt-2 text-sm text-muted">
          {top.count} of {total} · {Math.round((top.count / total) * 100)}%
        </p>
      ) : null}
      <ul className="mt-4 flex flex-col gap-2">
        {KINDS.map((kind) => {
          const n = stats.kinds[kind] ?? 0;
          const pct = total === 0 ? 0 : Math.round((n / total) * 100);
          const lead = top.kinds.includes(kind);
          return (
            <li key={kind} className="grid grid-cols-[1fr_auto] items-center gap-2">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={lead ? "text-sm font-medium text-fg" : "text-sm text-muted"}>{KIND_LABEL[kind]}</span>
                  <span className="nums text-xs text-faint">{n}</span>
                </div>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-panel-2">
                  <span className={lead ? "block h-full rounded-full bg-fg" : "block h-full rounded-full bg-faint"} style={{ width: `${pct}%` }} />
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RoleTotals({ stats }: { stats: RunStats }) {
  const total = stats.serverPoints + stats.receiverPoints;
  const serverPct = total === 0 ? 0 : (stats.serverPoints / total) * 100;
  return (
    <section className="rounded-xl bg-panel p-4">
      <h2 className="text-xs font-medium text-faint">Who took the point</h2>
      <p className="mt-1 text-xs text-muted">Red is the server. Blue is the receiver. The role changes with the serve.</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-sm bg-server-ink p-3">
          <p className="text-xs text-server">Server</p>
          <p className="score nums mt-1 text-4xl text-fg">{stats.serverPoints}</p>
        </div>
        <div className="rounded-sm bg-receive-ink p-3">
          <p className="text-xs text-receive">Receiver</p>
          <p className="score nums mt-1 text-4xl text-fg">{stats.receiverPoints}</p>
        </div>
      </div>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-panel-2">
        {total > 0 ? (
          <>
            <span className="bg-server" style={{ width: `${serverPct}%` }} />
            <span className="bg-receive" style={{ width: `${100 - serverPct}%` }} />
          </>
        ) : null}
      </div>
    </section>
  );
}

function openingSave(): Save {
  const players = roster("elite");
  const left = players[0];
  const right = players[1];
  if (!left || !right) return defaultSave();
  return { ...defaultSave(), match: createMatch("elite", [left, right], 0) };
}

export function PointBoard() {
  const [save, setSave] = useState<Save>(openingSave);
  const [stake, setStake] = useState(10);
  const [pick, setPick] = useState<Side | null>(null);
  const [speed, setSpeed] = useState(1);
  const [visual, setVisual] = useState<Visual | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [banner, setBanner] = useState<Slip | null>(null);
  const [slips, setSlips] = useState<Slip[]>([]);
  const [league, setLeague] = useState<LeagueId>("elite");
  const [leftId, setLeftId] = useState(roster("elite")[0]!.id);
  const [rightId, setRightId] = useState(roster("elite")[1]!.id);
  const [serveChoice, setServeChoice] = useState<"toss" | Side>("toss");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [leaveArmed, setLeaveArmed] = useState(false);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem("point-board-v1");
    } catch {
      raw = null;
    }
    if (!raw) return;
    const loaded = loadSave();
    setSave(loaded);
    if (loaded.match) {
      setLeague(loaded.match.league);
      setLeftId(loaded.match.players[0].id);
      setRightId(loaded.match.players[1].id);
    }
    setStake(Math.min(10, Math.max(1, loaded.bankroll || 1)));
  }, []);

  useEffect(() => {
    if (!save) return;
    if (stake > save.bankroll) setStake(Math.max(1, save.bankroll));
  }, [save, stake]);

  const commit = useCallback((next: Save) => {
    persistSave(next);
    setSave(next);
  }, []);

  const settledId = useRef<number | null>(null);

  const onRallyDone = useCallback(() => {
    if (!pending || settledId.current === pending.point.id) return;
    settledId.current = pending.point.id;
    setSave((current) => {
      const won = pending.point.winner === pending.pick;
      const bankroll = Math.max(0, won ? current.bankroll + pending.profit : current.bankroll - pending.stake);
      const run = applyPoint(applyBet(current.run, won, pending.stake, pending.profit), pending.point);
      const career = applyPoint(applyBet(current.career, won, pending.stake, pending.profit), pending.point);
      run.peak = Math.max(run.peak, bankroll);
      career.peak = Math.max(career.peak, bankroll);
      const nextSave: Save = { ...current, bankroll, run, career, match: pending.next };
      persistSave(nextSave);
      return nextSave;
    });
    const won = pending.point.winner === pending.pick;
    const slip: Slip = {
      id: pending.point.id,
      won,
      american: pending.american,
      stake: pending.stake,
      profit: pending.profit,
      name: pending.next.players[pending.point.winner]?.last ?? "Point",
      kind: KIND_LABEL[pending.point.kind],
    };
    setBanner(slip);
    setSlips((list) => [slip, ...list].slice(0, 8));
    setVisual(null);
    setPending(null);
  }, [pending]);

  const match = save.match;
  const busted = save.bankroll <= 0;
  const live = match?.status === "live";
  const quote = match && live ? quotePoint(match) : null;
  const locked = visual !== null;
  const usedStake = Math.max(0, Math.min(save.bankroll, Math.floor(stake) || 0));
  const pickedPrice = quote && pick !== null ? quote.prices[pick] : null;
  const profit = pickedPrice !== null ? profitFor(usedStake, pickedPrice) : 0;
  const need = pickedPrice !== null ? minStakeFor(pickedPrice) : 1;
  const canBet = Boolean(live && quote && pick !== null && !locked && usedStake >= need && profit >= 1 && usedStake <= save.bankroll);

  function place() {
    if (!save || !match || !live || pick === null || !quote || locked) return;
    const american = quote.prices[pick];
    const used = Math.max(1, Math.min(save.bankroll, Math.floor(stake) || 0));
    const winProfit = profitFor(used, american);
    if (winProfit < 1) return;
    const next = playPoint(match);
    const point = next.points[next.points.length - 1];
    if (!point) return;
    const shots = point.letReplay
      ? [{ hitter: point.server, stroke: "serve" as const, result: "let" as const }, ...point.shots]
      : point.shots;
    setPending({ next, point, pick, stake: used, american, profit: winProfit });
    setVisual({ id: point.id, shots, wonByServer: point.wonByServer, server: point.server });
    setLeaveArmed(false);
  }

  function openCard() {
    if (!save) return;
    const left = findPlayer(leftId);
    const right = findPlayer(rightId);
    if (!left || !right || left.id === right.id) return;
    const nextMatch = createMatch(league, [left, right], serveChoice);
    setPick(null);
    setBanner(null);
    setLeaveArmed(false);
    commit({ ...save, match: nextMatch });
  }

  function rematch() {
    if (!save || !match) return;
    const nextMatch = createMatch(match.league, match.players, "toss");
    setPick(null);
    setBanner(null);
    commit({ ...save, match: nextMatch });
  }

  function clearCard() {
    if (!save) return;
    setPick(null);
    setBanner(null);
    setLeaveArmed(false);
    commit({ ...save, match: null });
  }

  function rebuy() {
    if (!save) return;
    const next: Save = { ...save, bankroll: 100, run: freshRun(100), match: null };
    setPick(null);
    setBanner(null);
    setSlips([]);
    setStake(10);
    setLeaveArmed(false);
    commit(next);
  }

  function chooseLeague(next: LeagueId) {
    if (!save || live) return;
    const list = roster(next);
    setLeague(next);
    setLeftId(list[0]!.id);
    setRightId(list[1]!.id);
    setServeChoice("toss");
    if (match) commit({ ...save, match: null });
  }

  function drawRandom() {
    const list = roster(league);
    const i = Math.floor(Math.random() * list.length);
    let j = Math.floor(Math.random() * (list.length - 1));
    if (j >= i) j += 1;
    setLeftId(list[i]!.id);
    setRightId(list[j]!.id);
  }

  const score = match ? gamesWon(match) : [0, 0];
  const showSets = match ? match.games : [];
  const serverNow = quote?.server ?? null;
  const deuce = Boolean(match && live && match.current[0] >= 10 && match.current[1] >= 10);
  const pointNo = match && live ? match.current[0] + match.current[1] + 1 : null;
  const gameNo = match ? (live ? match.games.length + 1 : match.games.length) : null;
  const top = topKinds(save.run);

  let placeLabel = "Pick a side";
  if (locked) placeLabel = "Point in play";
  else if (pick !== null && profit < 1) placeLabel = `Stake ${need} or more`;
  else if (canBet && pickedPrice !== null) placeLabel = `Bet ${usedStake} at ${formatAmerican(pickedPrice)}`;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 px-4 py-4 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-faint">TT Elite Series · Czech Liga Pro</p>
          <h1 className="score text-4xl sm:text-5xl">Point Board</h1>
        </div>
        <div className="rounded-xl bg-panel px-4 py-3">
          <p className="flex items-center gap-2 text-xs text-faint">
            <Coins className="size-4" aria-hidden="true" />
            Play-money bankroll
          </p>
          <p className="score nums text-4xl">{save.bankroll}</p>
          {save.bankroll > 0 && save.bankroll < 25 ? <p className="text-xs text-muted">Short bankroll</p> : null}
        </div>
      </header>

      {busted ? (
        <section className="rounded-xl bg-panel p-4 sm:p-6">
          <h2 className="score text-4xl">Run over</h2>
          <p className="mt-2 max-w-xl text-sm text-muted">
            The bankroll is gone. This run’s tape stays on the card below until you buy back in at 100.
          </p>
          <dl className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-sm bg-ink p-3">
              <dt className="text-xs text-faint">Most won point</dt>
              <dd className="mt-1 text-sm font-medium">
                {top.kinds.length === 0 ? "None" : top.kinds.map((kind) => KIND_LABEL[kind]).join(" · ")}
              </dd>
            </div>
            <div className="rounded-sm bg-server-ink p-3">
              <dt className="text-xs text-server">Server points</dt>
              <dd className="score nums text-3xl">{save.run.serverPoints}</dd>
            </div>
            <div className="rounded-sm bg-receive-ink p-3">
              <dt className="text-xs text-receive">Receiver points</dt>
              <dd className="score nums text-3xl">{save.run.receiverPoints}</dd>
            </div>
          </dl>
          <p className="nums mt-4 text-sm text-muted">
            Bets {save.run.wins}–{save.run.losses} · net {save.run.net >= 0 ? "+" : ""}
            {save.run.net} · peak {save.run.peak}
          </p>
          <button type="button" className="press mt-5 h-12 rounded-sm bg-paper px-5 text-sm font-medium text-paper-ink" onClick={rebuy}>
            New 100 tokens
          </button>
        </section>
      ) : null}

      {!busted && !match ? (
        <section className="rounded-xl bg-panel p-4">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="League">
            {(Object.keys(LEAGUE_COPY) as LeagueId[]).map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={league === id}
                className={
                  league === id
                    ? "press h-11 rounded-sm bg-paper px-4 text-sm font-medium text-paper-ink"
                    : "press h-11 rounded-sm border border-line bg-ink px-4 text-sm text-fg"
                }
                onClick={() => chooseLeague(id)}
              >
                {LEAGUE_COPY[id].name}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-faint">{LEAGUE_COPY[league].detail}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-2 text-xs text-faint">
              Player A
              <select
                className="h-11 rounded-sm border border-line bg-ink px-3 text-sm text-fg"
                value={leftId}
                onChange={(event) => setLeftId(event.target.value)}
              >
                {roster(league).map((player) => (
                  <option key={player.id} value={player.id}>
                    {playerName(player)} · {player.strength}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-xs text-faint">
              Player B
              <select
                className="h-11 rounded-sm border border-line bg-ink px-3 text-sm text-fg"
                value={rightId}
                onChange={(event) => setRightId(event.target.value)}
              >
                {roster(league).map((player) => (
                  <option key={player.id} value={player.id}>
                    {playerName(player)} · {player.strength}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {leftId === rightId ? <p className="mt-2 text-sm text-muted">Pick two different players.</p> : null}
          <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="First serve">
            {(
              [
                ["toss", "Toss"],
                ["0", "A serves"],
                ["1", "B serves"],
              ] as const
            ).map(([id, label]) => {
              const selected = serveChoice === (id === "toss" ? "toss" : Number(id));
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={
                    selected
                      ? "press h-11 rounded-sm bg-paper text-sm font-medium text-paper-ink"
                      : "press h-11 rounded-sm border border-line bg-ink text-sm text-fg"
                  }
                  onClick={() => setServeChoice(id === "toss" ? "toss" : id === "0" ? 0 : 1)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="press h-12 rounded-sm bg-paper px-5 text-sm font-medium text-paper-ink disabled:opacity-40"
              disabled={leftId === rightId}
              onClick={openCard}
            >
              Open card
            </button>
            <button type="button" className="press h-12 rounded-sm border border-line px-5 text-sm text-fg" onClick={drawRandom}>
              Random card
            </button>
          </div>
        </section>
      ) : null}

      {match ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(18rem,0.8fr)]">
          <div className="flex flex-col gap-4">
            <TableStage
              players={match.players}
              server={locked && visual ? visual.server : serverNow}
              endsFlipped={endsFlipped(match)}
              visual={visual}
              speed={speed}
              onDone={onRallyDone}
            />
            <section className="rounded-xl bg-panel p-4">
              <div className="flex items-center justify-between gap-3 text-xs text-faint">
                <span>{LEAGUE_COPY[match.league].name}</span>
                <span>
                  {match.status === "complete" ? "Match" : `Game ${gameNo}`}
                  {pointNo && live ? ` · Point ${pointNo}` : ""}
                  {deuce ? " · Deuce" : ""}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{match.players[0].last}</p>
                  <p className="text-xs text-faint">{serverNow === 0 && live ? "Serving" : live ? "Receiving" : divisionLabel(match.players[0])}</p>
                </div>
                <p className="score nums text-5xl sm:text-6xl">
                  {match.status === "complete" ? `${score[0]}–${score[1]}` : `${match.current[0]}–${match.current[1]}`}
                </p>
                <div className="min-w-0 text-right">
                  <p className="truncate text-sm font-medium">{match.players[1].last}</p>
                  <p className="text-xs text-faint">{serverNow === 1 && live ? "Serving" : live ? "Receiving" : divisionLabel(match.players[1])}</p>
                </div>
              </div>
              <p className="nums mt-2 text-center text-xs text-faint">Games {score[0]}–{score[1]}</p>
              {showSets.length > 0 ? (
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {showSets.map((game, index) => (
                    <span key={`${game.points[0]}-${game.points[1]}-${index}`} className="nums rounded-sm bg-ink px-2 py-1 text-xs text-muted">
                      {game.points[0]}–{game.points[1]}
                    </span>
                  ))}
                </div>
              ) : null}
              {endsFlipped(match) && live ? <p className="mt-2 text-center text-xs text-faint">Ends changed</p> : null}
            </section>

            {!busted && live && quote ? (
              <section className="rounded-xl bg-panel p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-sm font-medium">Point winner</h2>
                  <p className="text-xs text-faint">110 book · American odds</p>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {([0, 1] as Side[]).map((side) => {
                    const serving = quote.server === side;
                    const selected = pick === side;
                    const truePct = Math.round((serving ? quote.pServer : 1 - quote.pServer) * 100);
                    return (
                      <button
                        key={side}
                        type="button"
                        aria-pressed={selected}
                        disabled={locked}
                        onClick={() => setPick(side)}
                        className={
                          selected
                            ? `press flex min-h-16 items-center gap-3 rounded-sm p-3 text-left ring-2 ring-inset disabled:opacity-60 ${serving ? "bg-server-ink ring-server" : "bg-receive-ink ring-receive"}`
                            : "press flex min-h-16 items-center gap-3 rounded-sm border border-line bg-ink p-3 text-left disabled:opacity-60"
                        }
                      >
                        <span className={serving ? "h-10 w-1 rounded-full bg-server" : "h-10 w-1 rounded-full bg-receive"} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs text-faint">{serving ? "Serving" : "Receiving"}</span>
                          <span className="block truncate text-sm font-medium">{match.players[side].last}</span>
                          <span className="nums block text-xs text-faint">True {truePct}%</span>
                        </span>
                        <span className="score text-3xl">{formatAmerican(quote.prices[side])}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <label className="text-xs text-faint" htmlFor="stake">
                    Stake
                  </label>
                  <input
                    id="stake"
                    inputMode="numeric"
                    className="nums h-11 w-20 rounded-sm border border-line bg-ink px-3 text-sm text-fg"
                    value={stake || ""}
                    onChange={(event) => {
                      const digits = event.target.value.replace(/[^\d]/g, "");
                      setStake(digits === "" ? 0 : Number(digits));
                    }}
                  />
                  {CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={chip > save.bankroll || locked}
                      className="press h-11 rounded-full border border-line px-3 text-sm text-fg disabled:opacity-40"
                      onClick={() => setStake(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={locked || save.bankroll < 1}
                    className="press h-11 rounded-full border border-line px-3 text-sm text-fg disabled:opacity-40"
                    onClick={() => setStake(save.bankroll)}
                  >
                    Max
                  </button>
                  <button
                    type="button"
                    className={speed === 1 ? "press h-11 rounded-full bg-paper px-3 text-sm text-paper-ink" : "press h-11 rounded-full border border-line px-3 text-sm text-fg"}
                    onClick={() => setSpeed((value) => (value === 1 ? 2 : 1))}
                  >
                    {speed === 1 ? "Speed 1×" : "Speed 2×"}
                  </button>
                </div>
                <p className="nums mt-3 text-sm text-muted">
                  {pick === null || pickedPrice === null
                    ? "Pick a price to see the payout."
                    : profit < 1
                      ? `This price needs at least ${need} to pay 1 token.`
                      : `To win ${profit}. Return ${usedStake + profit} if it hits.`}
                </p>
                <button
                  type="button"
                  className="press mt-3 h-12 w-full rounded-sm bg-paper text-sm font-medium text-paper-ink disabled:opacity-40"
                  disabled={!canBet}
                  onClick={place}
                >
                  {placeLabel}
                </button>
                {banner ? (
                  <p className="rise mt-3 text-sm" aria-live="polite">
                    <span className={banner.won ? "text-fg" : "text-muted"}>
                      {banner.won ? "Won" : "Lost"} · {banner.name} · {banner.kind} ·{" "}
                      {banner.won ? `+${banner.profit}` : `−${banner.stake}`} at {formatAmerican(banner.american)}
                    </span>
                  </p>
                ) : null}
              </section>
            ) : null}

            {!busted && match.status === "complete" ? (
              <section className="rounded-xl bg-panel p-4">
                <h2 className="text-sm font-medium">
                  {match.players[match.matchWinner ?? 0]?.last} wins the match {Math.max(score[0], score[1])}–{Math.min(score[0], score[1])}
                </h2>
                <p className="mt-1 text-sm text-muted">Bankroll carries. Open another card or run it back.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className="press h-12 rounded-sm bg-paper px-5 text-sm font-medium text-paper-ink" onClick={rematch}>
                    Rematch
                  </button>
                  <button type="button" className="press h-12 rounded-sm border border-line px-5 text-sm text-fg" onClick={clearCard}>
                    New card
                  </button>
                </div>
              </section>
            ) : null}

            {!busted && live ? (
              <div className="flex justify-end">
                {leaveArmed ? (
                  <button type="button" className="press h-11 rounded-sm px-3 text-sm text-muted" onClick={clearCard} disabled={locked}>
                    Confirm leave
                  </button>
                ) : (
                  <button type="button" className="press h-11 rounded-sm px-3 text-sm text-faint" onClick={() => setLeaveArmed(true)} disabled={locked}>
                    Leave card
                  </button>
                )}
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-4">
            <KindBoard stats={save.run} />
            <RoleTotals stats={save.run} />
            <section className="rounded-xl bg-panel p-4">
              <h2 className="text-xs font-medium text-faint">Point tape</h2>
              <p className="mt-1 text-xs text-muted">Square is a server win. Diamond is a receiver win.</p>
              {match.points.length === 0 ? (
                <p className="mt-3 text-sm text-muted">The tape fills as points finish.</p>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {match.points.map((point) => (
                    <span
                      key={point.id}
                      className={point.wonByServer ? "tape-server" : "tape-receive"}
                      title={`Game ${point.game} · ${point.scoreAfter[0]}–${point.scoreAfter[1]} · ${KIND_LABEL[point.kind]} · ${point.wonByServer ? "server" : "receiver"}`}
                    />
                  ))}
                </div>
              )}
            </section>
            <section className="rounded-xl bg-panel p-4">
              <h2 className="text-xs font-medium text-faint">Skill on this card</h2>
              <div className="mt-3 flex flex-col gap-3">
                <PlayerCard player={match.players[0]} foe={match.players[1]} />
                <PlayerCard player={match.players[1]} foe={match.players[0]} />
              </div>
            </section>
            {slips.length > 0 ? (
              <section className="rounded-xl bg-panel p-4">
                <h2 className="text-xs font-medium text-faint">Slip</h2>
                <ul className="mt-3 flex flex-col gap-2">
                  {slips.map((slip) => (
                    <li key={slip.id} className="nums flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate text-muted">
                        {slip.won ? "Won" : "Lost"} {slip.name} · {slip.kind}
                      </span>
                      <span className={slip.won ? "text-fg" : "text-muted"}>
                        {slip.won ? `+${slip.profit}` : `−${slip.stake}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      ) : null}

      {!match && !busted ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <KindBoard stats={save.run} />
          <RoleTotals stats={save.run} />
        </div>
      ) : null}

      <section className="rounded-xl bg-panel p-4">
        <button
          type="button"
          className="press text-sm font-medium"
          aria-expanded={rulesOpen}
          onClick={() => setRulesOpen((open) => !open)}
        >
          {rulesOpen ? "Hide laws and pricing" : "Laws and pricing"}
        </button>
        {rulesOpen ? (
          <div className="mt-3 flex max-w-3xl flex-col gap-3 text-sm text-muted">
            <p>
              Both circuits play ITTF laws. A game is to 11 and must be won by two. A match is best of five. Serve changes
              every two points, and every point from 10–10. Ends change each game, and in game 5 when either side reaches 5.
              A let is replayed and the bet stands.
            </p>
            <p>
              TT Elite Series groups are round robins of 4–6 players. A win is 1 point. Ties break on sets won, set
              difference, points scored, point difference, then the head-to-head. Czech Liga Pro uses the same scoring on
              daily cards, usually four-player groups, with five-player night groups in Liberec.
            </p>
            <p>
              Each bet is the next point’s winner. Prices are American odds on a 110 book, the shape DraftKings uses for
              its table-tennis point-winner market. A near-even serve prices around −155 / +105. The true chance is shown
              under the name so the juice is visible. Red marks a point won by whoever was serving. Blue marks the
              receiver. Ratings follow the published order of each circuit. They are a desk model, not an official list.
            </p>
            <p>You start with 100 tokens. The run ends at 0. Tokens are play money. Career net {save.career.net >= 0 ? "+" : ""}{save.career.net} stays after a rebuy.</p>
          </div>
        ) : null}
        <p className="nums mt-3 text-xs text-faint">
          This run {save.run.wins}–{save.run.losses} · career {save.career.wins}–{save.career.losses} · career net{" "}
          {save.career.net >= 0 ? "+" : ""}
          {save.career.net}
        </p>
      </section>
    </main>
  );
}
