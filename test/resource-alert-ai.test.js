import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeResourceAlertNodes,
  buildResourceAlertAiPrompt,
  extractResourceAlertAiText
} from '../src/services/resourceAlertAi.js';
import { buildResourceAlertNotificationPayloads } from '../src/services/notification.js';

const alertNode = {
  rule: {
    id: 'cpu-rule',
    name: 'CPU 负载告警',
    mode: 'average',
    intervalMinutes: 5
  },
  server: {
    id: 'server-1',
    name: 'UT | Polo',
    os: 'Debian GNU/Linux 12',
    cpu_cores: 2,
    load_avg: '1.20 1.10 1.00',
    ram_total: 1024,
    ram_used: 800,
    disk_total: 100,
    disk_used: 90
  },
  alert: {
    mode: 'average',
    windowMinutes: 5,
    sampleCount: 3,
    metrics: [{
      metric: 'cpu',
      mode: 'average',
      threshold: 90,
      triggerValue: 95,
      current: 96,
      min: 91,
      max: 99,
      avg: 95
    }]
  }
};

const env = {
  AI_API_BASE: 'https://api.example.com/v1',
  AI_API_KEY: 'test-key',
  AI_MODEL: 'test-model'
};

test('resource alert AI prompt contains alert metrics and server context', () => {
  const prompt = buildResourceAlertAiPrompt(alertNode);
  assert.match(prompt, /UT \| Polo/);
  assert.match(prompt, /CPU 负载告警/);
  assert.match(prompt, /95\.0%/);
  assert.match(prompt, /90\.0%/);
  assert.match(prompt, /窗口 5 分钟/);
  assert.doesNotMatch(prompt, /password|secret|token/i);
});

test('resource alert AI prompt converts network byte rates to Mbps', () => {
  const node = {
    ...alertNode,
    rule: { ...alertNode.rule, id: 'net-rule', name: '网络告警', metric: 'netIn' },
    alert: {
      ...alertNode.alert,
      metrics: [{
        metric: 'netIn',
        mode: 'average',
        threshold: 12500000,
        triggerValue: 25000000,
        current: 25000000,
        min: 1000000,
        max: 30000000,
        avg: 25000000
      }]
    }
  };
  const prompt = buildResourceAlertAiPrompt(node);
  assert.match(prompt, /下行速度/);
  assert.match(prompt, /200\.0 Mbps/);
  assert.match(prompt, /100\.0 Mbps/);
});

test('resource alert AI text extraction supports Responses API shapes', () => {
  assert.equal(extractResourceAlertAiText({ output_text: '简要分析' }), '简要分析');
  assert.equal(extractResourceAlertAiText({
    output: [{
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: '文本一' }, { type: 'text', text: '文本二' }]
    }]
  }), '文本一\n文本二');
  assert.equal(extractResourceAlertAiText(null), '');
});

test('resource alert AI analysis groups alerts by server and omits tools', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ output_text: 'CPU 可能被异常进程占满，先检查进程列表' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const secondRule = {
    ...alertNode,
    rule: { ...alertNode.rule, id: 'ram-rule', name: '内存告警', metric: 'ram' },
    alert: {
      ...alertNode.alert,
      metrics: [{ ...alertNode.alert.metrics[0], metric: 'ram' }]
    }
  };
  const result = await analyzeResourceAlertNodes(env, [alertNode, secondRule]);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.com/v1/responses');
  assert.equal(calls[0].body.tools, undefined);
  assert.equal(calls[0].body.store, false);
  assert.match(calls[0].body.input[1].content[0].text, /CPU 负载告警/);
  assert.match(calls[0].body.input[1].content[0].text, /内存告警/);
  assert.equal(result.get('server-1'), 'CPU 可能被异常进程占满，先检查进程列表');
});

test('resource alert AI analysis can be disabled and fails without blocking alerts', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('should not call');
  };
  const disabled = await analyzeResourceAlertNodes(
    { ...env, RESOURCE_ALERT_AI_ENABLED: 'false' },
    [alertNode]
  );
  assert.equal(disabled.size, 0);
  assert.equal(called, false);

  t.mock.method(console, 'warn', () => {});
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'upstream error' } }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' }
  });
  const failed = await analyzeResourceAlertNodes(env, [alertNode]);
  assert.equal(failed.size, 0);
});

test('resource alert notification appends AI insight only to active alerts', () => {
  const settings = { notification_language: 'zh' };
  const insights = new Map([['server-1', '可能原因：CPU 被异常进程占满']]);
  const payloads = buildResourceAlertNotificationPayloads([alertNode], [], settings, insights);
  assert.equal(payloads.length, 1);
  assert.match(payloads[0].msg, /UT \| Polo/);
  assert.match(payloads[0].msg, /🤖 AI 分析：可能原因：CPU 被异常进程占满/);

  const recovered = {
    rule: alertNode.rule,
    server: alertNode.server,
    metrics: [{
      metric: 'cpu',
      mode: 'average',
      threshold: 90,
      current: 10,
      min: 10,
      max: 10,
      avg: 10
    }]
  };
  const recoveredPayloads = buildResourceAlertNotificationPayloads([], [recovered], settings, insights);
  assert.equal(recoveredPayloads.length, 1);
  assert.doesNotMatch(recoveredPayloads[0].msg, /AI 分析/);
});
