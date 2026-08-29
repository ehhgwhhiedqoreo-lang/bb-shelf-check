"use strict";

/* =========================================================
   BB SHELF CHECK — IN-STORE DS
   All calculations run fully offline, using local calendar
   dates only (never UTC), to avoid iPhone timezone bugs.
   ========================================================= */

// ---- DS norms table (In-store DS column only) ----
// Keyed by defined "shelf life" categories in months.
const DEFINED_MONTH_CATEGORIES = [3, 4, 6, 9, 12, 24, 36];

// type: "days" -> subtract a fixed number of days from EXP
//       "months" -> subtract N calendar months from EXP (clamped to a valid day)
const MONTH_DS_RULES = {
  3:  { type: "days",   amount: 10, label: "10 Days Before Expiry", shelfLifeLabel: "3 Months" },
  4:  { type: "days",   amount: 15, label: "15 Days Before Expiry", shelfLifeLabel: "4 Months" },
  6:  { type: "months", amount: 1,  label: "1 Month Before Expiry", shelfLifeLabel: "6 Months" },
  9:  { type: "months", amount: 1,  label: "1 Month Before Expiry", shelfLifeLabel: "9 Months" },
  12: { type: "months", amount: 1,  label: "1 Month Before Expiry", shelfLifeLabel: "12 Months" },
  24: { type: "months", amount: 2,  label: "2 Months Before Expiry", shelfLifeLabel: "24 Months" },
  36: { type: "months", amount: 3,  label: "3 Months Before Expiry", shelfLifeLabel: "36 Months" },
};

// Day-based buckets (for shelf lives under the 3-month mark)
const DAY_BUCKET_RULES = {
  upTo7:   { type: "days", amount: 2,  label: "2 Days Before Expiry",  shelfLifeLabel: "Up to 7 Days" },
  d8to15:  { type: "days", amount: 2,  label: "2 Days Before Expiry",  shelfLifeLabel: "8 to 15 Days" },
  d16to30: { type: "days", amount: 5,  label: "5 Days Before Expiry",  shelfLifeLabel: "16 to 30 Days" },
  catchAll:{ type: "days", amount: 10, label: "10 Days Before Expiry", shelfLifeLabel: "31 to 60 Days" },
};

// ---- local-date helpers (NO UTC ANYWHERE) ----

// Parse a <input type="date"> value ("YYYY-MM-DD") into a local Date at midnight.
function parseInputDate(value) {
  if (!value) return null;
  const parts = value.split("-");
  if (parts.length !== 3) return null;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d); // local midnight
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

// Returns today's date normalized to local midnight.
function todayLocal() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// Whole days between two local-midnight dates (b - a).
function daysBetween(a, b) {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

// Subtract N days from a local date, returning a new local date (handles
// month/year boundaries safely via the Date object itself — no manual math).
function subtractDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - n);
  return d;
}

// Subtract N calendar months from a local date. If the original day doesn't
// exist in the target month (e.g. Mar 31 minus 1 month), clamp to the last
// valid day of that month instead of overflowing into the next one.
function subtractMonths(date, n) {
  const targetMonthFirst = new Date(date.getFullYear(), date.getMonth() - n, 1);
  const daysInTargetMonth = new Date(
    targetMonthFirst.getFullYear(),
    targetMonthFirst.getMonth() + 1,
    0
  ).getDate();
  const clampedDay = Math.min(date.getDate(), daysInTargetMonth);
  return new Date(targetMonthFirst.getFullYear(), targetMonthFirst.getMonth(), clampedDay);
}

// Apply a rule (either {type:"days"} or {type:"months"}) to an EXP date.
function applyRule(exp, rule) {
  if (rule.type === "months") return subtractMonths(exp, rule.amount);
  return subtractDays(exp, rule.amount);
}

function formatDMY(date) {
  if (!date) return "--/--/----";
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ---- shelf-life classification ----
//
// Determines the calendar "whole months elapsed" between MFG and EXP, with a
// tolerance: if EXP is only 1-2 days short of completing the next defined
// month category, it is rounded UP into that category (this matches how
// printed expiry dates are commonly set, e.g. MFG+6 months minus 1 day).
//
// If the result doesn't land on a defined month category:
//   - under 3 months  -> bucket by exact day count (7 / 15 / 30 / 60 day bands)
//   - 3 months or more -> snap to the nearest defined month category
function classifyShelfLife(mfg, exp) {
  const totalDays = daysBetween(mfg, exp);

  let months =
    (exp.getFullYear() - mfg.getFullYear()) * 12 +
    (exp.getMonth() - mfg.getMonth());

  if (exp.getDate() < mfg.getDate()) {
    months -= 1;
  }
  if (months < 0) months = 0;

  // Tolerance: 1-2 days short of the next defined month mark rounds up.
  const shortfall = exp.getDate() < mfg.getDate() ? mfg.getDate() - exp.getDate() : 0;
  if (shortfall >= 1 && shortfall <= 2 && DEFINED_MONTH_CATEGORIES.includes(months + 1)) {
    months += 1;
  }

  // Case 1: lands exactly on a defined month category
  if (DEFINED_MONTH_CATEGORIES.includes(months)) {
    const rule = MONTH_DS_RULES[months];
    return {
      months,
      shelfLifeLabel: rule.shelfLifeLabel,
      rule: { type: rule.type, amount: rule.amount, label: rule.label },
      totalDays,
    };
  }

  // Case 2: under 3 months -> day-based bucket
  if (months < 3) {
    let bucket;
    if (totalDays <= 7) bucket = DAY_BUCKET_RULES.upTo7;
    else if (totalDays <= 15) bucket = DAY_BUCKET_RULES.d8to15;
    else if (totalDays <= 30) bucket = DAY_BUCKET_RULES.d16to30;
    else bucket = DAY_BUCKET_RULES.catchAll; // 31 days up to just under 3 months
    return {
      months,
      shelfLifeLabel: bucket.shelfLifeLabel,
      rule: { type: bucket.type, amount: bucket.amount, label: bucket.label },
      totalDays,
    };
  }

  // Case 3: 3+ months but not an exact defined category -> snap to nearest
  let nearest = DEFINED_MONTH_CATEGORIES[0];
  let bestDist = Math.abs(months - nearest);
  for (const m of DEFINED_MONTH_CATEGORIES) {
    const dist = Math.abs(months - m);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = m;
    }
  }
  const rule = MONTH_DS_RULES[nearest];
  return {
    months: nearest,
    shelfLifeLabel: rule.shelfLifeLabel,
    rule: { type: rule.type, amount: rule.amount, label: rule.label },
    totalDays,
  };
}

// ---- DOM references ----
const mfgInput = document.getElementById("mfgDate");
const expInput = document.getElementById("expDate");
const checkBtn = document.getElementById("check");
const clearBtn = document.getElementById("clear");

const resultCard = document.getElementById("resultCard");
const resultIcon = document.getElementById("resultIcon");
const resultTitle = document.getElementById("resultTitle");
const resultSub = document.getElementById("resultSub");
const resultDateBlock = document.getElementById("resultDateBlock");
const resultDateLabel = document.getElementById("resultDateLabel");
const resultDateValue = document.getElementById("resultDateValue");
const resultDetails = document.getElementById("resultDetails");

const rulesToggle = document.getElementById("rulesToggle");
const rulesPanel = document.getElementById("rulesPanel");

// ---- rendering helpers ----
function setResultCardColor(color) {
  resultCard.classList.remove("green", "yellow", "red", "blue", "warn");
  if (color) resultCard.classList.add(color);
}

function detailItem(label, value, full) {
  return `<div class="detail-item${full ? " full" : ""}">
    <div class="label">${label}</div>
    <div class="value">${value}</div>
  </div>`;
}

function showResult({ color, icon, title, sub, dateLabel, dateValue, details }) {
  setResultCardColor(color);
  resultIcon.textContent = icon;
  resultTitle.textContent = title;
  resultSub.textContent = sub;

  if (dateValue) {
    resultDateBlock.style.display = "block";
    resultDateLabel.textContent = dateLabel;
    resultDateValue.textContent = dateValue;
  } else {
    resultDateBlock.style.display = "none";
  }

  resultDetails.innerHTML = details.join("");
  resultCard.classList.add("visible");
}

function showError(title, sub) {
  setResultCardColor("warn");
  resultIcon.textContent = "⚠️";
  resultTitle.textContent = title;
  resultSub.textContent = sub || "";
  resultDateBlock.style.display = "none";
  resultDetails.innerHTML = "";
  resultCard.classList.add("visible");
}

function hideResult() {
  resultCard.classList.remove("visible");
}

// ---- main CHECK logic ----
function check() {
  const mfgVal = mfgInput.value;
  const expVal = expInput.value;

  if (!mfgVal) {
    showError("MFG DATE REQUIRED", "Please select the manufacturing date.");
    return;
  }
  if (!expVal) {
    showError("EXP DATE REQUIRED", "Please select the expiry date.");
    return;
  }

  const mfg = parseInputDate(mfgVal);
  const exp = parseInputDate(expVal);

  if (!mfg || !exp) {
    showError("INVALID DATES", "One of the dates could not be read. Please re-select it.");
    return;
  }

  if (daysBetween(mfg, exp) <= 0) {
    showError("INVALID DATES", "EXP date must be after MFG date.");
    return;
  }

  const classification = classifyShelfLife(mfg, exp);
  const today = todayLocal();
  const mfgStr = formatDMY(mfg);
  const expStr = formatDMY(exp);
  const todayStr = formatDMY(today);

  const removalDate = applyRule(exp, classification.rule);
  const removalStr = formatDMY(removalDate);
  const diff = daysBetween(today, removalDate); // removal - today

  const commonDetails = [
    detailItem("Shelf Life", classification.shelfLifeLabel),
    detailItem("DS Rule", classification.rule.label),
    detailItem("MFG", mfgStr),
    detailItem("EXP", expStr),
    detailItem("TODAY", todayStr, true),
  ];

  if (diff > 0) {
    // Today is BEFORE removal date
    showResult({
      color: "green",
      icon: "🟢",
      title: "NOT YET",
      sub: "Keep on shelf",
      dateLabel: "REMOVE ON",
      dateValue: removalStr,
      details: commonDetails,
    });
  } else if (diff === 0) {
    // Today IS the removal date
    showResult({
      color: "yellow",
      icon: "🟡",
      title: "REMOVE TODAY",
      sub: "Remove this item from shelf today",
      dateLabel: "REMOVE DATE",
      dateValue: removalStr,
      details: commonDetails,
    });
  } else {
    // Today is AFTER removal date
    showResult({
      color: "red",
      icon: "🔴",
      title: "SHOULD HAVE BEEN REMOVED",
      sub: "Remove from shelf",
      dateLabel: "REMOVAL DATE",
      dateValue: removalStr,
      details: commonDetails,
    });
  }
}

function clearForm() {
  mfgInput.value = "";
  expInput.value = "";
  hideResult();
  mfgInput.focus();
}

// ---- event wiring (no inline onclick, per iPhone Safari requirement) ----
checkBtn.addEventListener("click", check);
clearBtn.addEventListener("click", clearForm);

rulesToggle.addEventListener("click", function () {
  const expanded = rulesToggle.getAttribute("aria-expanded") === "true";
  rulesToggle.setAttribute("aria-expanded", String(!expanded));
  rulesPanel.classList.toggle("visible", !expanded);
});

// ---- service worker registration (offline support) ----
if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("./service-worker.js").catch(function () {
      // Fails silently if unsupported (e.g. non-HTTPS local preview) —
      // the app still works fully online.
    });
  });
}
