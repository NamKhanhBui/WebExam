---
name: import-exam-pdf
description: >-
  Use this skill whenever the user uploads or provides a PDF exam file (đề thi THPT, đề kiểm tra, đề thi thử)
  to convert and import into the exam-quiz web system. Enforces KaTeX-compliant LaTeX formatting,
  strict separation of question media fields (svgCode, imageUrl, imageNote), automatic SVG drawing
  for basic geometric/chart figures, GDPT 2018 3-part schema mapping, and end-to-end verification.
---

# Import Exam PDF (`import-exam-pdf`)

## Purpose

Standardize how every PDF exam is transcribed, formatted, seeded, and verified in `exam-quiz` so math formulas render cleanly via KaTeX, basic figures render natively via `svgCode`, complex figures are flagged for 1-click `Ctrl + V` upload via `imageNote`, and zero answers or admin notes ever leak to students.

## Strict Data Schema (Separated Media Fields)

Every question object MUST keep `text` (content) strictly separated from media metadata:

```json
{
  "order_index": 1,
  "question_type": "multiple_choice | true_false | short_answer",
  "points": 0.25,
  "text": "Nội dung câu hỏi thuần văn bản + công thức LaTeX ($...$ / $$...$$)",
  "svgCode": "<svg viewBox=\"0 0 320 240\" ...>...</svg> hoặc null",
  "imageUrl": "https://... hoặc /diagrams/... hoặc data:image/... hoặc null",
  "imageNote": "Câu X (PDF trang Y): mô tả ngắn hình phức tạp cần bổ sung, hoặc null",
  "short_answer": "Chỉ dùng cho Phần III (tối đa 4 ký tự số/âm/phẩy), hoặc null",
  "options": [
    { "code": "A", "text": "$...$", "is_correct": true }
  ],
  "explanation": "Lời giải chi tiết chuẩn LaTeX (từ đáp án PDF nếu có), hoặc null"
}
```

### Non-Negotiable Rules

1. **Pure `text` (content)**: NEVER embed `[Cần chèn ảnh ...]`, raw HTML, or `<svg>` inside `text`. Keep `text` clean Vietnamese prose + KaTeX LaTeX only.
2. **Student Isolation**: Students (`GET /exams/:id` and `GET /submissions/review/:id`) ONLY render `imageUrl` or `svgCode`. `imageNote` MUST NEVER be returned to or displayed in the student UI.
3. **KaTeX-Ready LaTeX**:
   - Inline math: `$...$`.
   - Display/block math & frequency tables (`\begin{array}`): `$$...$$`.
   - Escape JSON backslashes (`\\frac`, `\\mathbb{R}`, `\\begin{cases} ... \\\\ ... \\end{cases}`).
   - Avoid unsupported TeX macros; every formula MUST pass `katex.renderToString(..., { throwOnError: true })`.
4. **Media Decision Tree (`svgCode` vs `imageNote`)**:
   - **Basic figures -> `svgCode`**: Self-draw clean, valid `<svg xmlns="http://www.w3.org/2000/svg" viewBox="..." ...>...</svg>` directly into `svgCode` for:
     - Bảng biến thiên (variation tables)
     - Hình học cơ bản 2D/3D (hình lập phương, hình chóp, hình lăng trụ, đường tròn, đa giác đều)
     - Đồ thị hàm số cơ bản trên hệ trục $Oxy$
     - Bảng lưới ô vuông, sơ đồ khối đơn giản
     - **SVG Security**: Pure geometry/text only (`<rect>`, `<line>`, `<path>`, `<polygon>`, `<circle>`, `<ellipse>`, `<text>`, `<defs>`, `<marker>`). NEVER include `<script>`, `<iframe`, `<foreignObject>`, `on*=` attributes, or `javascript:`. Use white `#ffffff` background and crisp dark strokes (`#1e293b`).
   - **Complex figures -> `imageNote`**: For photos, complex 3D illustrations, dense maps, or intricate statistical charts that cannot be accurately drawn as simple SVG:
     - Set `svgCode: null` and `imageUrl: null`.
     - Set `imageNote` with the **original question number in the PDF + page number + concise description**, e.g.:
       `"Câu 14 (PDF trang 3): Ảnh minh họa cấu trúc tinh thể / sơ đồ mạch điện phức tạp"`
     - In the Admin/Teacher question editor, these questions automatically receive the **`Cần bổ sung hình`** badge so the user can click the question and press **`Ctrl + V`** to paste a screenshot directly into `imageUrl`.
5. **GDPT 2018 Question Types & Points**:
   - **Phần I (`multiple_choice`)**: 4 options `A, B, C, D` (default `0.25` pts).
   - **Phần II (`true_false`)**: 4 statements `a, b, c, d` with boolean `is_correct` (default `1.0` pt, stepped grading `0.1 / 0.25 / 0.5 / 1.0`).
   - **Phần III (`short_answer`)**: Numeric answer `<= 4` chars (`-`, `0-9`, `,`/`.`, default `0.5` pts).

## Step-by-Step Workflow

1. **Read the entire PDF**: Inspect every page of the attached PDF (questions, tables, figures, answer key, detailed solutions). Confirm total question count before writing any files.
2. **Author the dataset JSON**: Create `services/exam-service/seeds/<exam-slug>.json` containing `exam` metadata (`title`, `subject`, `grade_level`, `duration`, `created_by`, `description`) and 100% of `questions` with separated `text`, `svgCode`, `imageUrl`, `imageNote`, `explanation`. Chunk writes if the exam is long so zero questions are dropped.
3. **Seed idempotently into `exam-db`**: Run the idempotent seeder inside `exam-quiz-exam-service-1` (inserts both the published exam and syncs into `question_banks`).
4. **Run Mandatory Verification Gate** (do NOT skip):
   - **KaTeX Strict Check**: Parse 100% of `$...$` and `$$...$$` formulas across all `text`, `options`, and `explanation` with `katex.renderToString(..., { throwOnError: true })` inside `exam-quiz-frontend-1` -> MUST have `0` errors.
   - **SVG Safety Check**: Verify every `svgCode` starts with `<svg`, ends with `</svg>`, and contains no script/event handlers.
   - **Student Security Check**: Call `GET /exams/:id` and assert `questions.length` matches 100%, and NO question exposes `is_correct`, `short_answer`, `explanation`, or `imageNote`.
   - **Grading & Review Check**: Submit a 100%-correct test payload to `submission-service`, assert expected score (`10.0`) and all `explanation` items in `GET /submissions/review/:id` (with zero `imageNote`), then delete the synthetic test submission.
5. **Report Summary**: List total questions by part (I/II/III), which questions have auto-drawn `svgCode`, and the exact list of questions flagged with `imageNote` (`Cần bổ sung hình`) ready for `Ctrl + V` paste.
