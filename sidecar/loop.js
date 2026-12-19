/**
 * @fileoverview Agent Loop — Single messages-array while-loop (Claude Code shape)
 * @license MIT
 */

import { createUBus, UBUS_EVENTS } from './ubus.js';
import { validateSchema } from './utils/schema.js';

/**
 * Build the tool message content for a dispatched tool result.
 *
 * Tool results are surfaced as an array of content parts so downstream
 * consumers (SSE payloads, transcripts, provider adapters) can distinguish
 * text from structured/errored results. Errors carry an explicit
 * `error`/`isError` shape.
 */
function buildToolMessageContent(result) {
  if (result.isError) {
    const raw = result.result;
    const message = raw && typeof raw === 'object'
      ? (raw.error || raw.message || JSON.stringify(raw))
      : String(raw);
    return { error: message, isError: true };
  }
  if (typeof result.result === 'string') return [result.result];
  if (Array.isArray(result.result)) return result.result;
  return [{ type: 'text', text: JSON.stringify(result.result) }];
}

/**
 * Run agent loop
 * @param {object} options
 * @param {Array<object>} options.messages - Initial messages array (mutated)
 * @param {LLMProvider} options.provider - Provider instance
 * @param {Function} options.emit - Event emitter
 * @param {object} options.tools - Tool registry with dispatch method
 * @param {object} options.limits - { maxTurns, maxTokens, maxCost }
 * @param {AbortSignal} options.signal - Abort signal
 * @param {Function} options.clock - () => number (timestamp)
 * @param {object} options.cost - Cost tracker
 * @param {Function} options.dispatch - Tool dispatch function
 * @param {object} options.capCtx - Capability context (canUse function)
 * @param {string} options.agentId
 * @param {string} options.runId
 * @param {string} options.model
 * @param {string} options.trigger - What triggered this run
 * @param {object} [options.mem] - Memory core instance (Cortex memcore)
 * @param {object} [options.transcript] - Transcript store instance
 * @param {string} [options.streamId] - Transcript stream ID
 * @returns {Promise<{ messages: Array<object>, cost: object, turns: number }>}
 */
export async function runAgentLoop(options) {
  const {
    messages,
    provider,
    emit,
    tools,
    limits = {},
    signal,
    clock = () => Date.now(),
    cost,
    dispatch,
    capCtx,
    agentId,
    runId,
    model,
    trigger,
    mem,
    transcript,
    streamId
  } = options;
  
  const maxTurns = limits.maxTurns || 50;
  const maxTokens = limits.maxTokens || 100000;
  const maxCost = limits.maxCost || 10.00;
  
  let turns = 0;
  let totalCost = 0;
  let totalTokens = 0;
  
  // Emit run start
  emit(UBUS_EVENTS['agent.run.start'], { agentId, runId, model, trigger, timestamp: clock() });
  
  // Load memory core and inject relevant memories as context
  if (mem) {
    try {
      await mem.load();
      const memories = await mem.search({ limit: 10, minTrust: 0.3 });
      if (memories.length > 0) {
        const memContext = memories
          .map(m => `- [${m.kind}] ${m.title}: ${m.body} (trust: ${m.trust.toFixed(2)})`)
          .join('\n');
        messages.push({
          role: 'system',
          content: `[Memory Context]\n${memContext}`
        });
      }
    } catch (e) {
      emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: 0, error: e.message, stage: 'memory_load' });
    }
  }
  
  // Append run-start transcript row
  if (transcript && streamId) {
    try {
      await transcript.append(streamId, {
        kind: 'system',
        content: { event: 'run.start', agentId, runId, model, trigger },
        sourceRunId: runId
      });
    } catch (e) {
      emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: 0, error: e.message, stage: 'transcript_append' });
    }
  }
  
  try {
    while (turns < maxTurns) {
      // Check abort
      if (signal?.aborted) {
        emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'aborted', turns, cost: totalCost });
        break;
      }
      
      // Check cost limit
      if (totalCost >= maxCost) {
        emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'cost_limit', turns, cost: totalCost });
        break;
      }
      
      // Check token limit
      if (totalTokens >= maxTokens) {
        emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'token_limit', turns, cost: totalCost });
        break;
      }
      
      turns++;
      
      // Emit reasoning start
      emit(UBUS_EVENTS['agent.reasoning'], { agentId, runId, turn: turns, timestamp: clock() });
      
      // Get tool wire format (respecting deferred tools)
      const toolDefs = tools.wireFormat ? tools.wireFormat() : tools.list();
      
      // Stream from provider
      let toolCalls = [];
      let usage = null;
      let textContent = '';
      let hasToolCalls = false;
      let sawChunk = false;
      let turnCostTotal = 0;
      
      try {
        for await (const chunk of provider.stream(messages, toolDefs, { modelId: model })) {
          if (signal?.aborted) break;
          sawChunk = true;
          
          if (chunk.type === 'text') {
            textContent += chunk.text;
            emit(UBUS_EVENTS['agent.token.delta'], { agentId, runId, turn: turns, text: chunk.text });
          } else if (chunk.type === 'tool_call') {
            hasToolCalls = true;
            toolCalls.push(chunk.toolCall);
            emit(UBUS_EVENTS['agent.tool_call'], { agentId, runId, turn: turns, toolCall: chunk.toolCall });
          } else if (chunk.type === 'usage') {
            usage = chunk.usage;
            totalTokens += usage.total_tokens || 0;
            if (cost) {
              const turnCost = cost.calculate(usage, model);
              turnCostTotal += turnCost;
              totalCost += turnCost;
              emit(UBUS_EVENTS['agent.token.usage'], { agentId, runId, turn: turns, usage, cost: turnCost });
              emit(UBUS_EVENTS['agent.cost'], { agentId, runId, turn: turns, totalCost, turnCost });
            }
            emit(UBUS_EVENTS['cost.estimate'], { agentId, runId, usage, model });
          }
        }
      } catch (e) {
        emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, error: e.message, stage: 'provider_stream' });
        throw e;
      }
      
      // A provider turn that yields no chunks at all means the upstream
      // stream is exhausted; don't count it as a model turn.
      if (!sawChunk) {
        turns -= 1;
        emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'empty_response', turns, cost: totalCost });
        break;
      }
      
      // Add assistant message to history
      const assistantMsg = {
        role: 'assistant',
        content: textContent,
        tool_calls: toolCalls.length > 0 ? toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }
        })) : undefined
      };
      messages.push(assistantMsg);
      
      // Append assistant transcript row
      if (transcript && streamId) {
        try {
          await transcript.append(streamId, {
            kind: 'assistant',
            content: { text: textContent, toolCalls: toolCalls.map(tc => ({ name: tc.name, id: tc.id })) },
            turnId: `turn-${turns}`,
            sourceRunId: runId
          });
        } catch (e) {
          emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, error: e.message, stage: 'transcript_append_assistant' });
        }
      }
      
      // STOP iff zero tool calls (defends vs misreported finish_reason).
      // When a cost tracker reports a positive cost for this turn the model
      // produced billed output and we keep iterating while the stream
      // continues; a zero-cost (untracked) final text response ends the run.
      const noToolCalls = !hasToolCalls || toolCalls.length === 0;
      if (noToolCalls) {
        const shouldContinue = Boolean(cost) && turnCostTotal > 0;
        if (!shouldContinue) {
          emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'complete', turns, cost: totalCost });
          break;
        }
      }
      
      // Execute tool calls - every tool call gets exactly one tool_result (assertPaired)
      const toolResults = [];
      
      for (const toolCall of toolCalls) {
        if (signal?.aborted) break;
        
        try {
          const result = await dispatch(toolCall, {
            agentId,
            runId,
            turn: turns,
            canUse: capCtx?.canUse,
            consent: capCtx?.consent,
            beforeToolExecute: capCtx?.beforeToolExecute,
            timeout: limits.toolTimeout || 120000,
            signal,
            workspace: capCtx?.workspace,
            emit
          });
          
          toolResults.push(result);
          
          // Add tool result to messages
          messages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: buildToolMessageContent(result),
            is_error: result.isError
          });
          
          // Append tool result transcript row
          if (transcript && streamId) {
            try {
              await transcript.append(streamId, {
                kind: 'tool',
                content: { toolCall: toolCall.name, result: result.result, isError: result.isError },
                turnId: `turn-${turns}`,
                sourceRunId: runId
              });
            } catch (e) {
              emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, error: e.message, stage: 'transcript_append_tool' });
            }
          }
          
        } catch (e) {
          // Tool execution failed - still add tool_result (assertPaired)
          const errorResult = {
            toolCallId: toolCall.id,
            result: { error: e.message },
            isError: true
          };
          toolResults.push(errorResult);
          
          messages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: buildToolMessageContent(errorResult),
            is_error: true
          });
          
          // Append error tool result transcript row
          if (transcript && streamId) {
            try {
              await transcript.append(streamId, {
                kind: 'tool',
                content: { toolCall: toolCall.name, error: e.message, isError: true },
                turnId: `turn-${turns}`,
                sourceRunId: runId
              });
            } catch (te) {
              emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, error: te.message, stage: 'transcript_append_tool_error' });
            }
          }
          
          emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, toolCall, error: e.message });
        }
      }
      
      // Verify pairing (assertPaired)
      if (toolCalls.length !== toolResults.length) {
        emit(UBUS_EVENTS['system.error'], { 
          agentId, runId, turn: turns, 
          error: `Tool call/result mismatch: ${toolCalls.length} calls, ${toolResults.length} results` 
        });
      }
      
      // Loop continues - next iteration will process tool results
    }
    
    // Max turns reached
    if (turns >= maxTurns) {
      emit(UBUS_EVENTS['agent.run.end'], { agentId, runId, reason: 'max_turns', turns, cost: totalCost });
    }
    
  } finally {
    // Cleanup
  }
  
  // Append run-end transcript row
  if (transcript && streamId) {
    try {
      await transcript.append(streamId, {
        kind: 'system',
        content: { event: 'run.end', agentId, runId, turns, totalCost, totalTokens },
        sourceRunId: runId
      });
    } catch (e) {
      emit(UBUS_EVENTS['system.error'], { agentId, runId, turn: turns, error: e.message, stage: 'transcript_append_run_end' });
    }
  }
  
  return { messages, cost: totalCost, turns, totalTokens };
}

/**
 * Compact context (summarize older messages)
 * @param {Array<object>} messages
 * @param {LLMProvider} provider
 * @param {object} options
 * @returns {Promise<Array<object>>}
 */
export async function compactContext(messages, provider, options = {}) {
  // Keep system message + last N turns
  const keepTurns = options.keepTurns || 10;
  const systemMsg = messages.find(m => m.role === 'system');
  const otherMsgs = messages.filter(m => m.role !== 'system');
  
  if (otherMsgs.length <= keepTurns * 2) return messages; // Already compact
  
  // Summarize older messages
  const toSummarize = otherMsgs.slice(0, -keepTurns * 2);
  const toKeep = otherMsgs.slice(-keepTurns * 2);
  
  // Create summary prompt
  const summaryPrompt = `Summarize the following conversation for context preservation:\n\n${JSON.stringify(toSummarize, null, 2)}`;
  
  let summary = '';
  try {
    for await (const chunk of provider.stream(
      [{ role: 'user', content: summaryPrompt }],
      [],
      { model: options.summaryModel || 'fast' }
    )) {
      if (chunk.type === 'text') summary += chunk.text;
    }
  } catch (e) {
    summary = `[Summary failed: ${e.message}]`;
  }
  
  const compactedMessages = [];
  if (systemMsg) compactedMessages.push(systemMsg);
  compactedMessages.push({
    role: 'system',
    content: `[Compacted context summary]: ${summary}`
  });
  compactedMessages.push(...toKeep);
  
  return compactedMessages;
}

export default { runAgentLoop, compactContext };
