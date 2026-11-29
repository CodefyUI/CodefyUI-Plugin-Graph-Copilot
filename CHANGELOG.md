# Changelog

All notable changes to Copilot (plugin id `graph-copilot`). Versions follow `cdui.plugin.toml`.

## [Unreleased]

For 0.7.0 (the version fields already say 0.7.0). A security pass over what approval cards and replies show, and a first teaching mode. Details: [docs/general-agent.md](docs/general-agent.md#070).

### Security

- **A project file is written only when the card shows all of it.** A new file longer than the card's 64 KB, or a change too large for a line diff, was approved with the rest unseen; both are now refused before any card, and the model is asked to split the file or make a smaller change.
- **Hidden characters are visible on approval cards and refused in write paths.** Bidirectional overrides, zero-width and control characters could make a card show another name or another order of code than what is written (`mods/nodes/x<U+202E>nosj.py` read as a `.json` preset; a Trojan Source diff). Write paths containing one are refused; file, diff, data-read, save and commit cards show each as a `<U+XXXX>` mark.
- **A link whose text is not its URL shows its host** in plain text after the link, so a reply cannot dress an address that carries conversation data up as a harmless label with the target visible only on hover.

### Changed

- **Interface text edited for plain wording.** The Traditional Chinese text uses Taiwan terms and one name per thing (the host's names for tabs, runs and commits), with no stray English; the English text drops dashes used as connectors. Meaning, keys and placeholders are unchanged.

### Added

- **Teaching starters.** The empty conversation has a Learn line: explain this graph step by step, teach me rather than do it, why did my run fail, quiz me (English and Traditional Chinese). A prompt asks for the host's `tutor`, `explain-graph` or `debug-with-me` skill only when the host lists it.
- **Learning mode** (Settings > Behavior, off by default) adds one section to the system prompt: explain and ask before editing, one small step at a time, never claim a result not read from a real run. Tools, Ask mode and approvals are unchanged.

## [0.6.0]

Fixes from testing with real models, and the tools CodefyUI 3.5.0 (plugin API 7) makes possible. Older hosts keep working; the new tools are not offered there. Details: [docs/general-agent.md](docs/general-agent.md#060).

### Changed

- **A definite run failure goes back to the model.** It can explain, fix the graph and ask for a new approval; the same unchanged graph is refused and `run_graph` runs at most 3 times per turn. Uncertain outcomes still end the turn.
- **Validation repair lists only this turn's errors.** Pre-existing errors are left out, an empty graph is not validated, and an approved clear is never followed by nodes added back.
- **The prompt always describes the project** (name, git, up to 50 saved graphs, mods), or says none is open; on API 7 it names the active tab's binding and unsaved state.
- **Turn summaries.** Failed operations corrected later in the turn read as completed with a note; a successful run says what ran; the caution about repeating is kept for unknown outcomes; an expanded tool row shows the whole error.
- **`auto_layout` only after structural batches**, never for parameter-only changes.
- **Parameter grids that contain the current value measure it as the baseline** in the same study, and the approval card says so.
- **Only a failed or uncertain graph change or approved side effect leaves a turn incomplete.** A lookup that finds nothing (a folder that does not exist yet, a node type not loaded) or a refused path completes the turn with one neutral line; a definite host refusal of an approved write or save does too, since nothing changed.
- **Ordered lists keep their source numbers** when a code block or blank line splits them.
- **Reasoning models**: the run bar shows "Reasoning" and the seconds while the host streams `reasoning_delta`; the reasoning text is never shown or stored. A failed model request shows the host's message.

### Added (CodefyUI 3.5.0, plugin API 7)

- **`save_graph`**, with an approval card (a danger card when it replaces another saved graph). `open_graph` opens a bound tab; `list_tabs` reports `unsaved` and the bound graph.
- **`list_data_files`**: data paths as node parameters take them, with CSV columns and row counts.
- **`project_list_files`, `project_read_file`, `project_write_file`**: project files within the host's path rules. Writes always show the new file or a diff; data-file reads ask before rows go to the provider; `mods/nodes/` writes load only after the host's trust prompt and Reload Nodes; `AGENTS.md` writes use the danger card.

## [0.5.0]

Copilot as a general agent: side panel, Agent Skills, project instructions, workspace and project tools.
