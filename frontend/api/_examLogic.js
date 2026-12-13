/**
 * Pure isomorphic module for GDPT 2018 exam security (public/secret splitting),
 * merging questions with answer keys, and server-side grading.
 *
 * No Node-only or browser-only dependencies so it can be imported by:
 * - Vercel Serverless APIs (frontend/api/submit-exam.js)
 * - Frontend service helpers (frontend/src/services/firebaseApi.js)
 * - Node unit tests (frontend/tests/examSecurityAndGrading.test.mjs)
 */

const TF_POINTS = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1.0 };

export function sanitizeShortAnswerServer(raw) {
  const s = String(raw ?? "").replace(/\s+/g, "");
  let out = "";
  let hasDecimal = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "-" && out.length === 0) {
      out += ch;
    } else if (ch >= "0" && ch <= "9") {
      out += ch;
    } else if ((ch === "," || ch === ".") && !hasDecimal && out.length > 0 && out !== "-") {
      out += ch;
      hasDecimal = true;
    }
    if (out.length >= 4) break;
  }
  return out;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function defaultPointsForType(qType) {
  if (qType === "true_false") return 1.0;
  if (qType === "short_answer") return 0.5;
  return 0.25;
}

function defaultOptionCode(qType, idx) {
  if (qType === "true_false") {
    return ["a", "b", "c", "d"][idx] || String.fromCharCode(97 + idx);
  }
  return ["A", "B", "C", "D"][idx] || String.fromCharCode(65 + idx);
}

/**
 * Strips all secret fields from a question object so it is 100% safe
 * to store in `exams/{examId}/questions/{qId}` and send to students.
 */
export function stripQuestionToPublic(rawQ, qId = "", orderIndex = null) {
  const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawQ?.question_type)
    ? rawQ.question_type
    : "multiple_choice";

  const svg = rawQ?.svgCode || rawQ?.svg_code || null;
  const imgRaw = rawQ?.imageUrl || rawQ?.image_url || "";
  const img = /^https?:\/\//i.test(String(imgRaw).trim()) ? String(imgRaw).trim().slice(0, 2048) : null;
  const passageText = rawQ?.passage ? String(rawQ.passage).trim().slice(0, 30000) : "";

  const publicOptions =
    qType === "short_answer"
      ? []
      : (Array.isArray(rawQ?.options) ? rawQ.options : []).map((o, idx) => {
          const code = o?.code || defaultOptionCode(qType, idx);
          return {
            id: o?.id || (qId ? `${qId}_opt_${code}` : `opt_${code}_${idx}`),
            code,
            text: String(o?.text ?? "")
          };
        });

  const out = {
    order_index: orderIndex !== null ? Number(orderIndex) : Number(rawQ?.order_index) || 0,
    question_type: qType,
    points: Number(rawQ?.points) || defaultPointsForType(qType),
    text: String(rawQ?.text ?? "").trim(),
    options: publicOptions,
    svgCode: svg,
    svg_code: svg,
    imageUrl: img,
    image_url: img
  };
  if (passageText) {
    out.passage = passageText;
  }
  return out;
}

/**
 * Extracts only the secret answer/explanation fields to store in
 * `exams/{examId}/answer_keys/{qId}` (Teacher/Admin/Server only).
 */
export function extractAnswerKeyFromQuestion(rawQ, qId = "") {
  const qType = ["multiple_choice", "true_false", "short_answer"].includes(rawQ?.question_type)
    ? rawQ.question_type
    : "multiple_choice";

  const note = rawQ?.imageNote ?? rawQ?.image_note ?? null;

  const optionsKey =
    qType === "short_answer"
      ? []
      : (Array.isArray(rawQ?.options) ? rawQ.options : []).map((o, idx) => {
          const code = o?.code || defaultOptionCode(qType, idx);
          return {
            id: o?.id || (qId ? `${qId}_opt_${code}` : `opt_${code}_${idx}`),
            code,
            is_correct: Boolean(o?.is_correct)
          };
        });

  return {
    question_type: qType,
    options_key: optionsKey,
    short_answer:
      qType === "short_answer" ? sanitizeShortAnswerServer(rawQ?.short_answer || "") || null : null,
    explanation: rawQ?.explanation ? String(rawQ.explanation).trim() : null,
    imageNote: note ? String(note).trim() : null,
    image_note: note ? String(note).trim() : null
  };
}

/**
 * Splits a raw question into `{ publicQuestion, answerKey }`.
 */
export function splitQuestionForStorage(rawQ, qId = "", orderIndex = null) {
  return {
    publicQuestion: stripQuestionToPublic(rawQ, qId, orderIndex),
    answerKey: extractAnswerKeyFromQuestion(rawQ, qId)
  };
}

/**
 * Merges public questions (`exams/{examId}/questions`) with secret answer keys
 * (`exams/{examId}/answer_keys`). Falls back to legacy fields inside `questions`
 * if an exam was created before security separation.
 */
export function mergeQuestionsWithAnswerKeys(publicQuestions, answerKeysById = {}) {
  const list = Array.isArray(publicQuestions) ? publicQuestions : [];
  const keyMap =
    answerKeysById instanceof Map
      ? Object.fromEntries(answerKeysById.entries())
      : answerKeysById || {};

  return list.map((q) => {
    const qId = q.id;
    const key = qId ? keyMap[qId] : null;
    const qType = q.question_type || key?.question_type || "multiple_choice";
    const keyOpts = Array.isArray(key?.options_key) ? key.options_key : null;

    const mergedOptions = (Array.isArray(q.options) ? q.options : []).map((o, idx) => {
      const code = o.code || defaultOptionCode(qType, idx);
      const id = o.id || `${qId || "q"}_opt_${code}`;
      let isCorrect = Boolean(o.is_correct);
      if (keyOpts) {
        const matched =
          keyOpts.find((ko) => ko.id && ko.id === id) ||
          keyOpts.find((ko) => ko.code && String(ko.code) === String(code));
        isCorrect = Boolean(matched?.is_correct);
      }
      return {
        id,
        code,
        text: o.text || "",
        is_correct: isCorrect
      };
    });

    const svg = q.svgCode ?? q.svg_code ?? null;
    const img = q.imageUrl ?? q.image_url ?? null;
    const note =
      key?.imageNote ?? key?.image_note ?? q.imageNote ?? q.image_note ?? null;

    return {
      id: qId,
      order_index: Number(q.order_index) || 0,
      question_type: qType,
      points: Number(q.points) || defaultPointsForType(qType),
      passage: q.passage ?? null,
      text: q.text || "",
      options: mergedOptions,
      short_answer: key ? (key.short_answer ?? null) : (q.short_answer ?? null),
      explanation: key ? (key.explanation ?? null) : (q.explanation ?? null),
      svgCode: svg,
      svg_code: svg,
      imageUrl: img,
      image_url: img,
      imageNote: note,
      image_note: note
    };
  });
}

/**
 * Grades student answers against merged questions using official GDPT 2018 rules:
 * - Part I (multiple_choice): 0.25 pts / question
 * - Part II (true_false): 1 correct -> 0.1, 2 -> 0.25, 3 -> 0.5, 4 -> 1.0
 * - Part III (short_answer): 0.5 pts / question (normalizes ',' and '.')
 */
export function gradeQuestionsGdpt2018Server(mergedQuestions, answers = {}) {
  const questions = Array.isArray(mergedQuestions) ? mergedQuestions : [];
  const safeAnswers = answers && typeof answers === "object" ? answers : {};

  let rawEarned = 0;
  let rawMax = 0;
  let totalCorrectQuestions = 0;

  const breakdown = {
    multiple_choice: { earned: 0, max: 0, count: 0 },
    true_false: { earned: 0, max: 0, count: 0 },
    short_answer: { earned: 0, max: 0, count: 0 }
  };

  const review = questions.map((q) => {
    const qType = ["multiple_choice", "true_false", "short_answer"].includes(q.question_type)
      ? q.question_type
      : "multiple_choice";
    const ans = safeAnswers[q.id];

    let earned = 0;
    let maxPts = defaultPointsForType(qType);
    let isCorrect = false;
    let correctSubCount = 0;
    let studentChoice = null;
    let correctChoice = null;
    let statements = undefined;

    if (qType === "multiple_choice") {
      maxPts = 0.25;
      const opts = Array.isArray(q.options) ? q.options : [];
      const correctOpt = opts.find((o) => Boolean(o.is_correct));
      correctChoice = correctOpt ? correctOpt.code : null;

      if (ans !== undefined && ans !== null && String(ans).trim() !== "") {
        const ansStr = String(ans).trim();
        const chosenOpt =
          opts.find((o) => String(o.id) === ansStr) ||
          opts.find((o) => String(o.code).toUpperCase() === ansStr.toUpperCase());
        studentChoice = chosenOpt ? chosenOpt.code : ansStr;
        isCorrect = Boolean(
          correctOpt &&
            (ansStr === String(correctOpt.id) ||
              ansStr.toUpperCase() === String(correctOpt.code).toUpperCase())
        );
      }
      earned = isCorrect ? 0.25 : 0;
    } else if (qType === "true_false") {
      maxPts = 1.0;
      const opts = Array.isArray(q.options) ? q.options : [];
      const stuMap = ans && typeof ans === "object" && !Array.isArray(ans) ? ans : {};

      statements = opts.map((opt) => {
        const stuVal =
          typeof stuMap[opt.id] === "boolean"
            ? stuMap[opt.id]
            : typeof stuMap[opt.code] === "boolean"
              ? stuMap[opt.code]
              : typeof stuMap[String(opt.code || "").toLowerCase()] === "boolean"
                ? stuMap[String(opt.code || "").toLowerCase()]
                : null;
        const correctVal = Boolean(opt.is_correct);
        const isMatch = stuVal !== null && stuVal === correctVal;
        if (isMatch) correctSubCount += 1;
        return {
          code: opt.code,
          text: opt.text || "",
          studentValue: stuVal,
          correctValue: correctVal,
          isMatch
        };
      });

      earned = TF_POINTS[correctSubCount] ?? 0;
      isCorrect = opts.length > 0 && correctSubCount === opts.length;
    } else {
      maxPts = 0.5;
      const stuRaw = ans !== undefined && ans !== null ? String(ans).trim() : "";
      const keyRaw = q.short_answer !== undefined && q.short_answer !== null ? String(q.short_answer).trim() : "";
      studentChoice = stuRaw || null;
      correctChoice = keyRaw || null;

      const stuNorm = sanitizeShortAnswerServer(stuRaw).replace(",", ".");
      const keyNorm = sanitizeShortAnswerServer(keyRaw).replace(",", ".");
      isCorrect = Boolean(stuNorm && keyNorm && stuNorm === keyNorm);
      earned = isCorrect ? 0.5 : 0;
    }

    if (isCorrect) totalCorrectQuestions += 1;

    rawEarned += earned;
    rawMax += maxPts;
    breakdown[qType].earned = round2(breakdown[qType].earned + earned);
    breakdown[qType].max = round2(breakdown[qType].max + maxPts);
    breakdown[qType].count += 1;

    const reviewItem = {
      id: q.id,
      order_index: Number(q.order_index) || 0,
      question_type: qType,
      passage: q.passage ?? null,
      text: q.text || "",
      options: q.options || [],
      short_answer: q.short_answer ?? null,
      explanation: q.explanation ?? null,
      svgCode: q.svgCode ?? q.svg_code ?? null,
      imageUrl: q.imageUrl ?? q.image_url ?? null,
      student_answer: ans ?? null,
      studentChoice,
      correctChoice,
      earned_points: earned,
      earnedPoints: earned,
      max_points: maxPts,
      maxPoints: maxPts,
      is_correct: isCorrect,
      isCorrect,
      correct_sub_count: correctSubCount
    };

    if (qType === "true_false") {
      reviewItem.statements = statements;
      reviewItem.matchedCount = correctSubCount;
      reviewItem.totalStatements = statements.length;
    }

    return reviewItem;
  });

  const score = rawMax > 0 ? round2((rawEarned / rawMax) * 10) : 0;

  return {
    score,
    raw_earned: round2(rawEarned),
    raw_max: round2(rawMax),
    correct_count: totalCorrectQuestions,
    total_questions: questions.length,
    breakdown,
    review
  };
}
