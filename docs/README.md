# AionUi Docs

Documentation is organized by reader intent, not by document type.

| Directory                       | For whom                 | What lives here                                                                                                               |
| ------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [`guides/`](guides)             | Users & operators        | How to deploy, test, and run the product. Server deployment, WebUI, Hub testing, CDP debugging, known issues.                 |
| [`contributing/`](contributing) | Contributors             | Dev environment setup, file-structure conventions, PR automation workflow.                                                    |
| [`architecture/`](architecture) | Engineers & architects   | System architecture overview, subsystem deep-dives (ACP, queue, team mode), and supporting research notes.                    |
| [`specs/`](specs)               | Engineering-driven specs | Feature design docs, requirements, implementation plans (ACP rewrite, extension market, remote agent, wake prompt, PR notes). |
| [`prds/`](prds)                 | Product team             | Formal Product Requirement Documents maintained by the product team. **Do not reorganize without their consent.**             |
| [`readme/`](readme)             | Global users             | Translated copies of the root `readme.md` (Chinese, Japanese, Korean, Spanish, etc.).                                         |
| [`qiankun/`](qiankun)           | Micro-app contributors   | qiankun sub-app guide: quickstart, config, dev-mode shim, baseUrl, sub-app guide, build/deploy, disable, FAQ, removal.        |

## Quick pointers

- New to the project? Start with [`architecture/overview.md`](architecture/overview.md).
- Setting up a dev environment? See [`contributing/development.md`](contributing/development.md).
- Writing code? The entry point for code-style, linting, formatting, and commit rules is [`AGENTS.md`](../AGENTS.md) at the repo root.
- Reusing UI components across the shell and qiankun sub-apps? [`contributing/ui-components/`](contributing/ui-components/) — one page per component.
- Deploying a server? [`guides/deploy-server.md`](guides/deploy-server.md).
- Hitting a bug you half-remember? [`guides/known-issues.md`](guides/known-issues.md) — root causes of issues already diagnosed.
- Adding or troubleshooting a qiankun sub-app? [`qiankun/README.md`](qiankun/README.md).

## Where to put new docs

| Content type                                               | Destination                 |
| ---------------------------------------------------------- | --------------------------- |
| User/ops-facing how-to                                     | `guides/`                   |
| Contributor convention, workflow, or tooling rule          | `contributing/`             |
| System or subsystem design, technical analysis             | `architecture/`             |
| Exploratory research, analysis reports                     | `architecture/research/`    |
| Feature requirements / design drafts driven by engineering | `specs/<feature-name>/`     |
| Formal PRD owned by product team                           | `prds/` (coordinate first)  |
| qiankun sub-app guide (add / troubleshoot / remove)        | `qiankun/`                  |
| README translation                                         | `readme/readme_<locale>.md` |
