CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  subject TEXT,
  grade_level TEXT DEFAULT '12',
  description TEXT,
  duration INT DEFAULT 50,
  anti_cheat_enabled BOOLEAN DEFAULT false,
  max_violations INT DEFAULT 3,
  created_by UUID NOT NULL,
  is_published BOOLEAN DEFAULT true,
  published_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  text TEXT NOT NULL,
  question_type TEXT DEFAULT 'multiple_choice',
  short_answer TEXT NULL,
  explanation TEXT NULL,
  svg_code TEXT NULL,
  image_url TEXT NULL,
  image_note TEXT NULL,
  points NUMERIC(5,2) DEFAULT 0.25,
  order_index INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS exam_questions (
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, question_id)
);

CREATE TABLE IF NOT EXISTS question_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  text TEXT NOT NULL,
  is_correct BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS question_banks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject TEXT NOT NULL,
  grade_level TEXT DEFAULT '12',
  question_type TEXT DEFAULT 'multiple_choice',
  short_answer TEXT NULL,
  explanation TEXT NULL,
  svg_code TEXT NULL,
  image_url TEXT NULL,
  image_note TEXT NULL,
  text TEXT NOT NULL,
  points NUMERIC(5,2) DEFAULT 0.25,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS question_bank_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_bank_id UUID NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  text TEXT NOT NULL,
  is_correct BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT now()
);
