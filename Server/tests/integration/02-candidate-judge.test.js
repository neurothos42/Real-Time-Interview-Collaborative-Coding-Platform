'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { createOnlineCompilerClient } = require('../../src/services/onlineCompilerClient');

let t, user, ids = {};

const SOLUTIONS = {
  'Two Sum': {
    python: 'class Solution:\n    def twoSum(self, nums, target):\n        d = {}\n        for i, n in enumerate(nums):\n            if target - n in d:\n                return [d[target - n], i]\n            d[n] = i\n',
    java: 'class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        Map<Integer,Integer> m = new HashMap<>();\n        for (int i = 0; i < nums.length; i++) {\n            Integer j = m.get(target - nums[i]);\n            if (j != null) return new int[]{j, i};\n            m.put(nums[i], i);\n        }\n        return new int[]{};\n    }\n}',
    cpp: 'class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        unordered_map<int,int> m;\n        for (int i = 0; i < (int)nums.size(); i++) {\n            if (m.count(target - nums[i])) return {m[target - nums[i]], i};\n            m[nums[i]] = i;\n        }\n        return {};\n    }\n};',
  },
  'Palindrome Number': {
    python: 'class Solution:\n    def isPalindrome(self, x):\n        return str(x) == str(x)[::-1]\n',
    java: 'class Solution {\n    public boolean isPalindrome(int x) {\n        String s = "" + x;\n        return new StringBuilder(s).reverse().toString().equals(s);\n    }\n}',
    cpp: 'class Solution {\npublic:\n    bool isPalindrome(int x) {\n        string s = to_string(x);\n        string r(s.rbegin(), s.rend());\n        return s == r;\n    }\n};',
  },
  'Reverse Linked List': {
    python: 'class Solution:\n    def reverseList(self, head):\n        prev = None\n        while head:\n            nxt = head.next\n            head.next = prev\n            prev = head\n            head = nxt\n        return prev\n',
    java: 'class Solution {\n    public ListNode reverseList(ListNode head) {\n        ListNode prev = null;\n        while (head != null) { ListNode n = head.next; head.next = prev; prev = head; head = n; }\n        return prev;\n    }\n}',
    cpp: 'class Solution {\npublic:\n    ListNode* reverseList(ListNode* head) {\n        ListNode* prev = nullptr;\n        while (head) { ListNode* n = head->next; head->next = prev; prev = head; head = n; }\n        return prev;\n    }\n};',
  },
};

before(async () => {
  t = await startTestApp({ seed: true });
  user = await t.register('CANDIDATE', 'Judge Tester');
  const list = await t.api('GET', '/api/candidate/practice/questions', { token: user.token });
  for (const q of list.json) ids[q.title] = q.id;
});
after(() => t.stop());

const submit = (title, language, code, extra = {}) =>
  t.api('POST', `/api/code-editor/questions/${ids[title]}/submit`, { token: user.token, body: { language, code, ...extra } });

test('practice list: complete, correctly shaped, filterable', async () => {
  const all = await t.api('GET', '/api/candidate/practice/questions', { token: user.token });
  assert.equal(all.status, 200);
  assert.equal(all.json.length, 2913);
  const two = all.json.find((q) => q.title === 'Two Sum');
  assert.deepEqual(Object.keys(two).sort(), ['difficulty', 'done', 'id', 'time', 'title', 'topic']);
  assert.equal(two.difficulty, 'EASY');
  assert.equal(two.time, '15 min');
  assert.equal(two.done, false);
  assert.match(two.id, /^[0-9a-f]{24}$/);

  const easyInDb = await t.db.collection('questions').countDocuments({ difficulty: 'EASY' });
  const easy = await t.api('GET', '/api/candidate/practice/questions?difficulty=easy', { token: user.token });
  assert.equal(easy.json.length, easyInDb);
  assert.ok(easy.json.every((q) => q.difficulty === 'EASY'));

  const bad = await t.api('GET', '/api/candidate/practice/questions?difficulty=impossible', { token: user.token });
  assert.deepEqual([bad.status, bad.json.message], [400, 'No enum constant com.interviewplatform.backend.model.Difficulty.IMPOSSIBLE']);
  const progress = await t.api('GET', '/api/candidate/practice/progress', { token: user.token });
  assert.deepEqual(progress.json, { completed: 0, total: 2913 });
});

test('question detail exposes the external problem id; starter code & test cases endpoints', async () => {
  const d = await t.api('GET', `/api/code-editor/questions/${ids['Two Sum']}`, { token: user.token });
  assert.equal(d.status, 200);
  assert.deepEqual(Object.keys(d.json).sort(), ['category', 'constraints', 'description', 'difficulty', 'examples', 'id', 'starterCode', 'tags', 'title']);
  assert.equal(d.json.id, '1', 'id is the dataset problem_id, as in the Spring API');
  assert.match(d.json.examples[0], /^Input: nums = \[2,7,11,15\], target = 9\nOutput: \[0,1\]\nExplanation:/);
  assert.match(d.json.starterCode, /class Solution/);
  const same = await t.api('GET', `/api/candidate/practice/questions/${ids['Two Sum']}`, { token: user.token });
  assert.deepEqual(same.json, d.json);

  for (const [lang, re] of [['java', /public int\[\] twoSum/], ['python', /def twoSum/], ['python3', /def twoSum/], ['cpp', /vector<int> twoSum/], ['c++', /vector<int>/], ['javascript', /twoSum/]]) {
    const s = await t.api('GET', `/api/code-editor/questions/${ids['Two Sum']}/starter-code?language=${encodeURIComponent(lang)}`, { token: user.token });
    assert.equal(s.status, 200, lang);
    assert.equal(s.json.language, lang);
    assert.match(s.json.code, re);
  }
  const unsupported = await t.api('GET', `/api/code-editor/questions/${ids['Two Sum']}/starter-code?language=ruby`, { token: user.token });
  assert.deepEqual([unsupported.status, unsupported.json], [400, { message: 'Unsupported language' }]);
  assert.equal((await t.api('GET', `/api/code-editor/questions/${ids['Two Sum']}/starter-code`, { token: user.token })).status, 400);

  const tcs = await t.api('GET', `/api/code-editor/questions/${ids['Two Sum']}/testcases`, { token: user.token });
  assert.deepEqual(tcs.json[0], { input: 'nums = [2,7,11,15], target = 9', expectedOutput: '[0,1]', hidden: false });
  assert.equal(tcs.json.length, 3);

  const missing = await t.api('GET', '/api/code-editor/questions/000000000000000000000000', { token: user.token });
  assert.deepEqual([missing.status, missing.json], [400, { message: 'Question not found' }]);
  const malformed = await t.api('GET', '/api/code-editor/questions/not-an-id', { token: user.token });
  assert.deepEqual([malformed.status, malformed.json], [400, { message: 'Question not found' }]);
  assert.equal((await t.api('GET', '/api/code-editor/test-online-compiler', { token: user.token })).text, 'TEMP');
});

test('run: validation messages', async () => {
  const run = (body) => t.api('POST', '/api/code-editor/run', { token: user.token, body });
  assert.equal((await run({})).json.message, 'Question ID is required.');
  assert.equal((await run({ questionId: ids['Two Sum'] })).json.message, 'Programming language is required.');
  assert.equal((await run({ questionId: ids['Two Sum'], language: 'python' })).json.message, 'Source code is required.');
  assert.equal((await run({ questionId: '000000000000000000000000', language: 'python', code: 'x' })).json.message, 'Question not found.');
  assert.equal((await run({ questionId: ids['Two Sum'], language: 'ruby', code: 'x' })).json.message, 'Unsupported language: ruby');
});

test('run: executes the example cases (does not judge) and classifies errors', async () => {
  const run = (language, code, title = 'Two Sum') => t.api('POST', '/api/code-editor/run', { token: user.token, body: { questionId: ids[title], language, code } });

  let r = await run('python', SOLUTIONS['Two Sum'].python);
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'success');
  assert.equal(r.json.output.trim(), '[0,1]\n[1,2]\n[0,1]');
  assert.equal(r.json.totalTestCases, 3);
  assert.equal(r.json.passedTestCases, 0);
  assert.equal(r.json.runtime, '0.01');

  // wrong answer still reports "success" for Run
  r = await run('python', 'class Solution:\n    def twoSum(self, nums, target):\n        return [9, 9]\n');
  assert.equal(r.json.status, 'success');

  r = await run('python', 'class Solution:\n    def twoSum(self, nums, target)\n        return 1\n');
  assert.equal(r.json.status, 'Compilation Error');
  assert.match(r.json.error, /^SyntaxError:/);
  assert.equal(r.json.output, null);

  r = await run('java', 'class Solution { public int[] twoSum(int[] nums, int target) { return missing; } }');
  assert.equal(r.json.status, 'Compilation Error');

  r = await run('cpp', 'class Solution { public: vector<int> twoSum(vector<int>& n, int t) { return undefinedThing; } };');
  assert.equal(r.json.status, 'Compilation Error');

  r = await run('java', 'class Solution { public int[] twoSum(int[] nums, int target) { throw new IllegalStateException("boom"); } }');
  assert.equal(r.json.status, 'Runtime Error');
  assert.match(r.json.error, /boom/);

  r = await run('python', 'class Solution:\n    def twoSum(self, nums, target):\n        raise Exception("bad")\n');
  assert.equal(r.json.status, 'Runtime Error');

  // Preserved original quirk: exit code 1 + an error text WITHOUT the word "Exception" is labelled
  // "Compilation Error" (RunCodeService/SubmitCodeService behave identically in the Spring code).
  r = await run('python', 'class Solution:\n    def twoSum(self, nums, target):\n        raise ValueError("bad")\n');
  assert.equal(r.json.status, 'Compilation Error');
});

for (const [title, bylang] of Object.entries(SOLUTIONS)) {
  for (const [lang, code] of Object.entries(bylang)) {
    test(`submit: "${title}" in ${lang} is Accepted`, async () => {
      const r = await submit(title, lang, code, { codingTimeSeconds: 10 });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.status, 'Accepted', JSON.stringify(r.json));
      assert.equal(r.json.passedTestCases, r.json.totalTestCases);
      assert.equal(r.json.language, lang);
      assert.match(r.json.submittedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/);
    });
  }
}

test('submit: any-order problems (permutations) accept a differently ordered answer; wrong answers do not', async () => {
  const good = 'import itertools\nclass Solution:\n    def permute(self, nums):\n        return [list(p) for p in reversed(list(itertools.permutations(nums)))]\n';
  const r = await submit('Permutations', 'python', good);
  assert.equal(r.json.status, 'Accepted', JSON.stringify(r.json));
  const wrong = 'class Solution:\n    def permute(self, nums):\n        return [nums]\n';
  const w = await submit('Permutations', 'python', wrong);
  assert.equal(w.json.status, 'Wrong Answer');
  assert.equal(w.json.passedTestCases, 1); // only [1] -> [[1]] matches
});

test('submit: compile errors, runtime errors, unsupported language, and unknown question', async () => {
  let r = await submit('Two Sum', 'python', 'class Solution:\n    def twoSum(self, nums, target)\n        pass\n');
  assert.equal(r.json.status, 'Compilation Error');
  assert.equal(r.json.passedTestCases, 0);
  r = await submit('Two Sum', 'cpp', 'class Solution { public: vector<int> twoSum(vector<int>& n, int t) { nonsense } };');
  assert.equal(r.json.status, 'Compilation Error');
  r = await submit('Two Sum', 'java', 'class Solution { public int[] twoSum(int[] n, int t) { int[] a = new int[0]; return new int[]{a[3]}; } }');
  assert.equal(r.json.status, 'Runtime Error');
  r = await submit('Two Sum', 'ruby', 'x');
  assert.deepEqual([r.status, r.json.message], [400, 'Unsupported language: ruby']);
  r = await t.api('POST', '/api/code-editor/questions/000000000000000000000000/submit', { token: user.token, body: { language: 'python', code: 'x' } });
  assert.deepEqual([r.status, r.json.message], [400, 'Question not found']);
});

test('submissions: one document per user+question; failing resubmit downgrades SOLVED -> ATTEMPTED; time accumulates', async () => {
  const fresh = await t.register('CANDIDATE', 'Fresh One');
  const sub = (code, extra) => t.api('POST', `/api/code-editor/questions/${ids['Palindrome Number']}/submit`, { token: fresh.token, body: { language: 'python', code, ...extra } });
  const col = t.db.collection('question_submissions');

  assert.equal((await sub('class Solution:\n    def isPalindrome(self, x):\n        return True\n', { codingTimeSeconds: 30 })).json.status, 'Wrong Answer');
  let doc = await col.findOne({ userId: fresh.id });
  assert.deepEqual([doc.status, doc.passedTestCases, doc.totalTestCases, doc.codingTimeSeconds], ['ATTEMPTED', 1, 3, 30]);
  assert.equal(doc.submittedAt instanceof Date, true, 'stored as BSON date');

  assert.equal((await sub(SOLUTIONS['Palindrome Number'].python, { codingTimeSeconds: 45 })).json.status, 'Accepted');
  doc = await col.findOne({ userId: fresh.id });
  assert.deepEqual([doc.status, doc.passedTestCases, doc.codingTimeSeconds], ['SOLVED', 3, 75]);

  await sub('class Solution:\n    def isPalindrome(self, x):\n        return False\n');
  assert.equal(await col.countDocuments({ userId: fresh.id }), 1);
  doc = await col.findOne({ userId: fresh.id });
  assert.equal(doc.status, 'ATTEMPTED', 'latest attempt wins (same as the original)');
  assert.equal(doc.codingTimeSeconds, 75, 'missing codingTimeSeconds adds nothing');

  await sub(SOLUTIONS['Palindrome Number'].python, { codingTimeSeconds: 5 });
  const dash = await t.api('GET', '/api/candidate/dashboard', { token: fresh.token });
  assert.equal(dash.json.stats.questionsSolved, 1);
  assert.equal(dash.json.stats.codingTimeSeconds, 80);
  assert.equal(dash.json.practiceQuestions.find((q) => q.title === 'Palindrome Number').done, true);
  assert.equal((await t.api('GET', '/api/candidate/practice/progress', { token: fresh.token })).json.completed, 1);
  const list = await t.api('GET', '/api/candidate/practice/questions', { token: fresh.token });
  assert.equal(list.json.find((q) => q.title === 'Palindrome Number').done, true);
  assert.equal(list.json.find((q) => q.title === 'Two Sum').done, false);
});

test('candidate dashboard for a brand-new user has the exact original shape and defaults', async () => {
  const fresh = await t.register('CANDIDATE', 'Brand New');
  const d = await t.api('GET', '/api/candidate/dashboard', { token: fresh.token });
  assert.equal(d.status, 200);
  assert.deepEqual(Object.keys(d.json).sort(), ['averageRealInterviewScore', 'experience', 'lastMockResult', 'mockSessions', 'practiceQuestions', 'progressHistory', 'rooms', 'skillBreakdown', 'skills', 'stats', 'targets', 'totalCompletedMockInterviews', 'totalCompletedRealInterviews', 'user']);
  assert.deepEqual(d.json.stats, { questionsSolved: 0, codingTimeSeconds: 0, mockSessions: 0, weeklyImprovement: 0, totalCompletedRealInterviews: 0, totalCompletedMockInterviews: 0, averageRealInterviewScore: null });
  assert.deepEqual(d.json.skillBreakdown, { confidence: 0, technical: 0, readiness: 0, problemSolving: 0, communication: 0 });
  assert.deepEqual(d.json.lastMockResult, { title: null, date: null, status: null, score: null });
  assert.deepEqual(d.json.user, { id: fresh.id, name: 'Brand New', email: fresh.email, title: '', location: '', avatar: '', about: '', readinessScore: 0 });
  assert.equal(d.json.practiceQuestions.length, 50, 'dashboard preview is capped at 50');
  assert.deepEqual([d.json.progressHistory, d.json.mockSessions, d.json.rooms, d.json.experience], [[], [], [], []]);
  assert.deepEqual((await t.api('GET', '/api/candidate/dashboard/skills', { token: fresh.token })).json, d.json.skillBreakdown);
  assert.deepEqual((await t.api('GET', '/api/candidate/dashboard/readiness', { token: fresh.token })).json, []);
  assert.deepEqual((await t.api('GET', '/api/candidate/dashboard/sessions', { token: fresh.token })).json, []);
});

test('skills & targets: add / trim / duplicate / delete (url-encoded) / not found', async () => {
  const u = await t.register('CANDIDATE', 'Skills Person');
  const post = (p, body) => t.api('POST', p, { token: u.token, body });
  assert.deepEqual((await post('/api/candidate/skills', { skill: '  React ' })).json, { skill: 'React' });
  assert.equal((await post('/api/candidate/skills', { skill: 'React' })).json.message, 'Skill already exists.');
  assert.equal((await post('/api/candidate/skills', { skill: '   ' })).json.message, 'Skill is required.');
  assert.equal((await post('/api/candidate/skills', {})).json.message, 'Skill is required.');
  await post('/api/candidate/skills', { skill: 'Node JS' });
  let del = await t.api('DELETE', '/api/candidate/skills/Node%20JS', { token: u.token });
  assert.deepEqual([del.status, del.text], [200, '']);
  del = await t.api('DELETE', '/api/candidate/skills/Node%20JS', { token: u.token });
  assert.deepEqual([del.status, del.json.message], [400, 'Skill not found.']);

  assert.deepEqual((await post('/api/candidate/targets', { target: 'Google' })).json, { target: 'Google' });
  assert.equal((await post('/api/candidate/targets', { target: 'Google' })).json.message, 'Target already exists.');
  assert.equal((await t.api('DELETE', '/api/candidate/targets/Google', { token: u.token })).status, 200);
  assert.equal((await t.api('DELETE', '/api/candidate/targets/Google', { token: u.token })).json.message, 'Target not found.');
  const dash = await t.api('GET', '/api/candidate/dashboard', { token: u.token });
  assert.deepEqual([dash.json.skills, dash.json.targets], [['React'], []]);
});

test('compiler client: HTTP errors surface as RestTemplate-style messages', async () => {
  const bad = createOnlineCompilerClient({ url: t.compiler.url, apiKey: 'wrong', timeoutMs: 5000 });
  await assert.rejects(() => bad.execute({ compiler: 'python-3.14', code: 'print(1)', input: '' }), (e) => {
    assert.equal(e.message, '401 Unauthorized: "{"error":"bad key"}"');
    return true;
  });
  const down = createOnlineCompilerClient({ url: 'http://127.0.0.1:1/x', apiKey: 'k', timeoutMs: 2000 });
  await assert.rejects(() => down.execute({ compiler: 'x', code: '', input: '' }), /I\/O error on POST request for "http:\/\/127\.0\.0\.1:1\/x"/);
  const calls = t.compiler.calls.filter((c) => c.body.compiler === 'python-3.14');
  assert.equal(calls[0].auth, 'testkey', 'API key is sent in the Authorization header');
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['code', 'compiler', 'input']);
});
