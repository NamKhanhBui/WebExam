import { repairJsonEscapedLatex } from "./_latexRepair.js";

/**
 * Splits a list of unsolved question items into small batches (default 5, capped 1..8)
 * so each serverless AI solve request stays well within Vercel's 60s timeout.
 */
export function chunkQuestionsForSolving(items = [], batchSize = 5) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const safeSize = Math.max(1, Math.min(8, Math.floor(Number(batchSize) || 5)));
  const batches = [];
  for (let i = 0; i < list.length; i += safeSize) {
    batches.push(list.slice(i, i + safeSize));
  }
  return batches;
}

/**
 * Normalizes a GDPT 2018 short-answer numeric value:
 * strips $, units, whitespace; converts decimal dot '.' to Vietnamese comma ',';
 * caps at 4 characters (e.g. "-1.5" -> "-1,5", "146 triệu" -> "146").
 */
export function normalizeSolvedShortAnswer(raw) {
  if (raw === null || raw === undefined) return "";
  const cleaned = String(raw).replace(/\$/g, "").trim();
  if (!cleaned) return "";
  const numMatch = cleaned.match(/^-?[0-9]+(?:[.,][0-9]+)?/);
  if (numMatch) {
    return numMatch[0].replace(".", ",").slice(0, 4);
  }
  return cleaned.replace(/\s+/g, "").replace(".", ",").replace(/\.$/, "").slice(0, 4);
}

function normalizeMcCode(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toUpperCase();
  const m = s.match(/^([A-D])(?:[.):\s]|$)/) || s.match(/(?:CHỌN|CHON|ĐÁP ÁN|DAP AN)\s*[:.]?\s*([A-D])\b/);
  return m ? m[1] : null;
}

function normalizeTfObject(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of ["a", "b", "c", "d"]) {
    const val = raw[k] ?? raw[k.toUpperCase()];
    if (typeof val === "boolean") {
      out[k] = val;
    } else if (typeof val === "string") {
      const s = val.trim().toLowerCase();
      if (/^(?:đ|đúng|dung|true|t|1)$/.test(s)) out[k] = true;
      else if (/^(?:s|sai|false|f|0)$/.test(s)) out[k] = false;
    }
  }
  return out;
}

/**
 * Merges AI-solved answers into an existing preview questions array.
 * Strictly preserves questions that already have a detected or manual answer.
 */
export function applyAiSolvedAnswersToQuestions(questions = [], solvedEntries = []) {
  const list = Array.isArray(questions) ? questions : [];
  const entries = Array.isArray(solvedEntries) ? solvedEntries : [];
  if (list.length === 0 || entries.length === 0) {
    return { questions: list.slice(), solvedCount: 0, skippedCount: 0 };
  }

  const byIndex = new Map();
  for (const entry of entries) {
    const idx = Math.floor(Number(entry?.index));
    if (Number.isFinite(idx) && idx >= 0 && idx < list.length) {
      byIndex.set(idx, entry);
    }
  }

  let solvedCount = 0;
  let skippedCount = 0;

  const updated = list.map((q, idx) => {
    const entry = byIndex.get(idx);
    if (!entry) return q;

    const isInvalidSa =
      q?.question_type === "short_answer" &&
      (!q.short_answer || !/^-?[0-9]+([.,][0-9]+)?$/.test(String(q.short_answer).trim()));

    // Never overwrite existing valid answers or teacher manual edits
    if ((q?.answerDetected && !isInvalidSa) || q?.answerSource === "manual") {
      skippedCount += 1;
      return q;
    }

    const qType = q?.question_type || "multiple_choice";
    const repairedExp = entry.explanation
      ? repairJsonEscapedLatex(String(entry.explanation)).trim()
      : "";
    const next = { ...q };

    if (qType === "multiple_choice" && Array.isArray(next.options)) {
      const code = normalizeMcCode(entry.mc_answer);
      const hasMatch =
        code &&
        next.options.some((o) => String(o?.code || "").trim().toUpperCase() === code);
      if (hasMatch) {
        next.options = next.options.map((o) => ({
          ...o,
          is_correct: String(o?.code || "").trim().toUpperCase() === code
        }));
        next.answerDetected = true;
        next.answerSource = "ai_solved";
        if (!next.explanation && repairedExp) next.explanation = repairedExp;
        solvedCount += 1;
        return next;
      }
    } else if (qType === "true_false" && Array.isArray(next.options) && next.options.length === 4) {
      const tf = normalizeTfObject(entry.tf_answers);
      const keys = ["a", "b", "c", "d"];
      if (keys.every((k) => typeof tf[k] === "boolean")) {
        next.options = next.options.map((o, i) => {
          const code = String(o?.code || keys[i]).trim().toLowerCase();
          return {
            ...o,
            is_correct: Boolean(tf[code] ?? tf[keys[i]])
          };
        });
        next.answerDetected = true;
        next.answerSource = "ai_solved";
        if (!next.explanation && repairedExp) next.explanation = repairedExp;
        solvedCount += 1;
        return next;
      }
    } else if (qType === "short_answer") {
      const ans = normalizeSolvedShortAnswer(entry.short_answer);
      if (ans && /^-?[0-9]+([.,][0-9]+)?$/.test(ans)) {
        next.short_answer = ans;
        next.answerDetected = true;
        next.answerSource = "ai_solved";
        if (!next.explanation && repairedExp) next.explanation = repairedExp;
        solvedCount += 1;
        return next;
      }
    }

    skippedCount += 1;
    return q;
  });

  return { questions: updated, solvedCount, skippedCount };
}
