const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

async function main() {
  const dataPath = path.join(__dirname, "de-toan-thpt-2026-0101.json");
  const payload = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  const { exam, questions } = payload;

  if (!Array.isArray(questions) || questions.length !== 22) {
    throw new Error(`Expected 22 questions, found ${questions ? questions.length : 0}`);
  }

  const replaceFlag = process.argv.includes("--replace");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Ensure explanation, svg_code, image_url, image_note columns exist
    await client.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS explanation TEXT NULL;`);
    await client.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS svg_code TEXT NULL;`);
    await client.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_url TEXT NULL;`);
    await client.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_note TEXT NULL;`);
    await client.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS explanation TEXT NULL;`);
    await client.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS svg_code TEXT NULL;`);
    await client.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS image_url TEXT NULL;`);
    await client.query(`ALTER TABLE question_banks ADD COLUMN IF NOT EXISTS image_note TEXT NULL;`);

    let examId;
    const existing = await client.query(
      "SELECT id FROM exams WHERE title = $1 LIMIT 1",
      [exam.title]
    );

    if (existing.rows.length > 0 && !replaceFlag) {
      examId = existing.rows[0].id;
      console.log(`[SEED] Exam already exists (id=${examId}). Use --replace to refresh questions.`);
    } else {
      if (existing.rows.length > 0 && replaceFlag) {
        examId = existing.rows[0].id;
        const oldQ = await client.query(
          "SELECT question_id FROM exam_questions WHERE exam_id = $1",
          [examId]
        );
        const oldIds = oldQ.rows.map((r) => r.question_id);
        if (oldIds.length > 0) {
          await client.query("DELETE FROM question_options WHERE question_id = ANY($1::uuid[])", [oldIds]);
          await client.query("DELETE FROM exam_questions WHERE exam_id = $1", [examId]);
          await client.query("DELETE FROM questions WHERE id = ANY($1::uuid[])", [oldIds]);
        }
        await client.query(
          "UPDATE exams SET subject = $1, grade_level = $2, description = $3, duration = $4, is_published = true, updated_at = NOW() WHERE id = $5",
          [exam.subject, exam.grade_level, exam.description, exam.duration, examId]
        );
        console.log(`[SEED] Replacing questions in existing exam (id=${examId})`);
      } else {
        const ins = await client.query(
          `INSERT INTO exams (title, subject, grade_level, description, duration, created_by, is_published, published_at)
           VALUES ($1, $2, $3, $4, $5, $6, true, NOW())
           RETURNING id`,
          [exam.title, exam.subject, exam.grade_level, exam.description, exam.duration, exam.created_by]
        );
        examId = ins.rows[0].id;
        console.log(`[SEED] Created exam (id=${examId})`);
      }

      for (const q of questions) {
        const svgCode = q.svgCode || q.svg_code || null;
        const imageUrl = q.imageUrl || q.image_url || null;
        const imageNote = q.imageNote || q.image_note || null;
        const qRes = await client.query(
          `INSERT INTO questions (text, question_type, short_answer, explanation, svg_code, image_url, image_note, points, order_index)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            q.text,
            q.question_type,
            q.short_answer || null,
            q.explanation || null,
            svgCode,
            imageUrl,
            imageNote,
            q.points,
            q.order_index
          ]
        );
        const qId = qRes.rows[0].id;

        await client.query(
          "INSERT INTO exam_questions (exam_id, question_id) VALUES ($1, $2)",
          [examId, qId]
        );

        for (const opt of q.options || []) {
          await client.query(
            `INSERT INTO question_options (question_id, code, text, is_correct)
             VALUES ($1, $2, $3, $4)`,
            [qId, opt.code, opt.text, Boolean(opt.is_correct)]
          );
        }
      }
      console.log(`[SEED] Inserted ${questions.length} questions into exam ${examId}`);
    }

    // Also sync questions into question_banks (idempotent by exact text or explanation match)
    let bankAdded = 0;
    for (const q of questions) {
      const svgCode = q.svgCode || q.svg_code || null;
      const imageUrl = q.imageUrl || q.image_url || null;
      const imageNote = q.imageNote || q.image_note || null;
      const bankCheck = await client.query(
        "SELECT id FROM question_banks WHERE subject = $1 AND (text = $2 OR (explanation IS NOT NULL AND explanation = $3)) LIMIT 1",
        [exam.subject, q.text, q.explanation || ""]
      );
      if (bankCheck.rows.length > 0) {
        if (replaceFlag) {
          await client.query(
            "UPDATE question_banks SET text = $1, svg_code = $2, image_url = $3, image_note = $4, explanation = $5 WHERE id = $6",
            [q.text, svgCode, imageUrl, imageNote, q.explanation || null, bankCheck.rows[0].id]
          );
        }
        continue;
      }

      const bRes = await client.query(
        `INSERT INTO question_banks (subject, grade_level, question_type, short_answer, explanation, svg_code, image_url, image_note, text, points)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          exam.subject,
          exam.grade_level,
          q.question_type,
          q.short_answer || null,
          q.explanation || null,
          svgCode,
          imageUrl,
          imageNote,
          q.text,
          q.points
        ]
      );
      const bId = bRes.rows[0].id;
      for (const opt of q.options || []) {
        await client.query(
          `INSERT INTO question_bank_options (question_bank_id, code, text, is_correct)
           VALUES ($1, $2, $3, $4)`,
          [bId, opt.code, opt.text, Boolean(opt.is_correct)]
        );
      }
      bankAdded += 1;
    }

    await client.query("COMMIT");
    console.log(`[SEED] Done! examId=${examId}, bankAdded=${bankAdded}`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[SEED] Failed:", err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
