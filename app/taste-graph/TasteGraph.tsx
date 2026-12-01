"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import * as d3 from "d3";
import { D, type ShowStatus } from "./tasteGraphData";
import { M, type MovieVerdict } from "./movieGraphData";
import styles from "./TasteGraph.module.css";

// Shows view is ported from taste-graph.html with the same data, colors and
// layout settings. Movies and Both views add anonymized movie data.

type Scope = "shows" | "movies" | "both";
type Mode = "themes" | "creators" | "networks" | "directors";
type NodeType = "show" | "movie" | Mode;
type GNode = d3.SimulationNodeDatum & {
  id: string;
  type: NodeType;
  s?: ShowStatus;
  v?: MovieVerdict;
};
type GLink = d3.SimulationLinkDatum<GNode> & {
  source: string | GNode;
  target: string | GNode;
  kind: Mode | "spin";
};
type ResolvedLink = GLink & { source: GNode; target: GNode };
type Layout = { nodes: GNode[]; links: ResolvedLink[]; viewBox: string };

const MODES: Record<Scope, Mode[]> = {
  shows: ["themes", "creators", "networks"],
  movies: ["themes", "directors"],
  both: ["themes", "creators", "networks", "directors"],
};
const MODE_LABEL: Record<Mode, string> = {
  themes: "Themes",
  creators: "Creators",
  networks: "Networks",
  directors: "Directors",
};
const SCOPE_LABEL: Record<Scope, string> = { shows: "Shows", movies: "Movies", both: "Both" };
const DEFAULT_INFO: Record<Scope, string> = {
  shows: "Tap or hover a show or hub to see what connects.",
  movies: "Tap or hover a movie or hub to see what connects.",
  both: "Tap or hover a title or hub to see what connects.",
};
const HUB_COLOR: Record<Mode, string> = {
  themes: "#5DCAA5",
  creators: "#EF9F27",
  networks: "#85B7EB",
  directors: "#ED93B1",
};
const MOVIE_COLOR: Record<MovieVerdict, string> = {
  liked: "#AFA9EC",
  disliked: "#888780",
  dropped: "#E24B4A",
};
const SHOW_LABEL: Record<ShowStatus, string> = {
  fav: "favorite",
  re: "rewatch",
  once: "loved once",
  fine: "fine",
  unfin: "didn't finish",
  no: "dropped",
};
const MOVIE_R = 4; // movie diamond half-width, smaller than the smallest show
const showStatus: Record<string, ShowStatus> = Object.fromEntries(D.shows);
const movieVerdict: Record<string, MovieVerdict> = Object.fromEntries(M.movies);
const showRad = (s?: ShowStatus) => (s === "fav" ? 11 : s === "re" ? 7.5 : s === "no" ? 6 : 5.5);
const isHub = (d: GNode) => d.type !== "show" && d.type !== "movie";

function buildGraph(scope: Scope, mode: Mode) {
  const nodes: GNode[] = [];
  const links: GLink[] = [];
  const included = new Set<string>();
  if (scope !== "movies")
    D.shows.forEach(([id, s]) => {
      nodes.push({ id, type: "show", s });
      included.add(id);
    });
  if (scope !== "shows")
    M.movies.forEach(([id, v]) => {
      nodes.push({ id, type: "movie", v });
      included.add(id);
    });
  // Theme hubs are shared, so a theme connects shows and movies in Both
  const hubs = new Map<string, string[]>();
  const add = (src: Record<string, string[]>) =>
    Object.entries(src).forEach(([h, m]) =>
      hubs.set(h, (hubs.get(h) || []).concat(m.filter((x) => included.has(x))))
    );
  if (mode === "themes") {
    if (scope !== "movies") add(D.themes);
    if (scope !== "shows") add(M.themes);
  } else if (mode === "creators" || mode === "networks") add(D[mode]);
  else add(M.directors);
  hubs.forEach((m, h) => {
    if (m.length < 2) return;
    nodes.push({ id: h, type: mode });
    m.forEach((x) => links.push({ source: h, target: x, kind: mode }));
  });
  if (scope !== "movies") D.spins.forEach(([a, b]) => links.push({ source: a, target: b, kind: "spin" }));
  if (scope !== "shows") M.series.forEach(([a, b]) => links.push({ source: a, target: b, kind: "spin" }));
  return { nodes, links };
}

// Runs the whole simulation before drawing, so the graph appears settled
// with no jitter. Results are cached per view.
function computeLayout(scope: Scope, mode: Mode): Layout {
  const { nodes, links } = buildGraph(scope, mode);
  let W: number, H: number;
  const sim = d3.forceSimulation<GNode, GLink>(nodes).stop();
  if (scope === "shows") {
    // Same settings as before movies were added
    W = 1000;
    H = Math.max(800, Math.round(500 + nodes.length * 4.5));
    sim
      .force("link", d3.forceLink<GNode, GLink>(links).id((d) => d.id).distance((d) => (d.kind === "spin" ? 34 : 60)).strength(0.45))
      .force("charge", d3.forceManyBody().strength(-130))
      .force("x", d3.forceX(W / 2).strength(0.07))
      .force("y", d3.forceY(H / 2).strength(0.07))
      .force("collide", d3.forceCollide<GNode>((d) => (d.type === "show" ? 18 : 16)));
  } else {
    W = 1200;
    H = Math.max(800, Math.round(nodes.length * 2.2 + 200));
    // Titles with no hub in this view get a stronger pull to the center
    const linked = new Set<string>();
    links.forEach((l) => {
      if (l.kind !== "spin") {
        linked.add(l.source as string);
        linked.add(l.target as string);
      }
    });
    const pull = (d: GNode) => (linked.has(d.id) ? 0.06 : 0.3);
    sim
      .alphaDecay(0.04)
      .force(
        "link",
        d3
          .forceLink<GNode, GLink>(links)
          .id((d) => d.id)
          .distance((l) => {
            const s = l.source as GNode, t = l.target as GNode;
            if (l.kind === "spin") return s.type === "movie" ? 20 : 34;
            return t.type === "movie" ? 45 : 60;
          })
          .strength(0.4)
      )
      .force(
        "charge",
        d3.forceManyBody<GNode>().strength((d) => {
          const base = d.type === "movie" ? -30 : -130;
          return isHub(d) || linked.has(d.id) ? base : base * 0.3;
        })
      )
      .force("x", d3.forceX<GNode>(W / 2).strength(pull))
      .force("y", d3.forceY<GNode>(H / 2).strength((d) => (pull(d) * W) / H))
      .force("collide", d3.forceCollide<GNode>((d) => (d.type === "show" ? 18 : d.type === "movie" ? 8 : 16)));
  }
  const ticks = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  for (let i = 0; i < ticks; i++) {
    sim.tick();
    nodes.forEach((d) => {
      const maxX = d.type === "themes" ? W - 170 : isHub(d) ? W - 120 : W - 80;
      d.x = Math.max(14, Math.min(maxX, d.x!));
      d.y = Math.max(14, Math.min(H - 14, d.y!));
    });
  }
  let viewBox = `0 0 ${W} ${H}`;
  if (scope !== "shows") {
    // Fit the frame to where nodes settled, leaving room for labels
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    nodes.forEach((d) => {
      const right = isHub(d) ? 10 + d.id.length * 7.4 : d.type === "show" ? showRad(d.s) + 4 + d.id.length * 6.6 : MOVIE_R + 64;
      x0 = Math.min(x0, d.x! - 12);
      x1 = Math.max(x1, d.x! + right);
      y0 = Math.min(y0, d.y! - 14);
      y1 = Math.max(y1, d.y! + 14);
    });
    const pad = 10;
    viewBox = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad].map(Math.round).join(" ");
  }
  return { nodes, links: links as ResolvedLink[], viewBox };
}

export function TasteGraph() {
  const graphRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<d3.Selection<SVGSVGElement, unknown, null, undefined> | null>(null);
  const cache = useRef(new Map<string, Layout>());
  const [scope, setScope] = useState<Scope>("shows");
  const [mode, setMode] = useState<Mode>("themes");
  const [info, setInfo] = useState(DEFAULT_INFO.shows);

  useEffect(() => {
    const svg = d3.select(graphRef.current!).append("svg");
    svgRef.current = svg;
    return () => {
      svg.remove();
      svgRef.current = null;
    };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const key = `${scope}:${mode}`;
    let layout = cache.current.get(key);
    if (!layout) {
      layout = computeLayout(scope, mode);
      cache.current.set(key, layout);
    }
    const { nodes, links, viewBox } = layout;
    const defaultInfo = DEFAULT_INFO[scope];
    let focus: string | null = null;

    svg.selectAll("*").remove();
    svg.attr("viewBox", viewBox);
    const root = svg.append("g");
    svg.on("click", () => {
      focus = null;
      paint();
      setInfo(defaultInfo);
    });

    const linkSel = root
      .append("g")
      .selectAll<SVGLineElement, ResolvedLink>("line")
      .data(links)
      .join("line")
      .attr("x1", (d) => d.source.x!)
      .attr("y1", (d) => d.source.y!)
      .attr("x2", (d) => d.target.x!)
      .attr("y2", (d) => d.target.y!)
      .attr("stroke", (d) => (d.kind === "spin" ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.16)"))
      .attr("stroke-width", (d) => (d.kind === "spin" ? 1.2 : 0.8))
      .attr("stroke-dasharray", (d) => (d.kind === "spin" ? "4 4" : null));

    const nodeSel = root
      .append("g")
      .selectAll<SVGGElement, GNode>("g")
      .data(nodes)
      .join("g")
      .attr("transform", (d) => `translate(${d.x},${d.y})`)
      .style("cursor", "pointer")
      .on("click", (e: MouseEvent, d) => {
        e.stopPropagation();
        focus = d.id;
        paint();
        describe(d);
      })
      .on("mouseenter", (_e, d) => {
        if (d.type === "movie") labelSel.filter((n) => n.id === d.id).style("display", null);
        if (focus) return;
        describe(d);
      })
      .on("mouseleave", (_e, d) => {
        if (d.type === "movie") paint();
      });

    nodeSel.each(function (d) {
      const el = d3.select(this);
      // Invisible larger target so small nodes are easier to tap
      el.append("circle")
        .attr("r", d.type === "show" ? showRad(d.s) + 4 : d.type === "movie" ? 8 : 10)
        .attr("fill", "transparent");
      if (isHub(d)) {
        el.append("rect").attr("x", -6).attr("y", -6).attr("width", 12).attr("height", 12).attr("rx", 2).attr("fill", HUB_COLOR[d.type as Mode]);
        return;
      }
      if (d.type === "movie") {
        el.append("path")
          .attr("d", `M0,${-MOVIE_R}L${MOVIE_R},0L0,${MOVIE_R}L${-MOVIE_R},0Z`)
          .attr("fill", MOVIE_COLOR[d.v!]);
        return;
      }
      const c = el.append("circle").attr("r", showRad(d.s));
      if (d.s === "fav") c.attr("fill", "#7F77DD");
      else if (d.s === "re") c.attr("fill", "#AFA9EC");
      else if (d.s === "once") c.attr("fill", "#3C3489").attr("stroke", "#AFA9EC").attr("stroke-width", 1);
      else if (d.s === "fine") c.attr("fill", "#888780");
      else if (d.s === "unfin") c.attr("fill", "#141414").attr("stroke", "#888780").attr("stroke-width", 1.2).attr("stroke-dasharray", "2 2");
      else c.attr("fill", "#E24B4A");
    });

    const labelSel = nodeSel
      .append("text")
      .text((d) => d.id)
      .attr("x", (d) => (d.type === "show" ? showRad(d.s) + 4 : d.type === "movie" ? MOVIE_R + 4 : 10))
      .attr("y", 4)
      .style("font-size", (d) => (d.type === "show" || d.type === "movie" ? "12px" : "13px"))
      .style("font-weight", (d) => (isHub(d) || d.s === "fav" ? 600 : 400))
      .style("fill", (d) =>
        isHub(d) ? HUB_COLOR[d.type as Mode] : d.type === "movie" || ["fav", "re"].includes(d.s!) ? "#f2f0ea" : "#9a978f"
      )
      .style("pointer-events", "none");

    function nbrs(id: string) {
      const s = new Set([id]);
      links.forEach((l) => {
        if (l.source.id === id) s.add(l.target.id);
        if (l.target.id === id) s.add(l.source.id);
      });
      return s;
    }
    // Movie labels stay hidden unless a movie or its hub is in focus
    function paint() {
      if (!focus) {
        nodeSel.style("opacity", 1);
        linkSel.style("opacity", 1);
        labelSel.style("display", (d) => (d.type === "movie" ? "none" : null));
        return;
      }
      const n = nbrs(focus);
      nodeSel.style("opacity", (d) => (n.has(d.id) ? 1 : 0.12));
      linkSel.style("opacity", (l) => (l.source.id === focus || l.target.id === focus ? 1 : 0.04));
      labelSel.style("display", (d) => (d.type !== "movie" || n.has(d.id) ? null : "none"));
    }
    function describe(d: GNode) {
      if (d.type === "show" || d.type === "movie") {
        const hs = links.filter((l) => l.kind !== "spin" && l.target.id === d.id).map((l) => l.source.id);
        const sp = links
          .filter((l) => l.kind === "spin" && (l.source.id === d.id || l.target.id === d.id))
          .map((l) => (l.source.id === d.id ? l.target.id : l.source.id));
        const status = d.type === "show" ? SHOW_LABEL[d.s!] : d.v!;
        const pair = d.type === "show" ? ". Spinoff link with " : ". Same series as ";
        setInfo(
          d.id + " (" + status + "). " +
            (hs.length ? "Connected to " + hs.join(", ") : "No shared hub in this view") +
            (sp.length ? pair + sp.join(", ") : "") + "."
        );
      } else {
        const m = [...nbrs(d.id)].filter((x) => x !== d.id);
        const shows = m.filter((x) => x in showStatus);
        const movies = m.filter((x) => x in movieVerdict);
        const liked =
          shows.filter((x) => ["fav", "re", "once"].includes(showStatus[x])).length +
          movies.filter((x) => movieVerdict[x] === "liked").length;
        const dropped =
          shows.filter((x) => showStatus[x] === "no").length + movies.filter((x) => movieVerdict[x] === "dropped").length;
        const what =
          scope === "shows" || !movies.length
            ? shows.length + " shows"
            : scope === "movies" || !shows.length
              ? movies.length + " movies"
              : shows.length + " shows and " + movies.length + " movies";
        setInfo(d.id + " connects " + what + ". " + liked + " liked, " + dropped + " dropped.");
      }
    }
    paint();
  }, [scope, mode]);

  const chooseScope = (s: Scope) => {
    setScope(s);
    if (!MODES[s].includes(mode)) setMode("themes");
    setInfo(DEFAULT_INFO[s]);
  };
  const chooseMode = (m: Mode) => {
    setMode(m);
    setInfo(DEFAULT_INFO[scope]);
  };

  const dot = (size: number, style: CSSProperties = {}) => (
    <span className={styles.dot} style={{ width: size, height: size, ...style }} />
  );
  const diamond = (color: string) => <span className={styles.diamond} style={{ background: color }} />;
  const sq = (color: string) => <span className={styles.sq} style={{ background: color }} />;
  const hasShows = scope !== "movies";
  const hasMovies = scope !== "shows";

  return (
    <div className={styles.widget}>
      <div className={styles.controls}>
        {(Object.keys(SCOPE_LABEL) as Scope[]).map((s) => (
          <button key={s} className={scope === s ? "on" : undefined} aria-pressed={scope === s} onClick={() => chooseScope(s)}>
            {SCOPE_LABEL[s]}
          </button>
        ))}
      </div>
      <div className={styles.controls}>
        {MODES[scope].map((m) => (
          <button key={m} data-m={m} className={mode === m ? "on" : undefined} aria-pressed={mode === m} onClick={() => chooseMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      <div className={styles.legend}>
        {hasShows && (
          <>
            <span>{dot(12, { background: "#7F77DD" })}Favorite</span>
            <span>{dot(10, { background: "#AFA9EC" })}Rewatch</span>
            <span>{dot(8, { background: "#3C3489", border: "1px solid #AFA9EC" })}Loved once</span>
            <span>{dot(8, { background: "#888780" })}Fine</span>
            <span>{dot(8, { border: "1px dashed #888780" })}Didn&apos;t finish</span>
            <span>{dot(8, { background: "#E24B4A" })}Dropped</span>
          </>
        )}
        {hasMovies && (
          <>
            <span>{diamond(MOVIE_COLOR.liked)}{hasShows ? "Liked movie" : "Liked"}</span>
            <span>{diamond(MOVIE_COLOR.disliked)}{hasShows ? "Disliked movie" : "Disliked"}</span>
            <span>{diamond(MOVIE_COLOR.dropped)}{hasShows ? "Dropped movie" : "Dropped"}</span>
          </>
        )}
        <span>{sq(HUB_COLOR.themes)}Theme</span>
        {hasShows && <span>{sq(HUB_COLOR.creators)}Creator</span>}
        {hasShows && <span>{sq(HUB_COLOR.networks)}Network</span>}
        {hasMovies && <span>{sq(HUB_COLOR.directors)}Director</span>}
        <span>- - - {scope === "shows" ? "Spinoff" : scope === "movies" ? "Same series" : "Spinoff or series"}</span>
      </div>
      <div ref={graphRef} className={styles.graph} />
      <div className={styles.info}>{info}</div>
      <div className={styles.note}>
        {scope === "shows"
          ? "Real ratings and connections. Show, creator and network names are replaced with placeholders."
          : "Real ratings and connections. Titles and the names of creators, networks and directors are replaced with placeholders."}
      </div>
    </div>
  );
}
