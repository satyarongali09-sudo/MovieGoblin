"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  type GuessResult,
  type DayState,
  loadDayState,
  saveDayState,
  loadStats,
  recordWin,
  recordGiveUp,
  computeGameScore,
  type ScoreBreakdown,
} from "@/lib/game/daily";
import {
  type AttributeKind,
  type AttributeSuggestion,
  type DailyGame,
  type RevealedAnswer,
  type SearchSuggestion,
  getDailyGame,
  getClue,
  giveUp,
  searchCatalogCombined,
  submitAttribute,
  submitGuess,
} from "@/lib/game/client";
import { searchLocalCatalog, findLocalPoster } from "@/lib/game/local-search";
import { deriveCaseFile, describeYearWindow } from "@/lib/game/casefile";
import {
  shareCardImage,
  copyCardImageToClipboard,
  downloadCardImage,
  generateCollectorShowcaseBlob,
  generateStickerDeckBlob,
} from "@/lib/game/card-image";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SCORE_SEGMENTS = 10;

type ComboOption =
  | { type: "movie"; movie: SearchSuggestion }
  | { type: "attribute"; attr: AttributeSuggestion };

function formatPuzzleDate(isoDate: string) {
  try {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${isoDate}T00:00:00Z`));
  } catch {
    return isoDate;
  }
}

function yearBadge(relation: "same" | "earlier" | "later", year: number) {
  if (relation === "same") {
    return { symbol: "=", title: `Today's film was released in ${year}` };
  }
  if (relation === "later") {
    return { symbol: "▲", title: `Today's film was released after ${year}` };
  }
  return { symbol: "▼", title: `Today's film was released before ${year}` };
}

type WarmthTier = {
  tier: "exact" | "volcanic" | "hot" | "warm" | "cold";
  label: string;
  badgeClass: string;
  color: string;
  icon: string;
  guidance: string;
};

function getWarmthTier(similarity: number, isCorrect: boolean): WarmthTier {
  if (isCorrect || similarity >= 100) {
    return {
      tier: "exact",
      label: "TARGET IDENTIFIED",
      badgeClass: "is-exact",
      color: "#38ef7d",
      icon: "🎯",
      guidance: "Direct 100% semantic match! Mission passed.",
    };
  }
  if (similarity >= 85) {
    return {
      tier: "volcanic",
      label: "VOLCANIC MATCH",
      badgeClass: "is-volcanic",
      color: "#FF3300",
      icon: "💥",
      guidance: "Extremely hot! Same cinematic universe, auteur, or primary leads.",
    };
  }
  if (similarity >= 65) {
    return {
      tier: "hot",
      label: "HOT SIGNAL",
      badgeClass: "is-hot",
      color: "#FF7700",
      icon: "🔥",
      guidance: "Strong creative overlap. Check the decade and shared ensemble.",
    };
  }
  if (similarity >= 40) {
    return {
      tier: "warm",
      label: "WARM TRACE",
      badgeClass: "is-warm",
      color: "#E5A000",
      icon: "⚡",
      guidance: "Moderate thematic link. Compare genres and chronology.",
    };
  }
  return {
    tier: "cold",
    label: "COLD DRIFT",
    badgeClass: "is-cold",
    color: "#4A90E2",
    icon: "❄️",
    guidance: "Distantly related or different era. Re-evaluate case file clues.",
  };
}

function formatYearClue(year: {
  value: number;
  relation: "same" | "earlier" | "later";
  decadeMatch: boolean;
  within5: boolean;
}) {
  if (year.relation === "same") {
    return {
      symbol: "🎯",
      shortLabel: `${year.value} [EXACT YEAR]`,
      detailText: `Exact match: Target movie was released in ${year.value}.`,
      isMatch: true,
      badgeClass: "is-match",
    };
  }
  if (year.relation === "later") {
    const proximity = year.within5 ? " · WITHIN 5 YRS" : year.decadeMatch ? " · SAME DECADE" : "";
    return {
      symbol: "⬆️",
      shortLabel: `${year.value} [TARGET NEWER${proximity}]`,
      detailText: `Target film was released AFTER ${year.value}${year.within5 ? " (within 5 years!)" : year.decadeMatch ? " (same decade)" : ""}.`,
      isMatch: false,
      badgeClass: year.within5 ? "is-close" : "is-directional",
    };
  }
  const proximity = year.within5 ? " · WITHIN 5 YRS" : year.decadeMatch ? " · SAME DECADE" : "";
  return {
    symbol: "⬇️",
    shortLabel: `${year.value} [TARGET OLDER${proximity}]`,
    detailText: `Target film was released BEFORE ${year.value}${year.within5 ? " (within 5 years!)" : year.decadeMatch ? " (same decade)" : ""}.`,
    isMatch: false,
    badgeClass: year.within5 ? "is-close" : "is-directional",
  };
}

function attrBadgeCode(kind: AttributeKind): string {
  switch (kind) {
    case "director":
      return "D";
    case "actor":
      return "★";
    case "year":
      return "YR";
    case "genre":
      return "GN";
    case "language":
      return "LG";
  }
}

function AnswerCard({ answer }: { answer: RevealedAnswer }) {
  const [imgFailed, setImgFailed] = useState(false);
  const posterUrl = answer.poster_url || findLocalPoster(answer.title, answer.year);
  const decadeLabel = answer.year ? `${Math.floor(answer.year / 10) * 10}s ERA` : null;
  const metaPills = [
    answer.language ? answer.language.toUpperCase() : null,
    answer.runtime ? `${answer.runtime} MIN` : null,
    decadeLabel,
  ].filter((p): p is string => Boolean(p));

  const facts = [
    answer.director ? { k: "Director", v: answer.director } : null,
    answer.cast?.length ? { k: "Starring", v: answer.cast.slice(0, 4).join(", ") } : null,
    answer.genres?.length ? { k: "Genre", v: answer.genres.join(" · ") } : null,
    answer.language || answer.runtime
      ? {
          k: "Details",
          v: [answer.language, answer.runtime ? `${answer.runtime} min` : ""].filter(Boolean).join(" · "),
        }
      : null,
  ].filter((f): f is { k: string; v: string } => f !== null);

  return (
    <div className="mg-answer">
      <div className="mg-answer-layout">
        {posterUrl && (
          <div className="mg-answer-poster-frame">
            {!imgFailed ? (
              <img
                src={posterUrl}
                alt={answer.title}
                className="mg-answer-poster"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
              />
            ) : (
              <div className="mg-poster-placeholder" aria-label={answer.title}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18" />
                  <line x1="7" y1="2" x2="7" y2="22" />
                  <line x1="17" y1="2" x2="17" y2="22" />
                  <line x1="2" y1="12" x2="22" y2="12" />
                  <line x1="2" y1="7" x2="7" y2="7" />
                  <line x1="2" y1="17" x2="7" y2="17" />
                  <line x1="17" y1="17" x2="22" y2="17" />
                  <line x1="17" y1="7" x2="22" y2="7" />
                </svg>
                <span className="mg-poster-fallback-text">{answer.year}</span>
              </div>
            )}
          </div>
        )}
        <div className="mg-answer-content">
          <div className="mg-answer-title-row">
            <p className="mg-answer-title">
              {answer.title} <span className="mg-answer-year">({answer.year})</span>
            </p>
            {metaPills.length > 0 && (
              <div className="mg-answer-pills">
                {metaPills.map((pill) => (
                  <span key={pill} className="mg-answer-pill">
                    {pill}
                  </span>
                ))}
              </div>
            )}
          </div>
          {facts.length > 0 && (
            <dl className="mg-answer-facts">
              {facts.map((f) => (
                <div key={f.k} className="mg-answer-fact">
                  <dt>{f.k}</dt>
                  <dd>{f.v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Die-Cut Arcade Sticker Deck & Case Telemetry (Fills Win Banner Space) ───

type VictoryStickerDeckProps = {
  breakdown: ScoreBreakdown;
  solved: boolean;
  guessCount: number;
  cluesUsed: number;
  dateLabel: string;
  answer?: RevealedAnswer;
};

function VictoryStickerDeck({
  breakdown,
  solved,
  guessCount,
  cluesUsed,
  dateLabel,
}: VictoryStickerDeckProps) {
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 4000);
  };

  const handleCopyDeckSticker = async () => {
    try {
      const ok = await copyCardImageToClipboard({
        breakdown,
        dateLabel,
        solved,
        format: "sticker",
        spoilerFree: true,
      });
      if (ok) {
        showToast("✓ Sticker deck image copied to clipboard! Paste into Stories or chat.");
      } else {
        showToast("✓ Sticker deck saved as PNG image!");
      }
    } catch {
      showToast("Tap 'Copy' in the share panel on the right.");
    }
  };

  const auraPoints = solved ? `+${breakdown.total}` : "+000";
  const speedBadge = !solved
    ? "SIGNAL LOST"
    : guessCount === 1
      ? "FIRST-TRY SNIPE"
      : guessCount <= 3
        ? "SHARP DETECTIVE"
        : guessCount <= 6
          ? "TACTICAL SOLVE"
          : "CLUTCH RECOVERY";

  const protocolBadge = !solved
    ? "DOSSIER FORFEIT"
    : breakdown.noCaseFileBonus > 0
      ? "PURE INSTINCT (+300)"
      : cluesUsed === 0
        ? "CASE FILE OPENED"
        : `${cluesUsed} CLUE${cluesUsed === 1 ? "" : "S"} DECRYPTED`;

  const swordLabel = !solved
    ? "BROKEN BLADE"
    : guessCount === 1
      ? "1-SHOT SLAYER"
      : guessCount <= 3
        ? "SILVER EDGE"
        : "LOOT CLAIMED";

  return (
    <div
      className={`mg-sticker-board ${solved ? "is-solved" : "is-lost"}`}
      aria-label="Arcade achievement stickers and case telemetry"
    >
      {/* Header bar with Brand and Date/Time */}
      <div className="mg-sticker-board-bar">
        <div className="mg-sticker-board-brand">
          <span className="mg-sticker-board-kicker">★ MOVIEGOBLIN.VERCEL.APP // STICKER DECK</span>
        </div>
        <span className="mg-sticker-board-datetime">{dateLabel} · AUTHENTICATED</span>
      </div>

      {/* Sub-bar with points respect status */}
      <div className="mg-sticker-board-subbar">
        <span className="mg-sticker-board-status">
          {solved ? `RESPECT +${breakdown.total} PTS` : "STATUS: GAME OVER"}
        </span>
        <span className="mg-sticker-deck-hint">COLLECTOR TROPHY DECK · TAP STICKER TO COPY</span>
      </div>

      {/* Die-Cut Collector Stickers Row */}
      <div className="mg-sticker-row">
        {/* Sticker 1: Mission Passed! Respect + OR 8-Bit Arcade Game Over */}
        {solved ? (
          <div
            className="mg-diecut-sticker mg-sticker-mission"
            title="Mission Passed! Respect + (Tap to copy)"
            onClick={() => void handleCopyDeckSticker()}
            role="button"
            tabIndex={0}
          >
            <span className="mg-mission-line1">MISSION PASSED!</span>
            <span className="mg-mission-line2">RESPECT +</span>
          </div>
        ) : (
          <div
            className="mg-diecut-sticker mg-sticker-gameover"
            title="Game Over (Tap to copy)"
            onClick={() => void handleCopyDeckSticker()}
            role="button"
            tabIndex={0}
          >
            <span className="mg-gameover-line">GAME</span>
            <span className="mg-gameover-line">OVER</span>
          </div>
        )}

        {/* Sticker 2: +AURA 8-Bit Pixel Die-Cut Sticker */}
        <div
          className="mg-diecut-sticker mg-sticker-aura"
          title={`${auraPoints} AURA (Tap to copy)`}
          onClick={() => void handleCopyDeckSticker()}
          role="button"
          tabIndex={0}
        >
          <span className="mg-aura-num">{auraPoints}</span>
          <span className="mg-aura-word">AURA</span>
        </div>

        {/* Sticker 3: Die-Cut Action Cat Arcade Sticker */}
        <div
          className="mg-diecut-sticker mg-sticker-cat-diecut"
          title="Action Cat // Clutch Strike (Tap to copy)"
          onClick={() => void handleCopyDeckSticker()}
          role="button"
          tabIndex={0}
        >
          <div className="mg-sticker-cat-diecut-inner">
            <img
              src="/cat-action.png"
              alt="Action Cat Die-Cut Sticker"
              className="mg-sticker-cat-diecut-img"
            />
            <span className="mg-sticker-cat-diecut-badge">AGENT CAT</span>
          </div>
          <span className="mg-sticker-cat-diecut-label">{solved ? "CLUTCH CAT" : "FELINE FURY"}</span>
        </div>

        {/* Sticker 4: 8-Bit Blocky Platinum Blade Die-Cut Sticker */}
        <div
          className="mg-diecut-sticker mg-sticker-pixel"
          title={`${swordLabel} (Tap to copy)`}
          onClick={() => void handleCopyDeckSticker()}
          role="button"
          tabIndex={0}
        >
          <svg
            className="mg-pixel-sticker-svg"
            viewBox="0 0 16 16"
            shapeRendering="crispEdges"
            aria-hidden="true"
          >
            {/* White Die-Cut Contour */}
            <polygon points="10,1 15,1 15,6 8,13 5,15 1,15 1,11 3,8" fill="#FFFFFF" />
            {/* Silver Platinum Blade */}
            <rect x="11" y="2" width="3" height="3" fill="#CBD5E1" />
            <rect x="9" y="4" width="3" height="3" fill="#CBD5E1" />
            <rect x="7" y="6" width="3" height="3" fill="#94A3B8" />
            <rect x="5" y="8" width="3" height="3" fill="#64748B" />
            {/* Crisp White Blade Highlight */}
            <rect x="12" y="2" width="1" height="1" fill="#FFFFFF" />
            <rect x="10" y="4" width="1" height="1" fill="#FFFFFF" />
            <rect x="8" y="6" width="1" height="1" fill="#F1F5F9" />
            {/* Crossguard */}
            <rect x="3" y="8" width="2" height="2" fill="#334155" />
            <rect x="6" y="11" width="2" height="2" fill="#334155" />
            <rect x="4" y="9" width="3" height="3" fill="#475569" />
            {/* Graphite Hilt & Silver Pommel */}
            <rect x="3" y="11" width="2" height="2" fill="#1E293B" />
            <rect x="2" y="12" width="2" height="2" fill="#E2E8F0" />
          </svg>
          <span className="mg-pixel-sticker-label">{swordLabel}</span>
        </div>
      </div>

      {/* 3-Column Detective Telemetry Strip */}
      <div className="mg-telemetry-strip">
        <div className="mg-telemetry-cell">
          <span className="mg-telemetry-key">SOLVE SPEED</span>
          <strong className="mg-telemetry-val">{speedBadge}</strong>
        </div>
        <div className="mg-telemetry-cell">
          <span className="mg-telemetry-key">CASE PROTOCOL</span>
          <strong className="mg-telemetry-val">{protocolBadge}</strong>
        </div>
        <div className="mg-telemetry-cell">
          <span className="mg-telemetry-key">ARCHIVE RANK</span>
          <strong className="mg-telemetry-val">
            RANK {breakdown.rank} · {breakdown.rankTitle}
          </strong>
        </div>
      </div>

      {/* Toast Feedback */}
      {toastMsg && (
        <div className="mg-sticker-toast" role="status" aria-live="polite">
          <span className="mg-sc-toast-dot">●</span>
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}

// ─── Two-Sided Flip Score Card ────────────────────────────────────────────────

type ScoreCardProps = {
  breakdown: ScoreBreakdown;
  answer?: RevealedAnswer;
  dateLabel: string;
  solved: boolean;
  copied: boolean;
  onShare: () => void;
  onReset: () => void;
};

function ScoreCard({ breakdown, answer, dateLabel, solved, copied, onShare, onReset }: ScoreCardProps) {
  const [flipped, setFlipped] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [format, setFormat] = useState<"sticker" | "duo">("sticker");
  const [spoilerFree, setSpoilerFree] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const frontCardRef = useRef<HTMLDivElement>(null);
  const backCardRef = useRef<HTMLDivElement>(null);

  const posterUrl = answer ? answer.poster_url || findLocalPoster(answer.title, answer.year) : undefined;
  const guessNo = String(breakdown.guessCount).padStart(2, "0");
  const toggle = () => setFlipped((f) => !f);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 4500);
  };

  const handleShareCardImage = async () => {
    setIsGenerating(true);
    try {
      const res = await shareCardImage({
        breakdown,
        answer,
        dateLabel,
        solved,
        format,
        spoilerFree,
      });
      if (res === "copied") {
        showToast(`✓ Spoiler-free ${format === "sticker" ? "sticker deck" : "collector"} image copied! Paste into Stories or chat.`);
      } else if (res === "downloaded") {
        showToast(`✓ Spoiler-free ${format === "sticker" ? "sticker deck" : "collector"} image saved as PNG!`);
      } else {
        showToast("✓ Card shared!");
      }
    } catch (e) {
      console.warn("Share image failed:", e);
      showToast("Could not open share drawer. Try 'Copy Image' instead.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyCardImage = async () => {
    setIsGenerating(true);
    try {
      const success = await copyCardImageToClipboard({
        breakdown,
        answer,
        dateLabel,
        solved,
        format,
        spoilerFree,
      });
      if (success) {
        showToast(`✓ Spoiler-free ${format === "sticker" ? "sticker deck" : "collector"} image copied! Safe for Stories or chat.`);
      } else {
        showToast(`✓ Spoiler-free ${format === "sticker" ? "sticker deck" : "collector"} image downloaded as PNG!`);
      }
    } catch (e) {
      console.warn("Copy image failed:", e);
      showToast("Copy failed. Tap 'Save PNG' to download.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadCard = async () => {
    setIsGenerating(true);
    try {
      const blob =
        format === "duo"
          ? await generateCollectorShowcaseBlob({
              breakdown,
              answer,
              dateLabel,
              solved,
              format,
              spoilerFree,
            })
          : await generateStickerDeckBlob({
              breakdown,
              answer,
              dateLabel,
              solved,
              format,
              spoilerFree,
            });
      downloadCardImage(
        blob,
        `MovieGoblin-${dateLabel}-${format === "duo" ? "Showcase" : "StickerDeck"}${spoilerFree ? "-Safe" : ""}.png`
      );
      showToast(`✓ Spoiler-free ${format === "sticker" ? "sticker deck" : "collector showcase"} saved as PNG!`);
    } catch (e) {
      console.warn("Download card failed:", e);
      showToast("Could not download image.");
    } finally {
      setIsGenerating(false);
    }
  };

  const caseBonusText =
    breakdown.noCaseFileBonus > 0
      ? `+${breakdown.noCaseFileBonus} ★`
      : solved
        ? "+0 (Open)"
        : "+0";

  const tagline = solved
    ? `Solved in ${breakdown.guessCount} ${breakdown.guessCount === 1 ? "guess" : "guesses"} with sharp cinema instinct!`
    : "Signal lost today — come back tomorrow for a new film!";

  return (
    <div className={solved ? "mg-sc" : "mg-sc is-lost"}>
      <div className="mg-sc-scene">
        <div
          className={flipped ? "mg-sc-flipper is-flipped" : "mg-sc-flipper"}
          onClick={toggle}
          role="button"
          tabIndex={0}
          aria-label={flipped ? "Score card back side. Click to flip to front side." : "Score card front side. Click to flip to back side."}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggle();
            }
          }}
        >
          {/* ── SIDE A (FRONT): Bold Pixel Collector Wordmark (Zesty Saloon Top Card Style) ── */}
          <div ref={frontCardRef} className="mg-sc-face mg-sc-front" aria-hidden={flipped}>
            <div className="mg-sc-front-meta">
              <span>MOVIEGOBLIN · ID</span>
              <span>{dateLabel}</span>
            </div>

            <div className="mg-sc-front-hero-wrap">
              <div className="mg-sc-front-avatar-badge" title="Agent Profile PFP">
                <img src="/cat-action.png" alt="Agent Cat" className="mg-sc-front-avatar-img" />
                <span className="mg-sc-front-avatar-tag">AGENT 009</span>
              </div>
              <div className="mg-sc-hero-wordmark">
                <div className="mg-sc-hero-line1">
                  <span>RANK {breakdown.rank}</span>
                  <sup className="mg-sc-reg">®</sup>
                </div>
                <div className="mg-sc-hero-line2">
                  {breakdown.total} PTS
                </div>
              </div>
            </div>

            <div className="mg-sc-front-footer">
              <span className="mg-sc-front-role">{breakdown.rankTitle}</span>
              <span className="mg-sc-front-hint">SIDE A · TAP TO FLIP ↻</span>
            </div>
          </div>

          {/* ── SIDE B (BACK): Framed Art + Ruled Ledger + Circle Stamp + Tagline (Zesty Saloon Bottom Card Style) ── */}
          <div ref={backCardRef} className="mg-sc-face mg-sc-back" aria-hidden={!flipped}>
            <div className="mg-sc-back-frame">
              <div className="mg-sc-back-top">
                {/* Left Portrait: Legendary Action Cat Pixel PFP */}
                <div className="mg-sc-portrait" title="Agent PFP: Action Cat // Feline Fury">
                  <div className="mg-sc-portrait-stage">
                    <img
                      src="/cat-action.png"
                      alt="Action Cat PFP"
                      className="mg-sc-portrait-img mg-sc-cat-avatar"
                    />
                    <div className="mg-sc-scanlines" aria-hidden="true" />
                    <div className="mg-sc-pfp-kicker">
                      <span className="mg-pfp-dot" />
                      <span>AGENT 009</span>
                    </div>
                  </div>
                  <span className="mg-sc-portrait-tag">RANK {breakdown.rank}</span>
                </div>

                {/* Right Horizontal Ruled Specification Ledger */}
                <div className="mg-sc-ledger">
                  <div className="mg-sc-ledger-row is-brand">
                    <span>MOVIEGOBLIN</span>
                    <sup className="mg-sc-reg-sm">®</sup>
                  </div>
                  <div className="mg-sc-ledger-row is-subtitle">
                    <span>{breakdown.rankTitle}</span>
                  </div>
                  <div className="mg-sc-ledger-row is-stat">
                    <span>Base Solve</span>
                    <strong>+{breakdown.baseScore}</strong>
                  </div>
                  <div className="mg-sc-ledger-row is-stat">
                    <span>Efficiency ({breakdown.guessCount}g)</span>
                    <strong>+{breakdown.efficiencyBonus}</strong>
                  </div>
                  <div
                    className={
                      breakdown.noCaseFileBonus > 0
                        ? "mg-sc-ledger-row is-stat is-bonus"
                        : "mg-sc-ledger-row is-stat is-muted"
                    }
                  >
                    <span>Case File Bonus</span>
                    <strong>{caseBonusText}</strong>
                  </div>

                  {/* Bottom Split Ledger + Circular Number Badge */}
                  <div className="mg-sc-ledger-split">
                    <div className="mg-sc-ledger-split-rows">
                      <div className="mg-sc-ledger-row is-stat">
                        <span>No-Clue Bonus</span>
                        <strong>+{breakdown.noClueBonus}</strong>
                      </div>
                      <div className="mg-sc-ledger-row is-stat is-total">
                        <span>Total Score</span>
                        <strong>{breakdown.total} PTS</strong>
                      </div>
                    </div>
                    <div className="mg-sc-stamp-box" title={`${breakdown.guessCount} guesses`}>
                      <div className="mg-sc-stamp-circle">
                        <span>{guessNo}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Full-Width Italic Tagline Strip */}
              <div className="mg-sc-tagline-bar">
                <p>{tagline}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Bottom Flip Option */}
      <button
        type="button"
        className="mg-sc-flip-btn"
        onClick={toggle}
        aria-pressed={flipped}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 2l4 4-4 4" />
          <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
          <path d="M7 22l-4-4 4-4" />
          <path d="M21 13v1a4 4 0 0 1-4 4H3" />
        </svg>
        <span>{flipped ? "FLIP TO FRONT SIDE (RANK)" : "FLIP CARD FOR SCORE BREAKDOWN"}</span>
      </button>

      {/* Feedback Toast Notification */}
      {toastMsg && (
        <div className="mg-sc-toast" role="status" aria-live="polite">
          <span className="mg-sc-toast-dot">●</span>
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Action Buttons: Image Share, Image Copy, Save PNG, Copy Text, Play New */}
      <div className="mg-sc-actions">
        {solved && (
          <>
            <div className="mg-sc-format-bar">
              <span className="mg-sc-format-label">FORMAT:</span>
              <button
                type="button"
                className={`mg-sc-fmt-btn ${format === "sticker" ? "is-active" : ""}`}
                onClick={() => setFormat("sticker")}
              >
                STICKER DECK
              </button>
              <button
                type="button"
                className={`mg-sc-fmt-btn ${format === "duo" ? "is-active" : ""}`}
                onClick={() => setFormat("duo")}
              >
                DUO CARDS
              </button>
            </div>

            <button
              type="button"
              className="mg-sc-btn-share-img"
              disabled={isGenerating}
              onClick={() => void handleShareCardImage()}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                <polyline points="16 6 12 2 8 6" />
                <line x1="12" y1="2" x2="12" y2="15" />
              </svg>
              <span>{isGenerating ? "CAPTURING..." : "SHARE SCORE CARD"}</span>
            </button>

            <div className="mg-sc-actions-row">
              <button
                type="button"
                className="mg-sc-btn-sub"
                disabled={isGenerating}
                onClick={() => void handleCopyCardImage()}
                title="Copy card image to clipboard (paste as sticker into Instagram Stories or chat)"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                <span>COPY</span>
              </button>
              <button
                type="button"
                className="mg-sc-btn-sub"
                disabled={isGenerating}
                onClick={() => void handleDownloadCard()}
                title="Save high-res PNG image"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>SAVE PNG</span>
              </button>
              <button
                type="button"
                className="mg-sc-btn-sub"
                onClick={onShare}
                title="Copy plain text score report"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                <span>{copied ? "COPIED" : "TEXT"}</span>
              </button>
            </div>
          </>
        )}

        <button type="button" className="mg-sc-btn-reset" onClick={onReset}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <span>PLAY NEW / RESET PUZZLE</span>
        </button>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function WordGoblinGame() {
  const [dailyGame, setDailyGame] = useState<DailyGame | null>(null);
  const [dayState, setDayState] = useState<DayState | null>(null);
  const [loading, setLoading] = useState(true);
  const [serverError, setServerError] = useState<string | null>(null);
  // Case File visibility (starts hidden by default for pure deduction bonus)
  const [caseFileVisible, setCaseFileVisible] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [expandedGuessIndex, setExpandedGuessIndex] = useState<number | null>(null);

  // Combobox state: supports all 6,154 catalog movies (from 1 character) + attributes (Director, Actor, Year, Genre, Language)
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SearchSuggestion | null>(null);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [attrSuggestions, setAttrSuggestions] = useState<AttributeSuggestion[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [searching, setSearching] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [clueLoading, setClueLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [isWarning, setIsWarning] = useState(false);
  const [pulse, setPulse] = useState(false);

  // Three-dot menu
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const comboRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [showGiveUpConfirm, setShowGiveUpConfirm] = useState(false);
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [showStats, setShowStats] = useState(false);

  // ── Load Daily Puzzle ──────────────────────────────────────────────────────
  async function fetchDailyPuzzle() {
    setLoading(true);
    setServerError(null);
    setStatusMessage("");

    try {
      const daily = await getDailyGame();
      setDailyGame(daily);
      let state = loadDayState(daily.date);

      // Backfill any missing poster URLs from local catalog
      state = {
        ...state,
        guesses: state.guesses.map((g) => ({
          ...g,
          poster_url: g.poster_url || findLocalPoster(g.matchedTitle || g.guess),
        })),
        revealedAnswer: state.revealedAnswer
          ? {
              ...state.revealedAnswer,
              poster_url:
                state.revealedAnswer.poster_url ||
                findLocalPoster(state.revealedAnswer.title, state.revealedAnswer.year),
            }
          : undefined,
      };

      if (state.surrendered && !state.solved && !state.revealedAnswer) {
        try {
          const { revealedAnswer } = await giveUp();
          const enrichedAnswer = {
            ...revealedAnswer,
            poster_url:
              revealedAnswer.poster_url ||
              findLocalPoster(revealedAnswer.title, revealedAnswer.year),
          };
          state = { ...state, revealedAnswer: enrichedAnswer };
          saveDayState(state);
        } catch {
          // ignore
        }
      }
      setDayState(state);
      // Keep Case File hidden at start unless player previously opened it today
      setCaseFileVisible(Boolean(state.caseFileOpened));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to reach the game server.";
      setServerError(msg);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchDailyPuzzle();
  }, []);

  // Close menu / suggestion list on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) setMenuOpen(false);
      if (comboRef.current && !comboRef.current.contains(target)) setListOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // ── Catalog search (starts from 1 character: A, R, B, Z, etc.) ────────────
  useEffect(() => {
    const q = query.trim();
    if (selected && selected.label === query) return;
    if (q.length < 1) {
      setSuggestions([]);
      setAttrSuggestions([]);
      setActiveIdx(-1);
      return;
    }

    // Immediate local catalog filtering across all 6,154 movies
    const immediate = searchLocalCatalog(q, 40, 6);
    setSuggestions(immediate.results);
    setAttrSuggestions(immediate.attributes);
    setActiveIdx(immediate.results.length + immediate.attributes.length > 0 ? 0 : -1);

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const remote = await searchCatalogCombined(q, controller.signal);
        if (!controller.signal.aborted) {
          setSuggestions(remote.results);
          setAttrSuggestions(remote.attributes);
          setActiveIdx((prev) =>
            prev >= 0 && prev < remote.results.length + remote.attributes.length
              ? prev
              : remote.results.length + remote.attributes.length > 0
                ? 0
                : -1
          );
        }
      } catch {
        // Keep local results on network error
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 120);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected]);

  // ── Derived Data ───────────────────────────────────────────────────────────
  const guesses = dayState?.guesses ?? [];
  const clues = dayState?.clues ?? [];
  const attributeChecks = dayState?.attributeChecks ?? [];
  const isGameOver = (dayState?.solved || dayState?.surrendered) ?? false;
  const canGuess = !loading && !serverError && !isGameOver && !submitting && Boolean(dayState);
  const stats = loadStats();
  const caseFile = deriveCaseFile(guesses, attributeChecks);
  const yearWindow = describeYearWindow(caseFile);
  const guessedLabels = new Set(guesses.map((g) => g.matchedTitle ?? g.guess));
  const bestSimilarity = guesses.reduce((m, g) => (g.isCorrect ? m : Math.max(m, g.similarity)), -1);

  const isCaseFileHidden = !caseFileVisible;
  const scoreBreakdown = dayState
    ? computeGameScore(dayState, isCaseFileHidden)
    : {
        total: 1500,
        baseScore: 500,
        efficiencyBonus: 500,
        noCaseFileBonus: 300,
        noClueBonus: 200,
        rank: "S+" as const,
        rankTitle: "APEX ORACLE",
        usedCaseFile: false,
        cluesUsed: 0,
        guessCount: 0,
      };

  const combinedOptions: ComboOption[] = [
    ...suggestions.map((movie): ComboOption => ({ type: "movie", movie })),
    ...attrSuggestions.map((attr): ComboOption => ({ type: "attribute", attr })),
  ];

  function warn(message: string) {
    setStatusMessage(message);
    setIsWarning(true);
  }

  function triggerPulse() {
    setPulse(true);
    setTimeout(() => setPulse(false), 280);
  }

  // ── Toggle / Reveal / Hide Case File ───────────────────────────────────────
  function handleToggleCaseFile() {
    setMenuOpen(false);
    if (!caseFileVisible) {
      setCaseFileVisible(true);
      if (dayState && !isGameOver && !dayState.caseFileOpened) {
        const updated: DayState = { ...dayState, caseFileOpened: true };
        setDayState(updated);
        saveDayState(updated);
      }
    } else {
      setCaseFileVisible(false);
    }
  }

  function handleHideCaseFileOption() {
    setMenuOpen(false);
    setCaseFileVisible(false);
    if (dayState && !isGameOver) {
      const updated: DayState = { ...dayState, caseFileOpened: false };
      setDayState(updated);
      saveDayState(updated);
      setStatusMessage("🔒 Case File Hidden! +300 Point Bonus active for solving without clues.");
      setIsWarning(false);
    }
  }

  // ── Reset Puzzle (clear today's local progress) ────────────────────────────
  function handleResetPuzzle() {
    localStorage.removeItem("wg:day");
    window.location.reload();
  }

  // ── Share Score Report ─────────────────────────────────────────────────────
  async function handleShareScore() {
    if (!dayState) return;
    const dateLabel = dailyGame ? dailyGame.date : dayState.date;
    const pureTag = !scoreBreakdown.usedCaseFile ? "🔒 PURE MODE (No Case File!)" : "📁 Case File Used";
    const text = [
      `🎬 MOVIEGOBLIN // ${dateLabel}`,
      dayState.solved
        ? `🏆 SCORE: ${scoreBreakdown.total} PTS [RANK ${scoreBreakdown.rank} · ${scoreBreakdown.rankTitle}]`
        : `💀 SIGNAL LOST (0 PTS)`,
      `🎯 ${guesses.length} ${guesses.length === 1 ? "Guess" : "Guesses"} · ${pureTag} · ${clues.length} ${clues.length === 1 ? "Clue" : "Clues"}`,
      `https://movie-goblin.vercel.app`,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2400);
    } catch {
      // ignore clipboard errors
    }
  }

  // ── Suggestion picking ─────────────────────────────────────────────────────
  function pickMovieSuggestion(s: SearchSuggestion): boolean {
    if (guessedLabels.has(s.label)) {
      warn("Already guessed. Pick a different movie.");
      return false;
    }
    setSelected(s);
    setQuery(s.label);
    setListOpen(false);
    setStatusMessage("");
    setIsWarning(false);
    return true;
  }

  async function pickAttributeSuggestion(attr: AttributeSuggestion) {
    if (!dayState || submitting || isGameOver) return;
    setListOpen(false);
    setSubmitting(true);
    setStatusMessage("");
    setIsWarning(false);

    try {
      const checkResult = await submitAttribute(attr.kind, attr.value);
      const updatedChecks = [...(dayState.attributeChecks ?? []), checkResult];
      const newState: DayState = {
        ...dayState,
        attributeChecks: updatedChecks,
        caseFileOpened: true,
      };
      setDayState(newState);
      saveDayState(newState);
      setCaseFileVisible(true);
      triggerPulse();
      setStatusMessage(checkResult.message);
      setIsWarning(!checkResult.matched && attr.kind !== "year");
      setQuery("");
      setSelected(null);
      setSuggestions([]);
      setAttrSuggestions([]);
      inputRef.current?.focus();
    } catch (err) {
      warn(err instanceof Error ? err.message : "Could not check attribute.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleInputChange(value: string) {
    setQuery(value);
    setSelected(null);
    setListOpen(true);
    setStatusMessage("");
    setIsWarning(false);
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const total = combinedOptions.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setListOpen(true);
      setActiveIdx((i) => (total ? (i + 1) % total : -1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (total ? (i - 1 + total) % total : -1));
    } else if (e.key === "Escape") {
      setListOpen(false);
    } else if (e.key === "Enter" && !selected && listOpen && activeIdx >= 0 && combinedOptions[activeIdx]) {
      e.preventDefault();
      const opt = combinedOptions[activeIdx];
      if (opt.type === "movie") {
        if (pickMovieSuggestion(opt.movie)) void submitSelection(opt.movie);
      } else {
        void pickAttributeSuggestion(opt.attr);
      }
    }
  }

  // ── Guess Submission ───────────────────────────────────────────────────────
  async function submitSelection(choice: SearchSuggestion) {
    if (!dailyGame || !dayState || submitting) return;
    if (dayState.solved || dayState.surrendered) return;

    setSubmitting(true);
    setStatusMessage("");
    setIsWarning(false);

    try {
      const response = await submitGuess(choice.label, true);

      if (!response.recognized) {
        warn(response.message);
        return;
      }

      const poster =
        response.poster_url ||
        choice.poster_url ||
        findLocalPoster(response.matchedTitle || choice.label, choice.year);

      const result: GuessResult = {
        guess: response.matchedTitle || choice.label,
        similarity: response.similarity,
        similarityLabel: response.similarityLabel,
        isCorrect: response.isCorrect,
        matchedTitle: response.matchedTitle,
        poster_url: poster,
        hints: response.hints,
      };

      const solved = response.isCorrect;
      const revealed = response.revealedAnswer
        ? {
            ...response.revealedAnswer,
            poster_url:
              response.revealedAnswer.poster_url ||
              findLocalPoster(response.revealedAnswer.title, response.revealedAnswer.year),
          }
        : dayState.revealedAnswer;

      const newState: DayState = {
        ...dayState,
        guesses: [...dayState.guesses, result],
        solved,
        revealedAnswer: revealed,
      };

      setDayState(newState);
      saveDayState(newState);
      triggerPulse();

      if (solved) {
        const finalScore = computeGameScore(newState);
        recordWin(dayState.date, finalScore.total, !finalScore.usedCaseFile);
        setStatusMessage(
          !finalScore.usedCaseFile
            ? `PURE DETECTIVE SOLVE! +${finalScore.total} PTS (Rank ${finalScore.rank})`
            : `Brilliant! You named the movie (+${finalScore.total} PTS).`
        );
      }

      setQuery("");
      setSelected(null);
      setSuggestions([]);
      setAttrSuggestions([]);
      setListOpen(false);
      inputRef.current?.focus();
    } catch (err) {
      warn(err instanceof Error ? err.message : "Failed to evaluate guess.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      if (combinedOptions.length > 0 && activeIdx >= 0 && combinedOptions[activeIdx]) {
        const opt = combinedOptions[activeIdx];
        if (opt.type === "movie") {
          if (pickMovieSuggestion(opt.movie)) await submitSelection(opt.movie);
          return;
        }
        await pickAttributeSuggestion(opt.attr);
        return;
      }
      warn(query.trim() ? "Pick a movie from the dropdown list to guess." : "Start typing a movie title.");
      setListOpen(true);
      return;
    }
    await submitSelection(selected);
  }

  // ── Give Up Flow (reveals the answer) ──────────────────────────────────────
  function handleGiveUpClick() {
    setMenuOpen(false);
    setShowGiveUpConfirm(true);
  }

  async function handleConfirmGiveUp() {
    if (!dayState) return;
    try {
      const { revealedAnswer } = await giveUp();
      const enrichedAnswer = {
        ...revealedAnswer,
        poster_url:
          revealedAnswer.poster_url ||
          findLocalPoster(revealedAnswer.title, revealedAnswer.year),
      };
      const newState: DayState = { ...dayState, surrendered: true, revealedAnswer: enrichedAnswer };
      setDayState(newState);
      saveDayState(newState);
      recordGiveUp();
      setStatusMessage("");
      setIsWarning(false);
      setQuery("");
      setSelected(null);
      setSuggestions([]);
      setAttrSuggestions([]);
    } catch (err) {
      warn(err instanceof Error ? err.message : "Could not reveal the answer. Try again.");
    } finally {
      setShowGiveUpConfirm(false);
    }
  }

  // ── Clue Ladder (next clue on request) ─────────────────────────────────────
  async function handleClue() {
    setMenuOpen(false);
    if (!dayState || clueLoading || isGameOver) return;

    setClueLoading(true);
    try {
      const next = await getClue(clues.length + 1);
      const newState: DayState = { ...dayState, clues: [...clues, next] };
      setDayState(newState);
      saveDayState(newState);
      setStatusMessage("");
      setIsWarning(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      warn(message === "No such clue." ? "No more clues. Time to make a guess!" : message || "Could not load a clue.");
    } finally {
      setClueLoading(false);
    }
  }

  const listboxId = "mg-suggestions";
  const unlockedCaseCount = [
    Boolean(caseFile.director),
    caseFile.cast.length > 0,
    Boolean(yearWindow),
    caseFile.genres.length > 0,
    Boolean(caseFile.language),
  ].filter(Boolean).length;

  const isPureModeActive = !scoreBreakdown.usedCaseFile;

  return (
    <div className="mg-container">
      <main className="mg-main">
        {/* Physical Curved Black Bezel Framing the CRT Display */}
        <div className="mg-console-frame">
          {/* SVG Definitions for CRT Barrel/Scoop Clip Path */}
          <svg width="0" height="0" className="mg-crt-svg-defs" aria-hidden="true">
            <defs>
              <clipPath id="mg-crt-scoop-clip" clipPathUnits="objectBoundingBox">
                <path d="M 0.0540 0.0320 Q 0.5000 -0.0160 0.9460 0.0320 Q 0.9700 0.0320 0.9700 0.0560 Q 1.0140 0.5000 0.9700 0.9440 Q 0.9700 0.9680 0.9460 0.9680 Q 0.5000 1.0160 0.0540 0.9680 Q 0.0300 0.9680 0.0300 0.9440 Q -0.0140 0.5000 0.0300 0.0560 Q 0.0300 0.0320 0.0540 0.0320 Z" />
              </clipPath>
            </defs>
          </svg>

          <div className={pulse ? "mg-screen mg-screen-pulse" : "mg-screen"}>
            {/* Locked Viewport Background Layer (Zero Zoom / Zero Drift) */}
            <div className="mg-screen-bg" aria-hidden="true" />

            <div className="mg-screen-inner">
              {/* ── Retro Top Status Bar: Signal + Brand + *AURA | Date + Battery ── */}
              <header className="mg-screen-topbar">
                  <div className="mg-status-left">
                    <svg
                      className="mg-signal-svg"
                      width="24"
                      height="15"
                      viewBox="0 0 20 14"
                      fill="none"
                      aria-hidden="true"
                    >
                      <rect x="1" y="10" width="3" height="4" fill="white" />
                      <rect x="6" y="7" width="3" height="7" fill="white" />
                      <rect x="11" y="4" width="3" height="10" fill="white" />
                      <rect x="16" y="1" width="3" height="13" fill="white" />
                    </svg>
                    <span className="mg-logo-text">MOVIEGOBLIN</span>
                    <span className="mg-aura-pill">
                      <span className="mg-aura-star">✦</span>AURA
                    </span>
                  </div>

                  <div className="mg-status-right">
                    <span className="mg-date-text">
                      {dailyGame ? formatPuzzleDate(dailyGame.date).toUpperCase() : "NOV 29, 2026"}
                    </span>
                    <svg
                      className="mg-battery-svg"
                      width="34"
                      height="15"
                      viewBox="0 0 32 14"
                      fill="none"
                      aria-hidden="true"
                    >
                      <rect x="0.5" y="0.5" width="27" height="13" rx="2" stroke="white" strokeWidth="1.5" />
                      <rect x="28.5" y="4" width="2.5" height="6" rx="1" fill="white" />
                      <rect x="3" y="2.5" width="4.5" height="9" rx="1" fill="#38EF7D" />
                      <rect x="9" y="2.5" width="4.5" height="9" rx="1" fill="#38EF7D" />
                      <rect x="15" y="2.5" width="4.5" height="9" rx="1" fill="#38EF7D" />
                      <rect x="21" y="2.5" width="4.5" height="9" rx="1" fill="#38EF7D" />
                    </svg>
                  </div>
                </header>

                {/* ── Scroll-Safe Middle Stage (Zero Clipping on Win/Loss Showcase) ── */}
                <div className={isGameOver ? "mg-screen-stage is-game-over" : "mg-screen-stage"}>
                  {/* ── Top Hero Zone: Gold 3D Tagline + Primary Search Command Bar ── */}
                  <div className="mg-top-command">
                    {!isGameOver && (
                      <div className="mg-hero">
                        <h1 className="mg-heading">
                          YOU KNOW THE MOVIE. YOU JUST DON&apos;T KNOW IT YET.
                        </h1>
                      </div>
                    )}

                  {/* Server Error */}
                  {serverError && (
                    <div className="mg-banner mg-banner-error" role="alert">
                      <p className="mg-banner-title">Signal lost</p>
                      <p className="mg-banner-desc">{serverError}</p>
                      <button className="mg-btn-retry" onClick={() => void fetchDailyPuzzle()} type="button">
                        Retry
                      </button>
                    </div>
                  )}

                  {/* Solved — Two-sided flip score card */}
                  {!serverError && dayState?.solved && (
                    <div className="mg-banner mg-banner-win" role="status">
                      <div className="mg-banner-body">
                        <div className="mg-win-header">
                          <div className="mg-win-info">
                            <div className="mg-win-info-top">
                              <p className="mg-banner-title">
                                Solved in {guesses.length} {guesses.length === 1 ? "guess" : "guesses"}!
                              </p>
                              {dayState.revealedAnswer && <AnswerCard answer={dayState.revealedAnswer} />}
                            </div>
                            <VictoryStickerDeck
                              breakdown={scoreBreakdown}
                              solved
                              guessCount={guesses.length}
                              cluesUsed={clues.length}
                              dateLabel={formatPuzzleDate(dailyGame ? dailyGame.date : dayState.date)}
                              answer={dayState.revealedAnswer}
                            />
                          </div>
                          <ScoreCard
                            breakdown={scoreBreakdown}
                            answer={dayState.revealedAnswer}
                            dateLabel={formatPuzzleDate(dailyGame ? dailyGame.date : dayState.date)}
                            solved
                            copied={copiedShare}
                            onShare={() => void handleShareScore()}
                            onReset={handleResetPuzzle}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Gave up: answer revealed */}
                  {!serverError && dayState?.surrendered && !dayState.solved && (
                    <div className="mg-banner mg-banner-neutral" role="status">
                      <div className="mg-banner-body">
                        <div className="mg-win-header">
                          <div className="mg-win-info">
                            <div className="mg-win-info-top">
                              <p className="mg-banner-title">The answer was</p>
                              {dayState.revealedAnswer ? (
                                <AnswerCard answer={dayState.revealedAnswer} />
                              ) : (
                                <p className="mg-banner-desc">You gave up today. Come back tomorrow for a new film.</p>
                              )}
                            </div>
                            <VictoryStickerDeck
                              breakdown={scoreBreakdown}
                              solved={false}
                              guessCount={guesses.length}
                              cluesUsed={clues.length}
                              dateLabel={formatPuzzleDate(dailyGame ? dailyGame.date : dayState.date)}
                              answer={dayState.revealedAnswer}
                            />
                          </div>
                          <ScoreCard
                            breakdown={scoreBreakdown}
                            answer={dayState.revealedAnswer}
                            dateLabel={formatPuzzleDate(dailyGame ? dailyGame.date : dayState.date)}
                            solved={false}
                            copied={copiedShare}
                            onShare={() => void handleShareScore()}
                            onReset={handleResetPuzzle}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Search combobox: movies (from 1st letter) + Director / Actor / Year / Genre / Language */}
                  {!isGameOver && (
                    <form className="mg-search-form" onSubmit={(e) => void handleSubmit(e)} noValidate autoComplete="off">
                      <div className="mg-search-bar">
                        <div className="mg-combobox" ref={comboRef}>
                          <input
                            ref={inputRef}
                            id="movie_goblin_guess_input"
                            name="movie_goblin_guess_input"
                            className="mg-input"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            data-lpignore="true"
                            data-form-type="other"
                            disabled={!canGuess && !submitting}
                            onChange={(e) => handleInputChange(e.target.value)}
                            onFocus={() => setListOpen(true)}
                            onKeyDown={handleInputKeyDown}
                            placeholder={
                              loading ? "Tuning in..." : "Search movie, director, actor, year, genre, language..."
                            }
                            value={query}
                            aria-label="Movie guess"
                            role="combobox"
                            aria-expanded={listOpen && combinedOptions.length > 0}
                            aria-controls={listboxId}
                            aria-autocomplete="list"
                            aria-activedescendant={activeIdx >= 0 ? `${listboxId}-${activeIdx}` : undefined}
                          />
                          {query.length > 0 && (
                            <button
                              type="button"
                              className="mg-input-clear"
                              onClick={() => {
                                handleInputChange("");
                                inputRef.current?.focus();
                              }}
                              aria-label="Clear input"
                            >
                              ✕
                            </button>
                          )}
                          {listOpen && query.trim().length >= 1 && (
                            <ul className="mg-suggestions" id={listboxId} role="listbox">
                              {combinedOptions.length === 0 ? (
                                <li className="mg-suggestion-empty" role="presentation">
                                  {searching ? "Searching catalog..." : "No matching movie in catalog"}
                                </li>
                              ) : (
                                combinedOptions.map((opt, i) => {
                                  if (opt.type === "movie") {
                                    const s = opt.movie;
                                    const already = guessedLabels.has(s.label);
                                    const sub = [
                                      s.originalTitle && s.originalTitle !== s.title ? s.originalTitle : null,
                                      s.director ?? null,
                                      s.language ?? null,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ");

                                    return (
                                      <li
                                        key={`movie-${s.label}`}
                                        id={`${listboxId}-${i}`}
                                        role="option"
                                        aria-selected={i === activeIdx}
                                        aria-disabled={already}
                                        className={[
                                          "mg-suggestion",
                                          i === activeIdx ? "is-active" : "",
                                          already ? "is-guessed" : "",
                                        ]
                                          .filter(Boolean)
                                          .join(" ")}
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          if (pickMovieSuggestion(s)) {
                                            void submitSelection(s);
                                          }
                                        }}
                                        onMouseEnter={() => setActiveIdx(i)}
                                      >
                                        <div className="mg-suggestion-left-wrap">
                                          {(() => {
                                            const posterSrc = s.poster_url || findLocalPoster(s.label, s.year);
                                            if (!posterSrc) return null;
                                            return (
                                              <div className="mg-suggestion-thumb-wrap">
                                                <img
                                                  src={posterSrc}
                                                  alt=""
                                                  className="mg-suggestion-thumb"
                                                  loading="lazy"
                                                  referrerPolicy="no-referrer"
                                                  onError={(e) => {
                                                    const wrap = (e.currentTarget as HTMLElement).closest(".mg-suggestion-thumb-wrap") as HTMLElement | null;
                                                    if (wrap) wrap.style.display = "none";
                                                  }}
                                                />
                                              </div>
                                            );
                                          })()}
                                          <div className="mg-suggestion-main">
                                            <span className="mg-suggestion-title">{s.title}</span>
                                            {sub && <span className="mg-suggestion-sub">{sub}</span>}
                                          </div>
                                        </div>
                                        <span className="mg-suggestion-year">{already ? "guessed" : s.year}</span>
                                      </li>
                                    );
                                  }

                                  const a = opt.attr;
                                  return (
                                    <li
                                      key={`attr-${a.kind}-${a.value}`}
                                      id={`${listboxId}-${i}`}
                                      role="option"
                                      aria-selected={i === activeIdx}
                                      className={["mg-suggestion", "mg-suggestion-attr", i === activeIdx ? "is-active" : ""]
                                        .filter(Boolean)
                                        .join(" ")}
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        void pickAttributeSuggestion(a);
                                      }}
                                      onMouseEnter={() => setActiveIdx(i)}
                                    >
                                      <div className="mg-suggestion-attr-left">
                                        <span className="mg-badge is-found">{attrBadgeCode(a.kind)}</span>
                                        <span className="mg-suggestion-title">{a.label}</span>
                                      </div>
                                      <span className="mg-suggestion-year">check</span>
                                    </li>
                                  );
                                })
                              )}
                            </ul>
                          )}
                        </div>

                        <div className="mg-search-actions">
                          <button
                            className="mg-btn-guess"
                            disabled={!canGuess || (!selected && combinedOptions.length === 0)}
                            type="submit"
                          >
                            {submitting ? "..." : "GUESS"}
                          </button>

                          {/* Three-dot options menu: Case File, Clue, and Give Up */}
                          <div className="mg-menu-anchor" ref={menuRef}>
                            <button
                              className="mg-btn-dots"
                              onClick={() => setMenuOpen((o) => !o)}
                              type="button"
                              aria-label="Options"
                              aria-expanded={menuOpen}
                              aria-haspopup="menu"
                            >
                              •••
                            </button>
                            {menuOpen && (
                              <div className="mg-dropdown-menu" role="menu">
                                <button
                                  className="mg-dropdown-item"
                                  onClick={caseFileVisible ? handleHideCaseFileOption : handleToggleCaseFile}
                                  type="button"
                                  role="menuitem"
                                >
                                  {caseFileVisible ? "🔒 Hide Case File (+300 PTS)" : "📂 Open Case File"}
                                </button>
                                <button
                                  className="mg-dropdown-item"
                                  onClick={() => void handleClue()}
                                  type="button"
                                  role="menuitem"
                                  disabled={clueLoading}
                                >
                                  Clue{clues.length > 0 ? ` (${clues.length} used)` : ""}
                                </button>
                                <button
                                  className="mg-dropdown-item mg-dropdown-danger"
                                  onClick={handleGiveUpClick}
                                  type="button"
                                  role="menuitem"
                                >
                                  Give Up
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {statusMessage && (
                        <p className={isWarning ? "mg-status-msg mg-status-warn" : "mg-status-msg"} aria-live="polite">
                          {statusMessage}
                        </p>
                      )}
                    </form>
                  )}
                </div>

                {/* ── Main Console Workspace (Case File Dossier Bar + Guess History Log) ── */}
                {!serverError && (
                  <div className="mg-workspace">
                    {/* Sleek, prominent Case File Bar */}
                    <section className="mg-casefile-section" aria-label="Detective Case File">
                      <button
                        type="button"
                        className={`mg-casefile-bar ${caseFileVisible ? "is-open" : "is-closed"}`}
                        onClick={caseFileVisible ? handleHideCaseFileOption : handleToggleCaseFile}
                        aria-expanded={caseFileVisible}
                      >
                        <div className="mg-casefile-bar-left">
                          <span className="mg-casefile-bar-icon" aria-hidden="true">
                            {caseFileVisible ? "📂" : "📁"}
                          </span>
                          <span className="mg-casefile-bar-title">CASE FILE</span>
                          <span className="mg-casefile-bar-badge mg-badge-uncovered">
                            {unlockedCaseCount}/5 UNCOVERED
                          </span>
                          <span className="mg-casefile-bar-badge mg-badge-secret">TOP SECRET</span>
                        </div>
                        <div className="mg-casefile-bar-right">
                          {!caseFileVisible ? (
                            <span className="mg-casefile-bar-badge mg-badge-bonus">🔒 +300 PURE BONUS</span>
                          ) : (
                            <span className="mg-casefile-bar-badge mg-badge-revealed">CLUES REVEALED</span>
                          )}
                          <span className="mg-casefile-bar-action">
                            {caseFileVisible ? "HIDE ^" : "OPEN v"}
                          </span>
                        </div>
                      </button>

                      {caseFileVisible && (
                        <div className="mg-casefile-drawer">
                          <div className="mg-casefile-drawer-header">
                            <span className="mg-casefile-drawer-title">
                              + CLASSIFIED DOSSIER // DECRYPTED EVIDENCE BOARD
                            </span>
                            <span className="mg-casefile-drawer-status">
                              {unlockedCaseCount}/5 INTEL CHANNELS
                            </span>
                          </div>

                          <div className="mg-casefile-grid">
                            {/* Card 1: Director / Auteur */}
                            <div className="mg-case-row mg-case-row-third">
                              <div className="mg-case-header">
                                <span className="mg-badge-square">D</span>
                                <span className="mg-case-label">AUTEUR / DIRECTOR</span>
                              </div>
                              <div className="mg-case-body">
                                <span className={caseFile.director ? "mg-case-val is-revealed" : "mg-case-val is-classified"}>
                                  {caseFile.director ?? "PROFILE CLASSIFIED ?????"}
                                </span>
                              </div>
                            </div>

                            {/* Card 2: Release Year / Chronology */}
                            <div className="mg-case-row mg-case-row-third">
                              <div className="mg-case-header">
                                <span className="mg-badge-square">YR</span>
                                <span className="mg-case-label">CHRONOLOGY</span>
                              </div>
                              <div className="mg-case-body mg-case-body-split">
                                <span className={yearWindow ? "mg-case-val is-revealed" : "mg-case-val is-classified"}>
                                  {yearWindow ?? "1999"}
                                </span>
                                <span className="mg-case-pill-green">RADAR PINPOINTED</span>
                              </div>
                            </div>

                            {/* Card 3: Language / Audio */}
                            <div className="mg-case-row mg-case-row-third">
                              <div className="mg-case-header">
                                <span className="mg-badge-square">LG</span>
                                <span className="mg-case-label">DIRECT / AUDIO</span>
                              </div>
                              <div className="mg-case-body mg-case-body-split">
                                <span className={caseFile.language ? "mg-case-val is-revealed" : "mg-case-val is-classified"}>
                                  {caseFile.language ? `${caseFile.language.toUpperCase()} - ORIGINAL` : "ENGLISH - ORIGINAL"}
                                </span>
                                <span className="mg-case-pill-green">VERIFIED</span>
                              </div>
                            </div>

                            {/* Card 4: Cast Ensemble */}
                            <div className="mg-case-row mg-case-row-cast">
                              <div className="mg-case-header">
                                <span className="mg-badge-square">+</span>
                                <span className="mg-case-label">KEY CAST ENSEMBLE</span>
                              </div>
                              <div className="mg-case-body">
                                <span className={caseFile.cast.length > 0 ? "mg-case-val is-revealed" : "mg-case-val is-classified"}>
                                  {caseFile.cast.length > 0 ? caseFile.cast.slice(0, 3).join(", ") : "ACTOR DOSSIER SEALED [???]"}
                                </span>
                              </div>
                            </div>

                            {/* Card 5: Thematic Genre Spectrum */}
                            <div className="mg-case-row mg-case-row-genre">
                              <div className="mg-case-header">
                                <span className="mg-badge-square">GN</span>
                                <span className="mg-case-label">THEMATIC SPECTRUM</span>
                              </div>
                              <div className="mg-case-body">
                                {caseFile.genres.length > 0 ? (
                                  <div className="mg-case-genres">
                                    {caseFile.genres.map((g) => (
                                      <span key={g} className="mg-case-genre-pill">{g}</span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="mg-case-val is-classified">GENRE MATRIX UNMAPPED</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </section>

                    {/* Clues revealed so far */}
                    {clues.length > 0 && (
                      <div className="mg-clues-section" aria-label="Progressive Clues">
                        {clues.map((c) => (
                          <div key={c.n} className="mg-clue-item">
                            <span className="mg-clue-badge">
                              CLUE {c.n}/{c.total} • {c.label.toUpperCase()}
                            </span>
                            <span className="mg-clue-body">{c.text}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Guess History Log */}
                    <section className="mg-history-section" aria-label="Guess history">
                      <div className="mg-history-header">
                        <div className="mg-history-header-left">
                          <span className="mg-history-radar-dot" aria-hidden="true" />
                          <span className="mg-history-title">
                            RADAR LOG // {guesses.length} {guesses.length === 1 ? "GUESS LOGGED" : "GUESSES LOGGED"}
                          </span>
                        </div>
                        <div className="mg-history-header-right">
                          <span className="mg-history-top-score">
                            TOP PROXIMITY: <strong className="mg-proximity-cyan">{bestSimilarity >= 0 ? `${bestSimilarity}%` : "--"}</strong> FOR GUESS FOR INTEL.
                          </span>
                        </div>
                      </div>

                      {guesses.length > 0 ? (
                        <div className="mg-history-list">
                          {[...guesses].reverse().map((item, revIdx) => {
                            const originalIndex = guesses.length - revIdx;
                            const h = item.hints;
                            const filled = Math.round((item.similarity / 100) * SCORE_SEGMENTS);
                            const isBest = !item.isCorrect && item.similarity === bestSimilarity && bestSimilarity >= 0;
                            const warmth = getWarmthTier(item.similarity, item.isCorrect);
                            const yearClue = h ? formatYearClue(h.year) : null;
                            const isExpanded = expandedGuessIndex === originalIndex;
                            const guessPoster = item.poster_url || findLocalPoster(item.matchedTitle || item.guess);

                            return (
                              <div
                                key={`guess-${originalIndex}-${item.guess}`}
                                className={`mg-guess-card ${item.isCorrect ? "is-correct" : ""} ${isExpanded ? "is-expanded" : ""}`}
                              >
                                <div
                                  className="mg-guess-card-top"
                                  onClick={() => setExpandedGuessIndex((cur) => cur === originalIndex ? null : originalIndex)}
                                  role="button"
                                  tabIndex={0}
                                  aria-expanded={isExpanded}
                                  aria-label={`Guess ${originalIndex}: ${item.matchedTitle || item.guess}, ${item.similarity}% match. Tap to inspect radar breakdown.`}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      setExpandedGuessIndex((cur) => cur === originalIndex ? null : originalIndex);
                                    }
                                  }}
                                >
                                  <div className="mg-guess-top-left">
                                    <span className="mg-guess-index">{String(originalIndex).padStart(2, "0")}</span>
                                    {guessPoster && (
                                      <div className="mg-guess-thumb-wrap">
                                        <img
                                          src={guessPoster}
                                          alt=""
                                          className="mg-guess-thumb"
                                          loading="lazy"
                                          referrerPolicy="no-referrer"
                                          onError={(e) => {
                                            const wrap = (e.currentTarget as HTMLElement).closest(".mg-guess-thumb-wrap") as HTMLElement | null;
                                            if (wrap) wrap.style.display = "none";
                                          }}
                                        />
                                      </div>
                                    )}
                                    <div className="mg-guess-title-group">
                                      <div className="mg-guess-title-row">
                                        <span className="mg-guess-title" title={item.matchedTitle || item.guess}>
                                          {item.matchedTitle || item.guess}
                                        </span>
                                        {isBest && <span className="mg-best-tag">TOP MATCH</span>}
                                        <span className={`mg-warmth-pill ${warmth.badgeClass}`}>
                                          <span className="mg-warmth-icon">{warmth.icon}</span>
                                          <span>{warmth.label}</span>
                                        </span>
                                      </div>

                                      {/* Tactical Clue Chips (Always visible when hints present) */}
                                      {h && (caseFileVisible || isGameOver) && (
                                        <div className="mg-guess-clue-bar">
                                          {yearClue && (
                                            <span className={`mg-guess-chip mg-chip-year ${yearClue.badgeClass}`} title={yearClue.detailText}>
                                              <span className="mg-chip-icon">{yearClue.symbol}</span>
                                              <span className="mg-chip-text">{yearClue.shortLabel}</span>
                                            </span>
                                          )}

                                          {h.director && (
                                            <span className="mg-guess-chip mg-chip-director is-match" title={`Same director: ${h.director}`}>
                                              <span className="mg-chip-icon">🎬</span>
                                              <span className="mg-chip-text">AUTEUR: {h.director}</span>
                                            </span>
                                          )}

                                          {h.cast.length > 0 && (
                                            <span className="mg-guess-chip mg-chip-cast is-match" title={`Shared cast: ${h.cast.join(", ")}`}>
                                              <span className="mg-chip-icon">👥</span>
                                              <span className="mg-chip-text">
                                                CAST: {h.cast.slice(0, 2).join(", ")}
                                                {h.cast.length > 2 ? ` (+${h.cast.length - 2})` : ""}
                                              </span>
                                            </span>
                                          )}

                                          {h.genres.length > 0 && (
                                            <span className="mg-guess-chip mg-chip-genre" title={`Shared genres: ${h.genres.join(", ")}`}>
                                              <span className="mg-chip-icon">🏷️</span>
                                              <span className="mg-chip-text">{h.genres.slice(0, 2).join(" · ")}</span>
                                            </span>
                                          )}

                                          {h.language && (
                                            <span className="mg-guess-chip mg-chip-lang" title={`Language: ${h.language}`}>
                                              <span className="mg-chip-icon">🌐</span>
                                              <span className="mg-chip-text">{h.language}</span>
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <div className="mg-guess-top-right">
                                    <div className={`mg-proximity-bar ${warmth.badgeClass}`} aria-hidden="true">
                                      {Array.from({ length: SCORE_SEGMENTS }, (_, i) => (
                                        <span
                                          key={i}
                                          className={i < filled ? `mg-proximity-seg is-filled ${warmth.badgeClass}` : "mg-proximity-seg"}
                                        />
                                      ))}
                                    </div>
                                    <span className={`mg-guess-score ${warmth.badgeClass}`}>{item.similarity}%</span>
                                    <span className="mg-guess-expand-pill">
                                      {isExpanded ? "▲ INTEL" : "> INTEL"}
                                    </span>
                                  </div>
                                </div>

                                {/* Expanded Tactical Intel Drawer */}
                                {isExpanded && (
                                  <div className="mg-guess-drawer">
                                    <div className="mg-guess-drawer-header">
                                      <span className="mg-drawer-kicker">★ TACTICAL RADAR INTEL · COMPARATIVE TELEMETRY</span>
                                      <span className="mg-drawer-status" style={{ color: warmth.color }}>
                                        {warmth.icon} {warmth.label} ({item.similarity}%)
                                      </span>
                                    </div>

                                    <div className="mg-guess-drawer-grid">
                                      {/* Year Timeline Intel */}
                                      {yearClue && (
                                        <div className="mg-drawer-cell">
                                          <span className="mg-drawer-cell-label">CHRONOLOGY MATRIX</span>
                                          <div className="mg-drawer-cell-val">
                                            <span className="mg-drawer-cell-headline">{yearClue.shortLabel}</span>
                                            <span className="mg-drawer-cell-desc">{yearClue.detailText}</span>
                                          </div>
                                        </div>
                                      )}

                                      {/* Director Intel */}
                                      <div className="mg-drawer-cell">
                                        <span className="mg-drawer-cell-label">AUTEUR / DIRECTOR</span>
                                        <div className="mg-drawer-cell-val">
                                          {h?.director ? (
                                            <>
                                              <span className="mg-drawer-cell-headline is-match">✓ {h.director}</span>
                                              <span className="mg-drawer-cell-desc">Matches target movie director exactly!</span>
                                            </>
                                          ) : (
                                            <>
                                              <span className="mg-drawer-cell-headline is-diff">≠ DISTINCT AUTEUR</span>
                                              <span className="mg-drawer-cell-desc">Target movie is directed by a different filmmaker.</span>
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      {/* Cast Intel */}
                                      <div className="mg-drawer-cell">
                                        <span className="mg-drawer-cell-label">ENSEMBLE CAST OVERLAP</span>
                                        <div className="mg-drawer-cell-val">
                                          {h?.cast && h.cast.length > 0 ? (
                                            <>
                                              <div className="mg-drawer-actors">
                                                {h.cast.map((actor) => (
                                                  <span key={actor} className="mg-drawer-actor-pill">
                                                    ★ {actor}
                                                  </span>
                                                ))}
                                              </div>
                                              <span className="mg-drawer-cell-desc">
                                                {h.cast.length} shared ensemble actor{h.cast.length === 1 ? "" : "s"} intercepted!
                                              </span>
                                            </>
                                          ) : (
                                            <>
                                              <span className="mg-drawer-cell-headline is-diff">NO COMMON ACTORS RECORDED</span>
                                              <span className="mg-drawer-cell-desc">Zero overlapping cast members between these films.</span>
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      {/* Genres Intel */}
                                      <div className="mg-drawer-cell">
                                        <span className="mg-drawer-cell-label">THEMATIC SPECTRUM</span>
                                        <div className="mg-drawer-cell-val">
                                          {h?.genres && h.genres.length > 0 ? (
                                            <>
                                              <div className="mg-drawer-genres">
                                                {h.genres.map((g) => (
                                                  <span key={g} className="mg-drawer-genre-pill">
                                                    {g}
                                                  </span>
                                                ))}
                                              </div>
                                              <span className="mg-drawer-cell-desc">Shared genre DNA matches today's secret film.</span>
                                            </>
                                          ) : (
                                            <>
                                              <span className="mg-drawer-cell-headline is-diff">GENRES DISTINCT</span>
                                              <span className="mg-drawer-cell-desc">Different genre classification than target film.</span>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="mg-guess-drawer-footer">
                                      <span className="mg-drawer-advice-label">DETECTIVE BRIEFING:</span>
                                      <span className="mg-drawer-advice-text">{warmth.guidance}</span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mg-empty-state">
                          <p className="mg-empty-headline">READY FOR YOUR FIRST GUESS</p>
                          <p className="mg-empty-sub">
                            Type any movie title above to uncover match similarity and clue hints!
                          </p>
                        </div>
                      )}
                    </section>
                  </div>
                )}
                </div>

                {/* ── Bottom Console Softkey Bar ── */}
                <footer className="mg-softkey-bar">
                  <button className="mg-softkey-btn" onClick={() => setShowHowToPlay(true)} type="button">
                    HOW TO PLAY
                  </button>
                  <button
                    type="button"
                    className="mg-softkey-streak"
                    onClick={() => setShowStats(true)}
                    title="View Career Stats, High Score & Streak"
                  >
                    <span className="mg-streak-bars" aria-hidden="true">
                      <i className="is-lit" />
                      <i className="is-lit" />
                      <i className="is-lit" />
                      <i className="is-lit" />
                    </span>
                    <span className="mg-softkey-streak-text">
                      STREAK: {stats.currentStreak} - {stats.won} SOLVED
                    </span>
                  </button>
                  <button
                    className="mg-softkey-btn"
                    onClick={() => (!isGameOver ? void handleClue() : setShowStats(true))}
                    disabled={!isGameOver && clueLoading}
                    type="button"
                  >
                    {!isGameOver ? `CLUE (${clues.length})` : "STATS"}
                  </button>
                </footer>
              </div>
            </div>

            {/* Authentic 4-Sided Curved CRT Television Bezel Overlay */}
            <svg
              className="mg-crt-scoop-bezel"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {/* Outer TV cabinet bevel framing that covers the area outside the scooped CRT curve */}
              <path
                fillRule="evenodd"
                d="M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z M 54 32 Q 500 -16 946 32 Q 970 32 970 56 Q 1014 500 970 944 Q 970 968 946 968 Q 500 1016 54 968 Q 30 968 30 944 Q -14 500 30 56 Q 30 32 54 32 Z"
                fill="#0d0d12"
              />
              {/* Deep Black CRT Physical Bulb Contour Border (Curved along all 4 sides) */}
              <path
                d="M 54 32 Q 500 -16 946 32 Q 970 32 970 56 Q 1014 500 970 944 Q 970 968 946 968 Q 500 1016 54 968 Q 30 968 30 944 Q -14 500 30 56 Q 30 32 54 32 Z"
                fill="none"
                stroke="#000000"
                strokeWidth="5"
                vectorEffect="non-scaling-stroke"
              />
              {/* Inner Chromatic Refraction / Phosphor Glow Line along the 4-sided curve */}
              <path
                d="M 54 32 Q 500 -16 946 32 Q 970 32 970 56 Q 1014 500 970 944 Q 970 968 946 968 Q 500 1016 54 968 Q 30 968 30 944 Q -14 500 30 56 Q 30 32 54 32 Z"
                fill="none"
                stroke="rgba(92, 148, 252, 0.45)"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
      </main>

      {/* ── Comprehensive Operator Manual (How to Play Modal) ── */}
      {showHowToPlay && (
        <div className="mg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="how-title">
          <div className="mg-modal-card mg-modal-howto">
            <button className="mg-modal-close" onClick={() => setShowHowToPlay(false)} type="button" aria-label="Close">
              ✕
            </button>
            <div className="mg-modal-kicker">MG-84 OPERATOR&apos;S MANUAL</div>
            <h2 id="how-title" className="mg-modal-heading">How to Play MovieGoblin</h2>

            <div className="mg-modal-content">
              <div className="mg-howto-steps">
                <div className="mg-howto-step">
                  <span className="mg-step-num">01</span>
                  <div>
                    <strong>Make a Guess &amp; Daily Movie Selection</strong>
                    <p>
                      Type any movie title (starting from 1 letter) to guess. MovieGoblin features a curated, unpredictable rotation of English &amp; World Cinema masterpieces alongside iconic Tollywood (Telugu) blockbusters &amp; classics. Our intelligent daily algorithm guarantees <strong>no movie or director ever repeats from today to tomorrow</strong>!
                    </p>
                  </div>
                </div>

                <div className="mg-howto-step mg-howto-step-highlight">
                  <span className="mg-step-num">★</span>
                  <div>
                    <strong>Option: Hide Case File for Extra Points (+300 PTS)</strong>
                    <p>
                      Want to make your deduction more challenging and score more points? Use the <strong>Hide Case File</strong> option!
                      If you deduce and solve today&apos;s film while keeping the Case File hidden (without viewing Director, Cast, Year, Genre, or Language clues), an extra <strong>+300 BONUS POINTS</strong> are added to your final score card!
                      Prefer clues? You can open the Case File anytime, or re-hide it to re-lock the +300 bonus.
                    </p>
                  </div>
                </div>

                <div className="mg-howto-step">
                  <span className="mg-step-num">02</span>
                  <div>
                    <strong>Match % Proximity &amp; Warmth</strong>
                    <p>
                      Every guess returns a calibrated <strong>0%–99% Match Score</strong> measuring semantic similarity across plot themes, genre, release era, director, cast, language, and franchise. Reach <strong>100%</strong> to win!
                    </p>
                  </div>
                </div>

                <div className="mg-howto-step">
                  <span className="mg-step-num">03</span>
                  <div>
                    <strong>Direct Attribute Verification</strong>
                    <p>
                      Want to test a hunch? Type any <strong>Director</strong>, <strong>Actor</strong>, <strong>Release Year</strong>, <strong>Genre</strong>, or <strong>Language</strong> into the search box and click <strong>check</strong> to immediately confirm if it belongs to today&apos;s film (this automatically opens your Case File).
                    </p>
                  </div>
                </div>

                <div className="mg-howto-step">
                  <span className="mg-step-num">04</span>
                  <div>
                    <strong>Progressive Clue Ladder</strong>
                    <p>
                      Need an extra nudge? Press <strong>Clue</strong> at the bottom-right to unlock up to 6 progressive hints: <em>Genre → Decade Era → Language/Runtime → Director Initials → Lead Actor&apos;s First Name → Masked Plot → Exact Release Year</em>.
                    </p>
                  </div>
                </div>
              </div>

              {/* Point Scoring & Rank Breakdown */}
              <div className="mg-scoring-guide">
                <div className="mg-legend-title">Console Point Scoring (Up to 1,500 PTS)</div>
                <div className="mg-scoring-grid">
                  <div className="mg-scoring-item">
                    <span className="mg-scoring-pts">+500 PTS</span>
                    <span className="mg-scoring-desc"><strong>Base Solve</strong> — Awarded for naming today&apos;s movie</span>
                  </div>
                  <div className="mg-scoring-item">
                    <span className="mg-scoring-pts">+500 PTS</span>
                    <span className="mg-scoring-desc"><strong>Guess Efficiency</strong> — -45 pts per extra guess (min +100)</span>
                  </div>
                  <div className="mg-scoring-item is-highlight">
                    <span className="mg-scoring-pts">+300 PTS</span>
                    <span className="mg-scoring-desc"><strong>Case File Hidden Bonus</strong> — Solve with Case File hidden!</span>
                  </div>
                  <div className="mg-scoring-item">
                    <span className="mg-scoring-pts">+200 PTS</span>
                    <span className="mg-scoring-desc"><strong>No Clues Bonus</strong> — -50 pts per progressive Clue used</span>
                  </div>
                </div>
                <div className="mg-ranks-bar">
                  <span>RANKS:</span>
                  <strong>S+ (1350+)</strong>
                  <strong>S (1150+)</strong>
                  <strong>A (950+)</strong>
                  <strong>B (750+)</strong>
                  <strong>C (&lt;750)</strong>
                </div>
              </div>

              {/* Case File Badge Decoder */}
              <div className="mg-legend">
                <div className="mg-legend-title">Case File Badge Decoder</div>
                <div className="mg-legend-grid">
                  <div className="mg-legend-row">
                    <span className="mg-badge mg-badge-d is-found">D</span>
                    <span><strong>Director</strong> confirmed match</span>
                  </div>
                  <div className="mg-legend-row">
                    <span className="mg-badge mg-badge-star is-found">★2</span>
                    <span>Shared <strong>Actors</strong> in cast</span>
                  </div>
                  <div className="mg-legend-row">
                    <span className="mg-badge mg-badge-year is-found">▲ 1994</span>
                    <span>Released <strong>after</strong> 1994 (▼ before, = exact)</span>
                  </div>
                  <div className="mg-legend-row">
                    <span className="mg-badge is-found">GN / LG</span>
                    <span>Matching <strong>Genre</strong> or <strong>Language</strong></span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Career Stats, Streak & High Score Modal ── */}
      {showStats && (
        <div className="mg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="stats-title">
          <div className="mg-modal-card">
            <button className="mg-modal-close" onClick={() => setShowStats(false)} type="button" aria-label="Close">
              ✕
            </button>
            <div className="mg-modal-kicker">OPERATOR RECORD</div>
            <h2 id="stats-title" className="mg-modal-heading">Streak &amp; Career Score</h2>

            <div className="mg-streak-hero">
              <div className="mg-streak-hero-left">
                <span className="mg-streak-hero-num">{stats.currentStreak}</span>
                <span className="mg-streak-hero-label">Day Active Streak</span>
              </div>
              <div className="mg-streak-meter" aria-hidden="true">
                {Array.from({ length: 7 }, (_, i) => (
                  <span
                    key={i}
                    className={i < Math.min(7, stats.currentStreak) ? "mg-streak-cell is-active" : "mg-streak-cell"}
                  />
                ))}
              </div>
            </div>

            <div className="mg-stats-row">
              <div className="mg-stat-box">
                <strong>{stats.played}</strong>
                <span>Played</span>
              </div>
              <div className="mg-stat-box">
                <strong>{stats.won}</strong>
                <span>Solved</span>
              </div>
              <div className="mg-stat-box">
                <strong>{stats.played ? Math.round((stats.won / stats.played) * 100) : 0}%</strong>
                <span>Win Rate</span>
              </div>
              <div className="mg-stat-box">
                <strong>{stats.maxStreak}</strong>
                <span>Best Streak</span>
              </div>
            </div>

            <div className="mg-stats-row mg-stats-row-secondary">
              <div className="mg-stat-box">
                <strong>{stats.bestScore ?? 0}</strong>
                <span>Best Score</span>
              </div>
              <div className="mg-stat-box">
                <strong>{stats.totalScore ?? 0}</strong>
                <span>Total Points</span>
              </div>
              <div className="mg-stat-box">
                <strong>{stats.pureWins ?? 0}</strong>
                <span>Pure Wins (No Case File)</span>
              </div>
              <div className="mg-stat-box">
                <strong>{dayState?.solved ? scoreBreakdown.rank : "—"}</strong>
                <span>Today&apos;s Rank</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Give Up Confirmation Modal ── */}
      {showGiveUpConfirm && (
        <div className="mg-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="giveup-title">
          <div className="mg-modal-card mg-modal-small">
            <h2 id="giveup-title" className="mg-modal-heading">Give up today?</h2>
            <p className="mg-modal-text">
              We&apos;ll reveal today&apos;s movie and end this puzzle with 0 points. It counts as played and resets your streak.
            </p>
            <div className="mg-modal-buttons">
              <button className="mg-btn-secondary" onClick={() => setShowGiveUpConfirm(false)} type="button">
                Keep Guessing
              </button>
              <button className="mg-btn-danger" onClick={() => void handleConfirmGiveUp()} type="button">
                Reveal Answer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
