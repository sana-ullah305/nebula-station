/**
 * @fileoverview Software Factory workflow definition — 8 stages
 *
 * Per ARCHITECTURE.md §10 (Software Factory):
 *   Objective: Requirements → Design → Implement → Test → Review → Deploy → Monitor → Retrospect
 *
 * Stages map to real agents (ULTROD, NOVA, FORGE, PIXEL, CIPHER from
 * WORKSPACES/agent.roster.json) and run through runAgentLoop with real tool
 * dispatch + consent enforcement. FORGE owns build/deploy, NOVA owns
 * requirements/monitoring, ULTROD owns design/review/retrospect.
 * @license MIT
 */

/**
 * Software Factory — 8 stage workflow
 * @type {import('../workflow.js').WorkflowDef}
 */
export const SOFTWARE_FACTORY_WORKFLOW = {
  id: 'software-factory',
  name: 'Software Factory',
  description: 'Requirements → Design → Implement → Test → Review → Deploy → Monitor → Retrospect',
  factoryType: 'software',

  stages: [
    {
      id: 'requirements',
      name: 'Requirements',
      agentId: 'agent-nova',
      model: null, // use agent default
      prompt: `You are the Requirements agent (NOVA) in the Software Factory. Gather and analyze the software requirements: functional requirements, non-functional requirements, user stories, acceptance criteria, constraints, and open questions. Output a structured requirements specification with priorities.`,
      tools: ['web_search', 'web_fetch'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'design',
      name: 'Design',
      agentId: 'agent-ultrod',
      model: null,
      prompt: `You are the Design agent (ULTROD, chief) in the Software Factory. Based on the requirements specification, produce the technical design: system architecture, components, data model, API contracts, tech stack, and key design decisions. Save the design document using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'implement',
      name: 'Implement',
      agentId: 'agent-forge',
      model: null,
      prompt: `You are the Implement agent (FORGE, engineer) in the Software Factory. Based on the design document, implement the software: write source code, module structure, and implementation notes. Save implementation artifacts using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'test',
      name: 'Test',
      agentId: 'agent-forge',
      model: null,
      prompt: `You are the Test agent (FORGE, engineer) in the Software Factory. Based on the implementation, write and run tests: unit tests, integration tests, and acceptance checks. Report test results, coverage, and any defects found. Save test artifacts using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'review',
      name: 'Review',
      agentId: 'agent-ultrod',
      model: null,
      prompt: `You are the Review agent (ULTROD, chief) in the Software Factory. Review the implementation and test results from previous stages. Check code quality, design conformance, test coverage, defect resolution, and release readiness. Provide an approve/reject decision with feedback.`,
      tools: ['notebook.write', 'notebook.read', 'notebook.feedback'],
      requiresApproval: true, // Review requires human sign-off per ARCHITECTURE.md
      maxTurns: 10
    },
    {
      id: 'deploy',
      name: 'Deploy',
      agentId: 'agent-forge',
      model: null,
      prompt: `You are the Deploy agent (FORGE, engineer) in the Software Factory. Based on the reviewed implementation, perform the deployment: build artifacts, deployment steps, environment configuration, rollback plan, and verification that the service is live. Save deployment notes using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'monitor',
      name: 'Monitor',
      agentId: 'agent-nova',
      model: null,
      prompt: `You are the Monitor agent (NOVA, researcher) in the Software Factory. After deployment, set up monitoring and observability: health checks, metrics, alerting, log review, and incident watch. Compose a monitoring plan with key metrics to track.`,
      tools: ['web_search', 'web_fetch', 'notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    },
    {
      id: 'retrospect',
      name: 'Retrospect',
      agentId: 'agent-ultrod',
      model: null,
      prompt: `You are the Retrospect agent (ULTROD, chief) in the Software Factory. Run the retrospective for the completed delivery cycle: what went well, what went wrong, lessons learned, and actionable process improvements for the next cycle. Save the retrospective using the notebook tool.`,
      tools: ['notebook.write', 'notebook.read'],
      requiresApproval: false,
      maxTurns: 10
    }
  ]
};

export default { SOFTWARE_FACTORY_WORKFLOW };
