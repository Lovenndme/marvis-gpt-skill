'use strict';
const { createHash } = require('node:crypto');
const namespace = 'marvis';
function bad(message) { return Object.assign(new Error(message), { public: true, status: 400 }); }
function wireName(name) {
  if (typeof name !== 'string' || !name.length || name.length > 512) throw bad('工具名称无效。');
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) ? name : 'mv_' + createHash('sha256').update(name).digest('hex').slice(0,40);
}
function textOf(parts) {
  if (typeof parts === 'string') return parts;
  if (!Array.isArray(parts)) return '';
  return parts.map(p => p?.text || p?.refusal || '').join('');
}
function content(value, role) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) throw bad('无法读取消息内容。');
  if (value.every(p => p?.type === 'text' && typeof p.text === 'string')) return value.map(p => p.text).join('');
  return value.map(p => {
    if (p?.type === 'text' && typeof p.text === 'string') return { type: role === 'assistant' ? 'output_text' : 'input_text', text: p.text };
    if (p?.type === 'image_url' && typeof p.image_url?.url === 'string' && role !== 'assistant') {
      return { type: 'input_image', image_url: p.image_url.url, detail: p.image_url.detail || 'auto' };
    }
    if (p?.type === 'file' && typeof p.file?.file_data === 'string' && role !== 'assistant') {
      return { type: 'input_file', filename: p.file.filename || 'attachment', file_data: p.file.file_data };
    }
    throw bad('这条消息包含连接器暂不支持的附件类型。');
  });
}
// Kept in memory for the active account. Saves the exact model-issued tool call and encrypted reasoning.
class Replay {
  constructor() { this.clear(); }
  clear() { this.entries = new Map(); this.groups = new Map(); this.bytes = 0; }
  drop(group) {
    for (const id of group.ids) if (this.entries.get(id) === group) this.entries.delete(id);
    this.groups.delete(group); this.bytes -= group.bytes;
  }
  remember(model, output, names) {
    const calls = output.filter(i => i.type === 'function_call');
    if (!calls.length) return;
    const items = output.filter(i => ['message', 'function_call', 'reasoning'].includes(i.type) && (i.type !== 'reasoning' || i.encrypted_content));
    const bytes = Buffer.byteLength(JSON.stringify(items));
    if (bytes > 16 * 1024 * 1024) return;
    const group = { model, items, ids: calls.map(c => c.call_id), names: calls.map(c => names.get(c.name)), bytes, time: Date.now() };
    for (const id of group.ids) if (this.entries.has(id)) this.drop(this.entries.get(id));
    for (const [g] of this.groups) {
      if (g.time > Date.now() - 3600000 && this.groups.size < 256 && this.bytes + bytes <= 16 * 1024 * 1024) break;
      this.drop(g);
    }
    this.groups.set(group, true); this.bytes += bytes;
    for (const id of group.ids) this.entries.set(id, group);
  }
  find(model, calls) {
    const g = this.entries.get(calls[0]?.id);
    if (g && Date.now() - g.time >= 3600000) { this.drop(g); return; }
    if (g?.model === model && g.ids.length === calls.length && calls.every((c,i) => g.ids[i] === c.id && g.names[i] === c.function?.name)) return g.items;
  }
}
function prepare(body, model, replay) {
  if (!Array.isArray(body.messages) || !body.messages.length) throw bad('messages 必须包含至少一条消息。');
  if (body.n !== undefined && body.n !== 1) throw bad('每次请求支持一个回复。');
  const input = [];
  for (const m of body.messages) {
    if (m?.role === 'tool') {
      if (typeof m.tool_call_id !== 'string' || !m.tool_call_id) throw bad('工具结果缺少调用标识。');
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: content(m.content, 'tool') });
    } else if (m?.role === 'assistant' && m.tool_calls?.length) {
      const cached = replay.find(model, m.tool_calls);
      if (cached) { input.push(...cached); continue; }
      if (m.content) input.push({ role: 'assistant', content: content(m.content,'assistant') });
      for (const call of m.tool_calls) {
        if (!call.id || call.type !== 'function' || typeof call.function?.arguments !== 'string') throw bad('历史工具调用不完整。');
        input.push({ type: 'function_call', call_id: call.id, namespace, name: wireName(call.function.name), arguments: call.function.arguments });
      }
    } else if (['user','assistant','system','developer'].includes(m?.role)) {
      const role = m.role === 'system' ? 'developer' : m.role;
      if (role === 'assistant' && !m.content) continue;
      input.push({ role, content: content(m.content, role) });
    } else throw bad('这段历史包含不支持的消息角色。');
  }
  const names = new Map();
  const payload = { model, store: false, stream: true, input };
  let tools = (body.tools || []).map(t => {
    if (t.type !== 'function' || !t.function) throw bad('只支持 Marvis 的本机函数工具。');
    const f = t.function, name = wireName(f.name);
    if (names.has(name)) throw bad('请求中有重复的工具名称。');
    names.set(name, f.name);
    return { type: 'function', name, description: f.description || '', parameters: f.parameters || { type:'object', properties:{} }, strict: false };
  });
  let choice = body.tool_choice;
  if (typeof choice === 'object' && choice !== null) {
    if (choice.type !== 'function') throw bad('无法转换指定的工具选择。');
    const name = wireName(choice.function?.name);
    tools = tools.filter(t => t.name === name);
    if (!tools.length) throw bad('指定的工具不在当前请求中。');
    choice = 'required';
  }
  if (choice != null && !['auto', 'none', 'required'].includes(choice)) throw bad('不支持此工具选择方式。');
  if (tools.length) {
    payload.tools = [{ type:'namespace', name: namespace, description:'Functions available in the Marvis desktop assistant.', tools }];
    payload.include = ['reasoning.encrypted_content'];
    payload.parallel_tool_calls = body.parallel_tool_calls === true;
    if (choice) payload.tool_choice = choice;
  } else if (choice === 'required') throw bad('缺少必选工具。');
  const fmt = body.response_format;
  if (fmt && fmt.type !== 'text') {
    if (fmt.type === 'json_object') payload.text = { format: { type: 'json_object' } };
    else if (fmt.type === 'json_schema' && fmt.json_schema?.schema && fmt.json_schema?.name) payload.text = { format: { ...fmt.json_schema, type: 'json_schema' } };
    else throw bad('无法转换指定的回复格式。');
  }
  return { payload, names };
}
async function* sse(body) {
  if (!body) throw new Error('OpenAI 没有返回数据流。');
  const decoder = new TextDecoder();
  let pending = '', lines = [], eventBytes = 0;
  function line(s) {
    if (!s) { const d = lines.join('\n'); lines = []; eventBytes = 0; return d || null; }
    if (s.startsWith('data:')) { const v = s.slice(5).replace(/^ /,''); lines.push(v); eventBytes += v.length; }
    if (eventBytes > 24 * 1024 * 1024) throw new Error('模型事件超过大小限制。');
    return null;
  }
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream:true });
    let n;
    while ((n = pending.indexOf('\n')) >= 0) {
      const data = line(pending.slice(0,n).replace(/\r$/, '')); pending = pending.slice(n+1);
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
    if (pending.length > 24*1024*1024) throw new Error('模型事件超过大小限制。');
  }
  pending += decoder.decode();
  if(pending) line(pending.replace(/\r$/,''));
  const data = line('');
  if(data && data !== '[DONE]') yield JSON.parse(data);
}
function usage(v) {
  if (!v) return undefined;
  const u = { prompt_tokens:v.input_tokens || 0, completion_tokens:v.output_tokens || 0, total_tokens:v.total_tokens ?? (v.input_tokens || 0) + (v.output_tokens || 0) };
  if(v.input_tokens_details?.cached_tokens != null) u.prompt_tokens_details={cached_tokens:v.input_tokens_details.cached_tokens};
  if(v.output_tokens_details?.reasoning_tokens != null) u.completion_tokens_details={reasoning_tokens:v.output_tokens_details.reasoning_tokens};
  return u;
}
module.exports = { prepare, Replay, sse, usage, textOf, bad, namespace };
