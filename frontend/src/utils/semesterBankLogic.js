/**
 * Pure filtering & matrix random-picking helpers for Semester 1 / Semester 2 / Mixed question bank selection.
 */

export function normalizeQuestionSemester(val) {
  const s = String(val ?? "").trim().toLowerCase();
  if (s === "1" || s === "hk1" || s === "ky1") return "1";
  if (s === "2" || s === "hk2" || s === "ky2") return "2";
  return "";
}

export function filterBankQuestionsBySemester(questions, semesterMode = "mixed") {
  const list = Array.isArray(questions) ? questions : [];
  const mode = String(semesterMode ?? "mixed").trim().toLowerCase();
  if (mode === "1") {
    return list.filter((q) => normalizeQuestionSemester(q?.semester) === "1");
  }
  if (mode === "2") {
    return list.filter((q) => normalizeQuestionSemester(q?.semester) === "2");
  }
  // "mixed" or "all": include Semester 1, Semester 2, and legacy questions without semester
  return list;
}

function shuffleWithRng(items, rng = Math.random) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickBalancedForPart(partQuestions, targetCount, semesterMode, rng) {
  const want = Math.max(0, Number(targetCount) || 0);
  if (want === 0 || partQuestions.length === 0) return [];

  const mode = String(semesterMode ?? "mixed").trim().toLowerCase();
  if (mode !== "mixed") {
    return shuffleWithRng(partQuestions, rng).slice(0, want);
  }

  const sem1 = shuffleWithRng(
    partQuestions.filter((q) => normalizeQuestionSemester(q?.semester) === "1"),
    rng
  );
  const sem2 = shuffleWithRng(
    partQuestions.filter((q) => normalizeQuestionSemester(q?.semester) === "2"),
    rng
  );
  const legacy = shuffleWithRng(
    partQuestions.filter((q) => normalizeQuestionSemester(q?.semester) === ""),
    rng
  );

  // If both Semester 1 and Semester 2 have questions, balance ~50/50 first
  if (sem1.length > 0 && sem2.length > 0) {
    const half1 = Math.ceil(want / 2);
    const half2 = Math.floor(want / 2);
    const take1 = sem1.slice(0, Math.min(half1, sem1.length));
    const take2 = sem2.slice(0, Math.min(half2, sem2.length));
    const picked = [...take1, ...take2];
    const remainingNeeded = want - picked.length;
    if (remainingNeeded > 0) {
      const leftover = shuffleWithRng(
        [...sem1.slice(take1.length), ...sem2.slice(take2.length), ...legacy],
        rng
      );
      picked.push(...leftover.slice(0, remainingNeeded));
    }
    return shuffleWithRng(picked, rng);
  }

  // Otherwise pick from whatever is available in the mixed pool
  return shuffleWithRng(partQuestions, rng).slice(0, want);
}

export function pickMatrixQuestionsBySemester(
  questions,
  { mcCount = 0, tfCount = 0, saCount = 0, semesterMode = "mixed", rng = Math.random } = {}
) {
  const pool = filterBankQuestionsBySemester(questions, semesterMode);
  const mcPool = pool.filter((q) => (q?.question_type || "multiple_choice") === "multiple_choice");
  const tfPool = pool.filter((q) => q?.question_type === "true_false");
  const saPool = pool.filter((q) => q?.question_type === "short_answer");

  const pickedQuestions = [
    ...pickBalancedForPart(mcPool, mcCount, semesterMode, rng),
    ...pickBalancedForPart(tfPool, tfCount, semesterMode, rng),
    ...pickBalancedForPart(saPool, saCount, semesterMode, rng)
  ];

  const countsBySemester = { sem1: 0, sem2: 0, legacy: 0 };
  pickedQuestions.forEach((q) => {
    const sem = normalizeQuestionSemester(q?.semester);
    if (sem === "1") countsBySemester.sem1 += 1;
    else if (sem === "2") countsBySemester.sem2 += 1;
    else countsBySemester.legacy += 1;
  });

  return {
    pickedIds: pickedQuestions.map((q) => q.id),
    pickedQuestions,
    countsBySemester
  };
}
