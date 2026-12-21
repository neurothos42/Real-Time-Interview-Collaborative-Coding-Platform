'use strict';
/**
 * Prompt templates copied verbatim from GeminiService (Java text blocks, after JLS
 * indentation stripping). Placeholders: %d / %s, filled by String.formatted() originally.
 */
const GENERATE_QUESTIONS = String.raw`You are an expert technical interviewer. Generate exactly %d interview questions
for a candidate applying for the role of "%s" with %s of experience,
at a "%s" difficulty level.

Mix conceptual, practical and (if relevant to the role) coding/scenario questions.
Do not number the questions yourself.

Respond with ONLY valid JSON in this exact shape, no markdown fences, no extra text:
{
  "questions": ["question 1 text", "question 2 text", "..."]
}
`;

const EVALUATE_ANSWERS = String.raw`You are an expert technical interview evaluator. A candidate interviewed for the role
of "%s" with %s of experience, at "%s" difficulty. Evaluate their full set of
question/answer pairs below.

%s

Score each category from 0-100 and provide an overall assessment.

Respond with ONLY valid JSON in this exact shape, no markdown fences, no extra text:
{
  "overall_score": 0,
  "technical_score": 0,
  "communication_score": 0,
  "problem_solving_score": 0,
  "confidence_score": 0,
  "strengths": ["..."],
  "weaknesses": ["..."],
  "improvements": ["..."],
  "question_analysis": [
    {"question": "...", "answer": "...", "feedback": "...", "score": 0}
  ],
  "hiring_recommendation": "Recommended | Not Recommended | Borderline"
}
`;

/** Minimal String.formatted() for %d / %s */
function format(template, ...args) {
  let i = 0;
  return template.replace(/%[ds]/g, () => String(args[i++]));
}

module.exports = { GENERATE_QUESTIONS, EVALUATE_ANSWERS, format };
