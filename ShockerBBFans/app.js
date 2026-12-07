/* Shocker Basketball Fans — unofficial Wichita State men's basketball fan app.
   Data comes from ESPN's public JSON feeds. Not affiliated with Wichita State or ESPN. */
'use strict';

const TEAM = '2724'; // Wichita State
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball';
const CORE = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/mens-college-basketball';
const STANDINGS = 'https://site.api.espn.com/apis/v2/sports/basketball/mens-college-basketball/standings?group=62';
const BRACKETOLOGY = 'https://a.espncdn.com/prod/styles/pagetype/otl/2025/25_vs_bracketology/ncaam-content.json';

const SECTIONS = [
  { id: 'home', title: 'Home', icon: '🏠' },
  { id: 'ratings', title: 'American Power Ratings', icon: '📊' },
  { id: 'schedule', title: 'Schedule', icon: '📅' },
  { id: 'live', title: 'Live Game', icon: '📡' },
  { id: 'tournament', title: 'Tournament Outlook', icon: '🏆' },
  { id: 'roster', title: 'Roster', icon: '👥' },
  { id: 'injuries', title: 'Injury Report', icon: '🩹' },
  { id: 'recruiting', title: 'Recruiting Notes', icon: '📰' },
];

const S = {
  games: [], roster: [], coach: null, polls: [], ratings: [], bpiByTeam: {},
  bpiRank: '', sorRank: '', odds: null, bracket: null, news: [], preview: null, lines: {},
  confIds: new Set(), season: 2027, loaded: false, loading: false, error: null, lastLoad: 0,
};

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
const num = (v) => { if (v == null) return null; const n = typeof v === 'number' ? v : parseFloat(String(v).replace('%', '')); return Number.isFinite(n) ? n : null; };
const at = (o, ...path) => path.reduce((x, k) => (x == null ? undefined : x[k]), o);
const arr = (v) => (Array.isArray(v) ? v : []);

function percent(p) {
  const v = p * 100;
  if (v > 0 && v < 1) return '<1%';
  if (v > 99 && v < 100) return '>99%';
  return Math.round(v) + '%';
}
const dayTime = (d) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) + ' at ' + timeOf(d);
const timeOf = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const shortDate = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

async function get(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const tryGet = (url) => get(url).catch(() => null);

// ---------- parsing (mirrors the iPhone app) ----------
function statsMap(v) {
  const out = {};
  for (const s of arr(v && v.stats)) if (s.name && !(s.name in out)) out[s.name] = s;
  return out;
}
const statValue = (s) => (s ? num(s.value) ?? num(s.displayValue) : null);

function parseGame(ev) {
  const comp = at(ev, 'competitions', 0) || {};
  const cs = arr(comp.competitors);
  const us = cs.find((c) => at(c, 'team', 'id') === TEAM);
  const them = cs.find((c) => at(c, 'team', 'id') !== TEAM);
  const date = new Date(ev.date || comp.date);
  if (!ev.id || !us || !them || isNaN(date)) return null;
  const type = at(comp, 'status', 'type') || {};
  const state = type.state || 'pre';
  const score = (c) => { const v = num(at(c, 'score', 'value')) ?? num(c.score); return v == null ? null : Math.round(v); };
  const t = them.team || {};
  const g = {
    id: ev.id, date, state,
    opponent: t.location || t.displayName || 'TBD', opponentAbbr: t.abbreviation || '', opponentId: t.id || '',
    isHome: us.homeAway === 'home', isNeutral: !!comp.neutralSite,
    statusText: type.shortDetail || type.detail || '',
    wsuScore: state === 'pre' ? null : score(us), oppScore: state === 'pre' ? null : score(them),
    tv: at(comp, 'broadcasts', 0, 'media', 'shortName') || null, venue: at(comp, 'venue', 'fullName') || null,
  };
  g.isLive = state === 'in';
  g.isFinal = state === 'post';
  g.won = g.isFinal && g.wsuScore != null && g.oppScore != null ? g.wsuScore > g.oppScore : null;
  g.siteWord = g.isHome || g.isNeutral ? 'vs' : '@';
  g.result = g.won == null ? null : `${g.won ? 'W' : 'L'} ${g.wsuScore}-${g.oppScore}`;
  return g;
}

function parseRoster(v) {
  let athletes = arr(v && v.athletes);
  if (athletes.length && athletes[0].items) athletes = athletes.flatMap((g) => arr(g.items));
  return athletes.filter((a) => a.id).map((a) => {
    const inj = arr(a.injuries)[0];
    return {
      id: a.id, name: a.displayName || a.fullName || '', jersey: a.jersey || '',
      position: at(a, 'position', 'abbreviation') || '', height: a.displayHeight || '', weight: a.displayWeight || '',
      classYear: at(a, 'experience', 'displayValue') || '', hometown: at(a, 'birthPlace', 'displayText') || '',
      headshot: safeUrl(at(a, 'headshot', 'href')),
      injuryStatus: inj ? inj.status || 'Injured' : null,
      injuryDetail: inj ? inj.shortComment || at(inj, 'details', 'type') || inj.longComment || null : null,
    };
  }).sort((x, y) => (parseInt(x.jersey, 10) || 999) - (parseInt(y.jersey, 10) || 999));
}

function parsePolls(v) {
  return arr(v && v.rankings).map((p) => {
    const name = p.name || p.shortName || 'Poll';
    const r = arr(p.ranks).find((x) => at(x, 'team', 'id') === TEAM);
    if (r) return { name, rank: r.current, previous: r.previous, points: r.points };
    const o = arr(p.others).find((x) => at(x, 'team', 'id') === TEAM);
    return { name, rank: null, previous: null, points: o ? o.points : null };
  });
}

function parseRating(entry, bpi) {
  const team = entry.team || {};
  const standing = {};
  for (const s of arr(entry.stats)) if (s.type) standing[s.type] = s.displayValue || s.summary;
  const b = bpi ? statsMap(bpi) : {};
  const value = (k) => statValue(b[k]);
  let conf = standing.vsconf || '';
  if (!conf && value('confwins') != null) conf = `${value('confwins')}-${value('conflosses')}`;
  return {
    id: team.id || '', name: team.shortDisplayName || team.location || team.displayName || '',
    overall: standing.total || '', confRecord: conf, streak: standing.streak || '',
    bpi: value('bpi'), off: value('bpioffense'), def: value('bpidefense'),
    projConfW: value('projconfwins'), projConfL: value('projconflosses'),
    chanceConf: (b.chancewinconfortie && b.chancewinconfortie.displayValue) || '',
  };
}

function parseNews(v) {
  return arr(v && v.articles).filter((a) => a.headline).map((a) => ({
    headline: a.headline, summary: a.description || '',
    published: a.published ? new Date(a.published) : null, url: safeUrl(at(a, 'links', 'web', 'href')),
  }));
}

// When ESPN last published Bracketology: pageContent.publishedAt ("12/1/2026 7:45"), else the latest seed-history date.
function bracketDate(v, history) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(at(v, 'pageContent', 'publishedAt') || ''));
  if (m) return new Date(+m[3], +m[1] - 1, +m[2], 12);
  return history.length ? history[history.length - 1].date : null;
}
function updatedText(d) {
  if (!d) return '';
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const days = Math.round((today - d) / 864e5);
  const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `ESPN updated ${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} (${ago})`;
}

function parseBracket(v) {
  if (!v) return null;
  const teams = arr(v.allTeams);
  const us = teams.find((t) => t.id === TEAM);
  const history = Object.entries((us && us.seedHistory) || {}).map(([k, x]) => ({
    date: new Date(k), seed: x.seed ?? null, firstFourOut: !!x.firstFourOut, nextFourOut: !!x.nextFourOut,
  })).filter((h) => !isNaN(h.date)).sort((a, b) => a.date - b.date);
  history.forEach((h) => { h.date = new Date(h.date.getUTCFullYear(), h.date.getUTCMonth(), h.date.getUTCDate(), 12); });
  history.forEach((h) => { h.label = h.seed != null ? String(h.seed) : h.firstFourOut ? '1st 4 out' : h.nextFourOut ? 'Next 4 out' : 'Out'; });

  let bubble = null;
  for (const [group, body] of Object.entries(v.Bubble || {})) {
    if (arr(body && body.teams).some((t) => (t.id || at(t, 'team', 'id')) === TEAM)) bubble = group;
  }
  let seed = null, region = null, pod = null, opponent = null, oppSeed = null, playIn = null, playInCity = null, playInDate = null;
  for (const r of arr(v.bracket)) for (const p of arr(r.podCities)) for (const m of arr(p.matchups)) {
    for (const [mine, other] of [['slotA', 'slotB'], ['slotB', 'slotA']]) {
      const slot = m[mine] || {};
      const isTeam = at(slot, 'team', 'id') === TEAM, isPlayIn = at(slot, 'playInTeam', 'id') === TEAM;
      if (!isTeam && !isPlayIn) continue;
      seed = slot.seedNumber ?? null; region = r.regionName || null; pod = p.cityName || null;
      const o = m[other] || {};
      opponent = at(o, 'team', 'apiData', 'shortDisplayName') || at(o, 'team', 'name') || null;
      oppSeed = o.seedNumber ?? null;
      const rival = isTeam ? slot.playInTeam : slot.team;
      if (rival) {
        playIn = at(rival, 'apiData', 'shortDisplayName') || rival.name || null;
        playInCity = slot.openingRoundCity || null; playInDate = slot.openingRoundDate || null;
      }
    }
  }
  const best = us && us.bestPlayer;
  const b = {
    updated: bracketDate(v, history), fieldSize: teams.length,
    seed: seed ?? (history.length ? history[history.length - 1].seed : null),
    region, pod, opponent, oppSeed, playIn, playInCity, playInDate,
    isAutoBid: !!(us && us.isProjectedAQ), bubble, history,
    bestPlayer: best && best.name ? `${best.name} (${best.statValue || ''} ${(best.statLabel || '').toLowerCase()})` : null,
  };
  b.headline = b.seed != null ? `No. ${b.seed} seed` : b.bubble || 'Not in the field';
  return b;
}

function scoreboardURL(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map((p) => [p.type, p.value]));
  return `${SITE}/scoreboard?dates=${parts.year}${parts.month}${parts.day}&groups=50&limit=400`;
}

// A betting line from an ESPN odds or pickcenter entry.
function oddsFrom(o) {
  if (!o) return null;
  const details = typeof o.details === 'string' && o.details.trim() ? o.details.trim() : null;
  const overUnder = num(o.overUnder);
  if (!details && overUnder == null) return null;
  return { details, overUnder, provider: at(o, 'provider', 'name') || null };
}
const lineText = (l) => [l.details && `Spread ${l.details}`, l.overUnder != null && `O/U ${l.overUnder}`].filter(Boolean).join(' · ');

// After a game: did the Shockers cover, and did the total go over?
function lineResult(s) {
  const l = s.line;
  if (!l || s.state !== 'post' || s.wsuScore == null || s.oppScore == null) return null;
  const margin = s.wsuScore - s.oppScore, total = s.wsuScore + s.oppScore;
  let wsuSpread = null;
  const m = /^(\S+)\s+([+-]?\d+(?:\.\d+)?)$/.exec(l.details || '');
  if (m) {
    const who = m[1].toUpperCase(), pts = parseFloat(m[2]);
    if (who === String(s.wsuAbbr).toUpperCase()) wsuSpread = pts;
    else if (who === String(s.oppAbbr).toUpperCase()) wsuSpread = -pts;
  } else if (/^(EVEN|PK|PICK)/i.test(l.details || '')) wsuSpread = 0;
  let ats = null;
  if (wsuSpread != null) { const x = margin + wsuSpread; ats = x > 0 ? 'Covered' : x < 0 ? "Didn't cover" : 'Push'; }
  let ou = null;
  if (l.overUnder != null) ou = `${total > l.overUnder ? 'Over' : total < l.overUnder ? 'Under' : 'Push'} (${total})`;
  return { ats, ou };
}

function parsePreview(board, gameId) {
  const ev = arr(board && board.events).find((e) => e.id === gameId);
  if (!ev) return null;
  const comp = at(ev, 'competitions', 0) || {};
  const cs = arr(comp.competitors);
  const us = cs.find((c) => at(c, 'team', 'id') === TEAM) || {};
  const them = cs.find((c) => at(c, 'team', 'id') !== TEAM) || {};
  const leaders = (c) => arr(c.leaders).map((cat) => {
    const top = at(cat, 'leaders', 0);
    const name = at(top, 'athlete', 'shortName') || at(top, 'athlete', 'displayName');
    return name ? { cat: cat.shortDisplayName || cat.abbreviation || '', name, value: (top && top.displayValue) || '' } : null;
  }).filter(Boolean);
  const odds = at(comp, 'odds', 0) || {};
  const rec = arr(them.records).find((r) => r.type === 'total');
  return { line: odds.details || null, overUnder: num(odds.overUnder), wsuLeaders: leaders(us), oppRecord: rec ? rec.summary : null };
}

const TEAM_STATS = [
  ['fieldGoalsMade-fieldGoalsAttempted', 'Field goals', 'fieldGoalPct'],
  ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', '3-pointers', 'threePointFieldGoalPct'],
  ['freeThrowsMade-freeThrowsAttempted', 'Free throws', 'freeThrowPct'],
  ['totalRebounds', 'Rebounds'], ['offensiveRebounds', 'Offensive rebounds'], ['defensiveRebounds', 'Defensive rebounds'],
  ['assists', 'Assists'], ['steals', 'Steals'], ['blocks', 'Blocks'], ['totalTurnovers', 'Turnovers'], ['fouls', 'Fouls'],
  ['pointsInPaint', 'Points in the paint'], ['fastBreakPoints', 'Fast-break points'], ['turnoverPoints', 'Points off turnovers'],
  ['largestLead', 'Largest lead'], ['leadPercentage', 'Time leading'],
];

function parseSummary(v) {
  const s = { state: 'pre', status: '', wsuIsHome: true, wsuAbbr: 'WICH', oppAbbr: '', wsuScore: null, oppScore: null,
    plays: [], wsuWinProb: null, boxes: [], wsuLines: [], oppLines: [], teamStats: [], line: null };
  const comp = at(v, 'header', 'competitions', 0) || {};
  s.line = oddsFrom(at(v, 'pickcenter', 0)) || oddsFrom(at(comp, 'odds', 0));
  const type = at(comp, 'status', 'type') || {};
  s.state = type.state || 'pre';
  s.status = type.shortDetail || type.detail || '';
  for (const c of arr(comp.competitors)) {
    const isUs = at(c, 'team', 'id') === TEAM;
    const score = s.state === 'pre' ? null : num(c.score);
    const lines = arr(c.linescores).map((l) => l.displayValue ?? (l.value != null ? String(l.value) : null)).filter((x) => x != null);
    if (isUs) { s.wsuLines = lines; s.wsuIsHome = c.homeAway === 'home'; s.wsuAbbr = at(c, 'team', 'abbreviation') || 'WICH'; s.wsuScore = score; }
    else { s.oppLines = lines; s.oppAbbr = at(c, 'team', 'abbreviation') || ''; s.oppScore = score; }
  }
  s.plays = arr(v.plays).filter((p) => p.id).map((p) => ({
    id: p.id, text: p.text || p.shortDescription || '', period: at(p, 'period', 'displayValue') || '',
    clock: at(p, 'clock', 'displayValue') || '', home: p.homeScore ?? 0, away: p.awayScore ?? 0,
    scoring: !!p.scoringPlay, teamId: at(p, 'team', 'id') || null,
  }));
  const wp = arr(v.winprobability);
  if (wp.length && wp[wp.length - 1].homeWinPercentage != null) {
    const h = wp[wp.length - 1].homeWinPercentage;
    s.wsuWinProb = s.wsuIsHome ? h : 1 - h;
  }
  for (const t of arr(at(v, 'boxscore', 'players'))) {
    const st = at(t, 'statistics', 0) || {};
    const names = arr(st.names);
    const lines = arr(st.athletes).filter((a) => at(a, 'athlete', 'id')).map((a) => {
      const vals = arr(a.stats), d = {};
      names.forEach((n, i) => { if (i < vals.length) d[n] = vals[i]; });
      return { name: at(a, 'athlete', 'shortName') || at(a, 'athlete', 'displayName') || '', starter: !!a.starter, stats: d };
    });
    s.boxes.push({ id: at(t, 'team', 'id'), name: at(t, 'team', 'shortDisplayName') || at(t, 'team', 'displayName') || '', lines });
  }
  s.boxes.sort((a, b) => (a.id === TEAM ? -1 : b.id === TEAM ? 1 : 0));
  let us = {}, them = {};
  for (const t of arr(at(v, 'boxscore', 'teams'))) {
    const d = {};
    for (const st of arr(t.statistics)) if (st.name && st.displayValue != null) d[st.name] = st.displayValue;
    if (at(t, 'team', 'id') === TEAM) us = d; else them = d;
  }
  const show = (d, key, pct) => {
    if (d[key] == null) return null;
    if (key === 'leadPercentage') return d[key] + '%';
    if (pct && d[pct] != null) return `${d[key]} (${d[pct]}%)`;
    return d[key];
  };
  s.teamStats = TEAM_STATS.map(([key, label, pct]) => {
    const w = show(us, key, pct), o = show(them, key, pct);
    return w == null && o == null ? null : { label, wsu: w ?? '–', opp: o ?? '–' };
  }).filter(Boolean);
  return s;
}

// ---------- fan tournament model ----------
const HOME_COURT = 3, GAME_SD = 11;
function normalCDF(x) {
  // Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
const winProb = (us, them, site) => normalCDF((us - them + HOME_COURT * site) / GAME_SD);
const atLargeProb = (w, l, rank) => 1 / (1 + Math.exp(-((w - 23.5) * 0.9 - (rank - 50) / 15 - Math.max(0, l - 9) * 0.6)));

function runModel({ wsuBPI, bpiRank, wins, losses, confWins, confLosses, remaining, field, rivals, sims = 20000 }) {
  if (!field.length) field = [0];
  const top = [...field].sort((a, b) => b - a).slice(0, Math.max(1, Math.floor(field.length / 2)));
  const rank = bpiRank ?? 75;
  const probs = remaining.map((g) => winProb(wsuBPI, g.oppBPI, g.site));
  const expected = wins + probs.reduce((a, b) => a + b, 0);
  let auto = 0, atLarge = 0, wSum = 0, lSum = 0, cwSum = 0, clSum = 0;
  for (let i = 0; i < sims; i++) {
    let w = wins, l = losses, cw = confWins, cl = confLosses;
    remaining.forEach((g, j) => {
      if (Math.random() < probs[j]) { w++; if (g.conference) cw++; } else { l++; if (g.conference) cl++; }
    });
    wSum += w; lSum += l; cwSum += cw; clSum += cl;
    const ahead = rivals.filter((r) => r + (Math.random() * 4 - 2) > cw).length;
    const seed = ahead + 1;
    const rounds = seed <= 4 ? 3 : seed <= 8 ? 4 : 5;
    let champ = true;
    for (let r = 0; r < rounds; r++) {
      const pool = r >= rounds - 2 ? top : field;
      const opp = pool[Math.floor(Math.random() * pool.length)];
      if (Math.random() < winProb(wsuBPI, opp, 0)) w++; else { l++; champ = false; break; }
    }
    if (champ) auto++;
    else atLarge += atLargeProb(w, l, Math.max(1, rank - 3 * (w - expected)));
  }
  return { total: (auto + atLarge) / sims, autoBid: auto / sims, atLarge: atLarge / sims,
    projW: wSum / sims, projL: lSum / sims, projCW: cwSum / sims, projCL: clSum / sims, sims };
}

// ---------- derived ----------
const liveGame = () => S.games.find((g) => g.isLive);
const nextGame = () => S.games.filter((g) => g.state === 'pre').sort((a, b) => a.date - b.date)[0];
const lastFinal = () => S.games.filter((g) => g.isFinal).sort((a, b) => b.date - a.date)[0];
const isConf = (g) => S.confIds.has(g.opponentId);
function record(filter = () => true) {
  const f = S.games.filter((g) => g.isFinal && filter(g));
  const w = f.filter((g) => g.won).length;
  return { w, l: f.length - w };
}
function streak() {
  const f = S.games.filter((g) => g.isFinal).sort((a, b) => b.date - a.date);
  if (!f.length) return '';
  let n = 0; while (n < f.length && f[n].won === f[0].won) n++;
  return (f[0].won ? 'W' : 'L') + n;
}
function gameWinProb(g) {
  const us = S.bpiByTeam[TEAM];
  if (us == null) return null;
  return winProb(us, S.bpiByTeam[g.opponentId] ?? -8, g.isNeutral ? 0 : g.isHome ? 1 : -1);
}

// ---------- loading ----------
async function loadAll() {
  if (S.loading) return;
  S.loading = true; S.error = null;
  try {
    const [sched, roster, rankings, standings, news, bracket] = await Promise.all([
      tryGet(`${SITE}/teams/${TEAM}/schedule`), tryGet(`${SITE}/teams/${TEAM}/roster`), tryGet(`${SITE}/rankings`),
      tryGet(STANDINGS), tryGet(`${SITE}/news?team=${TEAM}&limit=40`), tryGet(BRACKETOLOGY),
    ]);
    if (!sched) { S.error = "Couldn't reach ESPN. Check your connection and try again."; return; }
    S.season = at(sched, 'season', 'year') || S.season;
    S.games = arr(sched.events).map(parseGame).filter(Boolean).sort((a, b) => a.date - b.date);
    if (roster) { S.roster = parseRoster(roster); const c = at(roster, 'coach', 0); S.coach = c && c.firstName ? `${c.firstName} ${c.lastName}` : null; }
    if (rankings) S.polls = parsePolls(rankings);
    if (news) S.news = parseNews(news);
    S.bracket = parseBracket(bracket);
    const entries = arr(at(standings, 'standings', 'entries'));
    S.confIds = new Set(entries.map((e) => at(e, 'team', 'id')).filter(Boolean));
    const ids = [...new Set([...S.confIds, ...S.games.map((g) => g.opponentId), TEAM])].filter(Boolean);
    const bpis = await Promise.all(ids.map((id) => tryGet(`${CORE}/seasons/${S.season}/powerindex/${id}`)));
    const bpi = {}; ids.forEach((id, i) => { if (bpis[i]) bpi[id] = bpis[i]; });
    S.bpiByTeam = {};
    for (const [id, v] of Object.entries(bpi)) { const x = statValue(statsMap(v).bpi); if (x != null) S.bpiByTeam[id] = x; }
    if (bpi[TEAM]) { const m = statsMap(bpi[TEAM]); S.bpiRank = at(m, 'bpirank', 'displayValue') || ''; S.sorRank = at(m, 'sorrank', 'displayValue') || ''; }
    S.ratings = entries.map((e) => parseRating(e, bpi[at(e, 'team', 'id')])).sort((a, b) => (b.bpi ?? -99) - (a.bpi ?? -99));
    S.odds = computeOdds();
    // Lines come out a day or two before tip-off, so check the scoreboards for the next week of games.
    const soon = S.games.filter((g) => !g.isFinal && g.date - Date.now() < 8 * 864e5);
    const urls = [...new Set(soon.map((g) => scoreboardURL(g.date)))];
    const boards = await Promise.all(urls.map(tryGet));
    const ours = new Set(S.games.map((g) => g.id));
    S.lines = {};
    for (const b of boards) for (const ev of arr(b && b.events)) {
      const l = ours.has(ev.id) && oddsFrom(at(ev, 'competitions', 0, 'odds', 0));
      if (l) S.lines[ev.id] = l;
    }
    const g = liveGame() || nextGame();
    const gi = g ? urls.indexOf(scoreboardURL(g.date)) : -1;
    S.preview = g ? parsePreview(gi >= 0 ? boards[gi] : await tryGet(scoreboardURL(g.date)), g.id) : null;
    S.loaded = true; S.lastLoad = Date.now();
  } finally {
    S.loading = false;
  }
}

function computeOdds() {
  const us = S.bpiByTeam[TEAM];
  if (us == null) return null;
  const others = S.ratings.filter((r) => r.id !== TEAM);
  const rec = record(), conf = record(isConf);
  return runModel({
    wsuBPI: us, bpiRank: parseInt(S.bpiRank, 10) || null, wins: rec.w, losses: rec.l, confWins: conf.w, confLosses: conf.l,
    remaining: S.games.filter((g) => !g.isFinal).map((g) => ({ oppBPI: S.bpiByTeam[g.opponentId] ?? -8, site: g.isNeutral ? 0 : g.isHome ? 1 : -1, conference: isConf(g) })),
    field: others.map((r) => r.bpi).filter((x) => x != null), rivals: others.map((r) => r.projConfW).filter((x) => x != null),
  });
}

// ---------- routing & chrome ----------
let gameTimer = null, liveTimer = null;
const ui = { gameTab: 0, scoringOnly: false, scrolledSchedule: false };

function route() {
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [name, id] = h.split('/');
  return { name, id };
}

function setTitle(t) { $('title').textContent = t; document.title = t === 'Home' ? 'Shocker Basketball Fans' : `${t} · Shocker Basketball Fans`; }

function renderChrome(r) {
  const live = liveGame();
  $('navList').innerHTML = SECTIONS.map((s) =>
    `<li><a href="#${s.id}" class="${r.name === s.id ? 'active' : ''}"><span class="ico" aria-hidden="true">${s.icon}</span>${esc(s.title)}${s.id === 'live' && live ? '<span class="live-dot">LIVE</span>' : ''}</a></li>`).join('');
  const rec = record();
  $('drawerRecord').textContent = rec.w + rec.l ? `${rec.w}-${rec.l} · ${streak()}` : '';
  const sub = r.name === 'game' || r.name === 'player';
  $('menuBtn').hidden = sub; $('backBtn').hidden = !sub;
}

function openMenu(open) {
  $('drawer').classList.toggle('open', open);
  $('scrim').hidden = !open;
  $('menuBtn').setAttribute('aria-expanded', String(open));
}

function render() {
  clearInterval(gameTimer); clearInterval(liveTimer); gameTimer = liveTimer = null;
  const r = route();
  renderChrome(r);
  openMenu(false);
  const view = $('view');
  if (!S.loaded) {
    setTitle('Shocker Basketball Fans');
    view.innerHTML = S.error
      ? `<div class="card error">${esc(S.error)}<button class="refresh" id="retry">Try again</button></div>`
      : `<div class="loading"><div class="spinner"></div>Loading from ESPN…</div>`;
    const b = $('retry'); if (b) b.onclick = () => boot();
    return;
  }
  const views = { home: viewHome, ratings: viewRatings, schedule: viewSchedule, live: viewLive, tournament: viewTournament,
    roster: viewRoster, injuries: viewInjuries, recruiting: viewRecruiting, game: viewGame, player: viewPlayer };
  (views[r.name] || viewHome)(view, r.id);
}

// ---------- views ----------
function viewHome(el) {
  setTitle('Home');
  const rec = record(), conf = record(isConf), live = liveGame(), next = nextGame(), last = lastFinal();
  const me = S.ratings.findIndex((r) => r.id === TEAM);
  let h = `<div class="card hero"><div class="team">WICHITA STATE</div><div class="stats3">
    <div><div class="v num">${rec.w}-${rec.l}</div><div class="l">Overall</div></div>
    <div><div class="v num">${conf.w}-${conf.l}</div><div class="l">American</div></div>
    <div><div class="v">${esc(streak() || '–')}</div><div class="l">Streak</div></div></div></div>`;
  if (live) {
    h += `<a class="card" href="#live" style="display:block;text-decoration:none;color:inherit"><h2><span class="badge live-badge">LIVE</span> Game in progress</h2>
      <div class="row"><div class="l bold">${esc(live.siteWord)} ${esc(live.opponent)}</div><div class="r pct num">${live.wsuScore ?? 0}-${live.oppScore ?? 0}</div></div>
      <div class="dim small">${esc(live.statusText)} · Tap for play-by-play</div></a>`;
  } else if (next) {
    const p = gameWinProb(next), pv = S.preview;
    h += `<div class="card"><h2>Next game</h2><div class="row"><div>
      <div class="bold" style="font-size:22px">${esc(next.siteWord)} ${esc(next.opponent)}</div>
      <div class="dim">${esc(dayTime(next.date))}</div>
      <div class="dim small">${esc([next.tv, next.venue].filter(Boolean).join(' · '))}</div></div>
      ${p != null ? `<div class="r"><div class="pct">${percent(p)}</div><div class="dim tiny">win chance</div></div>` : ''}</div>`;
    if (pv) {
      const extra = [pv.oppRecord && `${esc(next.opponent)}: ${esc(pv.oppRecord)}`, pv.line && `Line: ${esc(pv.line)}`, pv.overUnder != null && `O/U ${pv.overUnder}`].filter(Boolean);
      if (extra.length) h += `<div class="dim small" style="margin-top:6px">${extra.join(' · ')}</div>`;
      if (pv.wsuLeaders.length) h += `<div style="border-top:1px solid var(--line);margin-top:10px;padding-top:6px">` +
        pv.wsuLeaders.slice(0, 3).map((l) => `<div class="row"><span class="gold bold small" style="width:44px">${esc(l.cat)}</span><span class="grow">${esc(l.name)}</span><span class="num">${esc(l.value)}</span></div>`).join('') + `</div>`;
    }
    h += `</div>`;
  }
  h += `<div class="card"><h2>Current ranking</h2>`;
  for (const p of S.polls) {
    const val = p.rank ? `<b>No. ${p.rank}</b>${p.previous ? ` <span class="dim small">(last week ${p.previous})</span>` : ''}`
      : p.points > 0 ? `<span class="dim">Receiving votes · ${p.points} ${p.points === 1 ? 'pt' : 'pts'}</span>` : '<span class="dim">Not ranked</span>';
    h += `<div class="row"><span class="l">${esc(p.name)}</span><span class="r">${val}</span></div>`;
  }
  if (S.bpiRank) h += `<div class="row"><span class="l">ESPN BPI</span><span class="r bold">${esc(S.bpiRank)}</span></div>`;
  if (S.sorRank) h += `<div class="row"><span class="l">Strength of record</span><span class="r bold">${esc(S.sorRank)}</span></div>`;
  if (me >= 0) h += `<div class="row"><span class="l">American power rank</span><span class="r bold">${me + 1} of ${S.ratings.length}</span></div>`;
  h += `</div>`;
  if (S.odds) {
    const b = S.bracket;
    h += `<a class="card" href="#tournament" style="display:block;text-decoration:none;color:inherit"><h2>NCAA Tournament</h2><div class="row">
      <div><div class="big">${percent(S.odds.total)}</div><div class="dim">chance to make the field</div></div>
      ${b ? `<div class="r"><div class="dim small">Bracketology</div><div class="bold" style="font-size:20px">${esc(b.headline)}</div><div class="dim small">${esc(b.region || '')}</div>${b.updated ? `<div class="dim tiny">Updated ${esc(shortDate(b.updated))}</div>` : ''}</div>` : ''}</div>
      <div class="gold small" style="margin-top:8px">Fan-model estimate plus ESPN Bracketology ›</div></a>`;
  }
  if (last) {
    h += `<a class="card" href="#game/${esc(last.id)}" style="display:block;text-decoration:none;color:inherit"><h2>Last game</h2>
      <div class="row"><span class="bold">${esc(last.siteWord)} ${esc(last.opponent)}</span><span class="res ${last.won ? 'green' : 'red'}">${esc(last.result)}</span></div>
      <div class="dim small">${esc(shortDate(last.date))} · Box score and play-by-play ›</div></a>`;
  }
  h += `<p class="dim tiny" style="text-align:center">Updated ${esc(timeOf(new Date(S.lastLoad)))}<button class="refresh" id="reload">Refresh</button></p>`;
  el.innerHTML = h;
  $('reload').onclick = async () => { $('reload').textContent = 'Refreshing…'; await loadAll(); render(); };
}

function viewRatings(el) {
  setTitle('American Power Ratings');
  const fmt = (x) => (x == null ? '–' : (x > 0 ? '+' : '') + x.toFixed(1));
  let h = `<div class="section-title" style="display:flex;justify-content:space-between"><span>Team</span><span>BPI</span></div><div class="list">`;
  S.ratings.forEach((t, i) => {
    const proj = t.projConfW != null ? `Proj. ${Math.round(t.projConfW)}-${Math.round(t.projConfL)} · Title ${esc(t.chanceConf || '–')}` : '';
    h += `<div class="item ${t.id === TEAM ? 'me' : ''}"><div class="rk num">${i + 1}</div><div class="grow">
      <div class="bold">${esc(t.name)}</div>
      <div class="dim small">${esc(t.confRecord || '0-0')} conf · ${esc(t.overall)} overall${t.streak ? ' · ' + esc(t.streak) : ''}</div>
      <div class="dim small">${proj}</div></div>
      <div><div class="bpi num ${t.id === TEAM ? 'gold' : ''}">${fmt(t.bpi)}</div><div class="dim tiny num" style="text-align:right">O ${t.off?.toFixed(1) ?? '–'} · D ${t.def?.toFixed(1) ?? '–'}</div></div></div>`;
  });
  h += `</div><p class="dim small">BPI is ESPN's power rating: how many points better than an average team, on a neutral floor. O and D split it into offense and defense. Projections and title chances are ESPN's.</p>`;
  el.innerHTML = h;
}

function scheduleRow(g) {
  const p = g.state === 'pre' ? gameWinProb(g) : null;
  const sub = g.state === 'pre'
    ? [g.isNeutral ? g.venue : null, timeOf(g.date), g.tv].filter(Boolean).join(' · ')
    : [g.isNeutral ? g.venue : null, g.tv].filter(Boolean).join(' · ');
  const line = !g.isFinal && S.lines[g.id];
  const right = g.isLive ? `<span class="badge live-badge">LIVE</span> <span class="res num">${g.wsuScore ?? 0}-${g.oppScore ?? 0}</span>`
    : g.result ? `<span class="res ${g.won ? 'green' : 'red'}">${esc(g.result)}</span>`
    : p != null ? `<span class="gold num" style="font-size:18px">${percent(p)}</span>` : '';
  return `<a class="item" id="g-${esc(g.id)}" href="#game/${esc(g.id)}">
    <div class="date"><div class="m">${esc(g.date.toLocaleDateString('en-US', { month: 'short' }))}</div><div class="d num">${g.date.getDate()}</div></div>
    <div class="grow"><div><span class="dim">${esc(g.siteWord)}</span> <span class="bold">${esc(g.opponent)}</span>${isConf(g) ? '<span class="badge">AAC</span>' : ''}</div>
    <div class="dim small">${esc(sub)}</div>${line ? `<div class="small line">${esc(lineText(line))}</div>` : ''}</div>${right}<span class="chev">›</span></a>`;
}

function viewSchedule(el) {
  setTitle('Schedule');
  const months = [];
  for (const g of S.games) {
    const key = g.date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (!months.length || months[months.length - 1].key !== key) months.push({ key, games: [] });
    months[months.length - 1].games.push(g);
  }
  el.innerHTML = months.map((m) => `<div class="section-title">${esc(m.key)}</div><div class="list">${m.games.map(scheduleRow).join('')}</div>`).join('')
    + `<p class="dim small">Win chances are this app's estimate from ESPN's BPI ratings, with about 3 points for home court. Betting lines come from ESPN and show up a day or two before each game.</p>`;
  const target = liveGame() || nextGame();
  if (target && !ui.scrolledSchedule) {
    ui.scrolledSchedule = true;
    const row = document.getElementById('g-' + target.id);
    if (row) row.scrollIntoView({ block: 'center' });
  }
}

function viewLive(el) {
  setTitle('Live Game');
  const live = liveGame();
  if (live) return viewGame(el, live.id, { title: 'Live Game' });
  const next = nextGame(), last = lastFinal();
  const banner = `<div class="banner"><div class="h">No Shockers game in progress</div>
    ${next ? `<div class="small">Next: ${esc(next.siteWord)} ${esc(next.opponent)}, ${esc(dayTime(next.date))}</div>` : ''}
    ${last ? '<div class="dim tiny">Showing the last game below</div>' : ''}</div>`;
  if (last) viewGame(el, last.id, { title: 'Live Game', banner });
  else el.innerHTML = banner;
  // Check every minute whether a game has started.
  liveTimer = setInterval(async () => {
    const s = await tryGet(`${SITE}/teams/${TEAM}/schedule`);
    if (!s) return;
    S.games = arr(s.events).map(parseGame).filter(Boolean).sort((a, b) => a.date - b.date);
    if (liveGame() && route().name === 'live') render();
  }, 60000);
}

function viewGame(el, id, opts = {}) {
  const g = S.games.find((x) => x.id === id);
  setTitle(opts.title || (g ? `${g.siteWord} ${g.opponent}` : 'Game'));
  el.innerHTML = (opts.banner || '') + `<div class="loading"><div class="spinner"></div>Loading game…</div>`;
  let summary = null;
  const draw = () => {
    if (!summary) { el.innerHTML = (opts.banner || '') + `<div class="card error">Couldn't load this game. <button class="refresh" id="gretry">Try again</button></div>`; $('gretry').onclick = load; return; }
    const s = summary;
    let h = opts.banner || '';
    h += `<div class="card scoreboard">
      <div style="min-width:80px"><div class="abbr gold">${esc(s.wsuAbbr)}</div><div class="sc num">${s.wsuScore ?? '–'}</div></div>
      <div class="mid">${s.state === 'in' ? '<div class="red bold tiny">LIVE</div>' : ''}${esc(s.status)}${s.state === 'in' ? '<div class="dim tiny">Updates every 15 seconds</div>' : ''}</div>
      <div style="min-width:80px"><div class="abbr">${esc(s.oppAbbr)}</div><div class="sc num">${s.oppScore ?? '–'}</div></div></div>`;
    if (s.state === 'in' && s.wsuWinProb != null) {
      h += `<div class="card"><h2>Win probability</h2><div class="wp"><div style="width:${(s.wsuWinProb * 100).toFixed(1)}%"></div></div>
        <div class="row small"><b>WICH ${percent(s.wsuWinProb)}</b><span class="dim">${esc(s.oppAbbr)} ${percent(1 - s.wsuWinProb)}</span></div></div>`;
    }
    if (s.line) {
      const r = lineResult(s);
      h += `<div class="card"><h2>${s.state === 'post' ? 'Closing line' : 'Betting line'}</h2>
        ${s.line.details ? `<div class="row"><span class="l">Spread</span><b class="num">${esc(s.line.details)}</b></div>` : ''}
        ${s.line.overUnder != null ? `<div class="row"><span class="l">Over/under</span><b class="num">${s.line.overUnder}</b></div>` : ''}
        ${r && r.ats ? `<div class="row"><span class="l">Shockers vs spread</span><b class="${r.ats === 'Covered' ? 'green' : r.ats === 'Push' ? '' : 'red'}">${esc(r.ats)}</b></div>` : ''}
        ${r && r.ou ? `<div class="row"><span class="l">Total</span><b class="num">${esc(r.ou)}</b></div>` : ''}
        <div class="dim tiny">${esc(s.line.provider || 'Sportsbook')} via ESPN</div></div>`;
    }
    h += `<div class="seg" role="tablist">${['Play-by-Play', 'Box Score', 'Team Box'].map((t, i) =>
      `<button role="tab" aria-selected="${ui.gameTab === i}" class="${ui.gameTab === i ? 'on' : ''}" data-tab="${i}">${t}</button>`).join('')}</div>`;
    if (ui.gameTab === 0) {
      const plays = s.plays.slice().reverse().filter((p) => !ui.scoringOnly || p.scoring);
      h += `<div class="list"><label class="toggle">Scoring plays only<input type="checkbox" id="scoring" ${ui.scoringOnly ? 'checked' : ''}></label>`;
      if (!plays.length) h += `<div class="pad dim">${s.state === 'pre' ? 'Play-by-play starts at tip-off.' : 'No plays yet.'}</div>`;
      h += plays.map((p) => {
        const bar = !p.teamId ? 'none' : p.teamId === TEAM ? 'us' : '';
        const score = s.wsuIsHome ? `${p.home}-${p.away}` : `${p.away}-${p.home}`;
        return `<div class="play ${p.scoring ? 'scoring' : ''}"><div class="bar ${bar}"></div><div class="grow"><div class="txt">${esc(p.text)}</div>
          <div class="dim small">${esc(p.period)} · ${esc(p.clock)}</div></div>${p.scoring ? `<div class="bold num">${score}</div>` : ''}</div>`;
      }).join('') + `</div>`;
    } else if (ui.gameTab === 1) {
      if (!s.boxes.length) h += `<p class="dim">Box score not available yet.</p>`;
      const cols = ['MIN', 'PTS', 'REB', 'AST', 'FG', '3PT'];
      for (const b of s.boxes) {
        h += `<div class="section-title">${esc(b.name)}</div><div class="card tbl-wrap"><table><thead><tr><th>Player</th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>` +
          b.lines.map((l) => `<tr><td class="${l.starter ? 'starter' : ''}">${esc(l.name)}</td>${cols.map((c) => `<td>${esc(l.stats[c] ?? '–')}</td>`).join('')}</tr>`).join('') +
          `</tbody></table></div>`;
      }
    } else {
      const n = Math.max(s.wsuLines.length, s.oppLines.length);
      if (n) {
        const per = Array.from({ length: n }, (_, i) => (i === 0 ? '1st' : i === 1 ? '2nd' : i === 2 ? 'OT' : `${i - 1}OT`));
        const row = (abbr, lines, tot, me) => `<tr><td class="bold ${me ? 'gold' : ''}">${esc(abbr)}</td>${per.map((_, i) => `<td>${esc(lines[i] ?? '–')}</td>`).join('')}<td class="bold">${tot ?? '–'}</td></tr>`;
        h += `<div class="section-title">Score by half</div><div class="card tbl-wrap"><table style="width:auto"><thead><tr><th></th>${per.map((p) => `<th>${p}</th>`).join('')}<th>T</th></tr></thead><tbody>
          ${row(s.wsuAbbr, s.wsuLines, s.wsuScore, true)}${row(s.oppAbbr, s.oppLines, s.oppScore, false)}</tbody></table></div>`;
      }
      h += `<div class="section-title">Team stats</div><div class="card">`;
      if (!s.teamStats.length) h += `<span class="dim">${s.state === 'pre' ? 'Team stats start at tip-off.' : 'Team stats not available yet.'}</span>`;
      else h += `<div class="ts" style="padding-top:0"><span class="gold bold small">${esc(s.wsuAbbr)}</span><span></span><span class="r bold small">${esc(s.oppAbbr)}</span></div>` +
        s.teamStats.map((t) => `<div class="ts num"><span>${esc(t.wsu)}</span><span class="c">${esc(t.label)}</span><span class="r">${esc(t.opp)}</span></div>`).join('');
      h += `</div>`;
    }
    el.innerHTML = h;
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { ui.gameTab = +b.dataset.tab; draw(); }; });
    const cb = $('scoring'); if (cb) cb.onchange = () => { ui.scoringOnly = cb.checked; draw(); };
  };
  const load = async () => {
    const v = await tryGet(`${SITE}/summary?event=${encodeURIComponent(id)}`);
    if (v) summary = parseSummary(v);
    if (route().name === 'game' || route().name === 'live') draw();
    clearInterval(gameTimer);
    if (summary && summary.state !== 'post') gameTimer = setInterval(load, summary.state === 'in' ? 15000 : 60000);
  };
  load();
}

function viewTournament(el) {
  setTitle('Tournament Outlook');
  const o = S.odds, b = S.bracket;
  let h = '';
  if (o) h += `<div class="card"><h2>Fan model</h2><div class="big" style="font-size:64px">${percent(o.total)}</div>
    <div class="dim" style="margin:6px 0 10px">chance to make the NCAA Tournament</div>
    <div class="row"><span class="dim">Win the American tournament (auto bid)</span><b>${percent(o.autoBid)}</b></div>
    <div class="row"><span class="dim">At-large bid</span><b>${percent(o.atLarge)}</b></div>
    <div class="row"><span class="dim">Projected regular season</span><b class="num">${Math.round(o.projW)}-${Math.round(o.projL)}</b></div>
    <div class="row"><span class="dim">Projected American record</span><b class="num">${Math.round(o.projCW)}-${Math.round(o.projCL)}</b></div>
    <div class="dim tiny">${o.sims.toLocaleString()} simulated seasons</div></div>`;
  if (b) {
    h += `<div class="card"><h2>ESPN Bracketology</h2><div style="font-size:28px;font-weight:800">${esc(b.headline)}
      ${b.seed != null ? `<span class="dim" style="font-size:16px;font-weight:400">${b.isAutoBid ? 'auto bid' : 'at-large'}</span>` : ''}</div>
      ${b.updated ? `<div class="small line" style="margin-bottom:6px">${esc(updatedText(b.updated))}</div>` : ''}`;
    if (b.region) h += `<div class="row"><span class="dim">Region</span><b>${esc([b.region, b.pod].filter(Boolean).join(' · first weekend in '))}</b></div>`;
    if (b.opponent && b.oppSeed != null) h += `<div class="row"><span class="dim">First-round opponent</span><b>No. ${esc(b.oppSeed)} ${esc(b.opponent)}</b></div>`;
    if (b.playIn) h += `<div class="row"><span class="dim">Opening round</span><b class="r">vs ${esc(b.playIn)}${b.playInCity ? ' in ' + esc(b.playInCity) : ''}${b.playInDate ? ', ' + esc(b.playInDate) : ''}</b></div>`;
    if (b.bestPlayer) h += `<div class="row"><span class="dim">ESPN's top Shocker</span><b class="r">${esc(b.bestPlayer)}</b></div>`;
    if (b.history.length) h += `<div class="dim small bold" style="margin-top:8px">Seed history</div><div class="chips">` +
      b.history.map((x) => `<div class="chip"><div class="s ${x.seed != null ? 'gold' : 'dim'}">${esc(x.label)}</div><div class="dim tiny">${esc(shortDate(x.date))}</div></div>`).join('') + `</div>`;
    h += `<div class="dim tiny">${b.fieldSize}-team projected field · Joe Lunardi's projection, usually updated weekly</div></div>`;
  }
  h += `<div class="card method"><h2>How the fan model works</h2><ol>
    <li>Each remaining game gets a win chance from the gap between the teams' ESPN BPI ratings, plus about 3 points for home court.</li>
    <li>The season is played out 20,000 times. Conference wins decide a seed in the American tournament, and the Shockers need 3 to 5 straight neutral-site wins to take the auto bid.</li>
    <li>If they don't win the conference tournament, the at-large chance comes from final wins and BPI rank, tuned for a 76-team field.</li></ol>
    This is a rough fan estimate, not an official projection. Bracketology is a separate, human projection from ESPN.</div>`;
  el.innerHTML = h;
}

function injuryBadge(p) { return p.injuryStatus ? `<span class="inj">${esc(p.injuryStatus.toUpperCase())}</span>` : ''; }

function viewRoster(el) {
  setTitle('Roster');
  let h = S.coach ? `<div class="card">Head coach: <b>${esc(S.coach)}</b></div>` : '';
  h += `<div class="section-title">${S.roster.length} players</div><div class="list">` + S.roster.map((p) => `
    <a class="item" href="#player/${esc(p.id)}"><div class="head" style="background-image:url('${esc(p.headshot)}')"></div>
    <div class="grow"><div><span class="jersey">#${esc(p.jersey)}</span> <b>${esc(p.name)}</b></div>
    <div class="dim small">${esc([p.position, p.height, p.weight, p.classYear].filter(Boolean).join(' · '))}</div></div>
    ${injuryBadge(p)}<span class="chev">›</span></a>`).join('') + `</div>`;
  el.innerHTML = h;
}

function viewPlayer(el, id) {
  const p = S.roster.find((x) => x.id === id);
  if (!p) { setTitle('Player'); el.innerHTML = `<p class="dim">Player not found.</p>`; return; }
  setTitle(p.name);
  el.innerHTML = `<div class="card" style="display:flex;gap:16px;align-items:center"><div class="head lg" style="background-image:url('${esc(p.headshot)}')"></div>
    <div><div class="jersey" style="font-size:22px">#${esc(p.jersey)}</div><div class="bold" style="font-size:20px">${esc(p.name)}</div><div class="dim">${esc(p.position)}</div></div></div>
    <div class="card"><h2>Bio</h2>
    ${[['Height', p.height], ['Weight', p.weight], ['Class', p.classYear], ['Hometown', p.hometown]].map(([k, v]) => `<div class="row"><span>${k}</span><span class="dim">${esc(v || '–')}</span></div>`).join('')}</div>
    <div class="card"><h2>Injury status</h2>${p.injuryStatus ? `${injuryBadge(p)} ${esc(p.injuryDetail || '')}<div class="dim tiny">From ESPN</div>` : '<span class="dim">Nothing listed by ESPN</span>'}</div>`;
}

function viewInjuries(el) {
  setTitle('Injury Report');
  const hurt = S.roster.filter((p) => p.injuryStatus);
  el.innerHTML = `<div class="section-title">ESPN report</div><div class="list">` +
    (hurt.length ? hurt.map((p) => `<div class="item"><div class="grow"><b>#${esc(p.jersey)} ${esc(p.name)}</b>${p.injuryDetail ? `<div class="dim small">${esc(p.injuryDetail)}</div>` : ''}</div>${injuryBadge(p)}</div>`).join('')
      : `<div class="item ok">✓ No injuries listed by ESPN</div>`) + `</div><p class="dim small">From ESPN's team roster.</p>`;
}

function viewRecruiting(el) {
  setTitle('Recruiting Notes');
  const keys = ['commit', 'recruit', 'signs', 'signing', 'transfer', 'portal', 'offer', 'visit', 'pledge'];
  const items = S.news.filter((n) => { const t = (n.headline + ' ' + n.summary).toLowerCase(); return keys.some((k) => t.includes(k)); });
  el.innerHTML = `<div class="section-title">Recruiting headlines (ESPN)</div><div class="list">` +
    (items.length ? items.map((n) => {
      const inner = `<div class="grow"><div class="gold bold">${esc(n.headline)}</div>${n.published ? `<div class="dim tiny">${esc(n.published.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}</div>` : ''}</div>`;
      return n.url ? `<a class="item" href="${esc(n.url)}" target="_blank" rel="noopener">${inner}<span class="chev">›</span></a>` : `<div class="item">${inner}</div>`;
    }).join('') : `<div class="item dim">No recruiting stories in ESPN's latest Wichita State news.</div>`) +
    `</div><p class="dim small">Stories about commitments, signings and the transfer portal, picked from ESPN's Wichita State news. Tap one to read it on ESPN.</p>`;
}

// ---------- start ----------
async function boot() {
  S.error = null; render();
  await loadAll();
  render();
}

$('menuBtn').onclick = () => openMenu(!$('drawer').classList.contains('open'));
$('scrim').onclick = () => openMenu(false);
$('backBtn').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#schedule'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openMenu(false); });
window.addEventListener('hashchange', () => { if (route().name !== 'schedule') ui.scrolledSchedule = false; window.scrollTo(0, 0); render(); });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && S.loaded && Date.now() - S.lastLoad > 5 * 60 * 1000) {
    const name = route().name;
    await loadAll();
    if (name !== 'game' && name !== 'live') render();
  }
});
boot();
