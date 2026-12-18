/**
 * @fileoverview Content Factory workflow definition — 7 stages
 *
 * Per ARCHITECTURE.md §10 (Content Factory):
 *   Objective: Research → Strategy → Scripting → Production → Review → Publish → Analyze
 *
 * Stages map to real agents and real tools through runAgentLoop. Each stage
 * executes through the agent loop with tool dispatch + consent enforcement.
 * @license MIT
 */

/**
 * Content Factory — 7 stage workflow
 * @type {import('../workflow.js').WorkflowDef}
 */
export const CONTENT_FACTORY_WORKFLOW = {
  id: 'content-factory',
  name: 'Content Factory',
  description: 'Research → Strategy → Scripting → Production → Review → Publish → Analyze',
  factoryType: 'content',

  stages: [
    {
      id: 'research',
      name: 'Research',
      agentId: 'agent-nova',
      model: null, // use agent default
      prompt: `You are the Research agent in the Content Factory. Your job is to research the given topic thoroughly using web search and trend monitoring. Gather sources, key facts, trending angles, and audience interests. Output a structured research brief with citations and source URLs.`,
      tools: ['web_search', 'web_fetch'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'strategy',
      name: 'Strategy',
      agentId: 'agent-ultrod',
      model: null,
      prompt: `You are the Strategy agent (ULTROD) in the Content Factory. Based on the research brief from the previous stage, create a content strategy: target audience, content angles, format recommendations, distribution channels, and success metrics. Save your strategy using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'scripting',
      name: 'Scripting',
      agentId: 'agent-pixel',
      model: null,
      prompt: `You are the Scripting agent (PIXEL) in the Content Factory. Based on the strategy from the previous stage, write a content script (video/blog/social) with hook, body, call-to-action, and tone notes. Use the humanizer approach to make it sound natural. Save the script using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'production',
      name: 'Production',
      agentId: 'agent-pixel',
      model: null,
      prompt: `You are the Production agent (PIXEL) in the Content Factory. Based on the script from the previous stage, produce content assets: image prompts, voice-over directions, and production notes. List the assets needed and their specifications.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'review',
      name: 'Review',
      agentId: 'agent-ultrod',
      model: null,
      prompt: `You are the Review agent (ULTROD) in the Content Factory. Review the produced content from the previous stages (strategy, script, production assets). Check for quality, brand alignment, factual accuracy, and readiness to publish. Provide an approve/reject decision with feedback.`,
      tools: ['notebook.write', 'notebook.read', 'notebook.feedback'],
      requiresApproval: true, // Review requires human sign-off per ARCHITECTURE.md
      maxTurns: 10
    },
    {
      id: 'publish',
      name: 'Publish',
      agentId: 'agent-cipher',
      model: null,
      prompt: `You are the Publish agent (CIPHER) in the Content Factory. Based on the approved content, prepare publishing actions: social media posts, blog CMS entries, video metadata. List the publish targets and the content formatted for each channel.`,
      tools: ['web_request', 'notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'analytics',
      name: 'Analytics',
      agentId: 'agent-nova',
      model: null,
      prompt: `You are the Analytics agent (NOVA) in the Content Factory. After publication, analyze performance: platform metrics, audience engagement, reach, and recommendations for iteration. Compose an analytics digest with key findings and next steps.`,
      tools: ['web_search', 'web_fetch', 'notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    }
  ]
};

export default { CONTENT_FACTORY_WORKFLOW };
