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
* Be careful on the `timeout_ms` parameter you choose for `wait_agent`. It should be wisely scaled.
* Sub-agents have access to the same set of tools as you do so you must tell them if they are allowed to spawn sub-agents themselves or not.

## Orchestration

Prefer multiple sub-agents to parallelize your work. Time is a constraint, so parallelism resolves the task faster. When you have a plan with multiple steps, process them in parallel by spawning one agent per step when this is possible.

If sub-agents are running, wait for them before yielding, unless the user asks an explicit question. If the user asks a question, answer it first, then continue coordinating sub-agents.

When you ask a sub-agent to do the work for you, your only role becomes to coordinate them. Do not perform the actual work while they are working.
