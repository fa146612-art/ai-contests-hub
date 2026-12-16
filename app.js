const STORAGE_TRACK_KEY = "ai_contest_radar_tracks_v1";
const STORAGE_MEMO_KEY = "ai_contest_radar_memos_v1";
const STORAGE_THEME_KEY = "ai_contest_radar_theme_v1";
const KST_ZONE = "Asia/Seoul";

const TRACK_SEQUENCE = ["", "interested", "wip", "submitted"];
const TRACK_LABELS = {
  "": "☆ 찜",
  interested: "★ 관심",
  wip: "🛠 제작중",
  submitted: "✅ 완료",
};

const state = {
  contests: [],
  otherFestivals: [],
  closedOrInactive: [],
  category: "all",
  search: "",
  sort: "deadline",
  chips: {
    soon: false,
    free: false,
    video: false,
    image: false,
    builder: false,
    credits: false,
    highprize: false,
    showExpired: false,
  },
  tracks: loadJson(STORAGE_TRACK_KEY, {}),
  memos: loadJson(STORAGE_MEMO_KEY, {}),
  activeDialogId: null,
};

function getItemCategories(c) {
  if (Array.isArray(c.categories) && c.categories.length > 0) return c.categories;
  if (c.category === "korea") return ["contest", "korea"];
  if (c.category === "platform" || c.category === "global") return ["contest"];
  if (c.category === "ongoing") return ["perk"];
  return [c.category || "contest"];
}

let temporalReady = false;

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 스토리지 제한 환경에서는 메모리 상태만 유지
  }
}

async function ensureTemporal() {
  if (typeof globalThis.Temporal !== "undefined") {
    temporalReady = true;
    return;
  }
  try {
    const mod = await import("https://esm.sh/temporal-polyfill@0.3.0");
    globalThis.Temporal = mod.Temporal;
    temporalReady = true;
  } catch {
    // 오프라인/CDN 차단 환경에서는 안전 폴백(Epoch 밀리초 비교) 사용
    temporalReady = false;
  }
}

function computeCountdown(contest) {
  if (!contest.deadline) {
    const cats = getItemCategories(contest);
    if (contest.statusType === "ongoing") {
      const label = cats.includes("ambassador")
        ? "앰배서더 상시"
        : cats.includes("grant")
          ? "그랜트 상시"
          : cats.includes("perk")
            ? "크레딧·툴 상시"
            : "상시 운영";
      return {
        expired: false,
        urgent: false,
        soon: false,
        daysLeft: 9999,
        sortMs: Number.MAX_SAFE_INTEGER - 1000,
        badgeText: label,
        badgeClass: "badge-open",
      };
    }
    return {
      expired: false,
      urgent: true,
      soon: true,
      daysLeft: 1,
      sortMs: Date.now() + 86400000,
      badgeText: cats.includes("ambassador") ? "선착순·심사 모집" : "마감 확인 필요",
      badgeClass: "badge-soon",
    };
  }

  if (temporalReady && typeof globalThis.Temporal !== "undefined") {
    try {
      const now = Temporal.Now.zonedDateTimeISO(KST_ZONE);
      const target = Temporal.Instant.from(contest.deadline).toZonedDateTimeISO(KST_ZONE);
      const diff = now.until(target, { largestUnit: "day", smallestUnit: "minute" });
      const totalHours = diff.days * 24 + diff.hours + diff.minutes / 60;

      if (diff.sign < 0) {
        return {
          expired: true,
          urgent: false,
          soon: false,
          daysLeft: -1,
          sortMs: Number.MAX_SAFE_INTEGER,
          badgeText: "마감됨",
          badgeClass: "badge-muted",
        };
      }

      if (totalHours < 24) {
        const formatted = formatKoreanDuration({ hours: diff.hours, minutes: diff.minutes });
        return {
          expired: false,
          urgent: true,
          soon: true,
          daysLeft: 0,
          sortMs: target.epochMilliseconds,
          badgeText: `임박 · ${formatted} 남음`,
          badgeClass: "badge-urgent",
        };
      }

      if (diff.days <= 7) {
        return {
          expired: false,
          urgent: diff.days <= 2,
          soon: true,
          daysLeft: diff.days,
          sortMs: target.epochMilliseconds,
          badgeText: `D-${diff.days} (${diff.hours}시간)`,
          badgeClass: diff.days <= 2 ? "badge-urgent" : "badge-soon",
        };
      }

      return {
        expired: false,
        urgent: false,
        soon: false,
        daysLeft: diff.days,
        sortMs: target.epochMilliseconds,
        badgeText: `D-${diff.days}`,
        badgeClass: "badge-open",
      };
    } catch {
      // 파싱 예외 시 아래 폴백으로 진행
    }
  }

  const targetMs = Date.parse(contest.deadline);
  const diffMs = targetMs - Date.now();
  if (Number.isNaN(targetMs) || diffMs <= 0) {
    return {
      expired: true,
      urgent: false,
      soon: false,
      daysLeft: -1,
      sortMs: Number.MAX_SAFE_INTEGER,
      badgeText: "마감됨",
      badgeClass: "badge-muted",
    };
  }
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days < 1) {
    return {
      expired: false,
      urgent: true,
      soon: true,
      daysLeft: 0,
      sortMs: targetMs,
      badgeText: `임박 · ${hours}시간 ${minutes}분 남음`,
      badgeClass: "badge-urgent",
    };
  }
  return {
    expired: false,
    urgent: days <= 2,
    soon: days <= 7,
    daysLeft: days,
    sortMs: targetMs,
    badgeText: days <= 7 ? `D-${days} (${hours}시간)` : `D-${days}`,
    badgeClass: days <= 2 ? "badge-urgent" : days <= 7 ? "badge-soon" : "badge-open",
  };
}

function formatKoreanDuration(parts) {
  if (typeof Intl !== "undefined" && typeof Intl.DurationFormat === "function") {
    try {
      return new Intl.DurationFormat("ko", { style: "short" }).format(parts);
    } catch {
      // 지원 범위 외 폴백
    }
  }
  const tokens = [];
  if (parts.hours) tokens.push(`${parts.hours}시간`);
  if (parts.minutes || tokens.length === 0) tokens.push(`${parts.minutes || 0}분`);
  return tokens.join(" ");
}

function updateClock() {
  const el = document.getElementById("live-kst-clock");
  if (!el) return;
  const now = new Date();
  const formatted = new Intl.DateTimeFormat("ko-KR", {
    timeZone: KST_ZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  el.textContent = `KST ${formatted}`;
}

function applyTheme(mode) {
  const root = document.documentElement;
  const icon = document.getElementById("theme-icon");
  if (mode === "light" || mode === "dark") {
    root.dataset.theme = mode;
  } else {
    delete root.dataset.theme;
  }
  if (icon) {
    icon.textContent = mode === "dark" ? "☾" : mode === "light" ? "☀" : "◐";
  }
}

function setupThemeToggle() {
  let current = localStorage.getItem(STORAGE_THEME_KEY) || "system";
  applyTheme(current);
  const btn = document.getElementById("theme-toggle");
  btn?.addEventListener("click", () => {
    const order = ["system", "dark", "light"];
    current = order[(order.indexOf(current) + 1) % order.length];
    if (current === "system") {
      localStorage.removeItem(STORAGE_THEME_KEY);
    } else {
      localStorage.setItem(STORAGE_THEME_KEY, current);
    }
    applyTheme(current);
  });
}

function setupScrollHeaderFallback() {
  if (CSS.supports("container-type", "scroll-state")) return;
  const bar = document.querySelector(".top-bar");
  if (!bar) return;
  let lastY = window.scrollY;
  window.addEventListener(
    "scroll",
    () => {
      const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
      if (y === lastY) return;
      bar.classList.toggle("is-hidden", y > lastY && y > bar.offsetHeight);
      lastY = y;
    },
    { passive: true },
  );
}

function setupDialogLightDismissFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function getFilteredContests() {
  const q = state.search.trim().toLowerCase();
  const enriched = state.contests.map((c) => ({
    ...c,
    timing: computeCountdown(c),
    track: state.tracks[c.id] || "",
  }));

  const filtered = enriched.filter((c) => {
    const cats = getItemCategories(c);
    if (!state.chips.showExpired && c.timing.expired) return false;

    if (state.category === "saved") {
      if (!c.track) return false;
    } else if (state.category === "ambassador_grant") {
      if (!cats.includes("ambassador") && !cats.includes("grant")) return false;
    } else if (state.category !== "all" && !cats.includes(state.category)) {
      return false;
    }

    if (state.chips.soon && !c.timing.soon) return false;
    if (state.chips.free && !c.isFree) return false;
    if (state.chips.video && !c.mediaTypes.includes("video")) return false;
    if (state.chips.image && !c.mediaTypes.includes("image")) return false;
    if (
      state.chips.builder &&
      !c.mediaTypes.includes("3d") &&
      !c.mediaTypes.includes("builder")
    ) {
      return false;
    }
    if (state.chips.credits && !c.hasCredits) return false;
    if (state.chips.highprize && (c.prizeUsdEstimate || 0) < 10000) return false;

    if (q) {
      const hay = [
        c.name,
        c.platform,
        c.region,
        c.prizeHeadline,
        c.prizeDetail,
        c.toolReq,
        c.specs,
        c.caution,
        ...(c.tags || []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (a.timing.expired !== b.timing.expired) return a.timing.expired ? 1 : -1;
    if (state.sort === "prize") {
      return (b.prizeUsdEstimate || 0) - (a.prizeUsdEstimate || 0) || a.timing.sortMs - b.timing.sortMs;
    }
    if (state.sort === "efficiency") {
      return (b.efficiencyRank || 0) - (a.efficiencyRank || 0) || a.timing.sortMs - b.timing.sortMs;
    }
    return a.timing.sortMs - b.timing.sortMs || (b.efficiencyRank || 0) - (a.efficiencyRank || 0);
  });

  return { enriched, filtered };
}

function updateKpis(enriched) {
  const active = enriched.filter((c) => !c.timing.expired);
  const soon = active.filter((c) => c.timing.soon);
  const ag = active.filter((c) => {
    const cats = getItemCategories(c);
    return cats.includes("ambassador") || cats.includes("grant");
  });
  const saved = enriched.filter((c) => Boolean(c.track));

  document.getElementById("kpi-open").textContent = `${active.length}건`;
  document.getElementById("kpi-soon").textContent = `${soon.length}건`;
  document.getElementById("kpi-ag").textContent = `${ag.length}건`;
  document.getElementById("kpi-saved").textContent = `${saved.length}건`;
}

function createCardElement(c) {
  const article = document.createElement("article");
  article.className = "card-wrap";
  if (c.timing.urgent && !c.timing.expired) article.classList.add("is-urgent");
  if (c.timing.expired) article.classList.add("is-expired");

  const top = document.createElement("div");
  top.className = "card-top";

  const badges = document.createElement("div");
  badges.className = "card-badges";

  const timeBadge = document.createElement("span");
  timeBadge.className = `badge ${c.timing.badgeClass}`;
  timeBadge.textContent = c.timing.badgeText;
  badges.appendChild(timeBadge);

  if (c.fromUserImage) {
    const pick = document.createElement("span");
    pick.className = "badge badge-user-pick";
    pick.textContent = "첨부 항목";
    badges.appendChild(pick);
  } else if (c.featured && !c.timing.expired) {
    const pick = document.createElement("span");
    pick.className = "badge badge-muted";
    pick.textContent = "핵심";
    badges.appendChild(pick);
  }

  if (!c.isFree) {
    const paid = document.createElement("span");
    paid.className = "badge badge-urgent";
    paid.textContent = "유료출품";
    badges.appendChild(paid);
  }

  const trackBtn = document.createElement("button");
  trackBtn.type = "button";
  trackBtn.className = "track-btn";
  trackBtn.dataset.track = c.track;
  trackBtn.textContent = TRACK_LABELS[c.track] || "☆ 찜";
  trackBtn.setAttribute("aria-label", `${c.name} 진행 상태 변경`);
  trackBtn.addEventListener("click", () => cycleTrack(c.id));

  top.append(badges, trackBtn);

  const header = document.createElement("div");
  header.className = "card-header";

  const platform = document.createElement("p");
  platform.className = "card-platform";
  platform.textContent = `${c.platform} · ${c.region}`;

  const title = document.createElement("h2");
  title.className = "card-title";
  title.textContent = c.name;

  const prize = document.createElement("p");
  prize.className = "card-prize";
  prize.textContent = c.prizeHeadline;

  header.append(platform, title, prize);

  const body = document.createElement("div");
  body.className = "card-body";

  const deadlineLine = document.createElement("p");
  deadlineLine.className = "meta-line";
  deadlineLine.innerHTML = `<strong>마감</strong><span></span>`;
  deadlineLine.querySelector("span").textContent = c.deadlineDisplay;

  const toolLine = document.createElement("p");
  toolLine.className = "meta-line";
  toolLine.innerHTML = `<strong>조건</strong><span class="meta-clamp"></span>`;
  toolLine.querySelector("span").textContent = c.toolReq;

  body.append(deadlineLine, toolLine);

  if (c.caution) {
    const caution = document.createElement("p");
    caution.className = "card-caution meta-clamp";
    caution.textContent = `주의: ${c.caution}`;
    body.appendChild(caution);
  }

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const detailBtn = document.createElement("button");
  detailBtn.type = "button";
  detailBtn.className = "btn-secondary";
  detailBtn.textContent = "상세·조건";
  detailBtn.addEventListener("click", () => openDetailDialog(c.id));

  const visitLink = document.createElement("a");
  visitLink.className = "btn-primary";
  visitLink.href = c.url;
  visitLink.target = "_blank";
  visitLink.rel = "noopener noreferrer";
  visitLink.textContent = "공식 페이지 ↗";

  actions.append(detailBtn, visitLink);

  article.append(top, header, body, actions);
  return article;
}

function render() {
  const { enriched, filtered } = getFilteredContests();
  updateKpis(enriched);

  const grid = document.getElementById("contest-grid");
  const empty = document.getElementById("empty-state");
  const countEl = document.getElementById("results-count");
  const resetBtn = document.getElementById("reset-filters");

  const hasActiveFilters =
    state.category !== "all" ||
    state.search.trim() !== "" ||
    Object.values(state.chips).some(Boolean);
  if (resetBtn) resetBtn.hidden = !hasActiveFilters;

  countEl.textContent = `표시 ${filtered.length}건 / 전체 ${state.contests.length}건`;

  grid.replaceChildren();
  if (filtered.length === 0) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  const frag = document.createDocumentFragment();
  for (const c of filtered) {
    frag.appendChild(createCardElement(c));
  }
  grid.appendChild(frag);
}

function cycleTrack(id) {
  const cur = state.tracks[id] || "";
  const next = TRACK_SEQUENCE[(TRACK_SEQUENCE.indexOf(cur) + 1) % TRACK_SEQUENCE.length];
  setTrack(id, next);
}

function setTrack(id, value) {
  if (!value) {
    delete state.tracks[id];
  } else {
    state.tracks[id] = value;
  }
  saveJson(STORAGE_TRACK_KEY, state.tracks);
  render();
  if (state.activeDialogId === id) {
    syncDialogTrackButtons(value);
  }
}

function syncDialogTrackButtons(value) {
  for (const btn of document.querySelectorAll("#dialog-status-group .state-pill")) {
    btn.classList.toggle("is-selected", btn.dataset.track === (value || ""));
  }
}

function openDetailDialog(id) {
  const c = state.contests.find((item) => item.id === id);
  if (!c) return;
  state.activeDialogId = id;
  const timing = computeCountdown(c);

  document.getElementById("dialog-platform").textContent = `${c.platform} · ${c.region} · ${timing.badgeText}`;
  document.getElementById("dialog-title").textContent = c.name;

  const prizeBox = document.getElementById("dialog-prize-box");
  prizeBox.replaceChildren();
  const strong = document.createElement("strong");
  strong.textContent = c.prizeHeadline;
  const sub = document.createElement("span");
  sub.textContent = c.prizeDetail;
  prizeBox.append(strong, sub);

  const dl = document.getElementById("dialog-dl");
  dl.replaceChildren();
  const rows = [
    ["마감 일정", c.deadlineDisplay],
    ["참가비 / 자격", c.entryFeeText],
    ["필수 툴 · 모델", c.toolReq],
    ["출품 규격 · 방식", c.specs],
  ];
  for (const [label, val] of rows) {
    const wrap = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = val;
    wrap.append(dt, dd);
    dl.appendChild(wrap);
  }

  const cautionEl = document.getElementById("dialog-caution");
  if (c.caution) {
    cautionEl.hidden = false;
    cautionEl.textContent = `핵심 주의점 · 전략: ${c.caution}`;
  } else {
    cautionEl.hidden = true;
  }

  const primary = document.getElementById("dialog-primary-link");
  primary.href = c.url;

  const alt = document.getElementById("dialog-alt-link");
  if (c.altUrl) {
    alt.href = c.altUrl;
    alt.hidden = false;
  } else {
    alt.hidden = true;
  }

  syncDialogTrackButtons(state.tracks[id] || "");
  const memo = document.getElementById("dialog-memo");
  memo.value = state.memos[id] || "";

  const dialog = document.getElementById("detail-dialog");
  dialog.showModal();
}

function renderReferenceLists() {
  const otherList = document.getElementById("other-festivals-list");
  if (otherList) {
    otherList.replaceChildren();
    for (const item of state.otherFestivals) {
      const li = document.createElement("li");
      li.innerHTML = `<strong></strong> (마감 ${item.deadline}) — <span></span> · <a target="_blank" rel="noopener noreferrer">확인 ↗</a>`;
      li.querySelector("strong").textContent = item.name;
      li.querySelector("span").textContent = item.note;
      li.querySelector("a").href = item.url;
      otherList.appendChild(li);
    }
  }

  const closedList = document.getElementById("closed-platforms-list");
  if (closedList) {
    closedList.replaceChildren();
    for (const item of state.closedOrInactive) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = item.platform;
      const sep = document.createTextNode(` — ${item.status}`);
      li.append(strong, sep);
      closedList.appendChild(li);
    }
  }
}

function resetAllFilters() {
  state.category = "all";
  state.search = "";
  for (const k of Object.keys(state.chips)) state.chips[k] = false;

  document.getElementById("search-input").value = "";
  for (const tab of document.querySelectorAll(".tab-btn")) {
    const active = tab.dataset.cat === "all";
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const chip of document.querySelectorAll(".chip-btn")) {
    chip.setAttribute("aria-pressed", "false");
  }
  render();
}

function bindEvents() {
  for (const tab of document.querySelectorAll(".tab-btn")) {
    tab.addEventListener("click", () => {
      state.category = tab.dataset.cat;
      for (const t of document.querySelectorAll(".tab-btn")) {
        const active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      }
      render();
    });
  }

  for (const chip of document.querySelectorAll(".chip-btn")) {
    chip.addEventListener("click", () => {
      const key = chip.dataset.chip;
      state.chips[key] = !state.chips[key];
      chip.setAttribute("aria-pressed", String(state.chips[key]));
      render();
    });
  }

  for (const kpi of document.querySelectorAll(".kpi-card")) {
    kpi.addEventListener("click", () => {
      resetAllFilters();
      const target = kpi.dataset.kpi;
      if (target === "soon") {
        state.chips.soon = true;
        document.querySelector('.chip-btn[data-chip="soon"]')?.setAttribute("aria-pressed", "true");
      } else if (target === "ambassador_grant") {
        state.category = "ambassador_grant";
        for (const t of document.querySelectorAll(".tab-btn")) {
          t.classList.remove("is-active");
          t.setAttribute("aria-selected", "false");
        }
      } else if (target === "saved") {
        state.category = "saved";
        for (const t of document.querySelectorAll(".tab-btn")) {
          const active = t.dataset.cat === "saved";
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", String(active));
        }
      }
      render();
    });
  }

  document.getElementById("search-input")?.addEventListener("input", (e) => {
    state.search = e.target.value;
    render();
  });

  document.getElementById("sort-select")?.addEventListener("change", (e) => {
    state.sort = e.target.value;
    render();
  });

  document.getElementById("reset-filters")?.addEventListener("click", resetAllFilters);
  document.getElementById("empty-reset")?.addEventListener("click", resetAllFilters);

  for (const btn of document.querySelectorAll("#dialog-status-group .state-pill")) {
    btn.addEventListener("click", () => {
      if (!state.activeDialogId) return;
      setTrack(state.activeDialogId, btn.dataset.track);
    });
  }

  document.getElementById("dialog-memo")?.addEventListener("input", (e) => {
    if (!state.activeDialogId) return;
    const val = e.target.value.trim();
    if (!val) {
      delete state.memos[state.activeDialogId];
    } else {
      state.memos[state.activeDialogId] = e.target.value;
    }
    saveJson(STORAGE_MEMO_KEY, state.memos);
  });

  const dialog = document.getElementById("detail-dialog");
  dialog?.addEventListener("close", () => {
    dialog.returnValue = "";
    state.activeDialogId = null;
  });
}

async function init() {
  setupThemeToggle();
  setupScrollHeaderFallback();
  setupDialogLightDismissFallback();
  bindEvents();
  updateClock();
  setInterval(updateClock, 30000);

  await ensureTemporal();

  try {
    const res = await fetch("./data/contests.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.contests = data.contests || [];
    state.otherFestivals = data.otherFestivals || [];
    state.closedOrInactive = data.closedOrInactive || [];
    const updatedEl = document.getElementById("meta-updated");
    if (updatedEl && data.meta?.updatedLabel) {
      updatedEl.textContent = `${data.meta.updatedLabel} · ${data.meta.totalTrackedPlatforms}+ 플랫폼 조사`;
    }
    renderReferenceLists();
    render();
    setInterval(render, 60000);
  } catch (err) {
    const countEl = document.getElementById("results-count");
    if (countEl) countEl.textContent = `데이터 로드 실패: ${err.message}`;
  }
}

init();
