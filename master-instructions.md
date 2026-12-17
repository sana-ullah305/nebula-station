PROJECT: AUTONOMOUS AI SPACE STATION & BUSINESS OPERATING SYSTEM

1. YOUR MISSION

You are acting as a Principal Software Architect, AI Infrastructure Engineer, Autonomous Agent Engineer, Senior Full-Stack Developer, UI/UX Designer, Security Engineer, and QA Engineer.

Your mission is to design and build a fully functional autonomous multi-agent ecosystem inspired by:

1. androoAGI's StarNet: https://github.com/androoAGI/starnet
2. androoAGI's autonomous AI business ecosystem: https://www.tiktok.com/@androoagi
3. The specific demonstration: https://vt.tiktok.com/ZSG9M8qhP/

We want to reproduce the complete functional experience, capabilities, workflows, and interaction patterns demonstrated in these references.

Do not build a simple chatbot.
Do not build a static dashboard.
Do not build a simulated AI-agent game.
Do not create fake agent activity.

Build a real autonomous AI operating environment.

The virtual station must be directly connected to the actual execution engine. Every agent, activity, workstation, task, approval, tool invocation, and result must represent real application state.

Use an original product name, identity, artwork, and visual assets.

2. PRODUCT VISION

Create a local-first AI organization where a human owner commands an ecosystem of specialized AI employees.

The owner should be able to:

- Create unlimited configurable AI agents, subject to resource limits.
- Give every agent a unique personality, identity, objective, role, and permissions.
- Assign agents to specialized departments.
- Visualize agents inside an interactive virtual space station.
- Watch agents perform actual work in real time.
- Allow agents to communicate and delegate tasks to one another.
- Run multiple agents concurrently.
- Connect different AI models and providers.
- Give agents real-world tools and integrations.
- Schedule recurring work.
- Allow controlled autonomous operation when the owner is away.
- Review all decisions, actions, costs, and deliverables.
- Monitor the performance of the entire organization from one command center.

The system should behave like an actual digital company.

3. REFERENCE RESEARCH — MANDATORY

Before writing code, thoroughly inspect the StarNet repository.

Repository:
https://github.com/androoAGI/starnet

Study:

- Repository architecture.
- Agent runtime.
- Agent creation and configuration.
- Agent classes and personas.
- Model/provider abstraction.
- Tool execution.
- Permissions and capability grants.
- Individual agent workspaces.
- Memory and transcript persistence.
- Multi-agent concurrency.
- Agent communication and delegation.
- Visual station rendering.
- Room and workstation relationships.
- Workflow recipes.
- Skills.
- Scheduled execution.
- Night Shift/autonomy.
- Task Briefs and approval workflows.
- OUTBOX and deliverable management.
- MCP integration.
- Messaging integrations.
- Spend tracking and budgets.
- CLI.
- Desktop architecture.
- Security boundaries.
- Testing and release procedures.

Read the documentation and relevant implementation files, not just the README.

Also investigate the demonstrated business ecosystem and identify which functionalities are visible, which are described, and which still require implementation.

Produce a reference-to-requirement mapping.

Never assume that a feature shown in a video is fully implemented in the reference repository.

4. THE COMMAND CENTER

Build a central command center for the owner.

The command center must provide:

- Total agents.
- Active agents.
- Idle agents.
- Agents waiting for approval.
- Failed agents/tasks.
- Running workflows.
- Completed tasks.
- Pending deliverables.
- Today's operational costs.
- Monthly operational costs.
- Revenue from connected businesses.
- Profit and expenses where real data is available.
- Individual agent performance.
- Business performance.
- Recent activities.
- Notifications.
- System health.

Include a live station overview.

The owner must be able to inspect the entire organization and drill down into every department, agent, task, and business operation.

Revenue must come from verified integrations or manually recorded, clearly identified financial records. Never invent revenue or profits.

5. AGENT ORGANIZATION

Implement a configurable organizational structure.

Create the following initial agents:

OWNER

Human owner.

Responsibilities:

- Defines business objectives.
- Sets policies.
- Approves sensitive actions.
- Controls budgets.
- Reviews financial performance.
- Controls autonomous operating permissions.

ULTROD — CHIEF OPERATING AGENT

The primary AI commander.

Responsibilities:

- Understand owner instructions.
- Break objectives into tasks.
- Plan execution.
- Delegate work.
- Assign specialists.
- Coordinate departments.
- Monitor progress.
- Resolve execution conflicts.
- Review deliverables.
- Report results to the owner.

ULTROD must not pretend to execute work that another agent has not completed.

NOVA — RESEARCH AGENT

Responsibilities:

- Market research.
- Competitor analysis.
- Product discovery.
- Customer research.
- Trend monitoring.
- Opportunity identification.
- Pricing research.
- Business intelligence.

NOVA must provide sources, evidence, confidence levels, and research reports.

FORGE — PRODUCT FACTORY AGENT

Responsibilities:

- Receive validated opportunities.
- Research product requirements.
- Create product concepts.
- Generate product designs.
- Prepare product listings.
- Integrate with supported commerce platforms.
- Coordinate manufacturing and fulfilment services.
- Monitor product performance.

Initial integration targets:

- Etsy.
- Printify.
- Image-generation providers.

Publishing, purchasing, and financial commitments require the appropriate permission.

PIXEL — CREATIVE DIRECTOR

Responsibilities:

- Brand design.
- Graphics.
- Product artwork.
- Marketing assets.
- Social media creatives.
- YouTube thumbnails.
- Client design projects.
- Creative quality control.

CIPHER — COMMUNICATIONS AGENT

Responsibilities:

- Email management.
- Customer communications.
- Message classification.
- Drafting responses.
- Monitoring connected communication channels.
- Reporting important messages.
- Following up on authorized communications.

Sending messages externally must respect communication permissions.

EXTENSIBLE SPECIALISTS

The architecture must support dynamically creating agents such as:

- SALES
- MARKETING
- FINANCE
- ACCOUNTING
- CUSTOMER SUPPORT
- SOFTWARE ENGINEER
- CONTENT CREATOR
- SEO SPECIALIST
- DATA ANALYST
- PROJECT MANAGER
- OPERATIONS MANAGER

Agent identities, departments, responsibilities, and capabilities must be configurable. Do not hardcode the entire organization.

6. VIRTUAL SPACE STATION

This is one of the most important product features.

Create an interactive pixel-art space station inspired by StarNet.

The station should have:

- Command center.
- Research laboratory.
- Product factory.
- Creative studio.
- Communications department.
- Finance department.
- Development laboratory.
- Storage and deliverables area.
- Meeting rooms.
- Individual agent workstations.

Each agent must have a visual character and assigned location.

Agents should visually move between locations when actual runtime events indicate that they are:

- Starting work.
- Researching.
- Executing a task.
- Collaborating.
- Waiting for another agent.
- Requesting approval.
- Completing work.
- Delivering results.

The station must represent the real runtime.

For example:

When NOVA starts research:

- NOVA becomes active.
- The agent moves to the research workstation.
- The task appears in the activity system.
- Actual tool activity is reflected in the UI.

When NOVA finishes:

- Its real output becomes available.
- The runtime records the result.
- ULTROD can receive and delegate the next task.

Rooms represent capability-scoped departments.

Workstations represent actual agent assignments.

Movement and animations must never fabricate work.

7. AGENT ENGINE

Implement a genuine multi-agent execution engine.

Every agent must have:

- Unique ID.
- Name.
- Avatar.
- Personality.
- Role.
- System instructions.
- Objective.
- Model configuration.
- Provider configuration.
- Temperature and generation settings where supported.
- Tool permissions.
- Workspace.
- Persistent memory.
- Conversation history.
- Task history.
- Execution status.
- Budget.
- Usage records.
- Department assignment.

Support:

1. Independent execution.
2. Concurrent execution.
3. Agent-to-agent communication.
4. Task delegation.
5. Sequential workflows.
6. Parallel workflows.
7. Hierarchical orchestration.
8. Agent collaboration.
9. Agent handoffs.
10. Human intervention.

Every agent must operate within its own permission boundaries.

Agents must not automatically inherit the permissions of other agents.

8. MODEL PROVIDER SYSTEM

Implement a provider-independent model gateway.

Support:

- OpenAI-compatible APIs.
- OpenRouter.
- OpenAI.
- Anthropic.
- Google Gemini.
- Ollama.
- Additional compatible providers.

Features:

- Multiple configured providers.
- Multiple models per provider.
- Model selection per agent.
- Model selection per task.
- Provider health checks.
- Usage tracking.
- Token accounting.
- Cost tracking.
- Timeout management.
- Retry policies.
- Rate-limit handling.
- Fallback providers.
- Streaming responses.
- Tool calling.
- Context management.

Credentials must be securely stored using the operating system's secure credential storage where available.

Never expose API keys to frontend code, logs, or agent-visible data unnecessarily.

The system must allow inexpensive local models and more capable cloud models to coexist.

9. TOOL AND CAPABILITY SYSTEM

Agents must be capable of interacting with real tools.

Implement a permission-controlled tool registry.

Initial capabilities:

- Filesystem operations.
- Web research.
- Browser automation.
- Code execution in isolated environments.
- Document creation.
- Spreadsheet generation.
- Image generation.
- Email.
- Messaging.
- Database access.
- API requests.
- Git operations.
- Scheduled jobs.
- MCP servers.
- External business integrations.

Every tool must declare:

- Tool ID.
- Description.
- Input schema.
- Output schema.
- Required permissions.
- Risk classification.
- Execution environment.
- Audit requirements.

Agents must only see and use tools they are authorized to access.

10. AUTONOMOUS OPERATION

Build a controlled autonomous operating mode.

The system must support:

- Manual mode.
- Supervised mode.
- Limited autonomous mode.
- Scheduled autonomous mode.

When the owner is away, authorized agents may continue approved work.

Implement:

- Daily task limits.
- Budget limits.
- Model usage limits.
- Execution timeouts.
- Maximum delegation depth.
- Maximum concurrent executions.
- Idle detection.
- Task prioritization.
- Autonomous task selection.
- Emergency stop.
- Pause and resume.
- Complete action history.

Require human approval for:

- Financial transactions.
- Purchases.
- External publishing.
- Sensitive communications.
- Permission escalation.
- Destructive filesystem operations.
- Irreversible actions.

Never allow an agent to bypass these restrictions through another agent.

11. AGENT MEMORY

Implement persistent memory at multiple levels:

- Individual agent memory.
- Department memory.
- Organization-wide knowledge.
- Project memory.
- Task memory.
- Conversation memory.

Support:

- Long-term memory.
- Short-term context.
- Structured facts.
- Searchable knowledge.
- Memory provenance.
- Memory timestamps.
- Memory updates.
- User-confirmed knowledge.
- Conflict resolution.
- Memory deletion.

Agents must be able to retrieve relevant knowledge without loading the entire memory into every model request.

12. BUSINESS AUTOMATION FACTORIES

The system must support multiple independent business operations.

Each factory is a business unit with:

- Its own objective.
- Agents.
- Workflows.
- Integrations.
- Financial records.
- Tasks.
- Performance metrics.
- Deliverables.

Initial factories:

E-COMMERCE FACTORY

Product research → product selection → design → listing preparation → approval → publishing → fulfilment monitoring → performance analysis.

FREELANCE FACTORY

Lead research → prospect qualification → proposal creation → approval → submission → project execution → delivery → customer support.

CONTENT FACTORY

Research → content strategy → scripting → image/video production → review → approval → publishing → analytics.

SOFTWARE FACTORY

Requirements → architecture → task breakdown → development → tests → code review → approval → deployment.

These must be actual configurable workflows, not demonstrations.

Integrations must use official APIs and supported authentication methods.

13. WORKFLOWS AND RECIPES

Implement a workflow engine that supports:

- Trigger-based execution.
- Scheduled execution.
- Manual execution.
- Event-based execution.
- Conditional branching.
- Parallel execution.
- Sequential execution.
- Agent handoffs.
- Retry policies.
- Failure handling.
- Human approval nodes.
- Persistent execution state.

Provide a visual workflow builder.

Example:

NOVA researches 20 products.

ULTROD reviews the research.

FORGE creates three product concepts.

PIXEL generates artwork.

ULTROD reviews the results.

OWNER approves the selected product.

FORGE publishes through an authorized integration.

NOVA monitors performance.

Every stage must produce actual records and deliverables.

14. COMMUNICATION SYSTEM

Provide:

- Internal agent messaging.
- Agent group conversations.
- Owner-to-agent conversations.
- Agent-to-owner notifications.
- Task-specific conversations.
- Delegation threads.
- Messaging integrations.

External communication targets:

- Telegram.
- Discord.
- Slack.
- Email.
- Additional supported platforms.

Allow the owner to interact with the organization remotely.

15. DELIVERABLES AND OUTBOX

Create a central deliverables area.

Every completed task must be capable of producing real outputs:

- Documents.
- Reports.
- Images.
- Designs.
- Source code.
- Spreadsheets.
- Research results.
- Business listings.
- Project artifacts.

Store outputs with:

- Owner agent.
- Task ID.
- Creation time.
- Version.
- File location.
- Approval status.
- Provenance.

Never mark a task complete merely because an agent generated a completion message.

16. USER INTERFACE

Build a polished desktop-first interface.

The application should include:

1. Space station.
2. Command center.
3. Agent management.
4. Agent profiles.
5. Conversations.
6. Task management.
7. Workflow builder.
8. Department management.
9. Business factories.
10. Integrations.
11. Provider management.
12. Memory explorer.
13. Deliverables.
14. Approvals.
15. Notifications.
16. Financial ledger.
17. Analytics.
18. System settings.

The station should be the visual centerpiece.

The rest of the application should provide serious operational controls.

Design requirements:

- Pixel-art station visualization.
- Smooth animations.
- Real-time state updates.
- Responsive layouts.
- Professional typography.
- Dark and light themes.
- Consistent design system.
- Clear task statuses.
- Accessible controls.

Do not make the entire application look like a generic admin dashboard.

17. SECURITY AND TRUST

Security is a core product requirement.

Implement:

- Role-based access control.
- Agent-level permissions.
- Capability-based security.
- Secure secrets storage.
- Workspace isolation.
- Sandboxed code execution.
- Approval workflows.
- Audit logs.
- Budget enforcement.
- Rate limiting.
- Emergency stop.
- Safe shutdown.
- Backup and restore.

Treat external web content, files, emails, and tool outputs as untrusted input.

Protect against prompt injection, credential disclosure, unauthorized tool use, and cross-agent permission escalation.

18. TECHNICAL ARCHITECTURE

First inspect the existing development environment and available hardware.

Prefer a local-first architecture.

Suggested components:

- Desktop shell: Tauri.
- Frontend: TypeScript and a maintainable modern UI framework.
- Runtime: Node.js.
- Agent orchestration: Dedicated execution engine.
- Persistence: SQLite initially.
- Optional vector search: Pluggable local vector storage.
- Communication: HTTP, SSE or WebSockets.
- Integrations: MCP and provider-specific adapters.
- Secure secrets: OS keychain.
- Background jobs: Persistent scheduler and task queue.

Do not blindly adopt this stack if the reference repository already provides a better implementation.

Prioritize proven existing components over unnecessary reinvention.

Keep the architecture modular:

- Application shell.
- Domain models.
- Agent runtime.
- Model gateway.
- Tool registry.
- Permission engine.
- Task orchestration.
- Workflow engine.
- Memory subsystem.
- Persistence.
- Integration adapters.
- Event system.
- User interface.
- Analytics.
- Security.
- Testing.

The frontend must never be the authority for agent execution or permissions.

The backend/runtime is the source of truth.

19. DEVELOPMENT METHODOLOGY

Follow architecture-first development.

Do not immediately generate thousands of lines of code.

Work in the following sequence:

PHASE 1 — REFERENCE AUDIT

- Inspect StarNet.
- Document its architecture.
- Identify reusable MIT-licensed components.
- Identify missing features.
- Create a feature parity matrix.

PHASE 2 — PRODUCT REQUIREMENTS

- Write the complete SRD.
- Define functional requirements.
- Define non-functional requirements.
- Define user journeys.
- Define agent lifecycle.
- Define business workflows.
- Define permissions.
- Define acceptance criteria.

PHASE 3 — SYSTEM DESIGN

- Create architecture diagrams.
- Define bounded contexts.
- Define domain models.
- Define database schema.
- Define APIs.
- Define event contracts.
- Define execution lifecycle.
- Define security boundaries.

PHASE 4 — IMPLEMENTATION PLAN

- Break the system into modules.
- Break modules into tasks.
- Identify dependencies.
- Define test requirements.
- Define completion criteria.

PHASE 5 — DEVELOPMENT

- Implement file by file.
- Keep modules independently testable.
- Use SOLID, DRY, KISS and YAGNI.
- Follow clean architecture principles.
- Avoid unnecessary abstractions.
- Avoid giant files.
- Avoid hardcoded agent identities.
- Avoid fake implementations.

PHASE 6 — INTEGRATION

- Connect frontend to the real runtime.
- Connect actual AI providers.
- Connect actual tools.
- Connect persistence.
- Connect agent communications.
- Connect the virtual station to runtime events.

PHASE 7 — TESTING

- Unit tests.
- Integration tests.
- Agent execution tests.
- Multi-agent concurrency tests.
- Security tests.
- Permission tests.
- Workflow tests.
- Persistence tests.
- End-to-end tests.

PHASE 8 — RELEASE

- Build a working desktop application.
- Verify installation.
- Verify startup and shutdown.
- Verify provider configuration.
- Verify actual agent execution.
- Verify backup and recovery.

20. NON-NEGOTIABLE RULES

1. No fake agent execution.
2. No fake revenue.
3. No fake analytics.
4. No simulated tool calls.
5. No hardcoded activity feeds.
6. No frontend-only state pretending to be backend state.
7. No placeholder implementations marked complete.
8. No silent failures.
9. No credentials in frontend storage.
10. No unrestricted autonomous execution.
11. No invented task completion.
12. No loss of task state after restarting.
13. No agent permission escalation without authorization.
14. No arbitrary truncation of important task instructions.
15. No skipping tests to claim completion.

If something cannot be implemented, explain the limitation and its dependencies.

Never claim a feature is complete without demonstrating that it works.

21. ACCEPTANCE CRITERIA

The project is not complete until the following scenarios work:

TEST 1:
Create a new AI agent and configure its identity, role, model and tools.

TEST 2:
Place the agent in a department in the virtual station.

TEST 3:
Give the agent a real task and observe its actual execution.

TEST 4:
Run three or more agents concurrently with separate workspaces.

TEST 5:
Have ULTROD delegate a research task to NOVA and receive the actual research report.

TEST 6:
Have NOVA hand validated findings to FORGE.

TEST 7:
Have PIXEL create a real design artifact.

TEST 8:
Have CIPHER prepare a real email draft and request authorization before sending.

TEST 9:
Stop and resume an agent without losing its task state.

TEST 10:
Restart the application and recover agents, tasks, memory, workflows and financial records.

TEST 11:
Run an authorized scheduled workflow while the owner is away.

TEST 12:
Verify that all station animations correspond to real execution events.

TEST 13:
Verify budget limits and emergency stop.

TEST 14:
Open the OUTBOX and retrieve real generated deliverables.

TEST 15:
Verify that all reported expenses and revenues have traceable sources.

22. FIRST RESPONSE REQUIRED FROM YOU

Before implementation, deliver:

1. StarNet reference architecture analysis.
2. Complete reference feature inventory.
3. Reference-to-our-product feature parity matrix.
4. Proposed product architecture.
5. Technology stack recommendation.
6. Database and domain model.
7. Agent hierarchy.
8. Agent communication design.
9. Virtual station design.
10. Business automation design.
11. Security and autonomy model.
12. Complete implementation roadmap.
13. Initial development task breakdown.

Identify what can be reused from the MIT-licensed StarNet source and what must be independently developed.

Do not start coding until the architecture and implementation roadmap have been reviewed.

After approval, execute the development plan incrementally.

Your ultimate objective is to deliver a real autonomous AI organization, not a prototype that merely looks like one.

Build for actual operations, reliability, security, extensibility and long-term evolution.
