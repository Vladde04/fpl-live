// playerdb.js (not "stats.js": content blockers block that name). Player database for the Players tab and the AI coach's lookup tools.
// Everything comes from FPL's free public API (through the proxy): all players' season stats, their last 6 finished
// gameweeks (event/N/live), and team projections from the same xG model as the Fixtures tab (teamModel in live.js).
window.buildStats = async function buildStats() {
  const C = window.FPL_CONFIG;
  const j = async (p) => { const r = await fetch(C.PROXY + '/api' + p, { cache: 'no-store' }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
  const raw = window.FPL_RAW && Date.now() - window.FPL_RAW.at < 15 * 60e3 ? window.FPL_RAW : null;
  const [d, fx] = raw ? [raw.d, raw.fx] : await Promise.all([j('/bootstrap-static/'), j('/fixtures/')]);
  const T = Object.fromEntries(d.teams.map((t) => [t.id, t.short_name]));
  const POS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
  const N = (d.events.find((e) => e.is_next) || d.events.find((e) => e.is_current)).id;
  const last6 = d.events.filter((e) => e.finished).slice(-6).map((e) => e.id);
  const lives = await Promise.all(last6.map((g) => j(`/event/${g}/live/`).catch(() => null)));
  const n = (v) => parseFloat(v) || 0, r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
  const per90 = (x, min) => (min >= 90 ? r2(x / (min / 90)) : null);

  // Last 6 gameweeks per player (a double gameweek counts as one week with both games added up).
  const L = {};
  lives.forEach((lv, k) => {
    if (!lv) return;
    for (const el of lv.elements) {
      const s = el.stats, a = (L[el.id] = L[el.id] || { min: 0, starts: 0, pts: 0, g: 0, a: 0, xg: 0, xa: 0, dc: 0, bonus: 0, seq: Array(last6.length).fill(null) });
      a.min += s.minutes; a.starts += s.starts || 0; a.pts += s.total_points; a.g += s.goals_scored; a.a += s.assists;
      a.xg += n(s.expected_goals); a.xa += n(s.expected_assists); a.dc += s.defensive_contribution || 0; a.bonus += s.bonus;
      a.seq[k] = (a.seq[k] || 0) + s.total_points;
    }
  });

  // Team projections for the next 6 gameweeks.
  const { xgIn } = window.teamModel(d, fx);
  const teams = {};
  for (const t of d.teams) {
    const gws = [];
    for (let g = N; g < N + 6; g++) {
      const fs = fx.filter((f) => f.event === g && (f.team_h === t.id || f.team_a === t.id));
      const m = fs.map((f) => { const home = f.team_h === t.id, o = home ? f.team_a : f.team_h; return { xg: xgIn(t.id, o, home), xga: xgIn(o, t.id, !home) }; });
      gws.push({ gw: g, opp: fs.map((f) => (f.team_h === t.id ? T[f.team_a] + '(H)' : T[f.team_h].toLowerCase() + '(A)')).join('+') || '-',
        fdr: fs.length ? Math.max(...fs.map((f) => (f.team_h === t.id ? f.team_h_difficulty : f.team_a_difficulty))) : 0,
        xg: m.length ? r2(m.reduce((s, x) => s + x.xg, 0)) : 0, xga: m.length ? r2(m.reduce((s, x) => s + x.xga, 0)) : 0,
        cs: m.length ? Math.round(100 * (1 - m.reduce((s, x) => s * (1 - Math.exp(-x.xga)), 1))) : 0 });
    }
    const played = gws.filter((x) => x.fdr);
    teams[t.short_name] = { team: t.short_name, name: t.name, gws, xg6: r1(gws.reduce((s, x) => s + x.xg, 0)), xga6: r1(gws.reduce((s, x) => s + x.xga, 0)),
      cs6: r1(gws.reduce((s, x) => s + x.cs / 100, 0)), fdr6: played.length ? r2(played.reduce((s, x) => s + x.fdr, 0) / played.length) : 5, blanks: gws.length - played.length };
  }

  const players = d.elements.filter((p) => !p.removed).map((p) => {
    const l = L[p.id] || { min: 0, starts: 0, pts: 0, g: 0, a: 0, xg: 0, xa: 0, dc: 0, bonus: 0, seq: [] };
    const pos = POS[p.element_type], team = T[p.team], tm = teams[team];
    const gwsPlayed = d.events.filter((e) => e.finished).length || 1;
    const seasonPtsPerGw = p.total_points / gwsPlayed, l6PtsPerGw = l.pts / (last6.length || 1);
    const xgi90 = per90(n(p.expected_goal_involvements), p.minutes), xgi90L6 = per90(l.xg + l.xa, l.min);
    const dc90 = per90(p.defensive_contribution || 0, p.minutes), dc90L6 = per90(l.dc, l.min);
    // Trend: last 6 weeks against the season so far. Points per week, plus xGI per 90 (attackers) or defensive contributions per 90 (defenders).
    let trend = 'Steady';
    if (p.minutes >= 270) {
      const ptsR = (l6PtsPerGw + 0.5) / (seasonPtsPerGw + 0.5);
      const under = pos === 'GK' || pos === 'DEF' ? ((dc90L6 ?? 0) + 1) / ((dc90 ?? 0) + 1) : ((xgi90L6 ?? 0) + 0.1) / ((xgi90 ?? 0) + 0.1);
      const score = (ptsR + under) / 2;
      trend = l.min < 0.5 * (p.minutes / gwsPlayed) * last6.length ? 'Minutes falling' : score >= 1.2 ? 'Rising' : score <= 0.8 ? 'Fading' : 'Steady';
    }
    const pcp = (p.price_change_projections || []).find((y) => y.offset === 0);
    return {
      id: p.id, name: p.web_name, full: (p.first_name + ' ' + p.second_name).trim(), team, pos, price: p.now_cost / 10,
      own: n(p.selected_by_percent), status: p.status, chance: p.chance_of_playing_next_round, news: p.news || '',
      min: p.minutes, starts: p.starts, pts: p.total_points, ppg: n(p.points_per_game), form: n(p.form), xpts: n(p.ep_next),
      g: p.goals_scored, a: p.assists, xg: r2(n(p.expected_goals)), xa: r2(n(p.expected_assists)), xgi: r2(n(p.expected_goal_involvements)), xgc: r2(n(p.expected_goals_conceded)),
      cs: p.clean_sheets, dc: p.defensive_contribution || 0, bonus: p.bonus, yc: p.yellow_cards, saves: p.saves,
      pen: p.penalties_order || null, setp: [p.corners_and_indirect_freekicks_order && 'corners ' + p.corners_and_indirect_freekicks_order, p.direct_freekicks_order && 'free kicks ' + p.direct_freekicks_order].filter(Boolean).join(', '),
      price_change_pct: n(p.price_change_percent), price_tonight_pct: pcp ? n(pcp.projected_percent) : null,
      xgi90, dc90, trend,
      l6: { min: l.min, starts: l.starts, pts: l.pts, g: l.g, a: l.a, xg: r2(l.xg), xa: r2(l.xa), xgi: r2(l.xg + l.xa), dc: l.dc, bonus: l.bonus, xgi90: xgi90L6, dc90: dc90L6, seq: l.seq },
      next6: { fdr: tm.fdr6, team_xg: tm.xg6, team_cs: tm.cs6, fixtures: tm.gws.map((x) => (x.fdr ? `${x.opp}${x.fdr}` : 'blank')).join(', ') },
    };
  });
  return { updated: new Date().toISOString(), next_gw: N, last6, players, teams: Object.values(teams) };
};

// Shared search used by the Players tab and the coach's search_players tool.
window.STAT_SORTS = {
  xpts: ['xPts next GW', (p) => p.xpts],
  form6: ['Points, last 6', (p) => p.l6.pts],
  xgi6: ['xGI per 90, last 6', (p) => (p.l6.min >= 180 ? p.l6.xgi90 : -1)],
  fixtures: ['Fixtures next 6', (p) => (p.pos === 'GK' || p.pos === 'DEF' ? p.next6.team_cs : p.next6.team_xg / 2.5) - p.next6.fdr / 10],
  dc90: ['Def. contributions per 90', (p) => (p.min >= 270 ? p.dc90 : -1)],
  points: ['Total points', (p) => p.pts],
  rising: ['Price rising', (p) => p.price_change_pct],
  value: ['Points per £m', (p) => p.pts / p.price],
  differential: ['Low ownership, good form', (p) => (p.l6.pts >= 18 ? 100 - p.own : -1)],
};
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ø/gi, 'o').replace(/ß/g, 'ss').toLowerCase();
window.statSearch = (S, o = {}) => {
  const q = fold(o.q || ''), sort = window.STAT_SORTS[o.sort] || window.STAT_SORTS.xpts;
  return S.players.filter((p) => (!o.pos || p.pos === o.pos) && (o.maxPrice == null || p.price <= o.maxPrice) && (o.minPrice == null || p.price >= o.minPrice)
    && (!o.team || p.team === String(o.team).toUpperCase()) && (!o.available || (p.status === 'a' && (p.chance == null || p.chance >= 75)))
    && (o.minMin6 == null || p.l6.min >= o.minMin6) && (!o.exclude || !o.exclude.has(p.id)) && (!o.trend || p.trend === o.trend)
    && (!q || fold(p.name).includes(q) || fold(p.full).includes(q)))
    .sort((a, b) => sort[1](b) - sort[1](a) || b.pts - a.pts);
};
window.statFind = (S, name) => {
  const q = fold(name).trim(); if (!q) return null;
  return S.players.filter((p) => fold(p.name) === q || fold(p.full) === q)[0]
    || S.players.filter((p) => fold(p.name).includes(q) || fold(p.full).includes(q) || q.includes(fold(p.name))).sort((a, b) => b.min - a.min)[0] || null;
};

// The coach's tools (OpenAI-style function definitions for Workers AI), run here in the browser.
window.COACH_TOOLS = [
  { type: 'function', function: { name: 'search_players', description: 'Search ALL Premier League players in FPL (not only the manager\'s squad) with filters, sorted best first. Use it for questions like "best defenders under £5.5m with good fixtures", replacements, differentials, or who is rising or fading.',
    parameters: { type: 'object', properties: {
      position: { type: 'string', enum: ['GK', 'DEF', 'MID', 'FWD'] }, max_price: { type: 'number', description: 'In £m, e.g. 5.5' }, min_price: { type: 'number' },
      team: { type: 'string', description: 'Three-letter club, e.g. ARS' },
      sort_by: { type: 'string', enum: Object.keys(window.STAT_SORTS), description: 'xpts = FPL expected points next GW; form6 = points in the last 6 GWs; xgi6 = xG+xA per 90 in the last 6; fixtures = best next 6 (clean-sheet chances for GK/DEF, team xG for MID/FWD); dc90 = defensive contributions per 90; points = season total; rising = price rising fastest; value = points per £m; differential = low ownership with good recent points' },
      trend: { type: 'string', enum: ['Rising', 'Fading', 'Steady', 'Minutes falling'] },
      exclude_my_squad: { type: 'boolean', description: 'Leave out players already in the manager\'s squad (default true)' },
      limit: { type: 'integer', description: 'Default 8, at most 15' } }, required: ['sort_by'] } } },
  { type: 'function', function: { name: 'get_players', description: 'Full stats for named players (any club): season totals, last 6 gameweeks, per-90 numbers, trend, penalties and set pieces, price change, injury news and next 6 fixtures. Use it to compare players fairly.',
    parameters: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'Player names, e.g. ["Hill", "Muharemović"]' } }, required: ['names'] } } },
  { type: 'function', function: { name: 'team_projections', description: 'Projected goals (xG), goals against (xGA) and clean-sheet chance for every team, per gameweek for the next 6, from FPL\'s season xG data. Use it for fixture planning and for which defences or attacks to target.',
    parameters: { type: 'object', properties: { teams: { type: 'array', items: { type: 'string' }, description: 'Three-letter clubs; leave out for all teams' },
      sort_by: { type: 'string', enum: ['attack', 'defence'], description: 'attack = most xG over the next 6; defence = most expected clean sheets' }, limit: { type: 'integer' } } } } },
];
window.runCoachTool = (S, name, args, mySquadIds) => {
  const brief = (p) => ({ name: p.name, team: p.team, pos: p.pos, price: p.price, owned_pct: p.own, in_my_squad: mySquadIds.has(p.id), xpts_next_gw: p.xpts, season_pts: p.pts,
    last6: { pts: p.l6.pts, minutes: p.l6.min, xgi: p.l6.xgi, def_contrib: p.l6.dc }, xgi_per90_last6: p.l6.xgi90, dc_per90: p.dc90, trend: p.trend,
    penalties: p.pen === 1 ? 'first choice' : p.pen ? 'order ' + p.pen : 'no', next6: p.next6.fixtures, next6_team_xg: p.next6.team_xg, next6_expected_clean_sheets: p.next6.team_cs,
    ...(p.status !== 'a' || p.news ? { availability: (p.chance != null ? p.chance + '% ' : '') + (p.news || p.status) } : {}) });
  if (name === 'search_players') {
    const ex = args.exclude_my_squad === false ? null : mySquadIds;
    const rows = window.statSearch(S, { pos: args.position, maxPrice: args.max_price, minPrice: args.min_price, team: args.team, sort: args.sort_by, trend: args.trend, available: true, minMin6: 180, exclude: ex });
    return { sorted_by: (window.STAT_SORTS[args.sort_by] || window.STAT_SORTS.xpts)[0], matches: rows.length, players: rows.slice(0, Math.min(15, args.limit || 8)).map(brief) };
  }
  if (name === 'get_players') {
    return (Array.isArray(args.names) ? args.names : [args.names]).slice(0, 8).map((nm) => {
      const p = window.statFind(S, nm); if (!p) return { name: nm, error: 'not found' };
      return { ...brief(p), full_name: p.full, season: { minutes: p.min, starts: p.starts, goals: p.g, assists: p.a, xg: p.xg, xa: p.xa, xgc: p.xgc, clean_sheets: p.cs, def_contrib: p.dc, bonus: p.bonus, yellow_cards: p.yc, saves: p.saves, form: p.form, ppg: p.ppg },
        xgi_per90_season: p.xgi90, last6_detail: { ...p.l6, gws: S.last6 }, set_pieces: p.setp || 'none', price_change_progress_pct: p.price_change_pct, price_change_tonight_pct: p.price_tonight_pct };
    });
  }
  if (name === 'team_projections') {
    let ts = S.teams;
    if (Array.isArray(args.teams) && args.teams.length) { const w = new Set(args.teams.map((t) => String(t).toUpperCase())); ts = ts.filter((t) => w.has(t.team)); }
    ts = ts.slice().sort((a, b) => (args.sort_by === 'defence' ? b.cs6 - a.cs6 : b.xg6 - a.xg6));
    return ts.slice(0, Math.min(20, args.limit || 20)).map((t) => ({ team: t.team, next6_xg: t.xg6, next6_xga: t.xga6, next6_expected_clean_sheets: t.cs6, avg_fdr: t.fdr6,
      gws: t.gws.map((x) => (x.fdr ? `GW${x.gw} ${x.opp} xG ${x.xg} xGA ${x.xga} CS ${x.cs}%` : `GW${x.gw} blank`)) }));
  }
  return { error: 'unknown tool ' + name };
};
