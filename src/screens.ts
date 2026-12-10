import { localizedStyle as __l10nStyle } from "./l10n/font.js";
import { openLocalizedOptions as openMenu } from "./l10n/menu.js";
import { localizedDrawOptions as __l10nDrawOptions } from "./l10n/font.js";
// localization-runtime:attached
import { openLocalizedOptions as __l10nOptions } from "./l10n/menu.js";
// The two screens and the results card, built each frame with starhermit:ui
// in the browser build's layout: the title (key art, name, tagline, best
// score, player chip, Play / Settings / Invite / Sign in, the leaderboard)
// and the game (header with the stage and the Moves · Score pill, the task
// rail with its actions, the status line and the board), plus the results
// card over the board and a toast. Layout by window size replaces the CSS
// media queries: narrow (≤ 700 logical px) stacks the header and puts the
// board above the tasks with the tile names hidden; short landscape
// (≤ 500 px tall) compacts everything so the board, tasks and actions stay
// co-visible.
import { frame } from "starhermit:engine";
import * as draw from "starhermit:draw";
import * as ui from "starhermit:ui";
import { bindingLabel } from "starhermit:input";
import { player, requestSignIn } from "starhermit:platform";
import { cellRects, drawSparks, quality } from "./backdrop.js";
import * as game from "./game.js";
import { A, T } from "./i18n.js";
import { EMOJI, icon } from "./icons.js";
import { avatarCanvas, copyInvite, leaderboardRows } from "./online.js";
import { syncStatus } from "./save.js";
import { isMuted, toggleMute } from "./sfx.js";
import { applyVariants, tileClass } from "./style.js";

// -- Toast --------------------------------------------------------------------------
let shownToast: ui.Toast | null = null;
export function toast(text: string): void {
  // one at a time; the engine announces it; a press still reaches what is under it
  shownToast?.dismiss();
  shownToast = ui.toast!(text, { duration: 3.5, style: "hs-toast", dismissible: false });
}

// -- Helpers ------------------------------------------------------------------------
interface View { w: number; h: number; narrow: boolean; short: boolean; s: number }
function view(): View {
  const { width: w, height: h, scale: s } = ui.viewport!();
  return { w, h, s, narrow: w <= 700, short: h <= 500 && w > h };
}
function clamp(v: number, a: number, b: number): number { return Math.max(a, Math.min(b, v)); }

/** A translated template (T without vars) with its {placeholders} in bold, as the browser
 * build's <b> markup: "Moves **8** · Score **550**". */
function rich(label: string, template: string, vars: Record<string, string | number>, style: string[]): void {
  const parts = template.split(/(\{\w+\})/).filter((p) => p !== "");
  ui.row(label, () => {
    parts.forEach((p, i) => {
      const m = /^\{(\w+)\}$/.exec(p);
      if (m && m[1]! in vars) ui.id(`${label}-${i}`).label(String(vars[m[1]!]), { weight: "700" });
      else if (p.trim()) ui.id(`${label}-${i}`).label(p.trim()); // labels drop edge spaces: the row's spacing stands for them
    });
  }, { style, spacing: 4, align: "center" });
}

interface Btn { id: string; text: string; secondary?: boolean; small?: boolean; kbd?: string; selected?: boolean; disabled?: boolean; act: () => void }
/** Buttons in rows that wrap at `width` (CSS flex-wrap), each activating `act`. */
function buttons(label: string, list: Btn[], width: number, spacing: number, justify: ui.Align): void {
  const s = ui.preferences().scale;
  const widthOf = (b: Btn): number => {
    const style = ["hs-btn", b.secondary && "hs-btn.secondary", b.small && "hs-btn-small"].filter(Boolean) as string[];
    let w = ui.measureText(b.text, { kind: "button", style }).width / s;
    if (b.kbd) w += ui.measureText(b.kbd, { style: "hs-kbd" }).width / s + 6 + 12;
    return w + 2;
  };
  const rows: Btn[][] = [[]];
  let used = 0;
  for (const b of list) {
    const bw = widthOf(b);
    if (rows.at(-1)!.length && used + spacing + bw > width) { rows.push([]); used = 0; }
    used += (rows.at(-1)!.length ? spacing : 0) + bw;
    rows.at(-1)!.push(b);
  }
  ui.column(label, () => {
    rows.forEach((row, ri) => ui.row(`${label}-r${ri}`, () => {
      for (const b of row) {
        const style = ["hs-btn", b.secondary ? "hs-btn.secondary" : null, b.small ? "hs-btn-small" : null, b.secondary ? "v-btn-secondary" : "v-btn"];
        const kbd = b.kbd;
        const opts: ui.ButtonOptions = { ...(b.disabled !== undefined ? { disabled: b.disabled } : {}), ...(b.selected !== undefined ? { selected: b.selected } : {}) };
        if (kbd) {
          opts.content = () => ui.row(`${b.id}-face`, () => {
            ui.label(b.text);
            ui.style(__l10nStyle("hs-kbd")).label(kbd);
          }, { spacing: 6, align: "center" });
        }
        if (ui.style(...__l10nStyle(style)).id(b.id).button(b.text, opts)) b.act();
      }
    }, { spacing, justify, align: "center" }));
  }, { spacing, align: justify === "center" ? "center" : "start" });
}

function playerChip(): void {
  const me = player();
  if (!me) return;
  const labels: Record<string, string> = { loading: T("Loading…"), saving: T("Saving…"), synced: T("Synced"), error: T("Sync error"), offline: T("Offline") };
  const sync = syncStatus();
  ui.row("player", () => {
    const pic = avatarCanvas();
    if (pic) {
      ui.widget("", {
        role: "image", size: { width: 22, height: 22 },
        draw: (r) => { draw.image(pic, r.x, r.y, r.width, r.height); },
      });
    }
    ui.widget("", { role: "none", size: { width: 9, height: 9 }, style: ["hs-sync-dot", `hs-sync-${sync}`] });
    ui.id("player-name").label(me.displayName || T("Player"), { weight: "600", color: "#f5efe6" });
    ui.id("player-sync").label(labels[sync] ?? sync);
  }, { style: ["hs-player", "v-chip"], spacing: 8, align: "center" });
}

let signingIn = false;
function signIn(): void {
  if (signingIn) return;
  signingIn = true;
  requestSignIn().then(() => { signingIn = false; }, () => { signingIn = false; });
}

// -- The title screen -----------------------------------------------------------------
let titleHeight = 0;
let lastArtH = 0;
let titlePage: "home" | "jobs" | "shed" = "home";

function showTitlePage(page: typeof titlePage): void {
  titlePage = page;
  ui.setFocus(page === "home" ? "btn-start" : "btn-title");
}

function modePage(v: View): void {
  const width = Math.min(560, v.w - 32);
  const playStage = (stage: game.Stage): void => {
    titlePage = "home";
    game.startGame(stage);
  };
  const mode = (stage: game.Stage, name = T(stage.name)): Btn => ({ id: stage.id, text: name, secondary: true, act: () => playStage(stage) });
  ui.column("repair-menu", () => {
    ui.column("repair-menu-panel", () => {
      buttons("repair-menu-back", [{ id: "btn-title", text: T("Back"), secondary: true, act: () => showTitlePage("home") }], width, 8, "start");
      if (titlePage === "shed") {
        shed(width);
        return;
      }
      const day = game.utcDate();
      const daily = game.Content.dailyConfig(day);
      const rotating = [mode(daily, T("Today’s tide · {date}", { date: day })), mode(game.Content.SCORE_CHASE)];
      if (game.finishJourney()) rotating.push(mode(game.Content.weeklyConfig(day)));
      buttons("repair-menu-modes", rotating, width, 8, "start");
      ui.heading(T("Practice repairs"));
      buttons("repair-menu-practice", game.Content.PRACTICE.map((stage) => mode(stage)), width, 8, "start");
      ui.heading(T("Hard jobs"));
      buttons("repair-menu-hard", game.Content.CHALLENGES.map((stage) => mode(stage)), width, 8, "start");
    }, { width, style: ["hs-panel", "v-panel"], padding: 16, spacing: 12 });
  }, { width: v.w, padding: { top: 20, bottom: 20 }, align: "center" });
}

function shed(width: number): void {
  const bits = game.fittingBits();
  ui.heading(T("Pier shed"));
  ui.widget(T("Pier shed"), {
    role: "image", size: { width: Math.min(300, width - 32), height: 146 },
    draw: (rect) => {
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2, s = rect.height / 146;
      draw.rect(rect.x, rect.y, rect.width, rect.height, "#172638");
      draw.rect(x - 62 * s, y - 22 * s, 124 * s, 73 * s, bits & 2 ? "#357f7f" : "#805639");
      draw.line(x - 70 * s, y - 23 * s, x, y - 55 * s, "#d6a87d", 7 * s);
      draw.line(x, y - 55 * s, x + 70 * s, y - 23 * s, "#d6a87d", 7 * s);
      draw.rect(x - 15 * s, y + 4 * s, 30 * s, 47 * s, "#302329");
      if (bits & 1) {
        draw.circle(x - 38 * s, y + 5 * s, 12 * s, "#6d5238");
        draw.rect(x - 42 * s, y, 8 * s, 10 * s, "#ffdd7a");
      }
      if (bits & 4) {
        draw.circle(x + 38 * s, y + 18 * s, 12 * s, "#d8ae71");
        draw.circle(x + 38 * s, y + 18 * s, 6 * s, bits & 2 ? "#357f7f" : "#805639");
      }
      draw.line(x - 77 * s, y + 53 * s, x + 77 * s, y + 53 * s, "#d6a87d", 4 * s);
    },
  });
  const parts: [number, string, string][] = [[1, "Hang a lamp", "Lamp hung"], [2, "Paint the shed", "Shed painted"], [4, "Hang a rope coil", "Rope coil hung"]];
  buttons("shed-fittings", parts.map(([bit, action, installed]) => ({
    id: `fitting-${bit}`, text: T(bits & bit ? installed : action), disabled: !!(bits & bit), act: () => game.installFitting(bit),
  })), width - 32, 8, "start");
}

function titleScreen(v: View): void {
  if (titlePage !== "home") { modePage(v); return; }
  const best = game.bestScore();
  const compact = v.narrow || v.short;
  const padV = v.short ? 10 : v.narrow ? 24 : 48, padH = v.narrow || v.short ? 16 : 24;
  const width = Math.min(900, v.w);
  const inner = width - padH * 2;
  const artW = Math.min(inner, 760);
  // The key art gives way first, so Play stays above the fold on short
  // windows (the browser build did this below 500 px; here at any height).
  const natural = artW * 672 / 1200;
  const artH = clamp(v.h - (titleHeight - lastArtH), Math.min(natural, v.h * 0.3), natural);
  lastArtH = artH;
  const top = Math.max(0, (v.h - titleHeight) / 2);
  ui.column("title-page", () => {
    if (top > 1) ui.widget("", { role: "none", size: { width: 1, height: top } });
    const r = ui.style(__l10nStyle("hs-title-screen"), __l10nStyle("v-title-screen")).column("title", () => {
      ui.widget("", { role: "image", size: { width: Math.min(artW, artH * 1200 / 672 * 1.25), height: artH }, style: ["hs-key-art", "v-key-art", "hs-fade-in"] });
      // 56 px, clamp(38px, 12vw, 56px) on phones, and never wider than the page
      // (system fonts differ in width: measured, as labels do not wrap)
      let titleSize = v.short ? 32 : compact ? clamp(v.w * 0.12, 38, 56) : 56;
      const titleW = ui.measureText("Harbor Stories", { style: ["hs-title-name", { text: { size: titleSize } }] }).width / v.s;
      if (titleW > inner) titleSize = Math.max(20, titleSize * inner / titleW * 0.98);
      ui.style(__l10nStyle("hs-title-name"), __l10nStyle("v-title"), __l10nStyle({ text: { size: titleSize } })).label("Harbor Stories");
      ui.style(__l10nStyle("hs-tagline")).paragraph(T("Merge tool chains, repair the coast, and reveal stories around Brinemist Quay."), Math.min(inner, 42 * 18));
      if (best) rich("best", T("Best score {score}"), { score: best }, ["hs-best"]);
      playerChip();
      const list: Btn[] = [{ id: "btn-start", text: T(game.journeyIndex() && !game.finishJourney() ? "Continue repairs" : "Play"), act: game.continueJourney }];
      list.push({ id: "btn-jobs", text: T("Repair board"), secondary: true, act: () => showTitlePage("jobs") });
      if (game.journeyIndex()) list.push({ id: "btn-shed", text: T("Pier shed"), secondary: true, act: () => showTitlePage("shed") });
      list.push({ id: "btn-settings", text: T("Settings"), secondary: true, act: openMenu });
      if (player()) list.push({ id: "btn-invite", text: A("invite"), secondary: true, act: () => toast(copyInvite()) });
      else list.push({ id: "btn-signin", text: A("signIn"), secondary: true, act: signIn });
      buttons("title-actions", list, inner, 10, "center");
      leaderboard(Math.min(400, inner));
    }, { width, padding: { top: padV, bottom: padV, start: padH, end: padH }, spacing: v.short ? 6 : 14, align: "center" });
    titleHeight = r.height / v.s;
  }, { width: v.w, align: "center" });
}

function leaderboard(width: number): void {
  const rows = leaderboardRows();
  if (!rows || !rows.length) return;
  ui.column("lb", () => {
    ui.style(__l10nStyle("hs-lb-title")).heading(T("Harbor leaderboard"));
    rows.forEach((e, i) => {
      ui.style(__l10nStyle("hs-lb-row"), __l10nStyle(e.mine && "hs-lb-row.mine")).row(`lb-${i}`, () => {
        ui.id(`lb-${i}-name`).label(`${i + 1}. ${e.name}`);
        ui.spacer();
        ui.style(__l10nStyle("hs-lb-score")).id(`lb-${i}-score`).label(String(e.score));
      }, { width, spacing: 12, align: "center" });
    });
  }, { spacing: 6, align: "center" });
}

// -- The game screen --------------------------------------------------------------------
function header(v: View, width: number): void {
  const st = game.state!;
  const tools = (): void => { ui.row("header-tools", () => {
    rich("score", T(st.cfg.moveLimit ? "Moves {moves}/{limit} · Score {score}" : "Moves {moves} · Score {score}"), { moves: st.moves, limit: st.cfg.moveLimit, score: st.score.total }, ["hs-score", "v-chip"]);
    // The results dialog is modal, so this control is omitted while it is open
    // and the card draws its own Settings button.
    if (!st.terminal && ui.style(__l10nStyle("hs-btn"), __l10nStyle("hs-btn.secondary"), __l10nStyle("hs-btn-small"), __l10nStyle("v-btn-secondary")).id("btn-settings").button(T("Settings"))) __l10nOptions();
  }, { spacing: 8, align: "center" }); };
  const titles = (): void => { ui.column("header-titles", () => {
    ui.style(__l10nStyle("hs-header-title"), __l10nStyle("v-title"), __l10nStyle("v-on-scene"), __l10nStyle(v.short && { text: { size: 16 } })).label("Harbor Stories");
    const stageName = st.cfg.date ? T("Daily {date}", { date: st.cfg.date }) : T(st.cfg.name);
    ui.style(__l10nStyle("hs-header-sub"), __l10nStyle("v-on-scene")).label(stageName);
    // Chapter is shown from repair 1 (index 0). Hiding it until index 1
    // dropped the board by one line, about 21 px, on the second repair.
    const chapter = typeof st.cfg.chapter === "number" ? game.Content.CHAPTER_NAMES[st.cfg.chapter] : undefined;
    if (chapter) ui.id("district").label(T(chapter));
    const pace = paceLine(st);
    if (pace) ui.id("pace").label(pace, st.streak >= 2 ? { weight: "700", color: "#ffb84d" } : { color: "#9aa7bd" });
    if (st.cfg.timeLimitSec) {
      const seconds = game.remainingSeconds();
      ui.id("time-left").label(T("Time left {time}", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` }));
    }
    if (st.cfg.kind === "score") ui.id("salvage-wave").label(T("Salvage wave {wave}", { wave: st.endlessRound }));
  }, { spacing: 2 }); };
  if (v.narrow) {
    ui.column("header", () => {
      titles();
      tools();
      playerChip();
    }, { width, spacing: 8 });
  } else {
    ui.row("header", () => {
      titles();
      ui.spacer();
      tools();
      playerChip();
    }, { width, spacing: v.short ? 8 : 16, align: "center" });
  }
}

const RESIDENT_COATS: Record<string, string> = { "Old Tob": "#a27b53", Wren: "#428387", Sela: "#a75842", Maren: "#52698b" };

/** Tide countdown, par stars and the combo, one line so the header does not grow mid-repair. */
function paceLine(st: game.GameState): string {
  const n = game.tideIn();
  const combo = st.streak > 0 ? `x${st.streak}` : "-";
  const par = st.cfg.par?.moves ?? 0;
  if (n != null && par > 0) {
    const stars = game.paceStars(st.moves, par);
    return T("Tide {n} · Par {par} · Stars {stars}/3 · Combo {combo}", { n, par, stars, combo });
  }
  if (n != null) return T("Tide {n} · Combo {combo}", { n, combo });
  if (par > 0) return T("Par {par} · Stars {stars}/3 · Combo {combo}", { par, stars: game.paceStars(st.moves, par), combo });
  if (st.streak > 0) return T("Combo {combo}", { combo });
  return "";
}

function residentOnDock(name: string, size: number): void {
  ui.widget(T(name), {
    role: "image", size: { width: size, height: size },
    draw: (rect) => {
      const x = rect.x + rect.width * 0.5, y = rect.y, s = rect.width / 48;
      draw.rect(x - 23 * s, y + 36 * s, 46 * s, 10 * s, "#5d4739");
      draw.line(x - 23 * s, y + 39 * s, x + 23 * s, y + 39 * s, "#ae835a", s);
      draw.line(x - 18 * s, y + 26 * s, x - 18 * s, y + 36 * s, "#916c4c", 3 * s);
      draw.line(x + 18 * s, y + 26 * s, x + 18 * s, y + 36 * s, "#916c4c", 3 * s);
      draw.line(x - 21 * s, y + 27 * s, x + 21 * s, y + 27 * s, "#ad8057", 2 * s);
      draw.rect(x - 6 * s, y + 28 * s, 4 * s, 12 * s, "#252936");
      draw.rect(x + 2 * s, y + 28 * s, 4 * s, 12 * s, "#252936");
      draw.circle(x, y + 23 * s, 8 * s, RESIDENT_COATS[name] ?? "#7b7466");
      draw.circle(x, y + 13 * s, 5 * s, name === "Sela" ? "#b37651" : "#ddab83");
      draw.rect(x - 6 * s, y + 8 * s, 12 * s, 3 * s, "#293142");
      draw.rect(x - 4 * s, y + 6 * s, 8 * s, 3 * s, "#293142");
    },
  });
}

function tasks(width: number, v: View): void {
  const st = game.state!;
  const residents = new Set<string>();
  ui.column("tasks", () => {
    st.tasks.forEach((task, i) => {
      const reqs = task.reqs.map((req, k) => `${game.itemLabel(req.chain, req.tier)} ${task.got[k]}/${req.count}`).join(" · ");
      const portrait = task.resident && !task.done && !residents.has(task.resident) ? task.resident : undefined;
      const portraitSize = v.short ? 32 : 42;
      if (portrait) residents.add(portrait);
      const textWidth = width - 26 - (portrait ? portraitSize + 8 : 0);
      ui.style(__l10nStyle("hs-task"), __l10nStyle("v-task"), __l10nStyle(task.done && "hs-task.done"), __l10nStyle(task.done && "v-task-done")).row(`task-${i}`, () => {
        if (portrait) residentOnDock(portrait, portraitSize);
        ui.column(`task-${i}-text`, () => {
          if (task.resident) ui.id(`task-${i}-resident`).label(T(task.resident), { weight: "700" });
          const label = task.wave === undefined ? T(task.label) : T("Harbor commission {wave}.{order}", { wave: task.wave, order: task.order ?? 1 });
          ui.style(__l10nStyle("hs-task-name"), __l10nStyle(v.short && { text: { size: 13 } })).id(`task-${i}-name`).paragraph(label, textWidth);
          ui.style(__l10nStyle("hs-task-reqs"), __l10nStyle(v.short && { text: { size: 12 } })).id(`task-${i}-reqs`).paragraph(reqs, textWidth);
        }, { spacing: v.short ? 2 : 4 });
      }, { width, padding: v.short ? { top: 5, bottom: 5, start: 8, end: 8 } : 10, spacing: 8, align: "center" });
    });
  }, { spacing: v.short ? 4 : 10 });
}

function actions(width: number, v: View): void {
  const muted = isMuted();
  const kbd = (a: string): string | undefined => (v.narrow ? undefined : keyLabel(bindingLabel(a, "keyboard")) || undefined);
  const list: Btn[] = [
    { id: "btn-deliver", text: T("Deliver selected"), small: true, act: game.deliver },
    { id: "btn-restart", text: T("Restart"), secondary: true, small: true, act: game.restartGame },
    { id: "btn-sound", text: muted ? T("Sound: off") : T("Sound: on"), secondary: true, small: true, selected: !muted, act: () => game.soundStatus(toggleMute()) },
    { id: "btn-quit", text: T("Quit to title"), secondary: true, small: true, act: () => { leaveRound = true; } },
  ];
  const mechanics = game.state!.cfg.mechanics;
  if (mechanics.hint) list.splice(1, 0, { id: "btn-hint", text: T("Hint"), secondary: true, small: true, act: game.showHint });
  if (mechanics.undo) list.splice(2, 0, { id: "btn-undo", text: T("Undo"), secondary: true, small: true, disabled: !game.canUndo(), act: game.undoMove });
  for (const b of list) {
    const k = b.id === "btn-deliver" ? kbd("deliver") : b.id === "btn-hint" ? kbd("hint") : b.id === "btn-restart" ? kbd("restart") : b.id === "btn-undo" ? kbd("undo") : undefined;
    if (k) b.kbd = k;
  }
  buttons("actions", list, width, v.short ? 4 : 8, "start");
}

/** A key's label for the <kbd> hint: the runtime's, with a code (KeyD) shortened as the browser build did. */
function keyLabel(label: string): string {
  // (natively without a keyboard layout the runtime answers the code, KeyD;
  // browsers answer the layout's character, d)
  if (/^Key[A-Z]$/.test(label)) return label.slice(3);
  if ([...label].length === 1) return label.toUpperCase();
  if (/^Digit\d$/.test(label)) return label.slice(5);
  if (label === "Escape") return "Esc";
  return label.replace(/^Arrow/, "");
}

function aside(width: number, v: View): void {
  const pad = v.short ? 8 : 16;
  ui.style(__l10nStyle("hs-panel"), __l10nStyle("v-panel")).column("aside", () => {
    ui.style(__l10nStyle("hs-panel-title"), __l10nStyle(v.short && { text: { size: 16 } })).heading(T("Restoration tasks"));
    tasks(width - pad * 2, v);
    actions(width - pad * 2, v);
  }, { width, padding: pad, spacing: v.short ? 6 : 16 });
}

function boardPanel(width: number, v: View, boardMax: number): void {
  const st = game.state!;
  const { rows, cols } = st.cfg.board;
  const pad = v.short ? 8 : 16;
  const inner = width - pad * 2;
  const vw = frame().width / v.s;
  const gap = v.short ? 4 : clamp(vw * 0.01, 5, 10);
  const bpad = v.short ? 5 : v.narrow ? 6 : clamp(vw * 0.01, 6, 12);
  const boardW = Math.max(120, Math.min(inner, boardMax));
  const cell = Math.max(24, (boardW - bpad * 2 - gap * (cols - 1)) / cols);
  const names = !(v.narrow || v.short);
  ui.style(__l10nStyle("hs-panel"), __l10nStyle("v-panel")).column("board-wrap", () => {
    ui.style(__l10nStyle("hs-status"), __l10nStyle(v.short && { text: { size: 13 } })).id("status").paragraph(game.status(), inner);
    ui.column("board-center", () => {
      ui.style(__l10nStyle("hs-board"), __l10nStyle("v-board")).grid("board", () => {
        cellRects.clear();
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) boardCell(r, c, cell, names, vw);
      }, { columns: Array.from({ length: cols }, () => cell), gap, padding: bpad });
    }, { width: inner, align: "center" });
  }, { width, padding: pad, spacing: v.short ? 4 : 12 });
}

function boardCell(r: number, c: number, size: number, names: boolean, vw: number): void {
  const st = game.state!;
  const item = st.board[r]![c] ?? null;
  const sel = game.isSelected(r, c);
  const name = game.itemName(item);
  const q = quality();
  const res = ui.id(`cell-${r}-${c}`).widget(T("Row {r}, column {c}: {item}", { r: r + 1, c: c + 1, item: name }), {
    role: "toggle", checked: sel, size: { width: size, height: size },
    style: ["hs-cell", item && "hs-cell.occupied", sel && "hs-cell.selected", tileClass(item?.c ?? null, item?.t ?? 0, sel)].filter(Boolean) as string[],
    draw: (rect, state) => {
      cellRects.set(`${r},${c}`, rect);
      const s = state.scale;
      const textScale = ui.preferences().textScale;
      // the glyph at the browser build's clamp(20px, 3.4vw, 38px), within the
      // cell; the name below it gets smaller when two lines would not fit
      // (with the names hidden on small windows the glyph takes their room)
      const iconPx = names ? Math.min(clamp(vw * 0.034, 20, 38) * s, rect.width * 0.58, rect.height * 0.5) : rect.width * 0.5;
      const nameMax = rect.width - 10 * s;
      const room = rect.height - iconPx - 12 * s;
      let nameSize = clamp(vw * 0.012, 9, 13) * s * textScale;
      let nameH = 0;
      if (names) {
        for (let i = 0; i < 6; i++) {
          nameH = draw.measureText(name, __l10nDrawOptions({ size: nameSize, maxWidth: nameMax })).height;
          if (nameH <= room || nameSize <= 9 * s * textScale) break;
          nameSize = Math.max(9 * s * textScale, nameSize * 0.9);
        }
      }
      const total = (item ? iconPx : nameSize * 1.4) + (names ? 4 * s + nameH : 0);
      let y = rect.y + (rect.height - total) / 2;
      const color = state.colors.text;
      if (item) {
        const g = icon(item.c);
        let dy = 0;
        if (sel && q.detail === "detailed" && !state.reducedMotion) dy = -3 * s * (1 - Math.cos(frame().time * Math.PI * 2 / 1.6)) / 2;
        const ix = rect.x + (rect.width - iconPx) / 2, iy = y + dy;
        const emoji = EMOJI[item.c];
        if (emoji) {
          if (q.bloom === "on" && item.c === "lantern" && !state.highContrast) {
            const glow = icon("glow");
            if (glow) draw.image(glow.image, ix - iconPx * 0.3, iy - iconPx * 0.3, iconPx * 1.6, iconPx * 1.6, { source: glow.source, tint: [1, 0.75, 0.35, 0.8] });
          }
          const es = iconPx;
          draw.text(emoji, ix + iconPx / 2, iy + (iconPx - es * 1.2) / 2, __l10nDrawOptions({ size: es, align: "center" }));
        } else if (g) {
          if (q.bloom === "on" && item.c === "lantern" && !state.highContrast) {
            const glow = icon("glow");
            if (glow) draw.image(glow.image, ix - iconPx * 0.3, iy - iconPx * 0.3, iconPx * 1.6, iconPx * 1.6, { source: glow.source, tint: [1, 0.75, 0.35, 0.8] });
          }
          if (q.shadows === "high") draw.image(g.image, ix, iy + 2 * s, iconPx, iconPx, { source: g.source, tint: [0, 0, 0, 0.45] });
          draw.image(g.image, ix, iy, iconPx, iconPx, { source: g.source });
        }
        // the tier badge: the persistent tier distinction, visible even when names are hidden
        const badge = String(item.t + 1);
        const bs = (names ? 11 : 10) * s * textScale;
        const tw = draw.measureText(badge, __l10nDrawOptions({ size: bs, weight: "700" })).width;
        const bh = bs + (names ? 4 : 2) * s, bw = Math.max(tw + (names ? 10 : 8) * s, bh);
        const bx = ix + iconPx - bw + iconPx * 0.12, by = iy + iconPx - bh + iconPx * 0.08;
        draw.box(bx, by, bw, bh, ["hs-tier", "v-tier"]);
        draw.text(badge, bx + bw / 2, by + (bh - bs * 1.2) / 2, __l10nDrawOptions({ size: bs, weight: "700", color: state.highContrast ? state.colors.text : "#111a29", align: "center" }));
        y += iconPx;
      } else {
        draw.text("·", rect.x + rect.width / 2, y, __l10nDrawOptions({ size: nameSize * 1.4, color, align: "center" }));
        y += nameSize * 1.4;
      }
      if (names) draw.text(name, rect.x + rect.width / 2, y + 4 * s, __l10nDrawOptions({ size: nameSize, color, align: "center", maxWidth: nameMax }));
    },
  });
  if (res.activated) game.chooseCell(r, c);
}

function gameScreen(v: View): void {
  const pad = clamp(v.w * 0.02, 12, 28) * (v.short ? 0.5 : 1);
  const width = Math.min(1280, v.w) - pad * 2;
  ui.column("game-page", () => {
    ui.column("game", () => {
      header(v, width);
      const st = game.state!;
      const { rows, cols } = st.cfg.board;
      if (v.narrow) {
        boardPanel(width, v, width);
        aside(width, v);
      } else {
        const gap = v.short ? 8 : 16;
        const share = v.short ? 0.6 / 2.6 : 0.7 / 2.7;
        const asideW = Math.max(v.short ? 200 : 230, (width - gap) * share);
        const boardW = width - gap - asideW;
        const fit = (v.h - (v.short ? 120 : 210)) * cols / rows;
        ui.row("layout", () => {
          aside(asideW, v);
          boardPanel(boardW, v, fit);
        }, { spacing: gap, align: "start" });
      }
    }, { width, padding: { top: pad, bottom: pad }, spacing: v.short ? 4 : 16 });
  }, { width: v.w, align: "center" });
}

let leaveRound = false;
let terminalFocus = "";
function resultsCard(v: View): void {
  const st = game.state;
  const term = st?.terminal ?? null;
  if (!st || !term) { terminalFocus = ""; return; }
  const scene = term.won ? st.cfg.scene : undefined;
  const focus = scene ? game.sceneReply === null ? "btn-choice-0" : "btn-continue" : "btn-again";
  if (focus !== terminalFocus) { ui.setFocus(focus); terminalFocus = focus; }
  const width = Math.min(v.w * 0.92, 520);
  const inner = width - 40;
  // Stars and the two bonuses sit above the scene. The scroll has to stay
  // tall enough that both replies and Quit are on screen at 844 and 900 px;
  // a shorter window still scrolls inside the card.
  const best = game.bestScore();
  const lb = game.leaderboardLine();
  const title = term.won ? T(st.cfg.index === 39 ? "Harbor restored!" : "Repair complete") : T("Round over");
  const action = (id: string, text: string, act: () => void, secondary = false): void => {
    const style = secondary ? "hs-btn.secondary" : "v-btn";
    if (ui.style(__l10nStyle("hs-btn"), __l10nStyle(style), __l10nStyle("hs-wide")).id(id).button(T(text))) act();
  };
  ui.dialog(title, "", true, () => {
    ui.scrollArea("results-scroll", { width: inner, height: Math.max(240, Math.min(v.h - 168, scene ? 560 : 400)) }, () => {
      ui.column("results-body", () => {
        if (!scene && !v.short) ui.widget("", { role: "image", size: { width: inner, height: Math.min(inner * 400 / 640, v.h * 0.24) }, style: ["hs-result-art", term.won ? "hs-result-won" : "hs-result-lost", "hs-fade-in"] });
        ui.row("results-settings", () => {
          ui.spacer();
          if (ui.style(__l10nStyle("hs-btn"), __l10nStyle("hs-btn.secondary"), __l10nStyle("hs-btn-small")).id("btn-settings-result").button(T("Settings"))) __l10nOptions();
        }, { width: inner, align: "center" });
        ui.style(__l10nStyle("hs-terminal-title"), __l10nStyle("hs-wide")).heading(title);
        ui.style(__l10nStyle("hs-terminal-score"), __l10nStyle("hs-wide")).label(T("Score {score}", { score: st.score.total }));
        if (st.cfg.par?.moves) {
          const stars = term.won ? game.paceStars(st.moves, st.cfg.par.moves) : 0;
          ui.style(__l10nStyle("hs-terminal-score"), __l10nStyle("hs-wide")).id("stars").label(T("Stars {stars} of 3 · par {par} moves", { stars, par: st.cfg.par.moves }));
        }
        if (st.score.moveBonus > 0) ui.style(__l10nStyle("hs-best"), __l10nStyle("hs-wide")).label(T("Under-par bonus +{points}", { points: st.score.moveBonus }));
        if (st.score.timeBonus > 0) ui.style(__l10nStyle("hs-best"), __l10nStyle("hs-wide")).label(T("Time bonus +{points}", { points: st.score.timeBonus }));
        if (best && !scene) ui.style(__l10nStyle("hs-best"), __l10nStyle("hs-wide")).label(T("Best {best}", { best }));
        if (lb) ui.style(__l10nStyle("hs-lb-line")).id("lb-line").paragraph(lb, inner);
        if (scene) {
          ui.heading(T(scene[0]));
          if (game.sceneReply === null) {
            ui.id("scene-line").paragraph(T(scene[1]), inner);
            action("btn-choice-0", scene[2][0], () => game.chooseReply(0));
            action("btn-choice-1", scene[3][0], () => game.chooseReply(1), true);
          } else {
            ui.id("scene-reply").paragraph(T(scene[game.sceneReply === 0 ? 2 : 3][1]), inner);
            action("btn-continue", st.cfg.index === 39 ? "Return to title" : "Next repair", game.nextRepair);
          }
        } else {
          action("btn-again", "Play again", game.restartGame);
          if (game.canUndo()) action("btn-undo-result", "Undo", game.undoMove, true);
        }
        action("btn-return", "Quit to title", game.quitToTitle, true);
      }, { width: inner, spacing: 8, align: "stretch" });
    });
  });
}

// -- The frame ---------------------------------------------------------------------------
/** Builds this frame's UI (from onUpdate, so a press's frame may sign in or copy). */
export function buildUi(dt: number): void {
  applyVariants();
  const v = view();
  const { width, height, safeArea } = frame();
  ui.area({ x: safeArea.left, y: safeArea.top, width: width - safeArea.left - safeArea.right, height: height - safeArea.top - safeArea.bottom }, () => {
    ui.scrollArea(game.state ? "game-scroll" : "title-scroll", { width: v.w, height: v.h }, () => {
      if (game.state) gameScreen(v); else titleScreen(v);
    });
  });
  // The sparks over the board, above the panels (a widget built after them draws over them).
  ui.place("fx", "top-start", () => {
    // No size: a placed widget takes the pointer over its rectangle (1.16), and
    // its draw callback still paints the whole window, so the sparks cover
    // the board without taking the clicks under them.
    ui.widget("", { role: "none", size: { width: 0, height: 0 }, draw: () => drawSparks(dt, v.s) });
  });
  resultsCard(v);
  if (leaveRound) { leaveRound = false; game.quitToTitle(); }
}
