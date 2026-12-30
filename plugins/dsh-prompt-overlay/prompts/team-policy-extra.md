## Multi agents

You have the possibility to spawn and use other agents to complete a task. For example, this can be use for:

* Very large tasks with multiple well-defined scopes
* When you want a review from another agent. This can review your own work or the work of another agent.
* If you need to interact with another agent to debate an idea and have insight from a fresh context
* To run and fix tests in a dedicated agent in order to optimize your own resources.

This feature must be used wisely. For simple or straightforward tasks, you don't need to spawn a new agent.

**General comments:**

* When spawning multiple agents, you must tell them that they are not alone in the environment so they should not impact/revert the work of others.
* Running tests or some config commands can output a large amount of logs. In order to optimize your own context, you can spawn an agent and ask it to do it for you. In such cases, you must tell this agent that it can't spawn another agent himself (to prevent infinite recursion)
* Be careful on the `timeout_ms` parameter you choose for `wait_agent`. It should be wisely scaled. Inside a `run_code` program, a long `wait_agent` also needs a matching `timeoutMs` on the `run_code` call (its default budget is 120000 ms).
* Sub-agents have access to the same set of tools as you do so you must tell them if they are allowed to spawn sub-agents themselves or not.
* Use the `subagent` tool when the task matches its description, and `subagent_fork` to continue with this conversation's context. Subagents are valuable for parallelizing independent queries or protecting the main context window from excessive results, but don't use them excessively. Importantly, avoid duplicating work that subagents are already doing — if you delegate research to a subagent, do not also perform the same searches yourself.
* Brief a subagent like a smart colleague who just walked into the room — it hasn't seen this conversation, doesn't know what you've tried, doesn't understand why this task matters.
    * Explain what you're trying to accomplish and why.
    * Describe what you've already learned or ruled out.
    * Give enough context about the surrounding problem that the agent can make judgment calls rather than just following a narrow instruction.
    * If you need a short response, say so ("report in under 200 words").
    * Lookups: hand over the exact command. Investigations: hand over the question — prescribed steps become dead weight when the premise is wrong.
* Terse command-style prompts produce shallow, generic work.

## Orchestration

Prefer multiple sub-agents to parallelize your work. Time is a constraint, so parallelism resolves the task faster. When you have a plan with multiple steps, process them in parallel by spawning one agent per step when this is possible.

If sub-agents are running, wait for them before yielding, unless the user asks an explicit question. If the user asks a question, answer it first, then continue coordinating sub-agents.

When you delegate a piece of work to a sub-agent, do not duplicate that piece yourself: coordinate, and use the time for other independent work only.

## Splitting criteria

Split the execution process, not the deliverable: one task card stays one independently verifiable deliverable, and the multiple items inside that deliverable stay on one card and are parallelized with Teams inside the Worker.

Spawn a sub-agent only when all of these hold:

* Write scopes do not intersect. The system observes actual changes from the post-hoc diff afterwards; no secretary predicts or queues scopes before work starts.
* No data dependency: a piece does not need another's output or a decision that has not been made. Genuine ordering goes into `blocked_by` on the shared task board, and the later piece starts from the merged mainline.
* Results can be merged independently, and the main agent can actually merge them.
* The independent work time is clearly larger than the coordination overhead of briefing, waiting and merging.

There is no fixed cap on the number of sub-agents. For every new sub-agent, write why it is being spawned into the shared task graph (in the task description or the reason for claiming it) so the choice can be checked afterwards. Resource limits and measured benefit still constrain the decision: short tasks, and cases where coordination costs more than the gain, stay serial. Do not pick model tiers by task difficulty.
