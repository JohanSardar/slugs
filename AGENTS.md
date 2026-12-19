# Rinkie

Build the frontend and Ghoul, the shared framework, from scratch. Develop the visual direction through feedback on real features. Do not use any previous frontend as a design or implementation reference. For frontend work, read [the frontend guide](docs/frontend.md) and [product plan](docs/plan.md). Use the guide to distinguish current conventions from proposed tooling. Keep product behavior in Rinkie and reusable controls independent of its backend. Keep clean checkouts independently buildable.

## Desktop design

Start each visual change with the relevant approved study in [the frontend guide](docs/frontend.md) and current first-party product examples. Compare real screens at the same window size and zoom, with the same panels open. Review a narrow conversation inside a wide desktop and a full conversation side by side. Use Linear and Notion for the scale of controls, labels and spacing.

Keep secondary commands flat. The owner rejected a dark or accent-colored icon beside heavy text on a white rounded button in Connections. Ban that treatment throughout Rinkie. Use a quiet button, regular text and a muted, unframed icon. Keep visible keyboard focus, hover feedback and accessible names. In chat, show the Rink mark without a repeated speaker name, including in groups. Preserve text-size and density choices.

## Parallel work

Use medium reasoning and normal speed for every Astra agent. Set `reasoningEffort` to `medium` and `serviceTier` to `default` explicitly when delegating so a parent’s settings cannot override this preference.

At integration checkpoints, revisit the owner’s original request, later decisions, approved studies and product plan. Check proposed changes against those sources and distinguish tested behavior from remaining work.

Keep the owner's Mac responsive. Run independent builds, browser suites, model inference and video processing in parallel on private cloud sandboxes, the linked VPS or other authorized workers. Give each job its own working directory and test data. Send only the source and fixtures it needs. Keep owner accounts, environment files and live databases off test workers.

Reserve local virtualization for Mac-specific checks that need a headless macOS guest. Check host load and memory pressure before starting those checks. Coordinate guest use across agents and move overlapping work off the Mac. If a worker runs out of capacity, move its job to another worker or give it more resources. Keep overload warnings enabled. Stop and remove disposable workers after collecting the evidence.

## Frontier-only model testing (Bitter Lesson)

**Hard rule:** Never test, evaluate, or tune Rinkie's prompts, tools, or harness with weak, small, or budget models (including Qwen, local llama.cpp small models, Mistral/Gemma/Phi small models, or DeepSeek Flash). Nobody will run Rinkie on weak models, and testing against them pressures agents into adding hand-holding instructions, `next:` coaching fields, and narrow heuristics that degrade frontier models and violate Sutton's Bitter Lesson. Keep prompts, tool schemas, and tool results minimal, factual, and general so frontier models get stronger without crutches.
