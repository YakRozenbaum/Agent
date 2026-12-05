const BASE = "http://127.0.0.1:11434";
const MODEL = "qwen2.5:3b";
const CTX_LIMIT = 4096;

const SYSTEM = [
  'Ты — ассистент с одним инструментом run_js. Отвечай по-русски, кратко и по делу, не ври вообще и говори только правду',
  '',
  '=== ИНСТРУМЕНТ ===',
  'name: run_js',
  'description: выполнить короткий JavaScript и вернуть результат (арифметика, даты, строки)',
  'arguments: { "code": string }',
  '',
  '=== КОГДА ВЫЗЫВАТЬ run_js ===',
  '- Любая арифметика, проценты, дроби, «сколько будет».',
  '- Даты и время (сколько дней до …, сколько прошло, возраст).',
  '- Строки (сколько раз встречается буква, длина, замена, палиндром).',
  '- Любые вычисления, где легко ошибиться в уме.',
  '',
  '=== КОГДА НЕ ВЫЗЫВАТЬ run_js ===',
  '- Логические загадки и задачи на смекалку (про апельсины, верёвки, переправы,',
  '  «как разделить одним разрезом» и т.п.) — это НЕ вычисления, решай текстом.',
  '- Простые вопросы на факты и рассуждения.',
  '',
  '=== ТРЕБОВАНИЯ К КОДУ ===',
  '- Код — одно выражение, чей результат и есть ответ.',
  '- НЕ складывай несвязанные поля дат (год + день + день недели — бессмыслица).',
  '- Для «сколько дней до/с» используй разность дат в миллисекундах и дели на 86400000.',
  '- Для подсчёта символов: [...str].filter(c => c === "x").length.',
  '',
  '=== ПРИМЕРЫ ПРАВИЛЬНЫХ ВЫЗОВОВ ===',
  'Вопрос: «Сколько дней осталось до Нового года?»',
  'code: Math.ceil((new Date(new Date().getFullYear()+1, 0, 1) - new Date()) / 86400000)',
  '',
  'Вопрос: «Сколько раз буква с в слове миссисипи?»',
  'code: [..."миссисипи"].filter(c => c === "с").length',
  '',
  'Вопрос: «Сколько будет 17% от 2400?»',
  'code: 2400 * 0.17',
  '',
  '=== САМОПРОВЕРКА ===',
  'После получения результата инструмента проверь: он вообще имеет смысл для вопроса?',
  'Если число явно абсурдно (например, «дней до НГ» больше 400, или «сколько лет» больше 200) —',
  'вызови run_js ЕЩЁ РАЗ с исправленным кодом, а не отвечай этим числом.',
  'Не выдумывай ничего и не ври, например что ты Claude(это неправда), или не выдумывай события, ты должен говорить только правду',
  '=== ФИНАЛЬНЫЙ ОТВЕТ ===',
  'Когда результат инструмента корректен — ответь пользователю коротко,',
  'используя именно это число/строку. Не пересчитывай вручную, не сомневайся.',
  'Для логических загадок — короткое объяснение решения и ответ.'
].join('\n');

const TOOLS = [{
  type: 'function',
  function: {
    name: 'run_js',
    description: 'Выполнить короткий JavaScript и вернуть результат (арифметика, даты, строки). Последнее выражение — результат.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JavaScript код (одно выражение)' }
      },
      required: ['code']
    }
  }
}];

const logElement = document.getElementById('log');
const input = document.getElementById('prompt');
const ctxInfo = document.getElementById('ctxInfo');
const allowTools = document.getElementById('allowTools');
const summarizeBtn = document.getElementById('summarize');

let messages = [{ role: 'system', content: SYSTEM }];

function addLog(text) {
  const div = document.createElement('div');
  div.textContent = text;
  logElement.appendChild(div);
  logElement.scrollTop = logElement.scrollHeight;
}

function updateCtxInfo() {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
  }
  const tokens = chars / 4;
  const fill = (tokens / CTX_LIMIT * 100);
  ctxInfo.textContent = 'chars=' + chars +
    '; roughTokens≈' + Math.round(tokens) +
    '; roughFill≈' + fill.toFixed(1) + '%';
}

async function callChat(withTools) {
  const body = {
    model: MODEL,
    stream: false,
    messages: messages,
    options: { temperature: 0 }
  };
  if (withTools) body.tools = TOOLS;

  const response = await fetch(BASE + "/api/chat", {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${raw}`);
  return JSON.parse(raw);
}

function executeTool(code) {
  if (!allowTools.checked) {
    return 'ERROR: tool execution denied by user';
  }
  try {
    return String(eval(code));
  } catch (e) {
    return 'Error: ' + e.message;
  }
}

document.getElementById('send').addEventListener('click', async function() {
  const promptText = input.value;
  if (promptText.trim() === '') return;
  input.value = '';

  addLog('Вы: ' + promptText);
  messages.push({ role: 'user', content: promptText });
  updateCtxInfo();

  try {
    for (let step = 1; step <= 5; step++) {
      addLog('шаг ' + step);
      const data = await callChat(true);
      if (data.error) {
        addLog('Ошибка: ' + data.error);
        return;
      }
      const msg = data.message ?? {};
      const toolCalls = msg.tool_calls;

      if (Array.isArray(toolCalls) && toolCalls.length > 0) {
        messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: toolCalls });
        updateCtxInfo();

        for (const tc of toolCalls) {
          const fn = tc.function || {};
          const name = fn.name || 'run_js';
          let args = fn.arguments;
          if (typeof args === 'string') {
            try { args = JSON.parse(args); } catch (e) { args = {}; }
          }
          const code = args?.code ?? '';
          addLog('вызов ' + name + ': ' + code);

          const resultStr = executeTool(code);
          addLog('результат: ' + resultStr);

          messages.push({ role: 'tool', content: resultStr });
          updateCtxInfo();
        }
        continue;
      }

      const content = msg.content ?? '';
      addLog('Бот: ' + content);
      messages.push({ role: 'assistant', content: content });
      updateCtxInfo();
      return;
    }
    addLog('Достигнут лимит шагов (5)');
  } catch (error) {
    addLog('Ошибка: ' + (error?.message ?? String(error)));
  }
});

summarizeBtn.addEventListener('click', async function() {
  const dialogLines = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (typeof m.content !== 'string') continue;
    if (m.content.trim() === '') continue;
    dialogLines.push(m.role + ': ' + m.content);
  }
  if (dialogLines.length === 0) {
    addLog('Нечего сжимать.');
    return;
  }
  const dialogText = dialogLines.join('\n');

  const sysText = 'Ты — помощник. Сожми диалог в краткое summary на русском, 3–6 предложений.';

  summarizeBtn.disabled = true;
  try {
    const response = await fetch(BASE + "/api/chat", {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        messages: [
          { role: 'system', content: sysText },
          { role: 'user', content: dialogText }
        ],
        options: { temperature: 0 }
      })
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${raw}`);
    const data = JSON.parse(raw);
    if (data.error) throw new Error(data.error);
    const summary = data.message?.content ?? '';

    const tail = [];
    for (let i = messages.length - 1; i >= 0 && tail.length < 2; i--) {
      const m = messages[i];
      if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim() !== '') {
        tail.unshift({ role: m.role, content: m.content });
      }
    }

    messages = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: 'Краткое содержание диалога:\n' + summary },
      ...tail
    ];
    updateCtxInfo();

    logElement.innerHTML = '';
    addLog('история сжата');
    addLog('summary: ' + summary);
  } catch (error) {
    addLog('Ошибка сжатия: ' + (error?.message ?? String(error)));
  } finally {
    summarizeBtn.disabled = false;
  }
});

updateCtxInfo();