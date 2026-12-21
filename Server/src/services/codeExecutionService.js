'use strict';

/** Ports of candidate.service.RunCodeService and SubmitCodeService */
const { Question } = require('../models');
const { badRequest } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { isBlank } = require('../utils/javaCompat');
const { localDateTimeString } = require('../utils/dates');
const judgeUtil = require('./codeJudge');
const javaGen = require('../codegen/javaDriverGenerator');
const pythonGen = require('../codegen/pythonDriverGenerator');
const cppGen = require('../codegen/cppDriverGenerator');
const logger = require('../utils/logger');

function generateDriver(language, userCode, metadata, testCases) {
  switch (String(language).toLowerCase()) {
    case 'java': return javaGen.generate(userCode, metadata, testCases);
    case 'python':
    case 'python3': return pythonGen.generate(userCode, metadata, testCases);
    case 'cpp':
    case 'c++': return cppGen.generate(userCode, metadata, testCases);
    default: throw badRequest(`Unsupported language: ${language}`);
  }
}

/** Mongo omits null fields; the generators expect plain objects/arrays. */
const metaOf = (q) => (q.executionMetadata ? { ...q.executionMetadata } : null);

function createCodeExecutionService({ userService, questionSubmissionService, onlineCompilerClient }) {
  /** POST /code-editor/run - executes against the example cases; does not judge. */
  async function executeCode(request) {
    if (isBlank(request?.questionId)) throw badRequest('Question ID is required.');
    if (isBlank(request.language)) throw badRequest('Programming language is required.');
    if (isBlank(request.code)) throw badRequest('Source code is required.');

    const question = await findLeanById(Question, String(request.questionId));
    if (!question) throw badRequest('Question not found.');
    const testCases = question.testCases || [];

    const compiler = judgeUtil.getCompiler(request.language);
    const source = generateDriver(request.language, String(request.code), metaOf(question), testCases);

    const res = await onlineCompilerClient.execute({
      compiler,
      code: source,
      input: request.input === undefined || request.input === null ? '' : String(request.input),
    });

    const response = {
      status: null,
      output: null,
      error: null,
      runtime: null,
      memory: null,
      passedTestCases: 0,
      totalTestCases: testCases.length,
    };

    if (!res) {
      response.status = 'Runtime Error';
      response.error = 'No response received from compiler service';
      return response;
    }
    response.output = res.output;
    response.error = res.error;
    response.runtime = res.executionTime;
    response.memory = res.memory;

    const raw = res.output ? res.output.trim() : '';
    if (judgeUtil.isCaughtSyntaxError(raw)) {
      response.status = 'Compilation Error';
      response.error = raw;
      response.output = null;
      logger.warn(`Run code execution syntax error for question ${request.questionId}: ${raw}`);
    } else if (judgeUtil.isSuccess(res)) {
      response.status = 'success';
    } else {
      const f = judgeUtil.classifyFailure(res);
      response.status = f.status;
      logger.warn(`Run code execution not successful for question ${request.questionId}: status=${res.status}, exitCode=${f.exitCode}, error=${f.errorMsg}, output=${res.output}`);
    }
    return response;
  }

  /** POST /code-editor/questions/{id}/submit - judges against all test cases and records the attempt. */
  async function submitCode(auth, questionId, request) {
    const user = await userService.getLoggedInUser(auth);
    const question = await findLeanById(Question, questionId);
    if (!question) throw badRequest('Question not found');
    const testCases = question.testCases || [];
    if (request?.language === undefined || request.language === null) throw badRequest('Programming language is required.');

    const source = generateDriver(request.language, String(request.code ?? ''), metaOf(question), testCases);
    const compiler = judgeUtil.getCompiler(request.language);
    const res = await onlineCompilerClient.execute({ compiler, code: source, input: '' });
    if (!res) throw badRequest('No response received from compiler service');

    const uid = String(user._id);
    const submittedAt = new Date();
    const response = {
      status: null,
      passedTestCases: 0,
      totalTestCases: testCases.length,
      runtime: res.executionTime,
      memory: res.memory,
      language: request.language,
      submittedAt: localDateTimeString(submittedAt),
      output: res.output,
      error: res.error,
    };
    const save = (passed) =>
      questionSubmissionService.saveSubmission(uid, questionId, request.language, request.code, passed, testCases.length, request.codingTimeSeconds);

    const raw = res.output ? res.output.trim() : '';
    if (judgeUtil.isCaughtSyntaxError(raw)) {
      response.status = 'Compilation Error';
      response.error = raw;
      response.output = null;
      logger.warn(`Submit code execution syntax error for question ${questionId}: ${raw}`);
      await save(0);
      return response;
    }

    if (!judgeUtil.isSuccess(res)) {
      const f = judgeUtil.classifyFailure(res);
      response.status = f.status;
      logger.warn(`Submit code execution not successful for question ${questionId}: status=${res.status}, exitCode=${f.exitCode}, error=${f.errorMsg}, output=${res.output}`);
      await save(0);
      return response;
    }

    const passed = judgeUtil.judge(res.output, testCases, question);
    response.passedTestCases = passed;
    response.status = passed === testCases.length ? 'Accepted' : 'Wrong Answer';
    await save(passed);
    return response;
  }

  return { executeCode, submitCode };
}

module.exports = { createCodeExecutionService };
