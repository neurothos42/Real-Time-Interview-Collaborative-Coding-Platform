'use strict';

/** Port of config.QuestionDataLoader (CommandLineRunner) + ProblemJson/ExampleJson mapping. */
const fs = require('fs');
const path = require('path');
const { Question } = require('../models');
const signatureParser = require('../codegen/javaSignatureParser');
const exampleParser = require('../codegen/exampleParser');
const { javaTrim } = require('../utils/javaCompat');
const logger = require('../utils/logger');

const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];
const BATCH_SIZE = 200;

/** Splits LeetCode-style example text into input / output / explanation. */
function parseExampleText(text) {
  let input = '';
  let output = '';
  let explanation = '';
  if (text.includes('Input:')) {
    const start = text.indexOf('Input:') + 6;
    const end = text.includes('Output:') ? text.indexOf('Output:') : text.length;
    input = javaTrim(text.substring(start, end));
  }
  if (text.includes('Output:')) {
    const start = text.indexOf('Output:') + 7;
    const end = text.includes('Explanation:') ? text.indexOf('Explanation:') : text.length;
    output = javaTrim(text.substring(start, end));
  }
  if (text.includes('Explanation:')) {
    explanation = javaTrim(text.substring(text.indexOf('Explanation:') + 12));
  }
  return { input, output, explanation };
}

/** Builds the Mongo document for one problem JSON (throws like the Java loader on bad data). */
function buildQuestionDocument(json) {
  const difficulty = String(json.difficulty).toUpperCase(); // NPE in Java if missing
  if (!DIFFICULTIES.includes(difficulty)) {
    throw new Error(`No enum constant com.interviewplatform.backend.model.Difficulty.${difficulty}`);
  }
  const doc = {
    externalProblemId: json.problem_id,
    slug: json.problem_slug,
    title: json.title,
    description: json.description,
    difficulty,
  };
  if (Array.isArray(json.topics) && json.topics.length > 0) {
    doc.category = json.topics[0];
    doc.tags = json.topics;
  }
  if (json.constraints !== undefined && json.constraints !== null) doc.constraints = json.constraints;

  const starterCode = {};
  const snippets = json.code_snippets;
  if (snippets) {
    if (snippets.java != null) starterCode.java = snippets.java;
    if (snippets.cpp != null) starterCode.cpp = snippets.cpp;
    if (snippets.javascript != null) starterCode.javascript = snippets.javascript;
    if (snippets.python3 != null) starterCode.python = snippets.python3;
  }
  doc.starterCode = starterCode;
  if (starterCode.java !== undefined) doc.executionMetadata = signatureParser.parse(starterCode.java);

  const examples = [];
  for (const ex of json.examples || []) examples.push(parseExampleText(ex.example_text));
  doc.examples = examples;
  doc.testCases = exampleParser.parse(examples);
  doc.estimatedTime = 15;
  return doc;
}

async function seedQuestions({ enabled, datasetDir }) {
  if (!enabled) {
    logger.info('Question dataset import is disabled by configuration (SEED_QUESTIONS_ENABLED=false). Skipping.');
    return;
  }
  if ((await Question.estimatedDocumentCount()) > 0 || (await Question.countDocuments({})) > 0) {
    logger.info('Questions already exist in database. Skipping dataset import.');
    return;
  }

  let files;
  try {
    files = fs.readdirSync(datasetDir).filter((f) => f.endsWith('.json')).sort();
  } catch (e) {
    logger.error(`Dataset directory not readable (${datasetDir}): ${e.message}`);
    return;
  }

  let hasImportErrors = false;
  let batch = [];
  const flush = async () => {
    if (batch.length === 0) return;
    try {
      // Native insert: writes exactly the document built above (no Mongoose defaults), like saveAll().
      await Question.collection.insertMany(batch);
    } catch (e) {
      hasImportErrors = true;
      logger.error(`Failed to save batch of ${batch.length} questions: ${e.message}`);
    }
    batch = [];
  };

  for (const file of files) {
    try {
      const json = JSON.parse(fs.readFileSync(path.join(datasetDir, file), 'utf8'));
      batch.push(buildQuestionDocument(json));
      if (batch.length >= BATCH_SIZE) await flush();
    } catch (e) {
      hasImportErrors = true;
      logger.error(`Failed to import problem from ${file}: ${e.message}`);
    }
  }
  await flush();

  const total = await Question.countDocuments({});
  if (hasImportErrors) logger.error(`Dataset import completed with ERRORS. Total questions in database: ${total}`);
  else logger.info(`Dataset import complete. Total questions: ${total}`);
}

module.exports = { seedQuestions, buildQuestionDocument, parseExampleText };
