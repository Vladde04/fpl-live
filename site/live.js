// Builds the dashboard data straight from the FPL API (through the proxy), in the same shape as the Claude version's data.json.
window.buildLive = async function buildLive() {
  const C = window.FPL_CONFIG, ID = C.TEAM_ID;
  const j = async (p) => { const r = await fetch(C.PROXY + '/api' + p, { cache: 'no-store' }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
  const [d, fx, entry, hist, tr, pc, extra] = await Promise.all([
    j('/bootstrap-static/'), j('/fixtures/'), j(`/entry/${ID}/`), j(`/entry/${ID}/history/`), j(`/entry/${ID}/transfers/`).catch(() => []),
    j('/stats/price-changes/').catch(() => []), fetch('plan.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ plan: [], videos: [] })),
  ]);
  window.FPL_RAW = { d, fx, at: Date.now() }; // reused by playerdb.js (Players tab and coach tools)
  const gw = entry.current_event;
  const picks = await j(`/entry/${ID}/event/${gw}/picks/`);
  const T = Object.fromEntries(d.teams.map((t) => [t.id, t.short_name]));
  const E = Object.fromEntries(d.elements.map((p) => [p.id, p]));
  const nextEv = d.events.find((e) => e.is_next) || d.events.find((e) => e.is_current);
  const N = nextEv.id, POS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
  let ids = picks.picks.map((p) => p.element);
  const pending = tr.filter((t) => t.event > gw);
  let bank = picks.entry_history.bank / 10;
  for (const t of pending) { ids = ids.filter((i) => i !== t.element_out); ids.push(t.element_in); bank += (t.element_out_cost - t.element_in_cost) / 10; }
  bank = Math.round(bank * 10) / 10;
  const fixFor = (team) => { const out = []; for (let g = N; g < N + 6; g++) { const fs = fx.filter((f) => f.event === g && (f.team_h === team || f.team_a === team)); out.push(fs.map((f) => f.team_h === team ? { o: T[f.team_a] + ' (H)', d: f.team_h_difficulty } : { o: T[f.team_h] + ' (A)', d: f.team_a_difficulty })); } return out; };
  const at = (p, o) => { const x = (p.price_change_projections || []).find((y) => y.offset === o); return x ? parseFloat(x.projected_percent) : null; };
  const sig = (p) => { if (p.price_change_locked_until) return 'Locked'; if (p.price_change_calibrating) return 'Calibrating'; const t0 = at(p, 0), t1 = at(p, 1); if (t0 >= 100) return 'Rise expected tonight'; if (t0 <= -100) return 'Fall expected tonight'; if (t1 >= 100) return 'Rise likely tomorrow night'; if (t1 <= -100) return 'Fall likely tomorrow night'; if (Math.abs(t0) >= 70) return t0 > 0 ? 'Close to rising' : 'Close to falling'; return 'Stable'; };
  const lastChg = (id) => { const c = (Array.isArray(pc) ? pc : []).filter((x) => x.element === id).sort((a, b) => b.changed_at.localeCompare(a.changed_at))[0]; return c ? ((c.cost_after > c.cost_before ? '+' : '') + ((c.cost_after - c.cost_before) / 10).toFixed(1) + ' on ' + c.changed_at.slice(5, 10)) : ''; };
  const row = (p, ex = {}) => { const f = fixFor(p.team); const r = { id: p.id, name: p.web_name, team: T[p.team], pos: POS[p.element_type], price: p.now_cost / 10, price_change_gw: p.cost_change_event / 10, price_change_season: p.cost_change_start / 10, net_transfers: p.transfers_in_event - p.transfers_out_event, price_signal: sig(p), progress: parseFloat(p.price_change_percent), proj_tonight: at(p, 0), proj_tomorrow: at(p, 1), proj_day3: at(p, 2), hourly_rate: p.price_change_hourly_rate, last_change: lastChg(p.id), owned_pct: parseFloat(p.selected_by_percent), form: parseFloat(p.form), ep_next: parseFloat(p.ep_next), points: p.total_points, minutes: p.minutes, yellow_cards: p.yellow_cards, status: p.status, chance_next: p.chance_of_playing_next_round, news: p.news || '', ...ex }; f.forEach((x, i) => { r['fix' + (i + 1)] = x.map((y) => y.o).join(' + ') || '-'; r['fdr' + (i + 1)] = x.length ? Math.max(...x.map((y) => y.d)) : null; }); return r; };
  const pk = Object.fromEntries(picks.picks.map((p) => [p.element, p]));
  const ord = { GK: 0, DEF: 1, MID: 2, FWD: 3 };
  // A player bought for next gameweek takes the slot (starter or bench place) of the player he replaces, as in FPL.
  const slotOf = Object.fromEntries(picks.picks.map((p) => [p.element, p.position]));
  for (const t of pending) if (slotOf[t.element_out] != null) { slotOf[t.element_in] = slotOf[t.element_out]; delete slotOf[t.element_out]; }
  const squad = ids.map((i) => { const k = pk[i], s = slotOf[i] ?? null; return row(E[i], { slot: s, role: s == null ? 'New' : s <= 11 ? 'Starter' : 'Bench', is_new: k ? '' : 'Yes', captain: k ? (k.is_captain ? 'C' : k.is_vice_captain ? 'V' : '') : '' }); }).sort((a, b) => ord[a.pos] - ord[b.pos] || b.price - a.price);
  const watchlist = C.WATCH.map(([n, t]) => d.elements.find((e) => e.web_name === n && T[e.team] === t)).filter((p) => p && !ids.includes(p.id)).map((p) => row(p));
  const history = hist.current.map((h) => ({ gw: h.event, points: h.points, total_points: h.total_points, overall_rank: h.overall_rank, gw_rank: h.rank, bank: h.bank / 10, value: h.value / 10, transfers: h.event_transfers, hit_cost: h.event_transfers_cost, bench_points: h.points_on_bench }));
  const CH = { bboost: 'Bench Boost', wildcard: 'Wildcard', freehit: 'Free Hit', '3xc': 'Triple Captain' };
  const half = N <= 19 ? 1 : 2;
  const usedNow = hist.chips.filter((c) => (half === 1 ? c.event <= 19 : c.event >= 20)).map((c) => c.name);
  const left = ['wildcard', 'freehit', 'bboost', '3xc'].filter((c) => !usedNow.includes(c)).map((c) => CH[c] + (half === 1 ? ' (by GW19)' : ''));
  const overview = { team: entry.name, gw, next_gw: N, deadline: nextEv.deadline_time, overall_rank: entry.summary_overall_rank, total_points: entry.summary_overall_points, gw_points: entry.summary_event_points, bank, value: picks.entry_history.value / 10, pending_transfers: pending.length, chips_used: hist.chips.map((c) => `${CH[c.name] || c.name} (GW${c.event})`).join(', ') || 'none', chips_left: (left.join(', ') || 'none') + (half === 1 ? '; all second-half chips from GW20' : '') };
  const standings = [], rivals = [], myIds = new Set(ids);
  await Promise.all(C.LEAGUES.map(async ([lid, lname, compare]) => {
    const s = await j(`/leagues-classic/${lid}/standings/`).catch(() => null); if (!s) return;
    const res = s.standings.results, me = res.find((r) => r.entry === ID);
    for (const r of res.filter((r) => res.length <= 15 || r.rank <= 10 || r.entry === ID)) standings.push({ league: lname, rank: r.rank, last_rank: r.last_rank, team: r.entry_name, is_me: r.entry === ID ? 'Yes' : '', gw_points: r.event_total, total: r.total, gap_to_me: me ? r.total - me.total : null });
    if (!compare) return;
    const c = {}, cap = {}; let n = 0;
    const all = await Promise.all(res.filter((r) => r.entry !== ID).slice(0, 30).map((r) => j(`/entry/${r.entry}/event/${gw}/picks/`).catch(() => null)));
    for (const p of all) { if (!p || !p.picks) continue; n++; for (const k of p.picks) { c[k.element] = (c[k.element] || 0) + 1; if (k.is_captain) cap[k.element] = (cap[k.element] || 0) + 1; } }
    if (!n) return;
    for (const id of new Set([...Object.keys(c).map(Number), ...myIds])) { const cnt = c[id] || 0, pct = Math.round(100 * cnt / n), mine = myIds.has(id); if ((mine && pct <= 30) || (!mine && pct >= 40)) { const p = E[id]; rivals.push({ league: lname, name: p.web_name, team: T[p.team], in_my_team: mine ? 'Yes' : 'No', rivals_owning: cnt, rivals_total: n, rival_ownership_pct: pct, rivals_captaining: cap[id] || 0, type: mine ? 'Your differential' : "Threat (you don't own)" }); } }
  }));
  const LO = C.LEAGUES.map((l) => l[1]);
  standings.sort((a, b) => LO.indexOf(a.league) - LO.indexOf(b.league) || a.rank - b.rank);
  rivals.sort((a, b) => a.league.localeCompare(b.league) || b.rival_ownership_pct - a.rival_ownership_pct);
  // Fixture xG and clean-sheet chance: an estimate from FPL's own season xG data (not bookmaker odds); model in teamModel() below.
  const xgIn = window.teamModel(d, fx).xgIn;
  const r2 = (x) => Math.round(x * 100) / 100;
  const fixtures = [];
  for (const t of d.teams) for (let g = N; g < N + 8; g++) {
    const fs = fx.filter((f) => f.event === g && (f.team_h === t.id || f.team_a === t.id));
    const m = fs.map((f) => { const home = f.team_h === t.id, o = home ? f.team_a : f.team_h; return { xg: xgIn(t.id, o, home), xga: xgIn(o, t.id, !home) }; });
    // Two games in a week: xG and xGA are added up; the clean-sheet figure is the chance of at least one.
    fixtures.push({ team: t.short_name, gw: g, opp: fs.map((f) => f.team_h === t.id ? T[f.team_a] + '(H)' : T[f.team_h].toLowerCase() + '(A)').join('+') || '-', fdr: fs.length ? Math.max(...fs.map((f) => f.team_h === t.id ? f.team_h_difficulty : f.team_a_difficulty)) : 0, games: fs.length,
      xg: m.length ? r2(m.reduce((s, x) => s + x.xg, 0)) : null, xga: m.length ? r2(m.reduce((s, x) => s + x.xga, 0)) : null, cs: m.length ? Math.round(100 * (1 - m.reduce((s, x) => s * (1 - Math.exp(-x.xga)), 1))) : null });
  }
  return { updated: new Date().toISOString(), overview, squad, watchlist, history, standings, rivals, fixtures, plan: extra.plan || [], videos: extra.videos || [] };
};

// Team strength model, shared by the Fixtures tab (live.js) and the Players tab / coach tools (playerdb.js).
// Team attack = sum of its players' expected_goals per game; team defence = its goalkeepers' expected_goals_conceded per game.
// Each is pulled towards the league average by 3 games so early-season numbers don't swing too much.
// Expected goals in a fixture = average × (attack ÷ average) × (opponent's defence ÷ average) × home (1.1) or away (0.9).
// Clean-sheet chance = e^(−opponent's expected goals) (Poisson chance they score 0).
window.teamModel = function teamModel(d, fx) {
  const played = {}, xgF = {}, xgA = {};
  for (const f of fx) if (f.finished) for (const t of [f.team_h, f.team_a]) played[t] = (played[t] || 0) + 1;
  for (const p of d.elements) { xgF[p.team] = (xgF[p.team] || 0) + (parseFloat(p.expected_goals) || 0); if (p.element_type === 1) xgA[p.team] = (xgA[p.team] || 0) + (parseFloat(p.expected_goals_conceded) || 0); }
  const games = d.teams.reduce((s, t) => s + (played[t.id] || 0), 0);
  const avg = games ? d.teams.reduce((s, t) => s + (xgF[t.id] || 0), 0) / games : 1.35;
  const rate = (sum, t) => ((sum[t] || 0) + 3 * avg) / ((played[t] || 0) + 3);
  const xgIn = (team, opp, home) => avg * (rate(xgF, team) / avg) * (rate(xgA, opp) / avg) * (home ? 1.1 : 0.9);
  return { avg, xgIn };
};
